import { buildDriveEmbedUrl, classifyDrivePath, shouldSkipDriveAsset } from '../shared/driveVault';
import type { Env } from './env';

interface ServiceAccountCreds {
  client_email: string;
  private_key: string;
  token_uri?: string;
}

function base64UrlEncode(input: Uint8Array | string): string {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function pemToArrayBuffer(pem: string): ArrayBuffer {
  const clean = pem
    .replace(/-----BEGIN PRIVATE KEY-----/g, '')
    .replace(/-----END PRIVATE KEY-----/g, '')
    .replace(/\s+/g, '');
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

async function getGoogleServiceAccountToken(rawJson: string): Promise<string> {
  const creds = JSON.parse(rawJson) as ServiceAccountCreds;
  const tokenUri = creds.token_uri || 'https://oauth2.googleapis.com/token';
  const nowSec = Math.floor(Date.now() / 1000);

  const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = base64UrlEncode(
    JSON.stringify({
      iss: creds.client_email,
      scope: 'https://www.googleapis.com/auth/drive.readonly',
      aud: tokenUri,
      iat: nowSec,
      exp: nowSec + 3600,
    })
  );
  const signingInput = `${header}.${claim}`;

  const cryptoKey = await crypto.subtle.importKey(
    'pkcs8',
    pemToArrayBuffer(creds.private_key),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign']
  );

  const signatureBuffer = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    cryptoKey,
    new TextEncoder().encode(signingInput)
  );
  const assertion = `${signingInput}.${base64UrlEncode(new Uint8Array(signatureBuffer))}`;

  const res = await fetch(tokenUri, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
  });
  const payload = (await res.json()) as { access_token?: string; error?: string };
  if (!res.ok || !payload.access_token) {
    throw new Error(payload.error || `Failed authenticating Google Service Account (${res.status})`);
  }
  return payload.access_token;
}

interface DriveApiFile {
  id: string;
  name: string;
  mimeType: string;
  modifiedTime?: string;
  size?: string;
  webViewLink?: string;
  owners?: Array<{ emailAddress?: string }>;
}

