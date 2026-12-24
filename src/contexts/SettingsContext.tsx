import React, { createContext, useContext, useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { BrandingSettings, SalesTarget, Branch, FeatureFlags, StorefrontConfig } from '../types';
import { BookingWindowConfig, DEFAULT_BOOKING_WINDOW_CONFIG } from '../utils/bookingCutoff';
import { PayoutConfig } from '../types/payout';
import {
  DEFAULT_SALES_POLICY_SETTINGS,
  normalizeSalesPolicy,
  SalesPolicySettings,
} from '../utils/salesPolicyEngine';
import { auth, db, getTenantId } from '../firebase';
import { addAuditLog } from '../services/auditService';
import { disableMetaPixel, initMetaPixel, isValidMetaPixelId } from '../services/metaPixelService';
import { sanitizeLegacyStrikeStorageUrl } from '../utils/firestoreQuota';
import { collection, doc, setDoc, onSnapshot, query, where, documentId } from 'firebase/firestore';

export const TENANT_BRANDING_DEFAULTS: Record<'inzanathletics' | 'strike', BrandingSettings> = {
  inzanathletics: {
    companyName: 'INZAN ATHLETICS',
    logoUrl: '/inzanlogo.png',
    currencyCode: 'EGP',
    currencySymbol: 'LE',
    brandAccentColor: '#1a1a1a',
    splashScreenUrl: '',
    splashScreenLogoUrl: '/inzanlogo.png',
    splashScreenTagline: 'INZAN ATHLETICS',
  },
  strike: {
    companyName: 'STRIKE',
    logoUrl: '/strikelogo.png',
    currencyCode: 'EGP',
    currencySymbol: 'LE',
    brandAccentColor: '#1a1a1a',
    splashScreenUrl: '/strike_slide_outdoor.png',
    splashScreenLogoUrl: '/strikelogo_white.png',
    splashScreenTagline: 'STRIKE BOXING CLUB',
  },
};

export const getInitialBranding = (): BrandingSettings => {
  const tid = (typeof window !== 'undefined' ? getTenantId() : 'default').toLowerCase();
  if (tid === 'inzanathletics' || tid === 'inzan') {
    return TENANT_BRANDING_DEFAULTS.inzanathletics;
  }
  return TENANT_BRANDING_DEFAULTS.strike;
};

const DEFAULT_ACCENT = '#1a1a1a';

function applyBrandAccent(hex?: string) {
  try {
    const color = hex || DEFAULT_ACCENT;
    document.documentElement.style.setProperty('--brand-accent', color);
    document.documentElement.style.setProperty('--brand-accent-muted', color + '26');
  } catch {
    // silently ignore — CSS fallback default applies
  }
}

interface SettingsContextType {
  branding: BrandingSettings;
  updateBranding: (branding: Partial<BrandingSettings>) => Promise<void>;
  salesTarget: SalesTarget;
  updateSalesTarget: (target: number, ptTarget?: number, classesTarget?: number, membershipsTarget?: number) => Promise<void>;
  setSalesTarget: React.Dispatch<React.SetStateAction<SalesTarget>>;
  branches: Branch[];
  updateBranches: (branches: Branch[]) => Promise<void>;
  commissionRates: { ptRate: number; groupRate: number };
  updateCommissionRates: (rates: { ptRate: number; groupRate: number }) => Promise<void>;
  defaultPayoutRates: PayoutConfig;
  updateDefaultPayoutRates: (rates: Partial<PayoutConfig>) => Promise<void>;
  features: FeatureFlags;
  updateFeatures: (updates: Partial<FeatureFlags>) => Promise<void>;
  storefrontConfig: StorefrontConfig;
  updateStorefrontConfig: (config: Partial<StorefrontConfig>) => Promise<void>;
  bookingWindow: BookingWindowConfig;
  updateBookingWindow: (config: Partial<BookingWindowConfig>) => Promise<void>;
  salesPolicy: SalesPolicySettings;
  updateSalesPolicy: (updates: Partial<SalesPolicySettings>) => Promise<void>;
}

const SettingsContext = createContext<SettingsContextType | undefined>(undefined);

export const SettingsProvider: React.FC<{ children: React.ReactNode; isAuthenticated?: boolean; role?: string }> = ({ children, isAuthenticated = false, role }) => {
  const [branding, setBranding] = useState<BrandingSettings>(getInitialBranding);
  const [isBrandingLoaded, setIsBrandingLoaded] = useState(true);
  const [salesTarget, setSalesTarget] = useState<SalesTarget>({
    targetAmount: 50000,
    currentAmount: 0,
    privatePackagesSold: 0,
    groupPackagesSold: 0,
  });
  const [branches, setBranches] = useState<Branch[]>(['Maxim Compound', 'Mivida Compound', 'Impact by Strike']);
  const [commissionRates, setCommissionRates] = useState({ ptRate: 8, groupRate: 5 });
  const [defaultPayoutRates, setDefaultPayoutRates] = useState<PayoutConfig>({
    coachId: 'default',
    ptFixedRate: 0,
    ptPercentage: 0,
    freeClassRate: 0,
    paidClassPercentage: 0,
    paidClassFixedRate: 0
  });
  const isDefaultInzan = getTenantId().toLowerCase().includes('inzan');
  const [features, setFeatures] = useState<FeatureFlags>({
    leads: true,
    ptPackages: false,
    payments: true,
    attendance: true,
    reports: true,
    quotes: true,
    operations: true,
    mobileApp: false,
    juiceBar: true,
    kitchenInventory: true,
    locker: true,
    inzanSmartLockers: isDefaultInzan,
    guestInvites: true,
    qrCheckin: true,
    pointsSystem: true,
    wallet: true,
    debtors: true,
    unconfirmedMemberships: true,
    frozenMembers: true,
    workoutLibrary: true,
    tasks: true,
    bookings: true,
    requests: true,
    pendingApprovals: true,
    appQrGenerator: true,
    smartPwaInstaller: true,
    coachPortal: true,
    twilioBroadcasts: true,
    redgitsMigration: isDefaultInzan,
    secondaryPackages: isDefaultInzan,
    packageBenefitsEngine: isDefaultInzan,
    clickToCall: true,
    advancedPermissionMatrix: true,
    splitTenderPayments: true,
    webcamPhotoCapture: true,
    turnstileGateControl: false,
    requireNationalIdUpload: false,
    requireNationalIdNumber: false,
    repLocking: isDefaultInzan,
    corporateDiscounts: isDefaultInzan,
    callCenter: true,
    lostAndFound: true,
    complaints: true,
    advancedReports: true,
    surveys: true,
    serviceCategoryTargets: true,
    customMemberProfile: isDefaultInzan,
    classBookingSystem: true,
    nutrition: isDefaultInzan,
    commercialGymWorkspaces: isDefaultInzan,
    salesPipelineStages: isDefaultInzan ? '7-stage' : '5-stage',
    twoPersonApproval: isDefaultInzan,
    shiftHandover: isDefaultInzan,
    fitnessAssessmentQueue: isDefaultInzan,
    liveTelemetry: true,
    guidedTourWizard: isDefaultInzan,
    simpleModeOtherGymTools: isDefaultInzan,
    salesHubSuite: isDefaultInzan,
    blacklistApprovalGate: isDefaultInzan,
    exactMemberSearch: isDefaultInzan,
    simpleModeSwitcher: isDefaultInzan,
    accountingHub: isDefaultInzan,
    debtorsSidebarTab: isDefaultInzan,
    dailyRevenueAudit: isDefaultInzan,
    paymentsTenderBreakdown: isDefaultInzan,
    monthFilterMembers: isDefaultInzan,
    executiveRedFlags: false,
    dailyAttendanceReconciliation: false,
  });

  // Storefront CMS config
  const DEFAULT_STOREFRONT: StorefrontConfig = {
    heroSlides: [
      { id: 'default-1', title: 'Elite Fitness & Training', subtitle: 'Timings available now', badgeText: 'Featured', badgeColor: 'white', imageUrl: '', ctaText: 'Book Now!', enabled: true, order: 0 },
      { id: 'default-2', title: 'Kids & Juniors Programs', subtitle: 'Specialized youth fitness and coaching', badgeText: 'Popular', badgeColor: 'primary', imageUrl: '', ctaText: 'Book Now!', enabled: true, order: 1 },
      { id: 'default-3', title: 'Personal Coaching', subtitle: 'Certified personal trainers', badgeText: 'New', badgeColor: 'red', imageUrl: '', ctaText: 'Book Now!', enabled: true, order: 2 },
    ],
    sections: [
      { id: 'sec-kids', type: 'packages-kids', title: 'Kids Packages', enabled: true, order: 0 },
      { id: 'sec-banner', type: 'banner', title: 'IMPACT', subtitle: 'Our premium sister company', imageUrl: '', enabled: true, order: 1 },
      { id: 'sec-adults', type: 'packages-adults', title: 'Adult Packages', enabled: true, order: 2 },
    ],
    tabs: { book: true, locations: true, schedule: true, announcements: true },
    schedule: [],
    offers: [],
    packageDisplay: {
      showPrices: true,
      showSessionCount: true,
      showExpiryDays: true,
      allowAddToCart: true,
      groupBy: 'category',
      categoryLabels: { kids: 'Kids Packages', adults: 'Adult Packages' },
    },
    ctaText: 'Member / Staff Login',
    ctaTextMember: 'My Portal',
    branchLocations: [
      {
        branchName: 'Maxim Compound',
        displayName: 'Maxim Compound Branch',
        address: 'Maxim Country Club',
        mapUrl: 'https://maps.app.goo.gl/2GL1a9skjnMza8VM8?g_st=ic'
      },
      {
        branchName: 'Mivida Compound',
        displayName: 'Mivida Compound Branch',
        address: 'Lake District',
        mapUrl: 'https://maps.app.goo.gl/hEM2eFL4fF2bqS8F7'
      },
      {
        branchName: 'Impact by Strike',
        displayName: 'Impact by Strike',
        address: 'Maxim Mall',
        mapUrl: 'https://maps.app.goo.gl/4VnA5jAgiZx1RhjQ8'
      }
    ]
  };
  const [bookingWindow, setBookingWindow] = useState<BookingWindowConfig>(DEFAULT_BOOKING_WINDOW_CONFIG);
  const [storefrontConfig, setStorefrontConfig] = useState<StorefrontConfig>(DEFAULT_STOREFRONT);
  const [salesPolicy, setSalesPolicy] = useState<SalesPolicySettings>(DEFAULT_SALES_POLICY_SETTINGS);
  const settingsSigRef = useRef<Record<string, string>>({});

  // Helper to preload image before setting loaded state
  // Apply branding immediately without artificial delay
  const applyBrandingData = useCallback((data: BrandingSettings) => {
    const isStrike = getTenantId() === 'strike';
    const tenantDefault = getInitialBranding();
    const rawName = (data.companyName || '').trim();
    const effectiveName = (!rawName || rawName.toLowerCase().includes('mitrixo')) ? tenantDefault.companyName : rawName;
    const rawLogo = sanitizeLegacyStrikeStorageUrl(data.logoUrl, isStrike);
    const effectiveLogo = (!rawLogo || rawLogo.includes('mitrixogymcrmlogo.png') || rawLogo.includes('mitrixo')) ? tenantDefault.logoUrl : rawLogo;
    const sanitizedSplashUrl = data.splashScreenUrl !== undefined
      ? sanitizeLegacyStrikeStorageUrl(data.splashScreenUrl, isStrike)
      : tenantDefault.splashScreenUrl;
    const sanitizedSplashLogoUrl = data.splashScreenLogoUrl
      ? sanitizeLegacyStrikeStorageUrl(data.splashScreenLogoUrl, isStrike)
      : '';
    const mergedData: BrandingSettings = {
      currencyCode: 'EGP',
      currencySymbol: 'LE',
      ...tenantDefault,
      ...data,
      companyName: effectiveName,
      logoUrl: effectiveLogo,
      splashScreenUrl: sanitizedSplashUrl || tenantDefault.splashScreenUrl,
      splashScreenLogoUrl: sanitizedSplashLogoUrl || tenantDefault.splashScreenLogoUrl,
      splashScreenTagline: data.splashScreenTagline || tenantDefault.splashScreenTagline,
    };

    setBranding(mergedData);
    if (effectiveName) {
      document.title = effectiveName;
    }

    // Synchronize PWA / iOS / Android home-screen meta tags & icons dynamically per tenant
    try {
      const tid = (typeof window !== 'undefined' ? getTenantId() : 'default').toLowerCase();
      const isInzanTenant = tid.includes('inzan') || effectiveName.toLowerCase().includes('inzan');
      const pwaTitle = isInzanTenant ? 'INZAN Athletics' : (effectiveName || 'STRIKE');
      const pwaIconUrl = isInzanTenant ? '/inzan-pwa-icon.png' : (mergedData.logoUrl || '/pwa-icon.png');

      const metaApple = document.querySelector('meta[name="apple-mobile-web-app-title"]');
      if (metaApple) metaApple.setAttribute('content', pwaTitle);
      const metaApp = document.querySelector('meta[name="application-name"]');
      if (metaApp) metaApp.setAttribute('content', pwaTitle);

      document.querySelectorAll('link[rel="apple-touch-icon"]').forEach((el) => {
        (el as HTMLLinkElement).href = pwaIconUrl;
      });
      document.querySelectorAll('link[rel="manifest"]').forEach((el) => {
        (el as HTMLLinkElement).href = isInzanTenant ? '/manifest.webmanifest?tenant=inzanathletics' : '/manifest.webmanifest';
      });
    } catch (_) {}

    // Cache branding in localStorage for instant cold start
    try {
      const tid = (typeof window !== 'undefined' ? getTenantId() : 'default').toLowerCase();
      localStorage.setItem('cached_branding_' + tid, JSON.stringify(mergedData));
    } catch (_) {}

    // Live update splash screen elements if still in DOM (never overwrite INZAN monochrome vector splash with legacy raster URLs)
    try {
      const tidNow = (typeof window !== 'undefined' ? getTenantId() : 'default').toLowerCase();
      const isInzanNow = tidNow.includes('inzan') || (mergedData.companyName || '').toLowerCase().includes('inzan');
      const splashBg = document.querySelector('.mobile-splash-bg') as HTMLElement;
      if (!isInzanNow && splashBg && mergedData.splashScreenUrl) {
        splashBg.style.backgroundImage = `url('${mergedData.splashScreenUrl}')`;
      }
      const splashLogo = document.getElementById('mobile-splash-logo') as HTMLImageElement;
      const inzanSplashSvg = document.getElementById('mobile-splash-inzan-svg') as HTMLElement | null;
      const nextSplashLogo = mergedData.splashScreenLogoUrl || mergedData.logoUrl;
      const isLegacyRaster = typeof nextSplashLogo === 'string' && (nextSplashLogo.includes('inzanlogo') || nextSplashLogo.includes('strikelogo'));
      if (splashLogo && nextSplashLogo && (!isInzanNow || !isLegacyRaster)) {
        splashLogo.src = nextSplashLogo;
        splashLogo.style.display = 'block';
        if (inzanSplashSvg) inzanSplashSvg.style.display = 'none';
      }
      const splashTitle = document.getElementById('mobile-splash-title');
      if (splashTitle && (mergedData.splashScreenTagline || mergedData.companyName)) {
        splashTitle.textContent = mergedData.splashScreenTagline || mergedData.companyName;
      }
    } catch (_) {}

    setIsBrandingLoaded(true);
  }, []);

  useEffect(() => {
    let active = true;
    const safetyTimeout = setTimeout(() => {
      if (active) {
        setIsBrandingLoaded(true);
      }
    }, 1500);

    const UI_SETTINGS_DOC_IDS = [
      'branding',
      'features',
      'storefront',
      'bookingWindow',
      'booking-window',
      'branches',
      'commission',
      'defaultPayoutRates',
      'sales-target',
      'sales_policy_settings',
    ];
    const settingsQuery = query(collection(db, 'settings'), where(documentId(), 'in', UI_SETTINGS_DOC_IDS));
    const hasChanged = (key: string, val: unknown): boolean => {
      try {
        const sig = JSON.stringify(val);
        if (settingsSigRef.current[key] === sig) return false;
        settingsSigRef.current[key] = sig;
        return true;
      } catch {
        return true;
      }
    };

    const unsubscribe = onSnapshot(settingsQuery, (snap) => {
      clearTimeout(safetyTimeout);
      const settings: any = {};
      snap.forEach(d => {
        settings[d.id] = d.data();
      });

      if (settings.branding) {
        if (hasChanged('branding', settings.branding)) {
          applyBrandAccent(settings.branding.brandAccentColor);
          applyBrandingData(settings.branding as BrandingSettings);
        } else {
          setIsBrandingLoaded(true);
        }
      } else {
        setIsBrandingLoaded(true);
      }

      if (settings.features && hasChanged('features', settings.features)) {
        setFeatures(prev => ({ ...prev, ...settings.features }));
      }
      if (settings.storefront && hasChanged('storefront', settings.storefront)) {
        setStorefrontConfig(prev => ({ ...prev, ...settings.storefront }));
        const remoteCacheVer = settings.storefront.forceCacheResetVersion;
        if (remoteCacheVer && typeof window !== 'undefined') {
          try {
            const currentVer = localStorage.getItem('strike_remote_cache_version');
            if (currentVer !== remoteCacheVer) {
              localStorage.setItem('strike_remote_cache_version', remoteCacheVer);
              const cleanupTasks: Promise<unknown>[] = [];
              if ('serviceWorker' in navigator) {
                cleanupTasks.push(
                  navigator.serviceWorker.getRegistrations().then(regs =>
                    Promise.all(regs.map(r => r.unregister()))
                  ).catch(() => {})
                );
              }
              if ('caches' in window) {
                cleanupTasks.push(
                  caches.keys().then(keys =>
                    Promise.all(keys.map(k => caches.delete(k)))
                  ).catch(() => {})
                );
              }
              Promise.all(cleanupTasks).finally(() => {
                if (!window.location.search.includes(`rc=${encodeURIComponent(remoteCacheVer)}`)) {
                  const url = new URL(window.location.href);
                  url.searchParams.set('rc', remoteCacheVer);
                  window.location.replace(url.toString());
                }
              });
            }
          } catch (_) {}
        }
      }
      if (settings.bookingWindow && hasChanged('bookingWindow', settings.bookingWindow)) {
        setBookingWindow(prev => ({ ...prev, ...settings.bookingWindow }));
      } else if (settings['booking-window'] && hasChanged('booking-window', settings['booking-window'])) {
        setBookingWindow(prev => ({ ...prev, ...settings['booking-window'] }));
      }
      if (settings.branches?.branches && Array.isArray(settings.branches.branches) && hasChanged('branches', settings.branches.branches)) {
        setBranches(settings.branches.branches);
      }
      
      if (isAuthenticated && role !== 'client' && role !== 'coach') {
        if (settings.commission && hasChanged('commission', settings.commission)) setCommissionRates(settings.commission);
        if (settings.defaultPayoutRates && hasChanged('defaultPayoutRates', settings.defaultPayoutRates)) setDefaultPayoutRates(prev => ({ ...prev, ...settings.defaultPayoutRates }));
        if (settings['sales-target'] && hasChanged('sales-target', settings['sales-target'])) {
          setSalesTarget(prev => ({ ...prev, ...settings['sales-target'] }));
        }
        if (settings.sales_policy_settings && hasChanged('sales_policy_settings', settings.sales_policy_settings)) {
          setSalesPolicy(normalizeSalesPolicy(settings.sales_policy_settings));
        }
      }
    }, (err) => {
      if (err?.code !== 'permission-denied') {
        console.error('Could not load settings:', err);
      }
      setIsBrandingLoaded(true);
      clearTimeout(safetyTimeout);
    });

    return () => {
      active = false;
      clearTimeout(safetyTimeout);
      unsubscribe();
    };
  }, [isAuthenticated, role, applyBrandingData]);

  const updateSetting = async (id: string, updates: any) => {
    await setDoc(doc(db, 'settings', id), updates, { merge: true });
  };

  const updateBranding = useCallback(async (updates: Partial<BrandingSettings>) => {
    await updateSetting('branding', updates);
    setBranding(prev => {
      const updated = { ...prev, ...updates };
      try {
        const tid = (typeof window !== 'undefined' ? getTenantId() : 'default').toLowerCase();
        localStorage.setItem('cached_branding_' + tid, JSON.stringify(updated));
      } catch (_) {}
      return updated;
    });
    if (updates.brandAccentColor !== undefined) {
      applyBrandAccent(updates.brandAccentColor);
    }
    await addAuditLog('UPDATE', 'TARGET', 'branding', `Updated branding settings`);
  }, []);

  const updateSalesTarget = useCallback(async (target: number, ptTarget?: number, classesTarget?: number, membershipsTarget?: number) => {
    try {
      const dataToSave = { 
        targetAmount: target,
        ...(ptTarget !== undefined && { ptTarget }),
        ...(classesTarget !== undefined && { classesTarget }),
        ...(membershipsTarget !== undefined && { membershipsTarget })
      };
      await updateSetting('sales-target', dataToSave);
      setSalesTarget(prev => ({ ...prev, ...dataToSave }));
      await addAuditLog('UPDATE', 'SYSTEM', 'sales-target', `Updated global sales target to ${target} LE`);
    } catch (error) {
      console.error('Failed to update sales target', error);
      throw error;
    }
  }, []);

  const updateBranches = useCallback(async (newBranches: Branch[]) => {
    await updateSetting('branches', { branches: newBranches });
    setBranches(newBranches);
    await addAuditLog('UPDATE', 'SYSTEM', 'branches', `Updated system branches`);
  }, []);

  const updateCommissionRates = useCallback(async (rates: { ptRate: number; groupRate: number }) => {
    await updateSetting('commission', rates);
    setCommissionRates(rates);
    await addAuditLog('UPDATE', 'TARGET', 'commission', `Updated commission rates: PT ${rates.ptRate}%, Group ${rates.groupRate}%`);
  }, []);

  const updateDefaultPayoutRates = useCallback(async (rates: Partial<PayoutConfig>) => {
    await updateSetting('defaultPayoutRates', rates);
    setDefaultPayoutRates(prev => ({ ...prev, ...rates }));
    await addAuditLog('UPDATE', 'SYSTEM', 'payout-rates', `Updated default payout rates`);
  }, []);

  const updateFeatures = useCallback(async (updates: Partial<FeatureFlags>) => {
    await updateSetting('features', updates);
    setFeatures(prev => ({ ...prev, ...updates }));
    await addAuditLog('UPDATE', 'SYSTEM', 'features', `Updated system feature flags`);
  }, []);

  const updateStorefrontConfig = useCallback(async (updates: Partial<StorefrontConfig>) => {
    await updateSetting('storefront', updates);
    setStorefrontConfig(prev => ({ ...prev, ...updates }));
    await addAuditLog('UPDATE', 'SYSTEM', 'storefront', `Updated storefront configuration`);
  }, []);

  // Auto-initialize or disable Meta Pixel whenever tenant storefront marketing config updates
  useEffect(() => {
    const mkt = storefrontConfig?.marketing;
    if (mkt?.metaPixelEnabled && isValidMetaPixelId(mkt.metaPixelId)) {
      initMetaPixel(String(mkt.metaPixelId).trim(), {
        testEventCode: mkt.metaTestEventCode,
      });
    } else {
      disableMetaPixel();
    }
  }, [
    storefrontConfig?.marketing?.metaPixelEnabled,
    storefrontConfig?.marketing?.metaPixelId,
    storefrontConfig?.marketing?.metaTestEventCode,
  ]);

  const updateBookingWindow = useCallback(async (updates: Partial<BookingWindowConfig>) => {
    await updateSetting('bookingWindow', updates);
    setBookingWindow(prev => ({ ...prev, ...updates }));
    await addAuditLog('UPDATE', 'SYSTEM', 'bookingWindow', `Updated booking cutoff window to ${updates.defaultCutoffMinutes ?? 60}m`);
  }, []);

  const updateSalesPolicy = useCallback(async (updates: Partial<SalesPolicySettings>) => {
    const merged = normalizeSalesPolicy({ ...salesPolicy, ...updates });
    await updateSetting('sales_policy_settings', merged);
    setSalesPolicy(merged);
    await addAuditLog('UPDATE', 'SYSTEM', 'sales_policy_settings', 'Updated INZAN sales policy settings');
  }, [salesPolicy]);

  const value = useMemo(() => ({
    branding,
    updateBranding,
    salesTarget,
    setSalesTarget,
    updateSalesTarget,
    branches,
    updateBranches,
    commissionRates,
    updateCommissionRates,
    defaultPayoutRates,
    updateDefaultPayoutRates,
    features,
    updateFeatures,
    storefrontConfig,
    updateStorefrontConfig,
    bookingWindow,
    updateBookingWindow,
    salesPolicy,
    updateSalesPolicy,
  }), [branding, salesTarget, branches, commissionRates, defaultPayoutRates, features, storefrontConfig, bookingWindow, salesPolicy, updateBranding, updateSalesTarget, updateBranches, updateCommissionRates, updateDefaultPayoutRates, updateFeatures, updateStorefrontConfig, updateBookingWindow, updateSalesPolicy]);

  const [isExiting, setIsExiting] = useState(false);
  const [isDone, setIsDone] = useState(false);

  useEffect(() => {
    if (!isBrandingLoaded) return () => {};

    let exitTimer: any;
    const delayTimer = window.setTimeout(() => {
      setIsExiting(true);
      exitTimer = window.setTimeout(() => {
        setIsDone(true);
      }, 300);
    }, 400);

    return () => {
      window.clearTimeout(delayTimer);
      if (exitTimer) window.clearTimeout(exitTimer);
    };
  }, [isBrandingLoaded]);

  if (!isDone) {
    if (!isBrandingLoaded) {
      return (
        <div className="min-h-screen bg-[#070709] flex flex-col items-center justify-center relative overflow-hidden font-sans" />
      );
    }

    const rawName = (branding?.companyName || '').trim();
    const isStrike = !rawName || rawName.toLowerCase().includes('strike') || getTenantId().toLowerCase().includes('strike') || getTenantId() === 'default';
    const companyName = (!rawName || rawName.toLowerCase().includes('mitrixo')) ? (isStrike ? 'STRIKE' : 'CRM') : rawName;
    const logoUrl = (branding?.logoUrl && !branding.logoUrl.includes('mitrixogymcrmlogo.png') && !branding.logoUrl.includes('mitrixo'))
      ? branding.logoUrl
      : (isStrike ? '/strikelogo.png' : '/inzanlogo.png');

    return (
      <div className={`min-h-screen bg-[#070709] flex flex-col items-center justify-center relative overflow-hidden font-sans ${isExiting ? 'preloader-exit' : ''}`}>
        {/* Radial light source glow */}
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_center,var(--brand-accent-muted)_0%,transparent_60%)] pointer-events-none animate-[pulse_4s_infinite_ease-in-out]" />
        
        <div className="relative flex flex-col items-center z-10 scale-95 animate-[fadeIn_0.8s_ease-out_forwards]">
          <div className="relative flex items-center justify-center mb-6">
            {logoUrl ? (
              <div className="relative w-72 h-28 flex items-center justify-center">
                {/* Layer 1: Silhouette (faint outline) */}
                <img 
                  src={logoUrl} 
                  alt="Logo Silhouette" 
                  className="absolute inset-0 w-full h-full object-contain opacity-10 filter brightness-0 invert" 
                />

                {/* Layer 2: Animated mask container (glow & shine) */}
                <div 
                  className="absolute inset-0 w-full h-full filter drop-shadow-[0_0_15px_rgba(255,255,255,0.7)]"
                  style={{
                    maskImage: `url(${logoUrl})`,
                    WebkitMaskImage: `url(${logoUrl})`,
                    maskSize: 'contain',
                    WebkitMaskSize: 'contain',
                    maskRepeat: 'no-repeat',
                    WebkitMaskRepeat: 'no-repeat',
                    maskPosition: 'center',
                    WebkitMaskPosition: 'center',
                  }}
                >
                  {/* White reveal sweep */}
                  <div 
                    className="absolute inset-0 bg-white"
                    style={{
                      maskImage: 'linear-gradient(to right, white 40%, transparent 60%)',
                      WebkitMaskImage: 'linear-gradient(to right, white 40%, transparent 60%)',
                      maskSize: '200% 100%',
                      WebkitMaskSize: '200% 100%',
                      animation: 'revealLogo 3s cubic-bezier(0.4, 0, 0.2, 1) forwards'
                    }}
                  />

                  {/* Sweeping shine */}
                  <div 
                    className="absolute inset-0 bg-gradient-to-r from-transparent via-white/90 to-transparent"
                    style={{
                      backgroundSize: '200% 100%',
                      animation: 'sweepShine 2.5s cubic-bezier(0.4, 0, 0.2, 1) infinite'
                    }}
                  />
                </div>

                {/* Layer 3: Full color logo resolving on top */}
                <img 
                  src={logoUrl} 
                  alt={companyName} 
                  className="absolute inset-0 w-full h-full object-contain opacity-0" 
                  style={{
                    animation: 'resolveColor 3s cubic-bezier(0.4, 0, 0.2, 1) 0.5s forwards'
                  }}
                />
              </div>
            ) : (
              <div className="relative text-center flex flex-col items-center mb-6">
                {/* Layer 1: Silhouette / background text */}
                <h1 className="text-5xl font-black tracking-[0.25em] text-white/10 uppercase font-sans">
                  {companyName}
                </h1>

                {/* Layer 2: White reveal sweep text */}
                <h1 
                  className="absolute inset-0 text-5xl font-black tracking-[0.25em] text-white uppercase font-sans select-none pointer-events-none filter drop-shadow-[0_0_15px_rgba(255,255,255,0.8)]"
                  style={{
                    maskImage: 'linear-gradient(to right, white 40%, transparent 60%)',
                    WebkitMaskImage: 'linear-gradient(to right, white 40%, transparent 60%)',
                    maskSize: '200% 100%',
                    WebkitMaskSize: '200% 100%',
                    animation: 'revealLogo 3s cubic-bezier(0.4, 0, 0.2, 1) forwards'
                  }}
                >
                  {companyName}
                </h1>

                {/* Layer 3: Sweeping shine on text */}
                <h1 
                  className="absolute inset-0 text-5xl font-black tracking-[0.25em] text-transparent uppercase font-sans select-none pointer-events-none"
                  style={{
                    backgroundImage: 'linear-gradient(to right, transparent 30%, white 50%, transparent 70%)',
                    backgroundSize: '200% 100%',
                    WebkitBackgroundClip: 'text',
                    backgroundClip: 'text',
                    animation: 'sweepShine 2.5s cubic-bezier(0.4, 0, 0.2, 1) infinite'
                  }}
                >
                  {companyName}
                </h1>
                

              </div>
            )}
          </div>
          
          {/* Glowing loader bar */}
          <div className="h-1 w-28 bg-zinc-900 mt-10 rounded-full overflow-hidden border border-white/5 relative">
            <div className="h-full bg-gradient-to-r from-rose-500 to-rose-600 rounded-full animate-[slide_1.5s_infinite_ease-in-out] shadow-[0_0_10px_var(--brand-accent)]" />
          </div>
          <p className="text-[10px] tracking-[0.3em] text-zinc-500 uppercase mt-4 font-semibold animate-pulse">Initializing CRM Portal...</p>
        </div>

        <style>{`
          @keyframes slide {
            0% { transform: translateX(-100%); }
            50% { transform: translateX(100%); }
            100% { transform: translateX(-100%); }
          }
          @keyframes fadeIn {
            0% { opacity: 0; transform: scale(0.95); filter: blur(5px); }
            100% { opacity: 1; transform: scale(1); filter: blur(0); }
          }
          @keyframes revealLogo {
            0% {
              mask-position: 100% 0;
              -webkit-mask-position: 100% 0;
            }
            60% {
              mask-position: 0% 0;
              -webkit-mask-position: 0% 0;
            }
            100% {
              mask-position: 0% 0;
              -webkit-mask-position: 0% 0;
            }
          }
          @keyframes sweepShine {
            0% {
              background-position: 200% 0;
            }
            70% {
              background-position: -200% 0;
            }
            100% {
              background-position: -200% 0;
            }
          }
          @keyframes resolveColor {
            0% {
              opacity: 0;
              filter: drop-shadow(0 0 0px rgba(255,255,255,0));
            }
            40% {
              opacity: 0;
              filter: drop-shadow(0 0 0px rgba(255,255,255,0));
            }
            80% {
              opacity: 1;
              filter: drop-shadow(0 0 15px rgba(255,255,255,0.4));
            }
            100% {
              opacity: 1;
              filter: drop-shadow(0 0 10px rgba(255,255,255,0.2));
            }
          }
          @keyframes fadeOutUp {
            0% { opacity: 1; transform: scale(1); filter: blur(0); }
            100% { opacity: 0; transform: scale(1.05); filter: blur(8px); }
          }
          .preloader-exit {
            animation: fadeOutUp 0.6s cubic-bezier(0.16, 1, 0.3, 1) forwards;
            pointer-events: none;
          }
        `}</style>
      </div>
    );
  }

  return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>;
};

export const useSettings = () => {
  const context = useContext(SettingsContext);
  if (!context) throw new Error('useSettings must be used within a SettingsProvider');
  return context;
};
