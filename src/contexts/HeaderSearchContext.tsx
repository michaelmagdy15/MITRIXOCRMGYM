import React, { createContext, useCallback, useContext, useMemo, useState } from 'react';
import type { HeaderSearchScope } from '../utils/memberSearch';

interface HeaderSearchStateValue {
  searchQuery: string;
  setSearchQuery: (query: string) => void;
  searchScope: HeaderSearchScope;
  setSearchScope: (scope: HeaderSearchScope) => void;
  headerSearchResetNonce: number;
  clearHeaderSearch: () => void;
}

export interface HeaderSearchActionsValue {
  setSearchQuery: (query: string) => void;
  setSearchScope: (scope: HeaderSearchScope) => void;
  clearHeaderSearch: () => void;
}

const HeaderSearchContext = createContext<HeaderSearchStateValue | undefined>(undefined);
const HeaderSearchActionsContext = createContext<HeaderSearchActionsValue | undefined>(undefined);

export const HeaderSearchProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [searchQuery, setSearchQueryState] = useState('');
  const [searchScope, setSearchScopeState] = useState<HeaderSearchScope>('default');
  const [headerSearchResetNonce, setHeaderSearchResetNonce] = useState(0);
  const queryRef = React.useRef('');
  const scopeRef = React.useRef<HeaderSearchScope>('default');

  const setSearchQuery = useCallback((next: string) => {
    queryRef.current = next;
    setSearchQueryState(next);
  }, []);

  const setSearchScope = useCallback((next: HeaderSearchScope) => {
    scopeRef.current = next;
    setSearchScopeState(next);
  }, []);

  const clearHeaderSearch = useCallback(() => {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event('crm:header-search-reset'));
    }
    if (queryRef.current === '' && scopeRef.current === 'default') {
      return;
    }
    queryRef.current = '';
    scopeRef.current = 'default';
    setSearchQueryState('');
    setSearchScopeState('default');
    setHeaderSearchResetNonce((n) => n + 1);
  }, []);

  const actionsValue = useMemo<HeaderSearchActionsValue>(
    () => ({
      setSearchQuery,
      setSearchScope,
      clearHeaderSearch,
    }),
    [clearHeaderSearch]
  );

  const stateValue = useMemo<HeaderSearchStateValue>(
    () => ({
      searchQuery,
      setSearchQuery,
      searchScope,
      setSearchScope,
      headerSearchResetNonce,
      clearHeaderSearch,
    }),
    [searchQuery, searchScope, headerSearchResetNonce, clearHeaderSearch]
  );

  return (
    <HeaderSearchActionsContext.Provider value={actionsValue}>
      <HeaderSearchContext.Provider value={stateValue}>{children}</HeaderSearchContext.Provider>
    </HeaderSearchActionsContext.Provider>
  );
};

export const useHeaderSearch = () => {
  const ctx = useContext(HeaderSearchContext);
  if (!ctx) {
    throw new Error('useHeaderSearch must be used within a HeaderSearchProvider');
  }
  return ctx;
};

export const useHeaderSearchActions = (): HeaderSearchActionsValue => {
  const ctx = useContext(HeaderSearchActionsContext);
  if (!ctx) {
    throw new Error('useHeaderSearchActions must be used within a HeaderSearchProvider');
  }
  return ctx;
};
