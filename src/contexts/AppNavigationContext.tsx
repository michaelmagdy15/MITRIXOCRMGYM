import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useHeaderSearchActions } from './HeaderSearchContext';
import {
  createInitialNavHistory,
  NavHistoryEntry,
  NavHistoryState,
  pushNavHistory,
  stepNavHistory,
} from '../utils/navHistoryStack';

export type SalesHubSection =
  | 'queue'
  | 'kanban'
  | 'members'
  | 'tasks'
  | 'agenda'
  | 'calls'
  | 'rates'
  | 'quotes'
  | 'corporate'
  | 'scripts'
  | 'arena'
  | 'analytics'
  | 'templates'
  | 'cockpit'
  | 'blacklist';

export const VALID_SALES_HUB_SECTIONS: ReadonlySet<SalesHubSection> = new Set<SalesHubSection>([
  'queue',
  'kanban',
  'members',
  'tasks',
  'agenda',
  'calls',
  'rates',
  'quotes',
  'corporate',
  'scripts',
  'arena',
  'analytics',
  'templates',
  'cockpit',
  'blacklist',
]);

export function parseSalesHubSection(raw: string | null | undefined): SalesHubSection {
  const clean = String(raw || '').trim() as SalesHubSection;
  return VALID_SALES_HUB_SECTIONS.has(clean) ? clean : 'queue';
}

export interface AppNavigationContextValue {
  activeTab: string;
  setActiveTab: (tab: string) => void;
  salesHubSection: SalesHubSection;
  setSalesHubSection: (section: SalesHubSection) => void;
  openSalesHubSection: (section: SalesHubSection) => void;
  activeClientId: string | null;
  setActiveClientId: (id: string | null) => void;
  prefilledLeadData: { name?: string; phone?: string } | null;
  setPrefilledLeadData: (data: { name?: string; phone?: string } | null) => void;
  canGoBack: boolean;
  canGoForward: boolean;
  previousNavEntry: NavHistoryEntry | null;
  nextNavEntry: NavHistoryEntry | null;
  goBack: () => void;
  goForward: () => void;
  registerScrollContainer: (el: HTMLElement | null) => void;
}

export interface AppNavigationActionsValue {
  setActiveTab: (tab: string) => void;
  setSalesHubSection: (section: SalesHubSection) => void;
  openSalesHubSection: (section: SalesHubSection) => void;
  setActiveClientId: (id: string | null) => void;
  setPrefilledLeadData: (data: { name?: string; phone?: string } | null) => void;
  goBack: () => void;
  goForward: () => void;
  registerScrollContainer: (el: HTMLElement | null) => void;
}

export interface AppSelectionContextValue {
  activeClientId: string | null;
  prefilledLeadData: { name?: string; phone?: string } | null;
}

const AppNavigationContext = createContext<AppNavigationContextValue | undefined>(undefined);
const AppNavigationActionsContext = createContext<AppNavigationActionsValue | undefined>(undefined);
const AppSelectionContext = createContext<AppSelectionContextValue | undefined>(undefined);

