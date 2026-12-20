/**
 * Pure iPhone hardware & screen-size classifier across iPhone 7/8/SE (375x667),
 * iPhone X/XR/11/12/13 (375x812, 414x896, 390x844, 428x926),
 * and Dynamic Island models (393x852, 402x874, 430x932, 440x956).
 */
export type IPhoneFormFactor = 'dynamic-island' | 'notch' | 'classic-compact' | 'other';

export interface IPhoneProfileInput {
  width: number;
  height: number;
  dpr?: number;
  ua?: string;
  maxTouchPoints?: number;
  platform?: string;
  isStandalone?: boolean;
}

export interface IPhoneProfile {
  isIOS: boolean;
  isPhoneWidth: boolean;
  isStandalone: boolean;
  formFactor: IPhoneFormFactor;
  hasDynamicIsland: boolean;
  isCompactWidth: boolean; // <= 380px (iPhone 7, 8, SE 2/3, 12/13 mini)
  isShortHeight: boolean;  // <= 700px (iPhone 7, 8, SE 2/3)
  suggestedTopInsetPx: number;
  suggestedBottomInsetPx: number;
  modelHint: string;
}

export function detectIPhoneProfile(input: IPhoneProfileInput): IPhoneProfile {
  const w = Math.min(input.width, input.height);
  const h = Math.max(input.width, input.height);
  const dpr = input.dpr ?? 2;
  const ua = input.ua ?? '';
  const isIOS =
    /iPhone|iPod|iPad/i.test(ua) ||
    (input.platform === 'MacIntel' && (input.maxTouchPoints ?? 0) > 1);
  const isPhoneWidth = w > 0 && w <= 480;
  const isStandalone = Boolean(input.isStandalone);
  const isCompactWidth = w > 0 && w <= 380;
  const isShortHeight = h > 0 && h <= 700;

  if (!isIOS || !isPhoneWidth) {
    return {
      isIOS,
      isPhoneWidth,
      isStandalone,
      formFactor: 'other',
      hasDynamicIsland: false,
      isCompactWidth,
      isShortHeight,
      suggestedTopInsetPx: 0,
      suggestedBottomInsetPx: 0,
      modelHint: isIOS ? 'iPad / Desktop' : 'Standard Mobile / Desktop',
    };
  }

  // Exact Dynamic Island logical viewport matches:
  // iPhone 14 Pro / 15 / 15 Pro / 16 (393x852 @3x)
  // iPhone 16 Pro (402x874 @3x)
  // iPhone 14 Pro Max / 15 Plus / 15 Pro Max / 16 Plus (430x932 @3x)
  // iPhone 16 Pro Max (440x956 @3x)
  const isDynamicIsland =
    (w === 393 && h === 852) ||
    (w === 402 && h === 874) ||
    (w === 430 && h === 932) ||
    (w === 440 && h === 956) ||
    (h >= 852 && dpr >= 3 && h !== 926 && h !== 896);

  if (isDynamicIsland) {
    return {
      isIOS: true,
      isPhoneWidth: true,
      isStandalone,
      formFactor: 'dynamic-island',
      hasDynamicIsland: true,
      isCompactWidth: false,
      isShortHeight: false,
      suggestedTopInsetPx: h >= 874 ? 62 : 59,
      suggestedBottomInsetPx: 34,
      modelHint: w >= 430 ? 'iPhone Plus / Pro Max (Dynamic Island)' : 'iPhone Pro / Standard (Dynamic Island)',
    };
  }

  // Notch iPhones: X/XS/11 Pro/12 mini/13 mini (375x812), XR/11 (414x896 @2x or 414x896 @3x XS Max/11 Pro Max),
  // 12/13/14 (390x844), 12 Pro Max / 13 Pro Max / 14 Plus (428x926)
  if (h >= 812) {
    return {
      isIOS: true,
      isPhoneWidth: true,
      isStandalone,
      formFactor: 'notch',
      hasDynamicIsland: false,
      isCompactWidth,
      isShortHeight: false,
      suggestedTopInsetPx: 47,
      suggestedBottomInsetPx: 34,
      modelHint: isCompactWidth
        ? 'iPhone mini / X / 11 Pro'
        : w >= 414
        ? 'iPhone 11 / XR / Pro Max'
        : 'iPhone 12 / 13 / 14',
    };
  }

  // Classic Home Button iPhones: 7 / 8 / SE 2 / SE 3 (375x667 @2x) and 7+ / 8+ (414x736 @3x)
  return {
    isIOS: true,
    isPhoneWidth: true,
    isStandalone,
    formFactor: 'classic-compact',
    hasDynamicIsland: false,
    isCompactWidth,
    isShortHeight,
    suggestedTopInsetPx: 20,
    suggestedBottomInsetPx: 0,
    modelHint: isCompactWidth ? 'iPhone 7 / 8 / SE Compact' : 'iPhone 7+ / 8+ Classic',
  };
}

export function getCurrentIPhoneProfile(): IPhoneProfile {
  if (typeof window === 'undefined') {
    return detectIPhoneProfile({ width: 390, height: 844 });
  }
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const platform = typeof navigator !== 'undefined' ? navigator.platform : '';
  const maxTouchPoints = typeof navigator !== 'undefined' ? navigator.maxTouchPoints : 0;
  const width = window.screen?.width || window.innerWidth || 390;
  const height = window.screen?.height || window.innerHeight || 844;
  const dpr = window.devicePixelRatio || 1;
  const isStandalone = Boolean(
    (window.navigator as any)?.standalone ||
      window.matchMedia?.('(display-mode: standalone)')?.matches ||
      window.matchMedia?.('(display-mode: fullscreen)')?.matches ||
      (window as any).ReactNativeWebView
  );
  return detectIPhoneProfile({
    width,
    height,
    dpr,
    ua,
    maxTouchPoints,
    platform,
    isStandalone,
  });
}
