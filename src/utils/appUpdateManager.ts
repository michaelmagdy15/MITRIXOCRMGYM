export interface RemoteVersionInfo {
  buildId: string;
  commit?: string;
  systemVersion?: string;
  lastUpdated?: string;
  builtAt?: string;
}

const AUTO_UPDATE_BUILD_KEY = 'mitrixo_auto_update_build';
const AUTO_UPDATE_AT_KEY = 'mitrixo_auto_update_at';

/**
 * Detects stale-chunk, dynamic-import, Safari WebKit module-script failures, and MIME mismatches
 * that occur when an older cached tab attempts to load a lazy chunk from a superseded deploy.
 */
export function isChunkLoadErrorMessage(msg?: string | null): boolean {
  const s = String(msg || '').trim();
  if (!s) return false;
  return /failed to fetch dynamically imported module|importing a module script failed|error loading dynamically imported module|unable to preload css|mime type|expected a javascript-or-wasm module|module export is undefined|loading chunk|reading 'default'|cannot read propert.*default/i.test(
    s
  );
}

/**
 * Returns true when a valid deployed remote build differs from the active build.
 */
export function isUpdateAvailable(currentBuildId: string, remoteBuildId?: string | null): boolean {
  const cur = String(currentBuildId || '').trim();
  const rem = String(remoteBuildId || '').trim();
  if (!cur || !rem || cur === 'dev' || rem === 'dev') return false;
  return cur !== rem;
}

/**
 * Returns a cache-busted relative URL with `_v=<bustToken>`, preserving existing
 * query parameters and hash while removing stale `sw_reloaded`.
 */
export function buildCacheBustUrl(href: string, bustToken: string): string {
  try {
    const base = 'https://localhost';
    const url = new URL(href, base);
    url.searchParams.delete('sw_reloaded');
    url.searchParams.set('_v', bustToken);
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    const clean = String(href || '/').split('#');
    const pathAndQuery = clean[0] || '/';
    const hash = clean[1] ? `#${clean[1]}` : '';
    const sep = pathAndQuery.includes('?') ? '&' : '?';
    return `${pathAndQuery}${sep}_v=${encodeURIComponent(bustToken)}${hash}`;
  }
}

/**
 * Guards auto-reload against reload loops: blocks if the target build was already
 * attempted or if the last reload happened within `cooldownMs` (default 60s).
 */
export function shouldAllowAutoReload(
  remoteBuildId: string,
  storage: Pick<Storage, 'getItem'> | null,
  nowMs: number = Date.now(),
  cooldownMs: number = 60_000
): boolean {
  const target = String(remoteBuildId || '').trim();
  if (!target || !storage) return false;
  try {
    if (storage.getItem(AUTO_UPDATE_BUILD_KEY) === target) {
      return false;
    }
    const lastAt = Number(storage.getItem(AUTO_UPDATE_AT_KEY) || '0');
    if (Number.isFinite(lastAt) && lastAt > 0 && nowMs - lastAt < cooldownMs) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Returns true if the user is actively typing in an input or has a modal/dialog open,
 * so background auto-updates defer to the sticky banner instead of wiping unsaved state.
 */
export function isUserEditingOrInDialog(): boolean {
  if (typeof document === 'undefined') return false;
  const active = document.activeElement as HTMLElement | null;
  if (active) {
    const tag = (active.tagName || '').toUpperCase();
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || active.isContentEditable) {
      return true;
    }
  }
  return Boolean(
    document.querySelector('[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]')
  );
}

/**
 * Fetches `/version.json` bypassing HTTP & Service Worker caches.
 */
export async function fetchRemoteBuildVersion(): Promise<RemoteVersionInfo | null> {
  if (typeof fetch === 'undefined') return null;
  try {
    const res = await fetch(`/version.json?t=${Date.now()}`, {
      cache: 'no-store',
      headers: { 'Cache-Control': 'no-cache, no-store, must-revalidate' },
    });
    if (!res.ok) return null;
    const ct = res.headers.get('content-type') || '';
    if (!ct.toLowerCase().includes('json')) return null;
    const data = (await res.json()) as RemoteVersionInfo;
    if (!data || typeof data.buildId !== 'string' || !data.buildId.trim()) return null;
    return data;
  } catch {
    return null;
  }
}

/**
 * Unregisters active Service Workers, clears Cache Storage (preserving IndexedDB),
 * records cooldown/build guard, and reloads via cache-busted URL.
 */
export async function applyAppUpdateNow(targetBuildId?: string): Promise<void> {
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem(AUTO_UPDATE_AT_KEY, String(Date.now()));
      if (targetBuildId) {
        sessionStorage.setItem(AUTO_UPDATE_BUILD_KEY, targetBuildId);
      }
    }
  } catch {}

  try {
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((r) => r.unregister().catch(() => false)));
    }
  } catch {}

  try {
    if (typeof window !== 'undefined' && 'caches' in window) {
      const keys = await window.caches.keys();
      await Promise.all(keys.map((k) => window.caches.delete(k).catch(() => false)));
    }
  } catch {}

  if (typeof window !== 'undefined') {
    const nextUrl = buildCacheBustUrl(window.location.href, Date.now().toString(36));
    window.location.replace(nextUrl);
  }
}
