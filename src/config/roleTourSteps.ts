export type TourRoleTrack = 'sales_rep' | 'manager_admin' | 'coach' | 'front_desk';

export interface RoleTourStep {
  id: string;
  /** Short breadcrumb showing which page this step opens (e.g. "Sales Hub · Leads Board"). */
  pageLabel?: string;
  title: string;
  body: string;
  actionHint?: string;
  selector?: string;
  /** Fallback selector if the primary target is hidden on the current viewport or role. */
  fallbackSelector?: string;
  /** Optional CRM tab to navigate to when entering this step so the highlighted button is visible. */
  tab?: string;
  /** Optional Sales Hub section when tab === 'leads'. */
  salesSection?: 'queue' | 'kanban' | 'tasks' | 'calls' | 'analytics';
  /** Optional Analytics sub-tab when salesSection === 'analytics'. */
  analyticsTab?: 'overview' | 'team' | 'pipeline';
  /** On phones (<768px), automatically open the sidebar drawer so sidebar targets can be highlighted. */
  openMobileSidebar?: boolean;
}

export const TOUR_TRACK_LABELS: Record<TourRoleTrack, string> = {
  sales_rep: 'Sales Rep Guide',
  manager_admin: 'Admin & Manager Guide',
  coach: 'Coach & Fitness Guide',
  front_desk: 'Front Desk Guide',
};

export function resolveTourRoleTrack(params: {
  role?: string | null;
  previewRole?: string | null;
  isDedicatedSalesMode?: boolean;
}): TourRoleTrack {
  const effective = String(params.previewRole || params.role || '').toLowerCase();
  if (params.isDedicatedSalesMode || effective === 'rep') return 'sales_rep';
  if (effective === 'coach' || effective === 'fitness_manager' || effective === 'studio_manager') {
    return 'coach';
  }
  if (
    effective === 'super_admin' ||
    effective === 'crm_admin' ||
    effective === 'admin' ||
    effective === 'manager' ||
    effective === 'owner' ||
    effective === 'sales_manager'
  ) {
    return 'manager_admin';
  }
  return 'front_desk';
}

