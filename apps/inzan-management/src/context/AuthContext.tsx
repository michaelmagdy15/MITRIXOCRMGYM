import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { toast } from 'sonner';
import type { AppSettings, StaffMember } from '@shared/types';
import {
  api,
  type AuthModeResponse,
  getStoredDevEmail,
  setStoredDevEmail,
} from '../lib/api';
import {
  signInWithInzanEmail,
  signOutInzan,
  subscribeAuthUser,
} from '../lib/firebase';

export type NavSection =
  | 'dashboard'
  | 'workspaces'
  | 'ops_desk'
  | 'tasks'
  | 'approvals'
  | 'coordination'
  | 'docs'
  | 'loyalty'
  | 'milestones'
  | 'meetings'
  | 'settings';

interface AuthContextValue {
  loading: boolean;
  user: StaffMember | null;
  staff: StaffMember[];
  settings: AppSettings | null;
  authMode: AuthModeResponse | null;
  unreadNotifications: number;
  pendingMyApprovals: number;
  darkMode: boolean;
  toggleDarkMode: () => void;
  refreshSession: () => Promise<void>;
  refreshStaffAndSettings: () => Promise<void>;
  signInEmail: (email: string, password: string) => Promise<void>;
  signInDevPersona: (email: string) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const THEME_KEY = 'inzan_ops_theme';

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [loading, setLoading] = useState(true);
  const [user, setUser] = useState<StaffMember | null>(null);
  const [staff, setStaff] = useState<StaffMember[]>([]);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [authMode, setAuthMode] = useState<AuthModeResponse | null>(null);
  const [unreadNotifications, setUnreadNotifications] = useState(0);
  const [pendingMyApprovals, setPendingMyApprovals] = useState(0);
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(THEME_KEY);
      if (saved) return saved === 'dark';
    } catch {
      // default dark executive look
    }
    return true;
  });

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) root.classList.add('dark');
    else root.classList.remove('dark');
    try {
      localStorage.setItem(THEME_KEY, darkMode ? 'dark' : 'light');
    } catch {
      // ignore
    }
  }, [darkMode]);

  const toggleDarkMode = useCallback(() => {
    setDarkMode((prev) => !prev);
  }, []);

  const refreshStaffAndSettings = useCallback(async () => {
    try {
      const [staffRes, settingsRes] = await Promise.all([api.getStaff(), api.getSettings()]);
      setStaff(staffRes.staff);
      setSettings(settingsRes.settings);
    } catch (err) {
      console.error('[App] Failed loading staff/settings', err);
    }
  }, []);

  const refreshSession = useCallback(async () => {
    try {
      const me = await api.getMe();
      setUser(me.user);
      setUnreadNotifications(me.unreadNotifications);
      setPendingMyApprovals(me.pendingMyApprovals);
      await refreshStaffAndSettings();
    } catch {
      setUser(null);
      setUnreadNotifications(0);
      setPendingMyApprovals(0);
    }
  }, [refreshStaffAndSettings]);

  useEffect(() => {
    let mounted = true;
    let unsubscribe = () => {};

    async function init() {
      try {
        const mode = await api.getAuthMode();
        if (mounted) setAuthMode(mode);

        unsubscribe = subscribeAuthUser(async (fbUser) => {
          if (!mounted) return;
          if (fbUser || (mode.devMode && getStoredDevEmail())) {
            await refreshSession();
          } else {
            setUser(null);
          }
          if (mounted) setLoading(false);
        });
      } catch (err) {
        console.error('[Auth] Failed initializing auth mode', err);
        if (mounted) setLoading(false);
      }
    }

    init();
    return () => {
      mounted = false;
      unsubscribe();
    };
  }, [refreshSession]);

  const signInEmail = useCallback(
    async (email: string, password: string) => {
      await signInWithInzanEmail(email, password);
      setStoredDevEmail(null);
      await refreshSession();
      toast.success('Signed in to INZAN Management OS');
    },
    [refreshSession]
  );

  const signInDevPersona = useCallback(
    async (email: string) => {
      setStoredDevEmail(email);
      await refreshSession();
      toast.success(`Switched local session to ${email}`);
    },
    [refreshSession]
  );

  const logout = useCallback(async () => {
    setStoredDevEmail(null);
    await signOutInzan().catch(() => {});
    setUser(null);
    setStaff([]);
    setUnreadNotifications(0);
    setPendingMyApprovals(0);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        loading,
        user,
        staff,
        settings,
        authMode,
        unreadNotifications,
        pendingMyApprovals,
        darkMode,
        toggleDarkMode,
        refreshSession,
        refreshStaffAndSettings,
        signInEmail,
        signInDevPersona,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
