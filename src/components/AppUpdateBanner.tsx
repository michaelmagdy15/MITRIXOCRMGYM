import React, { useEffect, useRef, useState } from 'react';
import { RefreshCw, X } from 'lucide-react';
import buildInfo from '../buildInfo';
import {
  RemoteVersionInfo,
  applyAppUpdateNow,
  fetchRemoteBuildVersion,
  isUpdateAvailable,
  isUserEditingOrInDialog,
  shouldAllowAutoReload,
} from '../utils/appUpdateManager';

const MIN_POLL_GAP_MS = 60_000;
const PERIODIC_POLL_MS = 20 * 60 * 1000;

export function AppUpdateBanner() {
  const [pendingUpdate, setPendingUpdate] = useState<RemoteVersionInfo | null>(null);
  const [dismissedBuildId, setDismissedBuildId] = useState<string | null>(null);
  const [isApplying, setIsApplying] = useState(false);
  const lastCheckAtRef = useRef<number>(0);

  useEffect(() => {
    if (import.meta.env.DEV) return;
    let mounted = true;

    const checkForUpdate = async (force: boolean = false) => {
      if (!mounted) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      const now = Date.now();
      if (!force && now - lastCheckAtRef.current < MIN_POLL_GAP_MS) return;
      lastCheckAtRef.current = now;

      const remote = await fetchRemoteBuildVersion();
      if (!mounted || !remote) return;
      if (!isUpdateAvailable(buildInfo.buildId, remote.buildId)) return;

      if (!isUserEditingOrInDialog() && shouldAllowAutoReload(remote.buildId, sessionStorage)) {
        setIsApplying(true);
        await applyAppUpdateNow(remote.buildId);
        return;
      }

      setPendingUpdate(remote);
    };

    const initialTimer = window.setTimeout(() => {
      void checkForUpdate(true);
    }, 4000);

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void checkForUpdate(false);
      }
    };
    const handleFocus = () => {
      void checkForUpdate(false);
    };
    const handleSwEvent = async () => {
      const remote = await fetchRemoteBuildVersion();
      if (!mounted) return;
      setPendingUpdate(
        remote || {
          buildId: `${buildInfo.buildId}-sw`,
          commit: 'latest',
          lastUpdated: buildInfo.lastUpdated,
        }
      );
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('focus', handleFocus);
    window.addEventListener('mitrixo-update-available', handleSwEvent);
    const interval = window.setInterval(() => {
      void checkForUpdate(false);
    }, PERIODIC_POLL_MS);

    return () => {
      mounted = false;
      window.clearTimeout(initialTimer);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('focus', handleFocus);
      window.removeEventListener('mitrixo-update-available', handleSwEvent);
      window.clearInterval(interval);
    };
  }, []);

  if (!pendingUpdate || dismissedBuildId === pendingUpdate.buildId) {
    return null;
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed top-[calc(0.75rem+var(--safe-top))] left-1/2 -translate-x-1/2 z-[9998] flex items-center gap-2.5 bg-emerald-600/95 dark:bg-emerald-700/95 backdrop-blur-md text-white border border-emerald-400/40 px-4 py-2 rounded-full shadow-xl text-xs font-semibold max-w-[94vw] animate-in fade-in slide-in-from-top-4 duration-300"
    >
      <RefreshCw className={`h-3.5 w-3.5 shrink-0 ${isApplying ? 'animate-spin' : ''}`} />
      <span className="truncate">
        New update available{pendingUpdate.commit ? ` (${pendingUpdate.commit})` : ''} — click Update Now to refresh
      </span>
      <button
        type="button"
        disabled={isApplying}
        onClick={() => {
          setIsApplying(true);
          void applyAppUpdateNow(pendingUpdate.buildId);
        }}
        className="px-2.5 py-1 rounded-full bg-white text-emerald-700 hover:bg-emerald-50 text-[11px] font-extrabold shrink-0 transition-colors cursor-pointer disabled:opacity-60"
      >
        {isApplying ? 'Updating...' : 'Update Now'}
      </button>
      <button
        type="button"
        aria-label="Dismiss update notification"
        onClick={() => setDismissedBuildId(pendingUpdate.buildId)}
        className="p-0.5 rounded-full hover:bg-white/20 text-white/85 hover:text-white shrink-0 cursor-pointer"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

export default AppUpdateBanner;