async function listDriveFolderChildren(token: string, folderId: string): Promise<DriveApiFile[]> {
  const out: DriveApiFile[] = [];
  let pageToken = '';
  do {
    const params = new URLSearchParams({
      q: `'${folderId}' in parents and trashed = false`,
      fields: 'nextPageToken,files(id,name,mimeType,modifiedTime,size,webViewLink,owners(emailAddress))',
      pageSize: '200',
      supportsAllDrives: 'true',
      includeItemsFromAllDrives: 'true',
    });
    if (pageToken) params.set('pageToken', pageToken);
    const res = await fetch(`https://www.googleapis.com/drive/v3/files?${params.toString()}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) {
      throw new Error(`Drive list failed (${res.status}) for folder ${folderId}`);
    }
    const json = (await res.json()) as { files?: DriveApiFile[]; nextPageToken?: string };
    out.push(...(json.files ?? []));
    pageToken = json.nextPageToken || '';
  } while (pageToken);
  return out;
}

export async function syncDriveWorkspace(env: Env): Promise<{
  configured: boolean;
  mode: string;
  syncedCount: number;
  error?: string;
}> {
  const rootId = env.DRIVE_ROOT_FOLDER_ID || '1Iz02lM9nf0-Ir8Q5dDXmEdcNHxBPrLPj';
  const saJson = env.GOOGLE_DRIVE_SERVICE_ACCOUNT_JSON?.trim();
  const now = new Date().toISOString();

  if (!saJson) {
    const countRow = await env.DB.prepare('SELECT COUNT(*) AS cnt FROM drive_sync_items')
      .first<{ cnt: number }>()
      .catch(() => ({ cnt: 0 }));
    return {
      configured: false,
      mode: 'seeded_catalog',
      syncedCount: Number(countRow?.cnt ?? 0),
    };
  }

  try {
    const token = await getGoogleServiceAccountToken(saJson);
    const topEntries = await listDriveFolderChildren(token, rootId);
    const syncedItems: Array<{
      id: string;
      name: string;
      mimeType: string;
      department: string;
      pillar: string;
      subfolderPath: string;
      webViewLink: string;
      embedUrl: string | null;
      sizeBytes: number;
      modifiedTime: string;
      ownerEmail: string | null;
      sensitivity: string;
      pinned: number;
    }> = [];

    const walk = async (
      folderId: string,
      topName: string,
      relPath: string,
      depth: number
    ): Promise<void> => {
      if (depth > 4) return;
      const children = await listDriveFolderChildren(token, folderId);
      for (const f of children) {
        if (f.mimeType === 'application/vnd.google-apps.folder') {
          if (/drawings/i.test(f.name)) continue;
          await walk(f.id, topName, `${relPath}/${f.name}`, depth + 1);
          continue;
        }
        if (shouldSkipDriveAsset(f.name, relPath)) continue;
        const cls = classifyDrivePath(topName, relPath, f.name);
        const webLink = f.webViewLink || `https://drive.google.com/file/d/${f.id}/view`;
        syncedItems.push({
          id: f.id,
          name: f.name,
          mimeType: f.mimeType,
          department: cls.department,
          pillar: cls.pillar,
          subfolderPath: relPath,
          webViewLink: webLink,
          embedUrl: buildDriveEmbedUrl(f.id, f.mimeType, webLink),
          sizeBytes: Number(f.size ?? 0),
          modifiedTime: f.modifiedTime || now,
          ownerEmail: f.owners?.[0]?.emailAddress ?? null,
          sensitivity: cls.sensitivity,
          pinned: cls.pinned ? 1 : 0,
        });
      }
    };

    for (const entry of topEntries) {
      if (entry.mimeType === 'application/vnd.google-apps.folder') {
        await walk(entry.id, entry.name, entry.name, 1);
      } else if (!shouldSkipDriveAsset(entry.name, entry.name)) {
        const cls = classifyDrivePath('I | A G8 Management', 'I | A G8 Management', entry.name);
        const webLink = entry.webViewLink || `https://drive.google.com/file/d/${entry.id}/view`;
        syncedItems.push({
          id: entry.id,
          name: entry.name,
          mimeType: entry.mimeType,
          department: cls.department,
          pillar: cls.pillar,
          subfolderPath: 'Root',
          webViewLink: webLink,
          embedUrl: buildDriveEmbedUrl(entry.id, entry.mimeType, webLink),
          sizeBytes: Number(entry.size ?? 0),
          modifiedTime: entry.modifiedTime || now,
          ownerEmail: entry.owners?.[0]?.emailAddress ?? null,
          sensitivity: cls.sensitivity,
          pinned: cls.pinned ? 1 : 0,
        });
      }
    }

    if (syncedItems.length > 0) {
      await env.DB.prepare('DELETE FROM drive_sync_items').run();
      for (let i = 0; i < syncedItems.length; i += 40) {
        const chunk = syncedItems.slice(i, i + 40);
        await env.DB.batch(
          chunk.map((item) =>
            env.DB.prepare(
              `INSERT INTO drive_sync_items (
                 google_file_id, name, mime_type, department, pillar, subfolder_path,
                 web_view_link, embed_url, size_bytes, modified_time, owner_email,
                 sensitivity, pinned, synced_at
               ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            ).bind(
              item.id,
              item.name,
              item.mimeType,
              item.department,
              item.pillar,
              item.subfolderPath,
              item.webViewLink,
              item.embedUrl,
              item.sizeBytes,
              item.modifiedTime,
              item.ownerEmail,
              item.sensitivity,
              item.pinned,
              now
            )
          )
        );
      }
    }

    await env.DB.prepare(
      `INSERT INTO drive_sync_state (id, root_folder_id, mode, last_synced_at, item_count, last_error, updated_at)
       VALUES ('workspace', ?, 'live_service_account', ?, ?, NULL, ?)
       ON CONFLICT(id) DO UPDATE SET
         root_folder_id = excluded.root_folder_id,
         mode = excluded.mode,
         last_synced_at = excluded.last_synced_at,
         item_count = excluded.item_count,
         last_error = NULL,
         updated_at = excluded.updated_at`
    )
      .bind(rootId, now, syncedItems.length, now)
      .run();

    return {
      configured: true,
      mode: 'live_service_account',
      syncedCount: syncedItems.length,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Drive sync failed';
    await env.DB.prepare(
      `UPDATE drive_sync_state SET last_error = ?, updated_at = ? WHERE id = 'workspace'`
    )
      .bind(message.slice(0, 400), now)
      .run()
      .catch(() => {});
    return {
      configured: true,
      mode: 'live_service_account',
      syncedCount: 0,
      error: message,
    };
  }
}
