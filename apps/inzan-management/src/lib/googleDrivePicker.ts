export interface PickedDriveFile {
  id: string;
  name: string;
  url: string;
  mimeType: string;
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        oauth2?: {
          initTokenClient: (config: {
            client_id: string;
            scope: string;
            callback: (resp: { access_token?: string; error?: string }) => void;
          }) => { requestAccessToken: (opts?: { prompt?: string }) => void };
        };
      };
      picker?: {
        PickerBuilder: new () => {
          setOAuthToken: (token: string) => unknown;
          setDeveloperKey: (key: string) => unknown;
          addView: (view: unknown) => unknown;
          setCallback: (cb: (data: { action: string; docs?: Array<{ id: string; name: string; url: string; mimeType: string }> }) => void) => unknown;
          setTitle: (title: string) => unknown;
          build: () => { setVisible: (visible: boolean) => void };
        };
        DocsView: new (viewId?: unknown) => {
          setIncludeFolders: (include: boolean) => unknown;
          setSelectFolderEnabled: (select: boolean) => unknown;
        };
        ViewId?: { DOCS: unknown };
        Action?: { PICKED: string; CANCEL: string };
      };
    };
    gapi?: {
      load: (name: string, callback: () => void) => void;
    };
  }
}

function loadScriptOnce(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[src="${src}"]`);
    if (existing) {
      resolve();
      return;
    }
    const script = document.createElement('script');
    script.src = src;
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error(`Failed to load Google script: ${src}`));
    document.head.appendChild(script);
  });
}

export function isDrivePickerConfigured(clientId?: string, apiKey?: string): boolean {
  const envClient = (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined) || '';
  const envKey = (import.meta.env.VITE_GOOGLE_API_KEY as string | undefined) || '';
  return Boolean((clientId || envClient).trim() && (apiKey || envKey).trim());
}

export async function openGoogleDrivePicker(config: {
  clientId?: string;
  apiKey?: string;
}): Promise<PickedDriveFile | null> {
  const clientId = (
    config.clientId ||
    (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined) ||
    ''
  ).trim();
  const apiKey = (
    config.apiKey ||
    (import.meta.env.VITE_GOOGLE_API_KEY as string | undefined) ||
    ''
  ).trim();

  if (!clientId || !apiKey) {
    throw new Error('Google Drive Client ID and API Key are not configured yet.');
  }

  await Promise.all([
    loadScriptOnce('https://accounts.google.com/gsi/client'),
    loadScriptOnce('https://apis.google.com/js/api.js'),
  ]);

  await new Promise<void>((resolve, reject) => {
    if (!window.gapi) {
      reject(new Error('Google API loader unavailable.'));
      return;
    }
    window.gapi.load('picker', () => resolve());
  });

  const accessToken = await new Promise<string>((resolve, reject) => {
    const initTokenClient = window.google?.accounts?.oauth2?.initTokenClient;
    if (!initTokenClient) {
      reject(new Error('Google Identity Services failed to initialize.'));
      return;
    }
    const tokenClient = initTokenClient({
      client_id: clientId,
      scope: 'https://www.googleapis.com/auth/drive.readonly',
      callback: (resp) => {
        if (resp.error || !resp.access_token) {
          reject(new Error(resp.error || 'Google Drive authorization cancelled.'));
          return;
        }
        resolve(resp.access_token);
      },
    });
    tokenClient.requestAccessToken({ prompt: '' });
  });

  return await new Promise<PickedDriveFile | null>((resolve) => {
    const pickerApi = window.google?.picker;
    if (!pickerApi) {
      resolve(null);
      return;
    }

    const docsView = new pickerApi.DocsView(pickerApi.ViewId?.DOCS);
    docsView.setIncludeFolders(true);
    docsView.setSelectFolderEnabled(true);

    const builder = new pickerApi.PickerBuilder();
    builder.setTitle('Select INZAN Google Drive File, Doc, Sheet, or Form');
    builder.setOAuthToken(accessToken);
    builder.setDeveloperKey(apiKey);
    builder.addView(docsView);
    builder.setCallback((data) => {
      if (data.action === (pickerApi.Action?.PICKED ?? 'picked') && data.docs?.[0]) {
        const doc = data.docs[0];
        resolve({
          id: doc.id,
          name: doc.name,
          url: doc.url,
          mimeType: doc.mimeType,
        });
      } else if (data.action === (pickerApi.Action?.CANCEL ?? 'cancel')) {
        resolve(null);
      }
    });

    const picker = builder.build();
    picker.setVisible(true);
  });
}
