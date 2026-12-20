export type TourRoleTrack = 'sales_rep' | 'manager_admin' | 'coach' | 'front_desk';

export interface RoleTourStep {
  id: string;
  title: string;
  body: string;
  actionHint?: string;
  selector?: string;
  /** Optional CRM tab to navigate to when entering this step so the highlighted button is visible. */
  tab?: string;
  /** Optional Sales Hub section when tab === 'leads'. */
  salesSection?: 'queue' | 'kanban' | 'tasks' | 'calls';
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

export function getTourStepsForTrack(track: TourRoleTrack): RoleTourStep[] {
  if (track === 'sales_rep') {
    return [
      {
        id: 'sales-welcome',
        title: 'Welcome to your Sales Hub',
        body: 'This quick 1-minute tour shows you exactly where to click each day. You can replay it anytime from the Guide button.',
        actionHint: 'Press Next to begin.',
      },
      {
        id: 'sales-search',
        title: 'Find anyone in seconds',
        body: 'Type a name, phone number, or member ID here to open their profile immediately.',
        actionHint: 'Click this box whenever someone calls or walks in.',
        selector: '[data-tour="header-search"]',
      },
      {
        id: 'sales-queue-nav',
        title: "Start here: Today's Calls",
        body: 'Your full list of people waiting for a call lives here, sorted so the hottest leads appear first.',
        actionHint: "Click Today's Calls on the left every morning.",
        selector: '[data-tour="sales-queue"]',
        tab: 'leads',
        salesSection: 'queue',
      },
      {
        id: 'sales-kanban-nav',
        title: 'Drag people between stages',
        body: 'Open Leads Board to drag any person from New → Follow Up → Trial → Joined. Cards snap straight into place.',
        actionHint: 'Try dragging a card by its grip dots.',
        selector: '[data-tour="sales-kanban"]',
        tab: 'leads',
        salesSection: 'kanban',
      },
      {
        id: 'sales-tasks-nav',
        title: 'Never miss a callback',
        body: 'Action Tasks keeps every reminder and scheduled follow-up in one clean checklist.',
        selector: '[data-tour="sales-tasks"]',
        tab: 'leads',
        salesSection: 'tasks',
      },
      {
        id: 'sales-start-calling',
        title: 'Press Start Calling to go hands-free',
        body: 'The green Start Calling button opens one person at a time with Call, WhatsApp, 1-tap follow-up chips, and outcome buttons.',
        actionHint: 'Press this when you are ready to call through your list.',
        selector: '[data-tour="start-calling-btn"]',
        tab: 'leads',
        salesSection: 'queue',
      },
      {
        id: 'sales-stage-tabs',
        title: 'Switch between simple lists',
        body: 'Jump between New, Follow Up, No Answer, Expired Members, and Joined. Walk-Ins, Rotated, and Archived sit inside More Lists.',
        selector: '[data-tour="stage-tabs"]',
        tab: 'leads',
        salesSection: 'queue',
      },
      {
        id: 'sales-filters',
        title: 'Filter by date, source, or status',
        body: 'Tap Filters to pick From Date / To Date, Today, Last 7 days, or This Month — plus Source and Branch.',
        selector: '[data-tour="queue-filters-btn"]',
        tab: 'leads',
        salesSection: 'queue',
      },
      {
        id: 'sales-alerts-tools',
        title: 'Need templates or alerts?',
        body: 'All extras — Arabic/English WhatsApp templates, Live RedGITS sync, Daily Standards, and Needs Attention Today — sit neatly inside Alerts & Tools.',
        selector: '[data-tour="alerts-tools-btn"]',
        tab: 'leads',
        salesSection: 'queue',
      },
      {
        id: 'sales-replay',
        title: 'Lost? Replay this tour anytime',
        body: 'Click the Guide button in the top bar (or sidebar footer) whenever you want a fresh step-by-step walkthrough.',
        selector: '[data-tour="replay-guide-btn"]',
      },
    ];
  }

  if (track === 'coach') {
    return [
      {
        id: 'coach-welcome',
        title: 'Welcome to INZAN Coach Portal',
        body: 'Here is a quick walkthrough of how to find athletes, check schedules, and manage sessions.',
      },
      {
        id: 'coach-search',
        title: 'Look up any member',
        body: 'Search by member name, phone number, or ID code to pull up their profile and history.',
        selector: '[data-tour="header-search"]',
      },
      {
        id: 'coach-nav',
        title: 'Your sidebar menu',
        body: 'Use the left menu to switch between your Dashboard, Schedules, Classes, and Workout Library.',
        selector: '[data-tour="sidebar-nav"]',
      },
      {
        id: 'coach-replay',
        title: 'Replay this guide anytime',
        body: 'Tap the Guide button whenever you need a refresher.',
        selector: '[data-tour="replay-guide-btn"]',
      },
    ];
  }

  if (track === 'front_desk') {
    return [
      {
        id: 'desk-welcome',
        title: 'Welcome to the Front Desk Hub',
        body: 'This quick guide shows you the fastest path for checking members in, assigning lockers, and handling daily questions.',
      },
      {
        id: 'desk-search',
        title: 'Instant member lookup',
        body: 'Type a name, phone number, or scan a member barcode here to jump straight to their account.',
        selector: '[data-tour="header-search"]',
      },
      {
        id: 'desk-checkin',
        title: 'Daily Check-In',
        body: 'Open Check-In to scan QR codes, verify active packages, and log arrivals.',
        selector: '[data-tour="simple-hub-attendance"]',
      },
      {
        id: 'desk-lockers',
        title: '1-Click Smart Lockers',
        body: 'Press Lockers in the top bar anytime to assign, check, or release a locker immediately.',
        selector: '[data-tour="header-lockers"]',
      },
      {
        id: 'desk-members',
        title: 'Members & Payments',
        body: 'Manage member profiles, renewals, and payments from the Members & Sales hub.',
        selector: '[data-tour="simple-hub-clients"]',
      },
      {
        id: 'desk-replay',
        title: 'Replay this guide anytime',
        body: 'Click Guide whenever you want to see these steps again.',
        selector: '[data-tour="replay-guide-btn"]',
      },
    ];
  }

  // manager_admin
  return [
    {
      id: 'admin-welcome',
      title: 'Welcome to INZAN CRM',
      body: 'Let us take a quick 1-minute tour of the calm layout, where everyday tools live, and how to preview your team’s view.',
    },
    {
      id: 'admin-search',
      title: 'Global search bar',
      body: 'Type any member name, exact ID, or phone number here to jump directly to their profile, check-in, or locker.',
      selector: '[data-tour="header-search"]',
    },
    {
      id: 'admin-core-hubs',
      title: 'Everyday hubs stay right on top',
      body: 'Home & Master, Members & Sales, and Check-In stay visible so daily operations take one click.',
      selector: '[data-tour="simple-hub-clients"]',
    },
    {
      id: 'admin-other-tools',
      title: 'All other gym modules live here',
      body: 'Finance, Smart Lockers, Schedules, Loyalty, and Ops are tucked neatly inside Other Gym Tools so the sidebar stays uncluttered.',
      selector: '[data-tour="other-gym-tools"]',
    },
    {
      id: 'admin-ui-mode',
      title: 'Switch between Simple & Advanced',
      body: 'Keep Simple mode on for a calm workspace, or toggle Advanced anytime you want every menu expanded.',
      selector: '[data-tour="ui-mode-switch"]',
    },
    {
      id: 'admin-preview',
      title: 'Preview any team role',
      body: 'Select Sales Rep, Sales Manager, or another role here to see the exact screen your staff sees.',
      selector: '[data-tour="preview-role-select"]',
    },
    {
      id: 'admin-sales-alerts',
      title: 'Inside Sales Hub: Alerts & Tools',
      body: 'We tucked Daily Standards, Live RedGITS sync, Arabic/English templates, and Instant Lookup into Alerts & Tools — and Start Calling launches guided calling.',
      selector: '[data-tour="alerts-tools-btn"]',
      tab: 'leads',
      salesSection: 'queue',
    },
    {
      id: 'admin-replay',
      title: 'Replay or switch guides anytime',
      body: 'Click Guide in the top bar (or sidebar footer) anytime to replay this tour — or preview the Sales Rep, Coach, or Front Desk guides.',
      selector: '[data-tour="replay-guide-btn"]',
    },
  ];
}