export const AppNavigationProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { clearHeaderSearch } = useHeaderSearchActions();

  const [activeTab, setActiveTabState] = useState<string>(() => {
    if (typeof window === 'undefined') return 'dashboard';
    const params = new URLSearchParams(window.location.search);
    const urlTab = params.get('tab');
    if (urlTab === 'advanced-reports') return 'reports';
    return urlTab || 'dashboard';
  });

  const [activeClientId, setActiveClientIdState] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    const params = new URLSearchParams(window.location.search);
    return params.get('member') || null;
  });

  const [prefilledLeadData, setPrefilledLeadData] = useState<{ name?: string; phone?: string } | null>(null);
  const [salesHubSection, setSalesHubSection] = useState<SalesHubSection>(() => {
    if (typeof window === 'undefined') return 'queue';
    const params = new URLSearchParams(window.location.search);
    return parseSalesHubSection(params.get('salesSection'));
  });
  const [navHistory, setNavHistory] = useState<NavHistoryState>(() =>
    createInitialNavHistory(activeTab, activeClientId)
  );
  const navHistoryRef = useRef<NavHistoryState>(navHistory);
  navHistoryRef.current = navHistory;

  const isPopStateNavRef = useRef(false);
  const isStepNavRef = useRef(false);
  const scrollContainerRef = useRef<HTMLElement | null>(null);

  const registerScrollContainer = useCallback((el: HTMLElement | null) => {
    scrollContainerRef.current = el;
  }, []);

  const restoreScrollPosition = useCallback((scrollTop: number) => {
    const targetScroll = Math.max(0, Math.round(scrollTop || 0));
    const apply = () => {
      if (scrollContainerRef.current) {
        scrollContainerRef.current.scrollTop = targetScroll;
      }
    };
    if (typeof window !== 'undefined') {
      window.requestAnimationFrame(() => {
        apply();
        window.setTimeout(apply, 60);
      });
    } else {
      apply();
    }
  }, []);

  const setActiveTab = useCallback(
    (nextTab: string) => {
      const normalized = nextTab === 'advanced-reports' ? 'reports' : nextTab;
      setActiveTabState(normalized);
      if (normalized !== 'clients') {
        setActiveClientIdState((prev) => (prev !== null ? null : prev));
        clearHeaderSearch();
      }
    },
    [clearHeaderSearch]
  );

  const setActiveClientId = useCallback((nextId: string | null) => {
    setActiveClientIdState(nextId);
  }, []);

  const openSalesHubSection = useCallback(
    (section: SalesHubSection) => {
      setSalesHubSection(section);
      setActiveTab('leads');
    },
    [setActiveTab]
  );

  const goBack = useCallback(() => {
    const currentScroll = scrollContainerRef.current?.scrollTop || 0;
    const { nextState, target } = stepNavHistory(navHistoryRef.current, -1, currentScroll);
    if (!target) return;
    navHistoryRef.current = nextState;
    setNavHistory(nextState);
    isStepNavRef.current = true;
    clearHeaderSearch();
    setActiveTabState(target.activeTab);
    setActiveClientIdState(target.activeClientId ?? null);
    restoreScrollPosition(target.scrollTop);
  }, [clearHeaderSearch, restoreScrollPosition]);

  const goForward = useCallback(() => {
    const currentScroll = scrollContainerRef.current?.scrollTop || 0;
    const { nextState, target } = stepNavHistory(navHistoryRef.current, 1, currentScroll);
    if (!target) return;
    navHistoryRef.current = nextState;
    setNavHistory(nextState);
    isStepNavRef.current = true;
    clearHeaderSearch();
    setActiveTabState(target.activeTab);
    setActiveClientIdState(target.activeClientId ?? null);
    restoreScrollPosition(target.scrollTop);
  }, [clearHeaderSearch, restoreScrollPosition]);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const currentScroll = scrollContainerRef.current?.scrollTop || 0;

    if (isStepNavRef.current) {
      isStepNavRef.current = false;
      const params = new URLSearchParams(window.location.search);
      params.set('tab', activeTab);
      if (activeClientId) {
        params.set('member', activeClientId);
      } else {
        params.delete('member');
        params.delete('section');
      }
      if (activeTab === 'leads') {
        params.set('salesSection', salesHubSection);
      } else {
        params.delete('salesSection');
      }
      if (activeTab !== 'dashboard') {
        params.delete('kpi');
      }
      const nextSearch = `?${params.toString()}`;
      window.history.replaceState(
        { activeTab, activeClientId, salesHubSection: activeTab === 'leads' ? salesHubSection : null, kpi: params.get('kpi'), section: params.get('section') },
        '',
        `${window.location.pathname}${nextSearch}`
      );
      return;
    }

    setNavHistory((prev) => {
      const next = pushNavHistory(prev, { activeTab, activeClientId }, currentScroll);
      navHistoryRef.current = next;
      return next;
    });

    if (isPopStateNavRef.current) {
      isPopStateNavRef.current = false;
      return;
    }

    const params = new URLSearchParams(window.location.search);
    const curTab = params.get('tab') || 'dashboard';
    const curMember = params.get('member') || null;
    const curSalesSection = params.get('salesSection') || null;
    const desiredSalesSection = activeTab === 'leads' ? salesHubSection : null;
    if (curTab === activeTab && curMember === activeClientId && curSalesSection === desiredSalesSection) return;

    params.set('tab', activeTab);
    if (activeClientId) {
      params.set('member', activeClientId);
    } else {
      params.delete('member');
      params.delete('section');
    }
    if (desiredSalesSection) {
      params.set('salesSection', desiredSalesSection);
    } else {
      params.delete('salesSection');
    }
    if (activeTab !== 'dashboard') {
      params.delete('kpi');
    }
    const nextSearch = `?${params.toString()}`;
    window.history.pushState(
      { activeTab, activeClientId, salesHubSection: desiredSalesSection, kpi: params.get('kpi'), section: params.get('section') },
      '',
      `${window.location.pathname}${nextSearch}`
    );
  }, [activeTab, activeClientId, salesHubSection]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handlePopState = (e: PopStateEvent) => {
      isPopStateNavRef.current = true;
      const params = new URLSearchParams(window.location.search);
      const nextTabRaw = e.state?.activeTab || params.get('tab') || 'dashboard';
      const nextTab = nextTabRaw === 'advanced-reports' ? 'reports' : nextTabRaw;
      const nextMember =
        e.state?.activeClientId !== undefined ? e.state.activeClientId : params.get('member') || null;
      const nextSalesSection = parseSalesHubSection(e.state?.salesHubSection ?? params.get('salesSection'));

      const cur = navHistoryRef.current;
      const prevEntry = cur.index > 0 ? cur.entries[cur.index - 1] : null;
      const fwdEntry = cur.index < cur.entries.length - 1 ? cur.entries[cur.index + 1] : null;
      if (prevEntry && prevEntry.activeTab === nextTab && prevEntry.activeClientId === nextMember) {
        const stepped = stepNavHistory(cur, -1, scrollContainerRef.current?.scrollTop || 0);
        navHistoryRef.current = stepped.nextState;
        setNavHistory(stepped.nextState);
        isStepNavRef.current = true;
        if (stepped.target) restoreScrollPosition(stepped.target.scrollTop);
      } else if (fwdEntry && fwdEntry.activeTab === nextTab && fwdEntry.activeClientId === nextMember) {
        const stepped = stepNavHistory(cur, 1, scrollContainerRef.current?.scrollTop || 0);
        navHistoryRef.current = stepped.nextState;
        setNavHistory(stepped.nextState);
        isStepNavRef.current = true;
        if (stepped.target) restoreScrollPosition(stepped.target.scrollTop);
      }

      setActiveTabState(nextTab);
      setActiveClientIdState(nextMember);
      if (nextTab === 'leads') {
        setSalesHubSection(nextSalesSection);
      }
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [restoreScrollPosition]);

  // Keyboard shortcuts: Alt + Left (Back) and Alt + Right (Forward)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const activeEl = document.activeElement as HTMLElement | null;
      const tag = String(activeEl?.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || activeEl?.isContentEditable) {
        return;
      }
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        goBack();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        goForward();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [goBack, goForward]);

  const canGoBack = navHistory.index > 0;
  const canGoForward = navHistory.index < navHistory.entries.length - 1;
  const previousNavEntry = canGoBack ? navHistory.entries[navHistory.index - 1] || null : null;
  const nextNavEntry = canGoForward ? navHistory.entries[navHistory.index + 1] || null : null;

  const actionsValue = useMemo<AppNavigationActionsValue>(
    () => ({
      setActiveTab,
      setSalesHubSection,
      openSalesHubSection,
      setActiveClientId,
      setPrefilledLeadData,
      goBack,
      goForward,
      registerScrollContainer,
    }),
    [setActiveTab, openSalesHubSection, setActiveClientId, goBack, goForward, registerScrollContainer]
  );

  const value = useMemo<AppNavigationContextValue>(
    () => ({
      activeTab,
      setActiveTab,
      salesHubSection,
      setSalesHubSection,
      openSalesHubSection,
      activeClientId,
      setActiveClientId,
      prefilledLeadData,
      setPrefilledLeadData,
      canGoBack,
      canGoForward,
      previousNavEntry,
      nextNavEntry,
      goBack,
      goForward,
      registerScrollContainer,
    }),
    [
      activeTab,
      setActiveTab,
      salesHubSection,
      openSalesHubSection,
      activeClientId,
      setActiveClientId,
      prefilledLeadData,
      canGoBack,
      canGoForward,
      previousNavEntry,
      nextNavEntry,
      goBack,
      goForward,
      registerScrollContainer,
    ]
  );

  const selectionValue = useMemo<AppSelectionContextValue>(
    () => ({
      activeClientId,
      prefilledLeadData,
    }),
    [activeClientId, prefilledLeadData]
  );

  return (
    <AppNavigationActionsContext.Provider value={actionsValue}>
      <AppSelectionContext.Provider value={selectionValue}>
        <AppNavigationContext.Provider value={value}>{children}</AppNavigationContext.Provider>
      </AppSelectionContext.Provider>
    </AppNavigationActionsContext.Provider>
  );
};

export const useAppSelection = (): AppSelectionContextValue => {
  const ctx = useContext(AppSelectionContext);
  if (!ctx) {
    throw new Error('useAppSelection must be used within an AppNavigationProvider');
  }
  return ctx;
};

export const useAppNavigation = (): AppNavigationContextValue => {
  const ctx = useContext(AppNavigationContext);
  if (!ctx) {
    throw new Error('useAppNavigation must be used within an AppNavigationProvider');
  }
  return ctx;
};

export const useAppNavigationActions = (): AppNavigationActionsValue => {
  const ctx = useContext(AppNavigationActionsContext);
  if (!ctx) {
    throw new Error('useAppNavigationActions must be used within an AppNavigationProvider');
  }
  return ctx;
};
