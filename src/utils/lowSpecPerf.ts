export interface HardwareProfile {
  cores: number;
  memoryGb: number | null;
  prefersReducedMotion: boolean;
  isDesktopPc?: boolean;
}

export function detectHardwareProfile(): HardwareProfile {
  if (typeof navigator === 'undefined') {
    return { cores: 0, memoryGb: null, prefersReducedMotion: false, isDesktopPc: false };
  }
  const cores = typeof navigator.hardwareConcurrency === 'number' ? navigator.hardwareConcurrency : 0;
  const rawMem = (navigator as unknown as { deviceMemory?: number }).deviceMemory;
  const memoryGb = typeof rawMem === 'number' && Number.isFinite(rawMem) ? rawMem : null;
  const prefersReducedMotion =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const isDesktopPc = !/android|iphone|ipad|ipod|mobile/i.test(navigator.userAgent || '');
  return { cores, memoryGb, prefersReducedMotion, isDesktopPc };
}

/**
 * Identifies low-spec laptops / legacy reception desktops (e.g. 2-core AMD E2-9000 / 3.5-4 GB RAM,
 * or 4-thread / <=4 GB devices) where blur compositing, CSS spring animations, and aggressive polling cause lag.
 */
export function isLowSpecDevice(hw: HardwareProfile): boolean {
  return (
    (hw.cores > 0 && hw.cores <= 4) ||
    (hw.memoryGb !== null && hw.memoryGb <= 4) ||
    hw.prefersReducedMotion
  );
}

export function resolveLitePerfMode(opts: {
  urlParam: string | null;
  savedPref: string | null;
  hardware: HardwareProfile;
}): { enabled: boolean; reason: 'url' | 'saved' | 'auto_hardware' | 'default_desktop' | 'default_off' } {
  if (opts.urlParam === '1') {
    return { enabled: true, reason: 'url' };
  }
  if (opts.urlParam === '0') {
    return { enabled: false, reason: 'url' };
  }
  if (opts.savedPref === '1') {
    return { enabled: true, reason: 'saved' };
  }
  if (opts.savedPref === '0') {
    return { enabled: false, reason: 'saved' };
  }
  if (isLowSpecDevice(opts.hardware)) {
    return { enabled: true, reason: 'auto_hardware' };
  }
  if (opts.hardware.isDesktopPc === true) {
    return { enabled: true, reason: 'default_desktop' };
  }
  return { enabled: false, reason: 'default_off' };
}

export function isLitePerfActive(): boolean {
  if (typeof document !== 'undefined' && document.documentElement?.classList.contains('inzan-lite-perf')) {
    return true;
  }
  if (typeof window !== 'undefined') {
    try {
      const params = new URLSearchParams(window.location.search);
      const urlParam = params.get('lite');
      const savedPref = window.localStorage?.getItem('inzan_lite_perf') ?? null;
      return resolveLitePerfMode({
        urlParam,
        savedPref,
        hardware: detectHardwareProfile(),
      }).enabled;
    } catch {
      return isLowSpecDevice(detectHardwareProfile());
    }
  }
  return false;
}

export function emitLitePerfChanged(enabled: boolean): void {
  if (typeof window === 'undefined' || typeof CustomEvent === 'undefined') return;
  window.dispatchEvent(new CustomEvent('inzan:lite-perf-change', { detail: { enabled } }));
}
