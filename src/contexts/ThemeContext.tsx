import React, { createContext, useContext, useEffect, useState } from 'react';

import { activeConfig, getTenantId } from '../firebase';

const tenantId = (activeConfig as { tenantId?: string }).tenantId || getTenantId();
const themeLocked = false;

type Theme = 'light' | 'dark';

interface ThemeContextType {
  theme: Theme;
  themeLocked: boolean;
  toggleTheme: () => void;
  setTheme: (theme: Theme) => void;
}

const ThemeContext = createContext<ThemeContextType | undefined>(undefined);

const STORAGE_KEY = 'crm_theme';

function getInitialTheme(): Theme {
  // Check localStorage first
  const stored = typeof window !== 'undefined' ? (localStorage.getItem(STORAGE_KEY) as Theme | null) : null;
  if (stored === 'dark' || stored === 'light') {
    return stored;
  }

  // Default to dark for Inzan Athletics, light for Strike & standard tenants
  const tid = (tenantId || '').toLowerCase();
  if (tid.includes('inzan')) {
    return 'dark';
  }
  return 'light';
}

function applyTheme(theme: Theme) {
  const tid = (tenantId || '').toLowerCase();
  const isInzan = tid.includes('inzan');
  const bgColor = theme === 'dark' ? (isInzan ? '#000000' : '#131315') : '#f8f9fa';
  document.documentElement.dataset.tenantTheme = isInzan ? 'inzanathletics' : 'strike';
  document.documentElement.classList.toggle('dark', theme === 'dark');
  document.documentElement.style.colorScheme = theme;
  document.documentElement.style.backgroundColor = bgColor;
  if (document.body) {
    document.body.style.backgroundColor = bgColor;
  }
  if (typeof document !== 'undefined') {
    let themeMeta = document.querySelector('meta[name="theme-color"]');
    if (!themeMeta) {
      themeMeta = document.createElement('meta');
      themeMeta.setAttribute('name', 'theme-color');
      document.head.appendChild(themeMeta);
    }
    themeMeta.setAttribute('content', bgColor);
  }
  if (typeof window !== 'undefined') {
    localStorage.setItem(STORAGE_KEY, theme);
    try {
      (window as any).ReactNativeWebView?.postMessage(
        JSON.stringify({ type: 'THEME_CHANGE', payload: { theme, backgroundColor: bgColor } })
      );
    } catch {}
  }
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setThemeState] = useState<Theme>(() => getInitialTheme());

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  const toggleTheme = () => {
    setThemeState(prev => prev === 'light' ? 'dark' : 'light');
  };

  const setTheme = (newTheme: Theme) => {
    setThemeState(newTheme);
  };

  return (
    <ThemeContext.Provider value={{ theme, toggleTheme, setTheme, themeLocked }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  const context = useContext(ThemeContext);
  if (context === undefined) {
    throw new Error('useTheme must be used within a ThemeProvider');
  }
  return context;
}
