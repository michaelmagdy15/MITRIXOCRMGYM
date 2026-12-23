import type { SalesHubSection } from '../contexts/AppNavigationContext';

export interface SalesSidebarNavItem {
  id: string;
  label: string;
  iconKey:
    | 'sun'
    | 'kanban'
    | 'members'
    | 'toolkit'
    | 'target'
    | 'guests'
    | 'bell'
    | 'corporate'
    | 'templates'
    | 'blacklist';
  kind: 'sales' | 'tab';
  section?: SalesHubSection;
  matchSections?: SalesHubSection[];
  tab?: string;
}

export interface SalesSidebarNavGroup {
  id: string;
  label: string;
  items: SalesSidebarNavItem[];
}

export interface SalesSubViewTab {
  section: SalesHubSection;
  label: string;
}

export const SALES_SUB_VIEW_GROUPS: Array<{
  id: 'daily' | 'closing' | 'numbers';
  label: string;
  tabs: SalesSubViewTab[];
}> = [
  {
    id: 'daily',
    label: 'My Day',
    tabs: [
      { section: 'queue', label: "Today's Calls" },
      { section: 'agenda', label: 'Follow-Ups' },
      { section: 'tasks', label: 'Tasks' },
      { section: 'calls', label: 'Call Logs' },
    ],
  },
  {
    id: 'closing',
    label: 'Prices, Quotes & Scripts',
    tabs: [
      { section: 'rates', label: 'Packages & Rates' },
      { section: 'quotes', label: 'Quotes' },
      { section: 'scripts', label: 'Scripts & Playbook' },
    ],
  },
  {
    id: 'numbers',
    label: 'Targets & Stats',
    tabs: [
      { section: 'arena', label: 'Commission & Rank' },
      { section: 'analytics', label: 'Analytics' },
      { section: 'cockpit', label: 'Daily Summary' },
    ],
  },
];

export function buildSalesSidebarGroups(isSalesManagerScope: boolean): SalesSidebarNavGroup[] {
  const groups: SalesSidebarNavGroup[] = [
    {
      id: 'desk',
      label: 'Sales Desk',
      items: [
        {
          id: 'sales-my-day',
          label: 'My Day',
          iconKey: 'sun',
          kind: 'sales',
          section: 'queue',
          matchSections: ['queue', 'agenda', 'tasks', 'calls'],
        },
        {
          id: 'sales-kanban',
          label: 'Leads Board',
          iconKey: 'kanban',
          kind: 'sales',
          section: 'kanban',
          matchSections: ['kanban'],
        },
        {
          id: 'sales-members',
          label: 'Members & Renewals',
          iconKey: 'members',
          kind: 'sales',
          section: 'members',
          matchSections: ['members'],
        },
        {
          id: 'sales-toolkit',
          label: 'Prices, Quotes & Scripts',
          iconKey: 'toolkit',
          kind: 'sales',
          section: 'rates',
          matchSections: ['rates', 'quotes', 'scripts'],
        },
        {
          id: 'sales-target',
          label: isSalesManagerScope ? 'Team Performance' : 'My Target & Commission',
          iconKey: 'target',
          kind: 'sales',
          section: 'arena',
          matchSections: ['arena', 'analytics', 'cockpit'],
        },
      ],
    },
    {
      id: 'quick',
      label: 'Quick Access',
      items: [
        {
          id: 'tab-guests',
          label: 'Guests & Referrals',
          iconKey: 'guests',
          kind: 'tab',
          tab: 'guests-hub',
        },
        {
          id: 'tab-notifications',
          label: 'Notifications',
          iconKey: 'bell',
          kind: 'tab',
          tab: 'notifications',
        },
      ],
    },
  ];

  if (isSalesManagerScope) {
    groups.push({
      id: 'manager',
      label: 'Manager Tools',
      items: [
        {
          id: 'sales-corporate',
          label: 'Corporate B2B',
          iconKey: 'corporate',
          kind: 'sales',
          section: 'corporate',
          matchSections: ['corporate'],
        },
        {
          id: 'sales-templates',
          label: 'Templates & Rules',
          iconKey: 'templates',
          kind: 'sales',
          section: 'templates',
          matchSections: ['templates'],
        },
        {
          id: 'sales-blacklist',
          label: 'Blacklist',
          iconKey: 'blacklist',
          kind: 'sales',
          section: 'blacklist',
          matchSections: ['blacklist'],
        },
      ],
    });
  }

  return groups;
}

export function getSalesSubViewGroupForSection(section: SalesHubSection) {
  return SALES_SUB_VIEW_GROUPS.find((g) => g.tabs.some((t) => t.section === section)) ?? null;
}
