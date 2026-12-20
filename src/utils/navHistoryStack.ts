export interface NavHistoryEntry {
  activeTab: string;
  activeClientId: string | null;
  scrollTop: number;
  timestamp: number;
}

export interface NavHistoryState {
  entries: NavHistoryEntry[];
  index: number;
}

export function createInitialNavHistory(
  activeTab: string,
  activeClientId: string | null
): NavHistoryState {
  return {
    entries: [
      {
        activeTab,
        activeClientId,
        scrollTop: 0,
        timestamp: Date.now(),
      },
    ],
    index: 0,
  };
}

export function isSameNavEntry(
  a: Pick<NavHistoryEntry, 'activeTab' | 'activeClientId'> | null | undefined,
  b: Pick<NavHistoryEntry, 'activeTab' | 'activeClientId'> | null | undefined
): boolean {
  if (!a || !b) return false;
  return a.activeTab === b.activeTab && (a.activeClientId ?? null) === (b.activeClientId ?? null);
}

/**
 * Pushes a new navigation destination onto the stack, preserving the outgoing page's
 * scroll offset and dropping any stale forward branch after `state.index`.
 */
export function pushNavHistory(
  state: NavHistoryState,
  next: { activeTab: string; activeClientId: string | null },
  currentScrollTop: number,
  maxEntries = 50
): NavHistoryState {
  const safeIdx = Math.max(0, Math.min(state.index, Math.max(0, state.entries.length - 1)));
  const currentEntry = state.entries[safeIdx];

  if (currentEntry && isSameNavEntry(currentEntry, next)) {
    return state;
  }

  const nextEntries = state.entries.slice(0, safeIdx + 1).map((entry, idx) =>
    idx === safeIdx
      ? { ...entry, scrollTop: Math.max(0, Math.round(currentScrollTop || 0)) }
      : entry
  );

  nextEntries.push({
    activeTab: next.activeTab,
    activeClientId: next.activeClientId ?? null,
    scrollTop: 0,
    timestamp: Date.now(),
  });

  if (nextEntries.length > maxEntries) {
    const overflow = nextEntries.length - maxEntries;
    const trimmed = nextEntries.slice(overflow);
    return {
      entries: trimmed,
      index: trimmed.length - 1,
    };
  }

  return {
    entries: nextEntries,
    index: nextEntries.length - 1,
  };
}

/**
 * Steps backward (-1) or forward (+1) in the stack, saving the current page's
 * scrollTop before switching so both directions preserve exact position.
 */
export function stepNavHistory(
  state: NavHistoryState,
  delta: -1 | 1,
  currentScrollTop: number
): { nextState: NavHistoryState; target: NavHistoryEntry | null } {
  const nextIndex = state.index + delta;
  if (nextIndex < 0 || nextIndex >= state.entries.length) {
    return { nextState: state, target: null };
  }

  const savedEntries = state.entries.map((entry, idx) =>
    idx === state.index
      ? { ...entry, scrollTop: Math.max(0, Math.round(currentScrollTop || 0)) }
      : entry
  );

  const target = savedEntries[nextIndex] || null;
  if (!target) {
    return { nextState: state, target: null };
  }

  return {
    nextState: {
      entries: savedEntries,
      index: nextIndex,
    },
    target,
  };
}

export function formatNavEntryLabel(
  entry: Pick<NavHistoryEntry, 'activeTab' | 'activeClientId'> | null | undefined,
  isInzan = true
): string {
  if (!entry) return '';
  if (entry.activeTab === 'clients') {
    return entry.activeClientId ? 'Member Profile' : 'Members';
  }
  const map: Record<string, string> = {
    dashboard: isInzan ? 'Home & Master' : 'Dashboard',
    notifications: 'Notifications',
    leads: isInzan ? 'Sales Hub' : 'Leads',
    'guests-hub': 'Guests & Referrals',
    loyalty: 'INZAN Loyalty',
    calendar: isInzan ? 'Schedules' : 'Calendar',
    bookings: 'Bookings',
    packages: 'Packages',
    payments: 'Payments',
    debtors: 'Debtors & AR',
    accounting: 'Accounting',
    quotes: 'Quotes',
    'corporate-accounts': 'Corporate Deals',
    tasks: 'Tasks',
    operations: 'Operations',
    requests: 'Requests',
    'pending-approvals': 'Pending Approvals',
    complaints: 'Complaints',
    'lost-and-found': 'Lost & Found',
    'call-center': 'Call Center',
    attendance: 'Check-In',
    lockers: 'Smart Lockers',
    nutrition: 'Nutrition',
    'workout-library': 'Workouts',
    reports: 'Reports',
    'management-hub': 'Management Hub',
    'sgf-academy': 'SGF Academy',
    subdomains: 'Subdomains & Guides',
    audit: 'Audit Logs',
    users: 'Users & Roles',
    settings: 'Settings',
  };
  return map[entry.activeTab] || entry.activeTab;
}