export function getTourStepsForTrack(track: TourRoleTrack, brandName?: string): RoleTourStep[] {
  const club = String(brandName || '').trim() || 'INZAN Athletics';
  if (track === 'sales_rep') {
    return [
      {
        id: 'sales-welcome',
        pageLabel: 'Sales Hub · Overview',
        title: `Welcome to your ${club} Sales Hub`,
        body: 'This step-by-step tour actually walks you through every page you use each day and highlights where to click. You can replay it anytime from Guide.',
        actionHint: 'Press Next (or → on your keyboard) to begin.',
        tab: 'leads',
        salesSection: 'queue',
      },
      {
        id: 'sales-search',
        pageLabel: 'Top Bar · Quick Search',
        title: 'Find anyone in seconds',
        body: 'Type a name, phone number, or exact member ID here from any page to open their profile immediately.',
        actionHint: 'Use this whenever someone calls or walks in.',
        selector: '[data-tour="header-search"]',
        fallbackSelector: '[data-tour="page-main-content"]',
      },
      {
        id: 'sales-kpis',
        pageLabel: 'Sales Hub · Daily Scoreboard',
        title: 'Check your numbers at a glance',
        body: 'Calls Today, Follow-Ups Due, New Leads, Joined This Month, and your Est. Commission sit right across the top.',
        actionHint: 'Keep Follow-Ups Due close to zero before ending your shift.',
        selector: '[data-tour="sales-kpis"]',
        fallbackSelector: '[data-tour="page-main-content"]',
        tab: 'leads',
        salesSection: 'queue',
      },
      {
        id: 'sales-queue-nav',
        pageLabel: 'Sidebar · Today’s Calls',
        title: 'Start here every morning',
        body: 'Your call queue is sorted automatically so the hottest leads and overdue callbacks appear at the top.',
        actionHint: 'Click Today’s Calls whenever you want to return to your list.',
        selector: '[data-tour="sales-queue"]',
        fallbackSelector: '[data-tour="stage-tabs"]',
        tab: 'leads',
        salesSection: 'queue',
        openMobileSidebar: true,
      },
      {
        id: 'sales-start-calling',
        pageLabel: 'Sales Hub · Guided Calling',
        title: 'Press Start Calling to go hands-free',
        body: 'Opens one person at a time with 1-tap Call, WhatsApp, follow-up chips (Today / Tomorrow / +3 Days), and Save & Next.',
        actionHint: 'Press the green button when you are ready to call through your list.',
        selector: '[data-tour="start-calling-btn"]',
        fallbackSelector: '[data-tour="page-main-content"]',
        tab: 'leads',
        salesSection: 'queue',
      },
      {
        id: 'sales-stage-tabs',
        pageLabel: 'Sales Hub · Stage Lists',
        title: 'Switch between simple lists',
        body: 'Jump between New, Follow Up, No Answer, Expired Members, and Joined. Walk-Ins, Rotated, and Archived sit inside More Lists.',
        selector: '[data-tour="stage-tabs"]',
        fallbackSelector: '[data-tour="page-main-content"]',
        tab: 'leads',
        salesSection: 'queue',
      },
      {
        id: 'sales-filters',
        pageLabel: 'Sales Hub · Smart Filters',
        title: 'Filter by date, source, or branch',
        body: 'Tap Filters to pick From Date / To Date, Today, Last 7 days, or This Month — plus Source and Branch.',
        actionHint: 'Tip: Use Reset inside Filters anytime you want everyone back.',
        selector: '[data-tour="queue-filters-btn"]',
        fallbackSelector: '[data-tour="stage-tabs"]',
        tab: 'leads',
        salesSection: 'queue',
      },
      {
        id: 'sales-alerts-tools',
        pageLabel: 'Sales Hub · Alerts & Tools',
        title: 'Templates, sync & alerts live neatly here',
        body: 'Arabic/English WhatsApp templates, Live RedGITS sync, Daily Standards, and Needs Attention Today are tucked inside Alerts & Tools so the page stays calm.',
        selector: '[data-tour="alerts-tools-btn"]',
        fallbackSelector: '[data-tour="page-main-content"]',
        tab: 'leads',
        salesSection: 'queue',
      },
      {
        id: 'sales-kanban-page',
        pageLabel: 'Sales Hub · Leads Board',
        title: 'Drag people between stages',
        body: 'We opened the Leads Board for you. Drag any person from New → Follow Up → Trial → Joined — cards snap cleanly into place.',
        actionHint: 'Try grabbing a card by its grip dots to move it.',
        selector: '[data-tour="kanban-board"]',
        fallbackSelector: '[data-tour="page-main-content"]',
        tab: 'leads',
        salesSection: 'kanban',
      },
      {
        id: 'sales-tasks-page',
        pageLabel: 'Sales Hub · Action Tasks',
        title: 'Never miss a callback or promise',
        body: 'Every reminder, follow-up task, and pinned lead note is organized here in one simple checklist.',
        selector: '[data-tour="sales-tasks-panel"]',
        fallbackSelector: '[data-tour="page-main-content"]',
        tab: 'leads',
        salesSection: 'tasks',
      },
      {
        id: 'sales-calls-page',
        pageLabel: 'Sales Hub · Call Logs',
        title: 'Review every call you logged',
        body: 'Check past calls, outcomes, notes, and timestamps anytime a lead calls back or asks what you promised.',
        selector: '[data-tour="sales-calls-panel"]',
        fallbackSelector: '[data-tour="page-main-content"]',
        tab: 'leads',
        salesSection: 'calls',
      },
      {
        id: 'sales-analytics-page',
        pageLabel: 'Sales Hub · My Analytics',
        title: 'Track your personal progress',
        body: 'Use these three tabs — Overview, Team & Reps, and Pipeline & Sources — to see your conversion rate and targets cleanly.',
        selector: '[data-tour="sales-analytics-tabs"]',
        fallbackSelector: '[data-tour="page-main-content"]',
        tab: 'leads',
        salesSection: 'analytics',
        analyticsTab: 'overview',
      },
      {
        id: 'sales-members-page',
        pageLabel: 'Members Database',
        title: 'Search members with Exact or Partial match',
        body: 'We jumped to the Members Database. Search defaults to Exact ID / phone / name — click the Exact button if you want partial matches.',
        actionHint: 'Note dates (Africa/Cairo) and author names appear right under each note.',
        selector: '[data-tour="clients-search-bar"]',
        fallbackSelector: '[data-tour="page-main-content"]',
        tab: 'clients',
      },
      {
        id: 'sales-replay',
        pageLabel: 'Sales Hub · Guide Button',
        title: 'Lost? Replay this tour anytime',
        body: 'Click Guide in the top bar whenever you want another step-by-step walkthrough through every screen.',
        selector: '[data-tour="replay-guide-btn"]',
        fallbackSelector: '[data-tour="page-main-content"]',
        tab: 'leads',
        salesSection: 'queue',
      },
    ];
  }

  if (track === 'coach') {
    return [
      {
        id: 'coach-welcome',
        pageLabel: 'Coach Portal · Overview',
        title: `Welcome to ${club} Coach Portal`,
        body: 'This tour walks you through every page available to coaches so finding athletes, schedules, and workouts takes one tap.',
        actionHint: 'Press Next to start exploring.',
        tab: 'dashboard',
      },
      {
        id: 'coach-search',
        pageLabel: 'Top Bar · Quick Search',
        title: 'Look up any athlete instantly',
        body: 'Type a member name, phone number, or ID code to jump straight to their profile and session history.',
        selector: '[data-tour="header-search"]',
        fallbackSelector: '[data-tour="page-main-content"]',
      },
      {
        id: 'coach-nav',
        pageLabel: 'Sidebar · Navigation',
        title: 'Your coach menu',
        body: 'Everything you need — Dashboard, Schedules, Classes, and Workout Library — sits in this sidebar.',
        selector: '[data-tour="sidebar-nav"]',
        fallbackSelector: '[data-tour="page-main-content"]',
        openMobileSidebar: true,
      },
      {
        id: 'coach-members',
        pageLabel: 'Members Database',
        title: 'Browse athletes & notes',
        body: 'Search members with Exact or Partial matching and read the latest coach or sales notes with absolute dates.',
        selector: '[data-tour="clients-search-bar"]',
        fallbackSelector: '[data-tour="page-main-content"]',
        tab: 'clients',
      },
      {
        id: 'coach-schedules',
        pageLabel: 'Schedules & Calendar',
        title: 'Check your daily schedule',
        body: 'View upcoming PT sessions, classes, and bookings right here.',
        selector: '[data-tour="page-main-content"]',
        tab: 'calendar',
      },
      {
        id: 'coach-workouts',
        pageLabel: 'Workout Library',
        title: 'Open your Workout Library',
        body: 'Build and reuse training templates and plans without rewriting them each time.',
        selector: '[data-tour="page-main-content"]',
        tab: 'workout-library',
      },
      {
        id: 'coach-replay',
        pageLabel: 'Top Bar · Guide Button',
        title: 'Replay this guide anytime',
        body: 'Tap Guide in the top bar whenever you want a quick refresher.',
        selector: '[data-tour="replay-guide-btn"]',
        fallbackSelector: '[data-tour="page-main-content"]',
        tab: 'dashboard',
      },
    ];
  }

  if (track === 'front_desk') {
    return [
      {
        id: 'desk-welcome',
        pageLabel: 'Front Desk · Overview',
        title: `Welcome to the ${club} Front Desk Hub`,
        body: 'This walkthrough visits every daily station — Search, Check-In, Smart Lockers, Members, and Payments.',
        actionHint: 'Press Next to begin.',
        tab: 'dashboard',
      },
      {
        id: 'desk-search',
        pageLabel: 'Top Bar · Member Lookup',
        title: 'Instant member lookup',
        body: 'Type a name, phone number, or scan a member barcode here to open their account from any screen.',
        selector: '[data-tour="header-search"]',
        fallbackSelector: '[data-tour="page-main-content"]',
      },
      {
        id: 'desk-checkin',
        pageLabel: 'Daily Check-In',
        title: 'Scan & verify arrivals',
        body: 'We opened Check-In for you. Scan QR codes, check active packages, and log arrivals in one tap.',
        selector: '[data-tour="page-main-content"]',
        tab: 'attendance',
      },
      {
        id: 'desk-lockers-btn',
        pageLabel: 'Top Bar · Smart Lockers',
        title: '1-Click Smart Lockers',
        body: 'Press Lockers in the top bar anytime to assign, inspect, or release a locker immediately.',
        selector: '[data-tour="header-lockers"]',
        fallbackSelector: '[data-tour="page-main-content"]',
        tab: 'lockers',
      },
      {
        id: 'desk-members',
        pageLabel: 'Members Database',
        title: 'Exact member search & notes',
        body: 'Search defaults to Exact ID, phone, or full word match — toggle Partial ON if someone forgets their exact ID.',
        selector: '[data-tour="clients-search-bar"]',
        fallbackSelector: '[data-tour="page-main-content"]',
        tab: 'clients',
      },
      {
        id: 'desk-payments',
        pageLabel: 'Payments Ledger',
        title: 'Log & check payments',
        body: 'Review receipts, add payments, and keep client accounts linked automatically.',
        selector: '[data-tour="page-main-content"]',
        tab: 'payments',
      },
      {
        id: 'desk-nav',
        pageLabel: 'Sidebar · Members & Sales',
        title: 'Everything grouped cleanly',
        body: 'Switch quickly between Check-In, Members, Payments, and Packages from the left menu.',
        selector: '[data-tour="simple-hub-clients"]',
        fallbackSelector: '[data-tour="sidebar-nav"]',
        openMobileSidebar: true,
      },
      {
        id: 'desk-replay',
        pageLabel: 'Top Bar · Guide Button',
        title: 'Replay this guide anytime',
        body: 'Click Guide whenever you want to walk through these steps again.',
        selector: '[data-tour="replay-guide-btn"]',
        fallbackSelector: '[data-tour="page-main-content"]',
        tab: 'dashboard',
      },
    ];
  }

  // manager_admin
  return [
    {
      id: 'admin-welcome',
      pageLabel: 'Executive Overview',
      title: `Welcome to ${club} CRM`,
      body: 'This detailed tour actually navigates across the Sales Hub, Analytics, Members Database, Payments, Check-In, and Lockers — highlighting each key control along the way.',
      actionHint: 'Use Next / Back (or arrow keys) anytime.',
      tab: 'dashboard',
    },
    {
      id: 'admin-search',
      pageLabel: 'Top Bar · Global Search',
      title: 'Global search bar',
      body: 'Type any member name, exact ID, or phone number here to jump directly to their profile, check-in, or locker.',
      selector: '[data-tour="header-search"]',
      fallbackSelector: '[data-tour="page-main-content"]',
    },
    {
      id: 'admin-core-hubs',
      pageLabel: 'Sidebar · Everyday Hubs',
      title: 'Everyday hubs stay right on top',
      body: 'Home & Master, Check-In, and Members & Sales stay visible so daily operations take one click.',
      selector: '[data-tour="simple-hub-clients"]',
      fallbackSelector: '[data-tour="sidebar-nav"]',
      openMobileSidebar: true,
    },
    {
      id: 'admin-other-tools',
      pageLabel: 'Sidebar · Other Gym Tools',
      title: 'Secondary gym modules live neatly here',
      body: 'Finance, Smart Lockers, Schedules, Loyalty, and Ops collapse inside Other Gym Tools so the sidebar stays calm.',
      selector: '[data-tour="other-gym-tools"]',
      fallbackSelector: '[data-tour="sidebar-nav"]',
      openMobileSidebar: true,
    },
    {
      id: 'admin-ui-mode',
      pageLabel: 'Top Bar · Simple / Advanced',
      title: 'Switch between Simple & Advanced',
      body: 'Keep Simple mode on for a clean workspace, or toggle Advanced anytime you want every menu expanded.',
      selector: '[data-tour="ui-mode-switch"]',
      fallbackSelector: '[data-tour="page-main-content"]',
    },
    {
      id: 'admin-preview',
      pageLabel: 'Top Bar · Preview as Role',
      title: 'Preview any team member’s screen',
      body: 'Select Sales Rep, Sales Manager, or another role to verify the exact simplified screen your staff sees.',
      selector: '[data-tour="preview-role-select"]',
      fallbackSelector: '[data-tour="page-main-content"]',
    },
    {
      id: 'admin-sales-queue',
      pageLabel: 'Sales Hub · Call Queue',
      title: 'Start Calling & Alerts Drawer',
      body: 'We opened the Sales Hub for you. Extras (Templates, Live RedGITS sync, Standards) sit inside Alerts & Tools, and Start Calling launches the streamlined guided calling modal.',
      selector: '[data-tour="alerts-tools-btn"]',
      fallbackSelector: '[data-tour="start-calling-btn"]',
      tab: 'leads',
      salesSection: 'queue',
    },
    {
      id: 'admin-sales-kanban',
      pageLabel: 'Sales Hub · Leads Board',
      title: 'Smart drag-and-drop pipeline',
      body: 'Drag any lead across New, Follow Up, Trial, and Joined with magnetic snapping across columns.',
      selector: '[data-tour="kanban-board"]',
      fallbackSelector: '[data-tour="page-main-content"]',
      tab: 'leads',
      salesSection: 'kanban',
    },
    {
      id: 'admin-sales-analytics-overview',
      pageLabel: 'Sales Hub · Analytics (Overview)',
      title: 'Clean 3-tab Sales Analytics',
      body: 'Analytics is now split into Overview, Team & Reps, and Pipeline & Sources — with high-contrast dark tooltips and empty rows hidden.',
      selector: '[data-tour="sales-analytics-tabs"]',
      fallbackSelector: '[data-tour="page-main-content"]',
      tab: 'leads',
      salesSection: 'analytics',
      analyticsTab: 'overview',
    },
    {
      id: 'admin-sales-analytics-team',
      pageLabel: 'Sales Hub · Analytics (Team & Reps)',
      title: 'Compare rep performance cleanly',
      body: 'We switched to Team & Reps automatically so you can inspect revenue, conversion, calls, and debt side by side.',
      selector: '[data-tour="sales-analytics-tabs"]',
      fallbackSelector: '[data-tour="page-main-content"]',
      tab: 'leads',
      salesSection: 'analytics',
      analyticsTab: 'team',
    },
    {
      id: 'admin-members',
      pageLabel: 'Members Database',
      title: 'Exact-match search & absolute note dates',
      body: 'Search defaults to Exact ID/phone/name with a Partial toggle, month filter, and absolute Africa/Cairo note dates + author names.',
      selector: '[data-tour="clients-search-bar"]',
      fallbackSelector: '[data-tour="page-main-content"]',
      tab: 'clients',
    },
    {
      id: 'admin-payments',
      pageLabel: 'Payments Ledger',
      title: 'Linked payments & receipts',
      body: 'Deleting a payment mirrors automatically back to the member account so ledgers stay synchronized.',
      selector: '[data-tour="page-main-content"]',
      tab: 'payments',
    },
    {
      id: 'admin-replay',
      pageLabel: 'Top Bar · Guide Button',
      title: 'Replay or preview any role guide',
      body: 'Click Guide anytime to replay this tour — or use the dropdown inside the card to preview Sales Rep, Coach, or Front Desk guides.',
      selector: '[data-tour="replay-guide-btn"]',
      fallbackSelector: '[data-tour="page-main-content"]',
      tab: 'dashboard',
    },
  ];
}
