// Frontend helper for Neon platform health & Realtime sealed live queries

export interface NeonServiceHealthSummary {
  ok: boolean;
  branch: string;
  branchId: string | null;
  services: {
    postgres: { ok: boolean; latencyMs: number; fsDocsCount: number; fsMetaCount: number; error?: string };
    auth: { ok: boolean; keyCount: number; error?: string };
    objectStorage: { ok: boolean; bucket: string; region: string; error?: string };
    functions: { ok: boolean; latencyMs: number; status: number; error?: string };
    aiGateway: {
      ok: boolean;
      reachable: boolean;
      totalModels: number;
      enabledModels: number;
      creditsRequired: boolean;
      error?: string;
    };
    realtime: { ok: boolean; realtimeUrl?: string; dbName: string; error?: string };
  };
  ts: number;
}

export async function fetchNeonPlatformStatus(): Promise<NeonServiceHealthSummary> {
  const res = await fetch('/api/neon/status', {
    method: 'GET',
    headers: { Accept: 'application/json' },
  });
  if (!res.ok && res.status !== 207) {
    throw new Error(`Failed to fetch Neon status (HTTP ${res.status})`);
  }
  return (await res.json()) as NeonServiceHealthSummary;
}

export async function fetchNeonRealtimeSeal(): Promise<{
  ok: boolean;
  realtimeUrl: string | null;
  sealedQuery: unknown;
}> {
  const res = await fetch('/api/neon/realtime/seal', {
    method: 'GET',
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) {
    throw new Error(`Failed to obtain sealed live query (HTTP ${res.status})`);
  }
  return (await res.json()) as {
    ok: boolean;
    realtimeUrl: string | null;
    sealedQuery: unknown;
  };
}
