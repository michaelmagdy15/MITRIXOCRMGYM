import React, { useState } from 'react';
import {
  Award,
  Bell,
  Building2,
  CalendarClock,
  CheckSquare,
  ClipboardList,
  FolderOpen,
  GitBranch,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  MoreHorizontal,
  Plus,
  Search,
  Settings,
  Stamp,
  Sun,
  Target,
  X,
} from 'lucide-react';
import { type NavSection, useAuth } from '../context/AuthContext';
import { NotificationDrawer } from './NotificationDrawer';
import { Button, DepartmentBadge, InzanSignatureDashes, cn } from './ui';

interface NavItem {
  id: NavSection;
  label: string;
  shortLabel: string;
  icon: React.ComponentType<{ className?: string }>;
  badge?: number;
}

export function AppShell({
  activeSection,
  onNavigate,
  onQuickNewTask,
  onOpenSpotlight,
  children,
}: {
  activeSection: NavSection;
  onNavigate: (section: NavSection) => void;
  onQuickNewTask: () => void;
  onOpenSpotlight?: () => void;
  children: React.ReactNode;
}) {
  const {
    user,
    authMode,
    unreadNotifications,
    pendingMyApprovals,
    darkMode,
    toggleDarkMode,
    refreshSession,
    signInDevPersona,
    logout,
  } = useAuth();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);

  const navItems: NavItem[] = [
    { id: 'dashboard', label: 'Master Dashboard', shortLabel: 'Master', icon: LayoutDashboard },
    { id: 'workspaces', label: 'Departments (8)', shortLabel: 'Depts', icon: Building2 },
    { id: 'ops_desk', label: 'Ops Desk', shortLabel: 'Ops', icon: ClipboardList },
    { id: 'tasks', label: 'Tasks & Eisenhower', shortLabel: 'Tasks', icon: CheckSquare },
    {
      id: 'approvals',
      label: 'Approvals Queue',
      shortLabel: 'Approvals',
      icon: Stamp,
      badge: pendingMyApprovals,
    },
    { id: 'coordination', label: 'Requests & Coord', shortLabel: 'Requests', icon: GitBranch },
    { id: 'docs', label: 'Drive Vault & SOPs', shortLabel: 'Drive', icon: FolderOpen },
    { id: 'loyalty', label: 'Loyalty Program', shortLabel: 'Loyalty', icon: Award },
    { id: 'milestones', label: 'Milestones & Plans', shortLabel: 'Plans', icon: Target },
    { id: 'meetings', label: 'Meetings & Minutes', shortLabel: 'Meetings', icon: CalendarClock },
    { id: 'settings', label: 'Org & Settings', shortLabel: 'Org', icon: Settings },
  ];

  const primaryBottomTabs: NavSection[] = ['dashboard', 'workspaces', 'ops_desk', 'tasks'];
  const isSecondarySection = !primaryBottomTabs.includes(activeSection);

  const handleSelectNav = (id: NavSection) => {
    onNavigate(id);
    setMobileMenuOpen(false);
  };

  const sidebarContent = (
    <div className="flex flex-col h-full">
      <div className="px-4 py-4 border-b border-[var(--border)] flex items-center gap-3">
        <img
          src={darkMode ? '/inzanlogo_white.png' : '/inzanlogo.png'}
          alt="INZAN"
          className="h-7 object-contain"
        />
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <p className="text-xs font-bold tracking-tight truncate">Management OS</p>
            <InzanSignatureDashes />
          </div>
          <p className="text-[10px] text-[var(--muted-foreground)] uppercase tracking-wider">
            I | A G8 Corporate Ops
          </p>
        </div>
      </div>

      <div className="p-3">
        <Button
          className="w-full justify-center"
          size="sm"
          onClick={() => {
            setMobileMenuOpen(false);
            onQuickNewTask();
          }}
        >
          <Plus className="w-4 h-4" /> New Priority Task
        </Button>
      </div>

      <nav className="flex-1 px-2.5 space-y-1 overflow-y-auto overscroll-contain">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = activeSection === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => handleSelectNav(item.id)}
              className={cn(
                'w-full flex items-center justify-between gap-2 px-3 py-2.5 sm:py-2 rounded-lg text-sm font-medium transition cursor-pointer',
                active
                  ? 'bg-[var(--primary)] text-[var(--primary-foreground)]'
                  : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--secondary)]'
              )}
            >
              <span className="flex items-center gap-2.5 truncate">
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </span>
              {item.badge !== undefined && item.badge > 0 && (
                <span
                  className={cn(
                    'px-1.5 py-0.5 text-[10px] font-bold rounded-full',
                    active
                      ? 'bg-[var(--primary-foreground)] text-[var(--primary)]'
                      : 'bg-amber-500/20 text-amber-500'
                  )}
                >
                  {item.badge}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {user && (
        <div className="p-3 border-t border-[var(--border)] space-y-2.5">
          <div className="p-2.5 rounded-xl bg-[var(--secondary)]/70 border border-[var(--border)]">
            <div className="flex items-center justify-between gap-1.5">
              <p className="text-xs font-semibold truncate">{user.fullName}</p>
              <DepartmentBadge department={user.department} />
            </div>
            <p className="text-[11px] text-[var(--muted-foreground)] mt-0.5 truncate">
              {user.jobTitle}
            </p>
          </div>

          {authMode?.devMode && authMode.devUsers.length > 0 && (
            <select
              aria-label="Switch dev user persona"
              value={user.email}
              onChange={(e) => void signInDevPersona(e.target.value)}
              className="w-full h-9 sm:h-7 px-2 rounded-md border border-[var(--border)] bg-[var(--background)] text-xs sm:text-[11px]"
            >
              {authMode.devUsers.map((du) => (
                <option key={du.id} value={du.email}>
                  Dev: {du.fullName} ({du.jobTitle})
                </option>
              ))}
            </select>
          )}

          <div className="flex items-center gap-1.5">
            <Button variant="ghost" size="xs" className="flex-1" onClick={toggleDarkMode}>
              {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
              {darkMode ? 'Light' : 'Dark'}
            </Button>
            <Button variant="ghost" size="xs" className="flex-1" onClick={() => void logout()}>
              <LogOut className="w-3.5 h-3.5" /> Sign Out
            </Button>
          </div>
        </div>
      )}
    </div>
  );

  return (
    <div className="min-h-[100dvh] w-full overflow-x-clip flex bg-[var(--background)] text-[var(--foreground)]">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex w-64 shrink-0 flex-col border-r border-[var(--border)] bg-[var(--card)] sticky top-0 h-[100dvh]">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-72 max-w-[85vw] bg-[var(--card)] border-r border-[var(--border)] h-[100dvh] pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] relative flex flex-col">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              className="absolute top-[calc(0.75rem+env(safe-area-inset-top))] right-3 p-2 rounded-lg hover:bg-[var(--secondary)] cursor-pointer"
              aria-label="Close navigation menu"
            >
              <X className="w-4 h-4" />
            </button>
            {sidebarContent}
          </div>
          <div className="flex-1 bg-black/55 backdrop-blur-xs" onClick={() => setMobileMenuOpen(false)} />
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="border-b border-[var(--border)] bg-[var(--card)]/90 backdrop-blur-md sticky top-0 z-30 pt-[env(safe-area-inset-top)]">
          <div className="h-14 px-3.5 sm:px-4 lg:px-6 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                className="lg:hidden p-2 -ml-1.5 rounded-lg hover:bg-[var(--secondary)] cursor-pointer shrink-0"
                aria-label="Open menu"
              >
                <Menu className="w-5 h-5" />
              </button>
              <h1 className="text-sm sm:text-base font-semibold truncate">
                {navItems.find((i) => i.id === activeSection)?.label || 'Management OS'}
              </h1>
            </div>

            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              {onOpenSpotlight && (
                <button
                  type="button"
                  onClick={onOpenSpotlight}
                  className="inline-flex items-center gap-2 h-9 px-2.5 sm:px-3 rounded-lg border border-[var(--border)] bg-[var(--secondary)]/60 hover:bg-[var(--secondary)] text-xs text-[var(--muted-foreground)] hover:text-[var(--foreground)] transition cursor-pointer"
                  aria-label="Global Search and Actions"
                >
                  <Search className="w-3.5 h-3.5 text-[var(--inzan-gold)]" />
                  <span className="hidden md:inline">Search Drive, ops & actions...</span>
                  <kbd className="hidden sm:inline-block rounded border border-[var(--border)] bg-[var(--card)] px-1.5 py-0.5 text-[10px] font-mono text-[var(--muted-foreground)]">
                    Ctrl K
                  </kbd>
                </button>
              )}
              <Button
                size="sm"
                onClick={onQuickNewTask}
                className="sm:hidden h-9 w-9 p-0"
                aria-label="New Priority Task"
              >
                <Plus className="w-4 h-4" />
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setNotifOpen(true)}
                className="relative"
                aria-label="Notifications"
              >
                <Bell className="w-4 h-4" />
                <span className="hidden sm:inline">Notifications</span>
                {unreadNotifications > 0 && (
                  <span className="px-1.5 py-0.5 text-[10px] font-bold rounded-full bg-red-500 text-white">
                    {unreadNotifications}
                  </span>
                )}
              </Button>
            </div>
          </div>
        </header>

        <main className="flex-1 min-w-0 px-3.5 py-4 pb-24 lg:p-6 lg:pb-6 max-w-[1440px] w-full mx-auto">
          {children}
        </main>
      </div>

      {/* Mobile Bottom Tab Bar (iPhone 12 -> 18 Pro Max) */}
      <nav
        aria-label="Mobile quick navigation"
        className="fixed bottom-0 inset-x-0 z-40 lg:hidden border-t border-[var(--border)] bg-[var(--card)]/95 backdrop-blur-md pb-[env(safe-area-inset-bottom)]"
      >
        <div className="grid grid-cols-5 h-15">
          {primaryBottomTabs.map((tabId) => {
            const item = navItems.find((n) => n.id === tabId)!;
            const Icon = item.icon;
            const active = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleSelectNav(item.id)}
                className={cn(
                  'relative flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition cursor-pointer',
                  active ? 'text-[var(--foreground)] font-semibold' : 'text-[var(--muted-foreground)]'
                )}
              >
                <div className="relative">
                  <Icon className="w-5 h-5" />
                  {item.badge !== undefined && item.badge > 0 && (
                    <span className="absolute -top-1 -right-2 min-w-[16px] h-4 px-1 flex items-center justify-center text-[9px] font-bold rounded-full bg-amber-500 text-black">
                      {item.badge}
                    </span>
                  )}
                </div>
                <span className="truncate max-w-full px-1">{item.shortLabel}</span>
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            className={cn(
              'flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition cursor-pointer',
              isSecondarySection
                ? 'text-[var(--foreground)] font-semibold'
                : 'text-[var(--muted-foreground)]'
            )}
          >
            <MoreHorizontal className="w-5 h-5" />
            <span>More</span>
          </button>
        </div>
      </nav>

      <NotificationDrawer
        open={notifOpen}
        onClose={() => setNotifOpen(false)}
        onNavigate={onNavigate}
        onCountsChanged={() => void refreshSession()}
      />
    </div>
  );
}
