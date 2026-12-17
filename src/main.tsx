import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import './styles/transitions.css';
import './styles/inzan-theme.css';

// ── Guard 1: Register Service Worker for Offline Sync ──────────────────────
// Re-enabling the PWA service worker to allow offline caching (Background Sync)
// autoUpdate is configured in vite.config.ts, so this will
// @ts-ignore
import { registerSW } from 'virtual:pwa-register';
import { applyAppUpdateNow, buildCacheBustUrl, isUserEditingOrInDialog } from './utils/appUpdateManager';

// A deployed build can leave an already-open tab pointing at an old hashed
// lazy chunk. Only intercept vite:preloadError when we are actually reloading
// so lazyRetry / ErrorBoundary still see the error during reload cooldowns.
window.addEventListener('vite:preloadError', (event) => {
  const key = 'mitrixo_chunk_reload_at';
  const lastReload = Number(sessionStorage.getItem(key) || '0');
  if (Date.now() - lastReload > 8000) {
    event.preventDefault();
    sessionStorage.setItem(key, String(Date.now()));
    void applyAppUpdateNow();
  }
});

// Register service worker for PWA features (offline support, caching)
if ('serviceWorker' in navigator) {
  const hadController = Boolean(navigator.serviceWorker.controller);
  let refreshing = false;

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || refreshing) return;
    if (isUserEditingOrInDialog()) {
      window.dispatchEvent(new CustomEvent('mitrixo-update-available', { detail: { source: 'sw' } }));
      return;
    }
    const key = 'mitrixo_sw_controller_reload_at';
    const lastReload = Number(sessionStorage.getItem(key) || '0');
    if (Date.now() - lastReload > 30000) {
      refreshing = true;
      sessionStorage.setItem(key, String(Date.now()));
      window.location.replace(buildCacheBustUrl(window.location.href, Date.now().toString(36)));
    }
  });

  registerSW({
    onNeedRefresh() {
      // Reload occurs on controllerchange when skipWaiting promotes the new SW
    },
    onRegisteredSW(swUrl: any, r: any) {
      console.log(`Service Worker registered: ${swUrl}`);
      if (r && typeof r.update === 'function') {
        let lastSwCheckAt = 0;
        const checkUpdate = (force: boolean = false) => {
          if (document.visibilityState !== 'visible') return;
          const now = Date.now();
          if (!force && now - lastSwCheckAt < 60_000) return;
          lastSwCheckAt = now;
          r.update().catch(() => {});
        };
        checkUpdate(true);
        document.addEventListener('visibilitychange', () => checkUpdate(false));
        window.addEventListener('focus', () => checkUpdate(false));
        // >15m interval avoids keeping Render Free instances awake unnecessarily
        window.setInterval(() => checkUpdate(false), 20 * 60 * 1000);
      }
    },
    onRegisterError(error: any) {
      console.error('Service Worker registration error', error);
    },
  });
}

// ── Guard 2: bfcache bust ──────────────────────────────────────────────────
// Browsers restore pages from memory on Back/Forward without re-running JS.
// If the user navigated between gym subdomains, the restored page would have
// the WRONG Firebase instance. Force a reload when restored from bfcache.
window.addEventListener('pageshow', (event) => {
  if (event.persisted) {
    window.location.reload();
  }
});

import { getTenantId } from './firebase';

// ── Guard 3: Tenant change detection ──────────────────────────────────────
// If the user navigates between gyms in the same browser session,
// detect the switch and reload once to get a clean Firebase state.
try {
  const currentTenant = getTenantId();
  const lastTenant = sessionStorage.getItem('_mitrixo_tenant');

  if (lastTenant && lastTenant !== currentTenant) {
    // Tenant changed — clear session and reload for a clean init
    sessionStorage.clear();
    sessionStorage.setItem('_mitrixo_tenant', currentTenant);
    window.location.reload();
  } else {
    sessionStorage.setItem('_mitrixo_tenant', currentTenant);
  }
} catch {
  // sessionStorage unavailable (private mode edge case) — continue normally
}

// Emit real runtime boot milestone for INZAN Brandbook preloader (no-op on other tenants)
if (typeof window !== 'undefined' && typeof (window as any).__inzanBootStage === 'function') {
  (window as any).__inzanBootStage(3, '[ 03 / 05 · APP RUNTIME ]', 64);
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
