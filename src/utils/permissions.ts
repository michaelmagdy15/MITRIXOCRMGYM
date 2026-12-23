import { Payment, PermissionCategory, PermissionDefinition, PermissionTemplate, User, UserRole } from '../types';
import { isTenantInzan } from './inzanOrg';
import { getTenantId } from '../firebase';

export interface CategoryMetadata {
  id: PermissionCategory;
  label: string;
  description: string;
  iconName: string;
}

export const PERMISSION_CATEGORIES: CategoryMetadata[] = [
  {
    id: 'dashboard',
    label: 'Dashboard & Financial Analytics',
    description: 'Control access to high-level KPIs, revenue totals, sales leaderboards, and branch trends.',
    iconName: 'LayoutDashboard'
  },
  {
    id: 'payments',
    label: 'Payments & Billing',
    description: 'Manage point-of-sale checkout, payment records, edits, deletions, refunds, discounts, and receipts.',
    iconName: 'CreditCard'
  },
  {
    id: 'finance',
    label: 'Accounting & Finance',
    description: 'Operating expenses, bank & POS reconciliation, P&L statements, VAT, payroll, period close, and ERP exports.',
    iconName: 'Calculator'
  },
  {
    id: 'members',
    label: 'Members & Profiles',
    description: 'Client database management, profile editing, package assignment, balance adjustments, and freeze periods.',
    iconName: 'Users'
  },
  {
    id: 'leads',
    label: 'Leads & Sales Pipeline',
    description: 'Inbound sales inquiries, lead assignment, stage transitions, conversion to member, and follow-ups.',
    iconName: 'UserPlus'
  },
  {
    id: 'attendance',
    label: 'Attendance & Front Desk Check-in',
    description: 'Access gate control, QR / RFID / barcode check-in, guest drop-ins, and manual overrides.',
    iconName: 'Scan'
  },
  {
    id: 'classes',
    label: 'Classes & Group Schedules',
    description: 'Class timetable scheduling, attendee bookings, capacity overrides, rosters, and attendance marking.',
    iconName: 'Target'
  },
  {
    id: 'coaches',
    label: 'Coaches & Personal Training',
    description: 'Trainer directory, PT session scheduling, completion deductions, and coach commission payouts.',
    iconName: 'Award'
  },
  {
    id: 'packages',
    label: 'Packages & Pricing Catalog',
    description: 'Membership and PT package catalog configuration, pricing rules, and branch validity.',
    iconName: 'Package'
  },
  {
    id: 'reports',
    label: 'Reports & Analytics',
    description: 'Standard and advanced financial reports, CSV/Excel/PDF exports, and security audit trails.',
    iconName: 'BarChart3'
  },
  {
    id: 'operations',
    label: 'Club Operations',
    description: 'Juice bar POS, locker rentals, lost & found, call center queue, complaints, and shift handover.',
    iconName: 'Coffee'
  },
  {
    id: 'settings',
    label: 'Settings & Administration',
    description: 'Branding, branch management, staff accounts, permission templates, and system tools.',
    iconName: 'Settings'
  }
];

export const PERMISSION_DEFINITIONS: PermissionDefinition[] = [
  // 1. DASHBOARD
  {
    key: 'dashboard.view',
    label: 'View Dashboard',
    description: 'Access the main overview dashboard and basic operational stats.',
    category: 'dashboard'
  },
  {
    key: 'dashboard.view_financials',
    label: 'View Financial Totals',
    description: 'View total revenue cards, cash, card, Instapay, and bank transfer breakdowns.',
    category: 'dashboard'
  },
  {
    key: 'dashboard.view_global',
    label: 'View All Branches (Global)',
    description: 'View combined gym figures across all branches rather than user-assigned branch only.',
    category: 'dashboard'
  },
  {
    key: 'dashboard.view_rep_breakdown',
    label: 'View Sales Leaderboard',
    description: 'View individual sales representatives conversion metrics and leaderboard.',
    category: 'dashboard'
  },
  {
    key: 'dashboard.view_attendance_trends',
    label: 'View Attendance Analytics',
    description: 'View peak hours, check-in heatmaps, and hourly gym floor occupancy trends.',
    category: 'dashboard'
  },
  {
    key: 'dashboard.view_retention_metrics',
    label: 'View Retention & Expiry Stats',
    description: 'View renewal cohorts, churn rates, and expiring membership timelines.',
    category: 'dashboard'
  },
  {
    key: 'dashboard.export_stats',
    label: 'Export Dashboard Analytics',
    description: 'Export dashboard visual summaries and aggregated KPI tables.',
    category: 'dashboard'
  },

  // 2. PAYMENTS & BILLING
  {
    key: 'payments.view',
    label: 'View Payments Tab',
    description: 'Access payment transaction history and daily receipts.',
    category: 'payments'
  },
  {
    key: 'payments.view_all_branches',
    label: 'View All Branch Payments',
    description: 'View transactions collected across every branch location.',
    category: 'payments'
  },
  {
    key: 'payments.create',
    label: 'Record New Payments',
    description: 'Process checkout and record membership and package payments.',
    category: 'payments'
  },
  {
    key: 'payments.create_guest',
    label: 'Record Guest Drop-ins',
    description: 'Collect drop-in day passes and walk-in trial session fees.',
    category: 'payments'
  },
  {
    key: 'payments.edit',
    label: 'Edit Payment Details',
    description: 'Update payment notes, payment methods, attribution, and payment dates.',
    category: 'payments'
  },
  {
    key: 'payments.edit_amount',
    label: 'Edit Payment Amounts',
    description: 'Modify the numerical price or cash collected on existing payment records.',
    category: 'payments'
  },
  {
    key: 'payments.delete',
    label: 'Delete & Void Payments',
    description: 'Permanently remove or void payment records (formerly can_delete_payments).',
    category: 'payments'
  },
  {
    key: 'payments.refund',
    label: 'Process & Approve Refunds',
    description: 'Issue partial or full payment refunds and reverse package activations.',
    category: 'payments'
  },
  {
    key: 'payments.apply_discount',
    label: 'Apply Custom Discounts',
    description: 'Override standard pricing with manual percentage or fixed monetary discounts.',
    category: 'payments'
  },
  {
    key: 'payments.hold_freeze',
    label: 'Freeze / Hold Payments',
    description: 'Place payment packages on administrative hold.',
    category: 'payments'
  },
  {
    key: 'payments.release_hold',
    label: 'Release Payment Holds',
    description: 'Unfreeze payment packages and resume membership counting.',
    category: 'payments'
  },
  {
    key: 'payments.upgrade',
    label: 'Process Package Upgrades',
    description: 'Transfer remaining package balance towards upgraded higher-tier packages.',
    category: 'payments'
  },
  {
    key: 'payments.print_receipt',
    label: 'Print & Share Receipts',
    description: 'Generate, download, and print official gym invoice receipts for clients.',
    category: 'payments'
  },
  {
    key: 'payments.view_branch_totals',
    label: 'View Branch Revenue Cards',
    description: 'View individual branch revenue sub-totals in the payments tab.',
    category: 'payments'
  },
  {
    key: 'payments.export',
    label: 'Export Payment Records',
    description: 'Export financial transactions to CSV, Excel, and accounting files.',
    category: 'payments'
  },
  {
    key: 'payments.reconcile',
    label: 'Verify & Reconcile Transfers',
    description: 'Verify InstaPay transfers, POS settlement batches, and bank deposit references without editing transaction totals.',
    category: 'payments'
  },
  {
    key: 'payments.view_debtors',
    label: 'View Debtors & Unpaid Balances',
    description: 'Access unpaid member balances, installment dues, and debtor follow-up lists.',
    category: 'payments'
  },

  // 2B. ACCOUNTING & FINANCE HUB
  {
    key: 'finance.view_hub',
    label: 'Access Accounting Hub',
    description: 'Open the dedicated Accounting & Finance Hub workspace.',
    category: 'finance'
  },
  {
    key: 'finance.manage_expenses',
    label: 'Manage Operating Expenses (OPEX)',
    description: 'Record and settle vendor bills, rent, utilities, maintenance contracts, and VAT/withholding tax invoices.',
    category: 'finance'
  },
  {
    key: 'finance.bank_reconciliation',
    label: 'Cash Safe, Bank Deposits & POS Matching',
    description: 'Reconcile cash drawer deposits to bank accounts, POS terminal MDR fees, and InstaPay batches.',
    category: 'finance'
  },
  {
    key: 'finance.view_pnl',
    label: 'View Monthly P&L & Cash Flow',
    description: 'View true Profit & Loss income statements, net profit, and tender cash-flow summaries.',
    category: 'finance'
  },
  {
    key: 'finance.view_deferred_revenue',
    label: 'View Deferred Revenue Schedule',
    description: 'Inspect unearned vs recognized monthly revenue across multi-month membership packages.',
    category: 'finance'
  },
  {
    key: 'finance.manage_vat_credit_notes',
    label: 'Manage 14% VAT & Credit Notes',
    description: 'Review monthly Output/Input VAT summaries, withholding tax, and issue refund credit notes.',
    category: 'finance'
  },
  {
    key: 'finance.view_payroll',
    label: 'Access Staff Payroll & Commissions',
    description: 'Run unified staff salary sheets, review coach PT payouts, and export sales rep commissions.',
    category: 'finance'
  },
  {
    key: 'finance.manage_ar_bnpl',
    label: 'Manage BNPL & Corporate Receivables',
    description: 'Track ValU, Sympl, Souhoola, and corporate deal aging & settlement batches.',
    category: 'finance'
  },
  {
    key: 'finance.export_journals',
    label: 'Export ERP Journal Entries',
    description: 'Configure chart of accounts and export balanced double-entry journals to CSV / Excel.',
    category: 'finance'
  },
  {
    key: 'finance.lock_period',
    label: 'Close & Lock Accounting Periods',
    description: 'Set the month-end close lock date preventing edits or deletions to closed transactions.',
    category: 'finance'
  },

  // 3. MEMBERS & CLIENT PROFILES
  {
    key: 'members.view',
    label: 'View Members Directory',
    description: 'Access the main members list and client profile overview cards.',
    category: 'members'
  },
  {
    key: 'members.view_all_branches',
    label: 'View All Branch Members',
    description: 'View members regardless of which home branch they registered at.',
    category: 'members'
  },
  {
    key: 'members.view_contact_info',
    label: 'View Contact Information',
    description: 'View unmasked phone numbers, email addresses, and emergency contacts.',
    category: 'members'
  },
  {
    key: 'members.create',
    label: 'Register New Members',
    description: 'Create new member profiles and add client records to the system.',
    category: 'members'
  },
  {
    key: 'members.edit_profile',
    label: 'Edit Member Details',
    description: 'Update name, date of birth, gender, home branch, and custom tags.',
    category: 'members'
  },
  {
    key: 'members.edit_status',
    label: 'Change Member Status',
    description: 'Manually set status between Active, Expired, Hold, and Inactive.',
    category: 'members'
  },
  {
    key: 'members.delete',
    label: 'Delete Member Records',
    description: 'Permanently delete member accounts and historical profile data.',
    category: 'members'
  },
  {
    key: 'members.blacklist',
    label: 'Blacklist / Reject Members',
    description: 'Move members or leads to Black-List (blocking check-in and dialing), restore accounts, and sync RedGITS Black-List.',
    category: 'members'
  },
  {
    key: 'members.manage_packages',
    label: 'Assign & Renew Packages',
    description: 'Attach new membership or PT packages directly to a member account.',
    category: 'members'
  },
  {
    key: 'members.reassign_sales_rep',
    label: 'Reassign Member Sales Rep',
    description: 'Change the permanently locked sales representative assigned to an existing gym member (Sales Manager only).',
    category: 'members'
  },
  {
    key: 'members.adjust_balances',
    label: 'Adjust Session Balances',
    description: 'Perform manual session balance credits/deductions with mandatory audit notes.',
    category: 'members'
  },
  {
    key: 'members.freeze',
    label: 'Apply Membership Freeze',
    description: 'Set temporary membership pause windows (travel, medical, personal).',
    category: 'members'
  },
  {
    key: 'members.create_portal_account',
    label: 'Create Portal Accounts',
    description: 'Provision member portal login accounts and mobile app access.',
    category: 'members'
  },
  {
    key: 'members.reset_password',
    label: 'Reset Member Password',
    description: 'Trigger password resets or update credentials for member portal logins.',
    category: 'members'
  },
  {
    key: 'members.assign_rfid',
    label: 'Assign RFID & Access Tags',
    description: 'Pair RFID key fobs, wristbands, or NFC tags to member profiles.',
    category: 'members'
  },
  {
    key: 'members.log_interactions',
    label: 'Log CRM Interactions & Notes',
    description: 'Write follow-up notes, phone call summaries, and member history comments.',
    category: 'members'
  },
  {
    key: 'members.export',
    label: 'Export Member Directory',
    description: 'Export member contact lists, active counts, and expiry lists.',
    category: 'members'
  },

  // 4. LEADS & SALES PIPELINE
  {
    key: 'leads.view_all',
    label: 'View All Gym Leads',
    description: 'View all prospective inquiries across all sales reps and branches.',
    category: 'leads'
  },
  {
    key: 'leads.view_assigned_only',
    label: 'View Assigned Leads Only',
    description: 'Restrict lead visibility strictly to inquiries assigned to the current user.',
    category: 'leads'
  },
  {
    key: 'leads.view_contact_info',
    label: 'View Lead Contact Info',
    description: 'View prospective lead phone numbers, WhatsApp links, and emails.',
    category: 'leads'
  },
  {
    key: 'leads.create',
    label: 'Add Prospective Leads',
    description: 'Record new lead inquiries from walk-ins, phone calls, or social campaigns.',
    category: 'leads'
  },
  {
    key: 'leads.import_bulk',
    label: 'Bulk Import Leads',
    description: 'Upload lead spreadsheets (CSV / Excel) into the CRM pipeline.',
    category: 'leads'
  },
  {
    key: 'leads.edit',
    label: 'Edit Lead Details',
    description: 'Update lead pipeline stage, interests, follow-up dates, and notes.',
    category: 'leads'
  },
  {
    key: 'leads.assign',
    label: 'Assign / Distribute Leads',
    description: 'Reassign leads between sales representatives (formerly can_assign_leads).',
    category: 'leads'
  },
  {
    key: 'leads.transfer',
    label: 'Transfer & Rotate Leads / Members',
    description: 'Access Transfer Leads multi-filter table, Change SalesMan, and Rotation Data.',
    category: 'leads'
  },
  {
    key: 'leads.convert',
    label: 'Convert Lead to Member',
    description: 'Promote qualified leads into active registered gym members.',
    category: 'leads'
  },
  {
    key: 'leads.delete',
    label: 'Delete Leads',
    description: 'Archive or permanently delete unqualified lead records.',
    category: 'leads'
  },
  {
    key: 'leads.export',
    label: 'Export Leads',
    description: 'Export leads and sales pipeline activity to CSV / Excel.',
    category: 'leads'
  },

  // 5. ATTENDANCE & CHECK-IN
  {
    key: 'attendance.view',
    label: 'View Attendance Logs',
    description: 'View real-time check-in stream and historical entry records.',
    category: 'attendance'
  },
  {
    key: 'attendance.checkin',
    label: 'Check-in Members',
    description: 'Perform check-in via search, barcode, RFID card, or QR scan.',
    category: 'attendance'
  },
  {
    key: 'attendance.checkin_guests',
    label: 'Check-in Drop-in Guests',
    description: 'Record trial participants and walk-in guest check-ins.',
    category: 'attendance'
  },
  {
    key: 'attendance.override_restrictions',
    label: 'Override Check-in Blocks',
    description: 'Admit members with expired, frozen, unpaid, or restricted access.',
    category: 'attendance'
  },
  {
    key: 'attendance.edit_records',
    label: 'Edit Attendance History',
    description: 'Correct timestamps or void mistaken check-in entries.',
    category: 'attendance'
  },
  {
    key: 'attendance.view_live_count',
    label: 'View Live Occupancy',
    description: 'Monitor real-time headcount on the gym floor across locations.',
    category: 'attendance'
  },
  {
    key: 'attendance.export',
    label: 'Export Attendance Data',
    description: 'Export check-in and attendance logs for auditing and reports.',
    category: 'attendance'
  },

  // 6. CLASSES & GROUP SCHEDULES
  {
    key: 'classes.view',
    label: 'View Class Timetables',
    description: 'Access the gym class schedules, timetables, and upcoming sessions.',
    category: 'classes'
  },
  {
    key: 'classes.manage_schedule',
    label: 'Create & Edit Classes',
    description: 'Build recurring schedules, assign instructors, and set room capacities.',
    category: 'classes'
  },
  {
    key: 'classes.cancel_class',
    label: 'Cancel Class Slots',
    description: 'Cancel scheduled class slots and trigger automated cancellation alerts.',
    category: 'classes'
  },
  {
    key: 'classes.book_member',
    label: 'Book Member into Class',
    description: 'Reserve class slots on behalf of gym members from the admin panel.',
    category: 'classes'
  },
  {
    key: 'classes.cancel_booking',
    label: 'Cancel Member Booking',
    description: 'Remove members from class rosters and manage waitlist auto-promotion.',
    category: 'classes'
  },
  {
    key: 'classes.override_capacity',
    label: 'Override Class Capacity',
    description: 'Force booking members into classes that have already reached maximum capacity.',
    category: 'classes'
  },
  {
    key: 'classes.view_roster',
    label: 'View Class Rosters',
    description: 'View registered member lists and attendee counts for each class.',
    category: 'classes'
  },
  {
    key: 'classes.mark_attendance',
    label: 'Mark Class Attendance',
    description: 'Check off member presence or mark no-shows during class sessions.',
    category: 'classes'
  },

  // 7. COACHES & PERSONAL TRAINING
  {
    key: 'coaches.view',
    label: 'View Coach Directory',
    description: 'View coach profiles, bio descriptions, and specialty tags.',
    category: 'coaches'
  },
  {
    key: 'coaches.manage_profiles',
    label: 'Manage Coach Profiles',
    description: 'Add new trainers, edit working hours, and deactivate coach accounts.',
    category: 'coaches'
  },
  {
    key: 'coaches.init_portal_login',
    label: 'Initialize Coach Portal Login',
    description: 'Create and initialize Coach Portal login credentials for trainers.',
    category: 'coaches'
  },
  {
    key: 'coaches.assign_members',
    label: 'Assign Members to Coaches',
    description: 'Assign or unassign club members to specific coaches and manage coach rosters.',
    category: 'coaches'
  },
  {
    key: 'coaches.schedule_pt',
    label: 'Schedule PT Sessions',
    description: 'Book 1-on-1, Partner, and Small Group training appointments.',
    category: 'coaches'
  },
  {
    key: 'coaches.cancel_pt',
    label: 'Cancel / Reschedule PT',
    description: 'Reschedule or cancel scheduled PT sessions.',
    category: 'coaches'
  },
  {
    key: 'coaches.complete_pt',
    label: 'Complete PT Sessions',
    description: 'Mark PT sessions completed and deduct sessions from client balances.',
    category: 'coaches'
  },
  {
    key: 'coaches.view_payouts',
    label: 'View Trainer Payouts',
    description: 'View coach commission calculations, completed hours, and payout tabs.',
    category: 'coaches'
  },
  {
    key: 'coaches.edit_payout_rates',
    label: 'Edit Payout & Commission Rates',
    description: 'Configure trainer compensation rates, tiered payouts, and per-session fees.',
    category: 'coaches'
  },

  // 8. PACKAGES & PRICING CATALOG
  {
    key: 'packages.view',
    label: 'View Packages Catalog',
    description: 'Browse available gym memberships, PT packages, and pass options.',
    category: 'packages'
  },
  {
    key: 'packages.create',
    label: 'Create New Packages',
    description: 'Create membership plans with session counts, validity days, and pricing.',
    category: 'packages'
  },
  {
    key: 'packages.edit',
    label: 'Edit Package Details',
    description: 'Update prices, validity durations, branch eligibility, and descriptions.',
    category: 'packages'
  },
  {
    key: 'packages.delete',
    label: 'Archive / Delete Packages',
    description: 'Deactivate or delete outdated packages from the catalog.',
    category: 'packages'
  },

  // 9. REPORTS & ANALYTICS
  {
    key: 'reports.view_basic',
    label: 'View Standard Reports',
    description: 'Access core gym activity, attendance summaries, and daily revenue reports.',
    category: 'reports'
  },
  {
    key: 'reports.view_advanced',
    label: 'View Advanced & Cohort Reports',
    description: 'Access executive analytics, retention curves, and revenue forecasting.',
    category: 'reports'
  },
  {
    key: 'reports.export_csv',
    label: 'Export CSV Data',
    description: 'Download raw data tables in CSV format.',
    category: 'reports'
  },
  {
    key: 'reports.export_pdf',
    label: 'Export PDF Reports',
    description: 'Generate branded PDF summary documents for management presentation.',
    category: 'reports'
  },
  {
    key: 'reports.export_excel',
    label: 'Export Excel (.xlsx)',
    description: 'Export styled multi-sheet Excel spreadsheets.',
    category: 'reports'
  },
  {
    key: 'reports.view_audit_logs',
    label: 'View Security Audit Trail',
    description: 'Inspect system change logs: who modified payments, members, or settings.',
    category: 'reports'
  },
  {
    key: 'reports.view_user_performance',
    label: 'View Staff Performance',
    description: 'View sales representative closing ratios and individual target completion.',
    category: 'reports'
  },

  // 10. CLUB OPERATIONS
  {
    key: 'operations.pos_juice_bar',
    label: 'Juice Bar & Merchandise POS',
    description: 'Record food, beverage, supplement, and pro-shop retail sales.',
    category: 'operations'
  },
  {
    key: 'operations.lockers',
    label: 'Locker Management',
    description: 'Assign, rent, inspect, and release gym member lockers.',
    category: 'operations'
  },
  {
    key: 'operations.lost_found',
    label: 'Lost & Found Registry',
    description: 'Log recovered gym floor items, track claims, and verify returns.',
    category: 'operations'
  },
  {
    key: 'operations.call_center',
    label: 'Call Center & Telephony',
    description: 'Access call center queues, daily call tasks, and contact outcomes.',
    category: 'operations'
  },
  {
    key: 'operations.complaints',
    label: 'Member Complaints & SLAs',
    description: 'Log member tickets, manage SLA resolution timers, and escalate to managers.',
    category: 'operations'
  },
  {
    key: 'operations.shift_handover',
    label: 'Shift Handover & Cash Drawer',
    description: 'Complete end-of-shift cash drawer reconciliations and notes.',
    category: 'operations'
  },
  {
    key: 'operations.manage_inventory',
    label: 'Manage Operations Inventory',
    description: 'Update stock levels, reorder alerts, and retail item catalog.',
    category: 'operations'
  },
  {
    key: 'operations.guest_invites',
    label: 'Guest Invites & Referrals',
    description: 'Access Guest Invites & Leads tab in Club Operations.',
    category: 'operations'
  },
  {
    key: 'operations.petty_cash',
    label: 'Petty Cash & Expenses',
    description: 'Access Petty Cash & Expenses tab in Club Operations.',
    category: 'operations'
  },
  {
    key: 'operations.workout_library',
    label: 'Workout Library',
    description: 'Access the Workout Library module.',
    category: 'operations'
  },
  {
    key: 'operations.quotes',
    label: 'Price Quotes Generator',
    description: 'Access the Quotes generator module.',
    category: 'operations'
  },
  {
    key: 'operations.club_manuals',
    label: 'Club Manuals & SOPs',
    description: 'Access department manuals and Club SOPs.',
    category: 'operations'
  },
  {
    key: 'tasks.view',
    label: 'View Tasks',
    description: 'Access the Tasks board and assigned tasks.',
    category: 'operations'
  },
  {
    key: 'tasks.assign',
    label: 'Assign Tasks',
    description: 'Create and assign tasks to staff members.',
    category: 'operations'
  },
  {
    key: 'tasks.manage_templates',
    label: 'Manage Task Templates',
    description: 'Create and edit recurring task templates.',
    category: 'operations'
  },

  // 11. SETTINGS & ADMINISTRATION
  {
    key: 'settings.access',
    label: 'Access Settings Portal',
    description: 'Open the main system settings and configuration panel.',
    category: 'settings'
  },
  {
    key: 'settings.branding',
    label: 'Edit Gym Branding',
    description: 'Change gym logos, brand colors, club name, and portal hero assets.',
    category: 'settings'
  },
  {
    key: 'settings.branches',
    label: 'Manage Gym Branches',
    description: 'Add new locations, modify branch addresses, and configure branch gates.',
    category: 'settings'
  },
  {
    key: 'settings.manage_users',
    label: 'Manage Staff Accounts',
    description: 'Invite new staff, edit accounts, set roles, and manage passwords.',
    category: 'settings'
  },
  {
    key: 'settings.manage_permissions',
    label: 'Manage Permission Templates',
    description: 'Create, edit, clone, and configure granular permission templates.',
    category: 'settings'
  },
  {
    key: 'settings.assign_templates',
    label: 'Assign User Permissions',
    description: 'Assign templates and configure custom permission overrides on staff users.',
    category: 'settings'
  },
  {
    key: 'settings.booking_rules',
    label: 'Configure Booking Rules',
    description: 'Set booking lead times, cancellation deadlines, and penalty policies.',
    category: 'settings'
  },
  {
    key: 'settings.system_tools',
    label: 'System Maintenance & Tools',
    description: 'Run package recalculation, data repair, cache flush, and sync utilities.',
    category: 'settings'
  }
];

// Helper lookup map for all permissions
export const PERMISSION_BY_KEY: Record<string, PermissionDefinition> = PERMISSION_DEFINITIONS.reduce((acc, def) => {
  acc[def.key] = def;
  return acc;
}, {} as Record<string, PermissionDefinition>);

// Build an "all true" permission dictionary
export const ALL_PERMISSIONS_TRUE: Record<string, boolean> = PERMISSION_DEFINITIONS.reduce((acc, def) => {
  acc[def.key] = true;
  return acc;
}, {} as Record<string, boolean>);

// Build an "all false" permission dictionary
export const ALL_PERMISSIONS_FALSE: Record<string, boolean> = PERMISSION_DEFINITIONS.reduce((acc, def) => {
  acc[def.key] = false;
  return acc;
}, {} as Record<string, boolean>);

/**
 * Standard default permission sets for common gym staff roles.
 */
export const DEFAULT_ROLE_PERMISSIONS: Record<UserRole, Record<string, boolean>> = {
  super_admin: { ...ALL_PERMISSIONS_TRUE },
  crm_admin: { ...ALL_PERMISSIONS_TRUE },
  admin: { ...ALL_PERMISSIONS_TRUE },
  manager: {
    ...ALL_PERMISSIONS_TRUE,
    // P0-2 Hardening: untemplated managers never inherit destructive financial or permission-admin tools
    'payments.delete': false,
    'payments.edit_amount': false,
    'payments.refund': false,
    'members.delete': false,
    'members.adjust_balances': false,
    'packages.delete': false,
    'coaches.edit_payout_rates': false,
    'settings.manage_permissions': false,
    'settings.assign_templates': false,
    'settings.system_tools': false
  },
  rep: {
    ...ALL_PERMISSIONS_FALSE,
    'dashboard.view': true,
    'dashboard.view_rep_breakdown': true,
    'payments.view': true,
    'payments.create': true,
    'payments.create_guest': true,
    'payments.print_receipt': true,
    'members.view': true,
    'members.view_contact_info': true,
    'members.create': true,
    'members.edit_profile': true,
    'members.manage_packages': true,
    'members.log_interactions': true,
    'leads.view_all': true,
    'leads.view_contact_info': true,
    'leads.create': true,
    'leads.edit': true,
    'leads.convert': true,
    'attendance.view': true,
    'attendance.checkin': true,
    'classes.view': true,
    'classes.book_member': true,
    'packages.view': true,
    'reports.view_basic': true,
    'operations.call_center': true,
    'operations.complaints': true,
    'operations.guest_invites': true,
    'operations.workout_library': true,
    'operations.club_manuals': true,
    'tasks.view': true
  },
  fitness_manager: {
    ...ALL_PERMISSIONS_FALSE,
    'dashboard.view': true,
    'dashboard.view_financials': true,
    'dashboard.view_attendance_trends': true,
    'payments.view': true,
    'classes.view': true,
    'classes.view_roster': true,
    'classes.manage_schedule': true,
    'classes.cancel_class': true,
    'classes.mark_attendance': true,
    'classes.book_member': true,
    'classes.cancel_booking': true,
    'classes.override_capacity': true,
    'coaches.view': true,
    'coaches.manage_profiles': true,
    'coaches.init_portal_login': true,
    'coaches.assign_members': true,
    'coaches.schedule_pt': true,
    'coaches.cancel_pt': true,
    'coaches.complete_pt': true,
    'coaches.view_payouts': true,
    'coaches.edit_payout_rates': true,
    'members.view': true,
    'members.view_contact_info': true,
    'members.edit_profile': true,
    'members.manage_packages': true,
    'members.adjust_balances': true,
    'members.freeze': true,
    'leads.view_all': true,
    'leads.view_contact_info': true,
    'attendance.view': true,
    'attendance.checkin': true,
    'packages.view': true,
    'reports.view_basic': true,
    'reports.view_user_performance': true
  },
  studio_manager: {
    ...ALL_PERMISSIONS_FALSE,
    'classes.view': true,
    'classes.view_roster': true,
    'classes.manage_schedule': true,
    'classes.cancel_class': true,
    'classes.mark_attendance': true,
    'classes.book_member': true,
    'classes.cancel_booking': true,
    'classes.override_capacity': true,
    'coaches.view': true,
    'members.view': true,
    'attendance.view': true,
    'reports.view_basic': true
  },
  coach: {
    ...ALL_PERMISSIONS_FALSE,
    'classes.view': true,
    'classes.view_roster': true,
    'classes.mark_attendance': true,
    'coaches.view': true,
    'coaches.schedule_pt': true,
    'coaches.cancel_pt': true,
    'coaches.complete_pt': true,
    'coaches.view_payouts': true,
    'members.view': false,
    'attendance.view': true,
    'operations.workout_library': true,
    'tasks.view': true
  },
  kitchen: {
    ...ALL_PERMISSIONS_FALSE,
    'operations.pos_juice_bar': true
  },
  client: {
    ...ALL_PERMISSIONS_FALSE
  }
};

export const SALES_REP_FRONT_DESK_TEMPLATE_ID = 'sys-sales-rep-front-desk';

export function getSystemTemplateId(name: string): string {
  const slugId = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
  return `sys-${slugId}`;
}

/**
 * Pre-configured Built-in System Templates that can be seeded or used directly.
 */
export const DEFAULT_SYSTEM_TEMPLATES: Omit<PermissionTemplate, 'id' | 'createdAt' | 'updatedAt'>[] = [
  {
    name: 'Super Admin',
    description: 'Unrestricted access to all gym branches, financial records, audit logs, and settings.',
    isSystem: true,
    baseRole: 'super_admin',
    permissions: { ...ALL_PERMISSIONS_TRUE }
  },
  {
    name: 'CEO',
    description: 'Full executive and unrestricted access to all gym branches, financials, memberships, services, and system settings.',
    isSystem: true,
    baseRole: 'manager',
    permissions: { ...ALL_PERMISSIONS_TRUE }
  },
  {
    name: 'General Manager',
    description: 'Complete operational management, staff oversight, full financial analytics, and approvals.',
    isSystem: true,
    baseRole: 'manager',
    permissions: { ...ALL_PERMISSIONS_TRUE }
  },
  {
    name: 'Front Desk / Receptionist',
    description: 'Check-in scanning, guest walk-ins, class bookings, member registration, locker rentals, and juice bar POS.',
    isSystem: true,
    baseRole: 'rep',
    permissions: {
      ...ALL_PERMISSIONS_FALSE,
      'dashboard.view': true,
      'dashboard.view_attendance_trends': true,
      'dashboard.view_global': true,
      'payments.view': true,
      'payments.view_all_branches': true,
      'payments.create': true,
      'payments.create_guest': true,
      'payments.print_receipt': true,
      'members.view': true,
      'members.view_all_branches': true,
      'members.create': true,
      'members.edit_profile': true,
      'members.view_contact_info': true,
      'members.manage_packages': true,
      'members.log_interactions': true,
      'members.assign_rfid': true,
      'members.create_portal_account': true,
      'members.reset_password': true,
      'attendance.view': true,
      'attendance.checkin': true,
      'attendance.checkin_guests': true,
      'attendance.view_live_count': true,
      'classes.view': true,
      'classes.book_member': true,
      'classes.cancel_booking': true,
      'classes.view_roster': true,
      'classes.mark_attendance': true,
      'packages.view': true,
      'packages.create': true,
      'operations.pos_juice_bar': true,
      'operations.lockers': true,
      'operations.lost_found': true,
      'operations.complaints': true,
      'operations.guest_invites': true,
      'operations.petty_cash': true,
      'operations.shift_handover': true,
      'tasks.view': true
    }
  },
  {
    name: 'Sales Rep / Front Desk',
    description: 'Focused Front Desk & Sales Rep access: Dashboard, Notifications, Calendar, Check-in, Packages (view & add), Operations (Smart Lockers only), Lost & Found, Complaints, Members, Tasks, Payments, and Basic Reports.',
    isSystem: true,
    baseRole: 'rep',
    permissions: {
      ...ALL_PERMISSIONS_FALSE,
      // Dashboard (Global view for shift closing daily revenue summary)
      'dashboard.view': true,
      'dashboard.view_global': true,
      'dashboard.view_attendance_trends': true,
      // Members
      'members.view': true,
      'members.view_all_branches': true,
      'members.create': true,
      'members.edit_profile': true,
      'members.view_contact_info': true,
      'members.manage_packages': true,
      'members.log_interactions': true,
      'members.assign_rfid': true,
      'members.create_portal_account': true,
      'members.reset_password': true,
      // Check-in
      'attendance.view': true,
      'attendance.checkin': true,
      'attendance.checkin_guests': true,
      'attendance.view_live_count': true,
      // Calendar (read-only schedule; NOT Bookings, NOT Class Manager)
      'classes.view': true,
      // Packages (view & add new packages; cannot edit/delete existing catalog items)
      'packages.view': true,
      'packages.create': true,
      // Payments
      'payments.view': true,
      'payments.view_all_branches': true,
      'payments.create': true,
      'payments.create_guest': true,
      'payments.print_receipt': true,
      // Operations -> ONLY Smart Lockers
      'operations.lockers': true,
      // Lost & Found + Complaints
      'operations.lost_found': true,
      'operations.complaints': true,
      // Tasks
      'tasks.view': true,
      // Basic Reports (P1-3: removed audit logs from rep/front desk)
      'reports.view_basic': true
    }
  },
  {
    name: 'Sales Representative',
    description: 'Lead generation, sales pipeline follow-ups, trial bookings, and package checkout.',
    isSystem: true,
    baseRole: 'rep',
    permissions: {
      ...ALL_PERMISSIONS_FALSE,
      'dashboard.view': true,
      'dashboard.view_rep_breakdown': true,
      'payments.view': true,
      'payments.create': true,
      'payments.create_guest': true,
      'payments.print_receipt': true,
      'members.view': true,
      'members.view_contact_info': true,
      'members.create': true,
      'members.edit_profile': true,
      'members.manage_packages': true,
      'members.log_interactions': true,
      'leads.view_all': true,
      'leads.view_contact_info': true,
      'leads.create': true,
      'leads.edit': true,
      'leads.convert': true,
      'classes.view': true,
      'classes.book_member': true,
      'packages.view': true,
      'reports.view_basic': true,
      'operations.call_center': true
    }
  },
  {
    name: 'Sales Manager',
    description: 'Lead distribution, sales quota monitoring, rep re-assignments, package management, freezing, check-ins, and membership revenue analytics.',
    isSystem: true,
    baseRole: 'manager',
    permissions: {
      ...ALL_PERMISSIONS_FALSE,
      'dashboard.view': true,
      'dashboard.view_financials': true,
      'dashboard.view_rep_breakdown': true,
      'dashboard.view_attendance_trends': true,
      'dashboard.view_retention_metrics': true,
      'dashboard.view_global': true,
      'payments.view': true,
      'payments.create': true,
      'payments.create_guest': true,
      'payments.edit': true,
      'payments.apply_discount': true,
      'payments.print_receipt': true,
      'payments.view_branch_totals': true,
      'payments.export': true,
      'payments.hold_freeze': true,
      'payments.release_hold': true,
      'payments.upgrade': true,
      'members.view': true,
      'members.view_all_branches': true,
      'members.view_contact_info': true,
      'members.create': true,
      'members.edit_profile': true,
      'members.edit_status': true,
      'members.manage_packages': true,
      'members.reassign_sales_rep': true,
      'members.freeze': true,
      'members.log_interactions': true,
      'members.export': true,
      'leads.view_all': true,
      'leads.view_contact_info': true,
      'leads.create': true,
      'leads.import_bulk': true,
      'leads.edit': true,
      'leads.assign': true,
      'leads.transfer': true,
      'leads.convert': true,
      'leads.export': true,
      'members.blacklist': true,
      'attendance.view': true,
      'attendance.checkin': true,
      'attendance.checkin_guests': true,
      'attendance.export': true,
      'packages.view': true,
      'packages.edit': true,
      'reports.view_basic': true,
      'reports.view_advanced': true,
      'reports.view_user_performance': true,
      'reports.export_csv': true,
      'reports.export_pdf': true,
      'reports.export_excel': true,
      'operations.call_center': true,
      'operations.quotes': true,
      'tasks.view': true,
      'tasks.assign': true
    }
  },
  {
    name: 'Fitness Manager',
    description: 'Trainer targets, commissions & salaries, PT package freezing, session controls (+/- / delete / reset), workout approvals, and services revenue.',
    isSystem: true,
    baseRole: 'fitness_manager',
    permissions: {
      ...ALL_PERMISSIONS_FALSE,
      'dashboard.view': true,
      'dashboard.view_financials': true,
      'dashboard.view_attendance_trends': true,
      'payments.view': true,
      'members.view': true,
      'members.view_contact_info': true,
      'members.edit_profile': true,
      'members.manage_packages': true,
      'members.adjust_balances': true,
      'members.freeze': true,
      'attendance.view': true,
      'attendance.checkin': true,
      'classes.view': true,
      'classes.manage_schedule': true,
      'classes.cancel_class': true,
      'classes.book_member': true,
      'classes.cancel_booking': true,
      'classes.override_capacity': true,
      'classes.view_roster': true,
      'classes.mark_attendance': true,
      'coaches.view': true,
      'coaches.manage_profiles': true,
      'coaches.init_portal_login': true,
      'coaches.assign_members': true,
      'coaches.schedule_pt': true,
      'coaches.cancel_pt': true,
      'coaches.complete_pt': true,
      'coaches.view_payouts': true,
      'coaches.edit_payout_rates': true,
      'packages.view': true,
      'reports.view_basic': true,
      'reports.view_user_performance': true
    }
  },
  {
    name: 'Studio Manager',
    description: 'Manages Group Classes schedule, rosters, instructor no-show tracking, class analytics, and confidential class feedback under Fitness Manager oversight.',
    isSystem: true,
    baseRole: 'studio_manager',
    permissions: {
      ...ALL_PERMISSIONS_FALSE,
      'classes.view': true,
      'classes.view_roster': true,
      'classes.manage_schedule': true,
      'classes.cancel_class': true,
      'classes.mark_attendance': true,
      'classes.book_member': true,
      'classes.cancel_booking': true,
      'classes.override_capacity': true,
      'coaches.view': true,
      'members.view': true,
      'attendance.view': true,
      'reports.view_basic': true
    }
  },
  {
    name: 'SGF Academy Owner',
    description: 'Dedicated access to SGF / MMA Academy classes, schedules, bookings, SGF trainers, MMA PT, and SGF/MMA revenue & targets.',
    isSystem: true,
    baseRole: 'manager',
    permissions: {
      ...ALL_PERMISSIONS_FALSE,
      'dashboard.view': true,
      'dashboard.view_financials': true,
      'payments.view': true,
      'classes.view': true,
      'classes.manage_schedule': true,
      'classes.cancel_class': true,
      'classes.book_member': true,
      'classes.cancel_booking': true,
      'classes.view_roster': true,
      'classes.mark_attendance': true,
      'coaches.view': true,
      'coaches.manage_profiles': true,
      'coaches.init_portal_login': true,
      'coaches.assign_members': true,
      'coaches.schedule_pt': true,
      'coaches.complete_pt': true,
      'members.view': true,
      'members.view_contact_info': true,
      'reports.view_basic': true
    }
  },
  {
    name: 'Nutritionist',
    description: 'Manage nutritionist availability schedule, view booked members and nutrition payments, and create member dietary plans & body metrics.',
    isSystem: true,
    baseRole: 'rep',
    permissions: {
      ...ALL_PERMISSIONS_FALSE,
      'members.view': true,
      'members.view_contact_info': true,
      'payments.view': true,
      'reports.view_basic': true
    }
  },
  {
    name: 'Kitchen (Earth\'s Kitchen)',
    description: 'Dedicated Kitchen Kiosk access to receive mobile orders, view member ID/name/photo/phone, and notify members when orders are ready.',
    isSystem: true,
    baseRole: 'kitchen',
    permissions: {
      ...ALL_PERMISSIONS_FALSE,
      'operations.pos_juice_bar': true
    }
  },
  {
    name: 'Head Coach / Fitness Director',
    description: 'Class schedule builder, trainer assignments, session rosters, and PT tracking.',
    isSystem: true,
    baseRole: 'coach',
    permissions: {
      ...ALL_PERMISSIONS_FALSE,
      'dashboard.view': true,
      'dashboard.view_attendance_trends': true,
      'members.view': true,
      'attendance.view': true,
      'attendance.checkin': true,
      'classes.view': true,
      'classes.manage_schedule': true,
      'classes.cancel_class': true,
      'classes.book_member': true,
      'classes.cancel_booking': true,
      'classes.override_capacity': true,
      'classes.view_roster': true,
      'classes.mark_attendance': true,
      'coaches.view': true,
      'coaches.manage_profiles': true,
      'coaches.init_portal_login': true,
      'coaches.assign_members': true,
      'coaches.schedule_pt': true,
      'coaches.cancel_pt': true,
      'coaches.complete_pt': true,
      'coaches.view_payouts': true,
      'members.edit_profile': true,
      'packages.view': true,
      'operations.workout_library': true,
      'reports.view_basic': true
    }
  },
  {
    name: 'Personal Trainer / Coach',
    description: 'Personal training appointments, class rosters, attendance marking, and earnings overview.',
    isSystem: true,
    baseRole: 'coach',
    permissions: {
      ...ALL_PERMISSIONS_FALSE,
      'classes.view': true,
      'classes.view_roster': true,
      'classes.mark_attendance': true,
      'coaches.view': true,
      'coaches.schedule_pt': true,
      'coaches.cancel_pt': true,
      'coaches.complete_pt': true,
      'coaches.view_payouts': true,
      'members.view': false,
      'attendance.view': true,
      'operations.workout_library': true
    }
  },
  {
    name: 'Accountant / Finance Officer',
    description: 'Accounting & finance workspace: P&L, bank/POS/InstaPay reconciliation, OPEX & vendor bills, debtors/BNPL, 14% VAT & credit notes, payroll, period close, and audit trail (segregated from live POS editing/deleting).',
    isSystem: true,
    baseRole: 'rep',
    permissions: {
      ...ALL_PERMISSIONS_FALSE,
      'dashboard.view': true,
      'dashboard.view_financials': true,
      'dashboard.view_global': true,
      'dashboard.view_rep_breakdown': true,
      'dashboard.export_stats': true,
      'payments.view': true,
      'payments.view_all_branches': true,
      'payments.print_receipt': true,
      'payments.view_branch_totals': true,
      'payments.export': true,
      'payments.refund': true,
      'payments.reconcile': true,
      'payments.view_debtors': true,
      'members.view': true,
      'members.view_all_branches': true,
      'members.export': true,
      'packages.view': true,
      'reports.view_basic': true,
      'reports.view_advanced': true,
      'reports.export_csv': true,
      'reports.export_excel': true,
      'reports.export_pdf': true,
      'reports.view_audit_logs': true,
      'reports.view_user_performance': true,
      'coaches.view': true,
      'coaches.view_payouts': true,
      'operations.petty_cash': true,
      'operations.shift_handover': true,
      'operations.club_manuals': true,
      'tasks.view': true,
      'finance.view_hub': true,
      'finance.manage_expenses': true,
      'finance.bank_reconciliation': true,
      'finance.view_pnl': true,
      'finance.view_deferred_revenue': true,
      'finance.manage_vat_credit_notes': true,
      'finance.view_payroll': true,
      'finance.manage_ar_bnpl': true,
      'finance.export_journals': true,
      'finance.lock_period': true
    }
  },
  {
    name: 'Financial Manager',
    description: 'Department lead for accounting approvals, refunds, credit-note sign-off, coach commission rates, period locks, and full ledger verification.',
    isSystem: true,
    baseRole: 'rep',
    permissions: {
      ...ALL_PERMISSIONS_FALSE,
      'dashboard.view': true,
      'dashboard.view_financials': true,
      'dashboard.view_global': true,
      'dashboard.view_rep_breakdown': true,
      'dashboard.export_stats': true,
      'payments.view': true,
      'payments.view_all_branches': true,
      'payments.edit': true,
      'payments.edit_amount': true,
      'payments.refund': true,
      'payments.hold_freeze': true,
      'payments.release_hold': true,
      'payments.print_receipt': true,
      'payments.view_branch_totals': true,
      'payments.export': true,
      'payments.reconcile': true,
      'payments.view_debtors': true,
      'members.view': true,
      'members.view_all_branches': true,
      'members.export': true,
      'coaches.view': true,
      'coaches.view_payouts': true,
      'coaches.edit_payout_rates': true,
      'packages.view': true,
      'reports.view_basic': true,
      'reports.view_advanced': true,
      'reports.export_csv': true,
      'reports.export_pdf': true,
      'reports.export_excel': true,
      'reports.view_audit_logs': true,
      'reports.view_user_performance': true,
      'operations.petty_cash': true,
      'operations.shift_handover': true,
      'operations.club_manuals': true,
      'tasks.view': true,
      'tasks.assign': true,
      'finance.view_hub': true,
      'finance.manage_expenses': true,
      'finance.bank_reconciliation': true,
      'finance.view_pnl': true,
      'finance.view_deferred_revenue': true,
      'finance.manage_vat_credit_notes': true,
      'finance.view_payroll': true,
      'finance.manage_ar_bnpl': true,
      'finance.export_journals': true,
      'finance.lock_period': true
    }
  },
  {
    name: 'Operations / Floor Manager',
    description: 'Club floor readiness, lockers, maintenance, lost & found, complaints, checklists, and gate oversight.',
    isSystem: true,
    baseRole: 'rep',
    permissions: {
      ...ALL_PERMISSIONS_FALSE,
      'dashboard.view': true,
      'dashboard.view_attendance_trends': true,
      'members.view': true,
      'members.view_all_branches': true,
      'members.log_interactions': true,
      'attendance.view': true,
      'attendance.checkin': true,
      'attendance.checkin_guests': true,
      'attendance.override_restrictions': true,
      'attendance.view_live_count': true,
      'attendance.export': true,
      'classes.view': true,
      'classes.view_roster': true,
      'coaches.view': true,
      'packages.view': true,
      'reports.view_basic': true,
      'reports.view_user_performance': true,
      'operations.lockers': true,
      'operations.lost_found': true,
      'operations.complaints': true,
      'operations.shift_handover': true,
      'operations.manage_inventory': true,
      'operations.guest_invites': true,
      'operations.petty_cash': true,
      'operations.club_manuals': true,
      'tasks.view': true,
      'tasks.assign': true,
      'tasks.manage_templates': true
    }
  },
  {
    name: 'Experience Manager',
    description: 'Member hospitality, complaints resolution, retention follow-ups, guest passes, and studio bookings.',
    isSystem: true,
    baseRole: 'rep',
    permissions: {
      ...ALL_PERMISSIONS_FALSE,
      'dashboard.view': true,
      'dashboard.view_attendance_trends': true,
      'dashboard.view_retention_metrics': true,
      'members.view': true,
      'members.view_all_branches': true,
      'members.view_contact_info': true,
      'members.edit_profile': true,
      'members.log_interactions': true,
      'attendance.view': true,
      'attendance.checkin_guests': true,
      'attendance.view_live_count': true,
      'classes.view': true,
      'classes.book_member': true,
      'classes.cancel_booking': true,
      'classes.view_roster': true,
      'coaches.view': true,
      'packages.view': true,
      'reports.view_basic': true,
      'operations.complaints': true,
      'operations.lost_found': true,
      'operations.guest_invites': true,
      'operations.club_manuals': true,
      'tasks.view': true,
      'tasks.assign': true
    }
  },
  {
    name: 'Marketing Team',
    description: 'Marketing manager, content creator, and graphic designer access: campaigns, retention stats, quotes, and lead capture without financial mutation.',
    isSystem: true,
    baseRole: 'rep',
    permissions: {
      ...ALL_PERMISSIONS_FALSE,
      'dashboard.view': true,
      'dashboard.view_attendance_trends': true,
      'dashboard.view_retention_metrics': true,
      'leads.view_all': true,
      'leads.create': true,
      'leads.edit': true,
      'leads.import_bulk': true,
      'classes.view': true,
      'packages.view': true,
      'operations.quotes': true,
      'tasks.view': true
    }
  },
  {
    name: 'Facility / Maintenance & Housekeeping',
    description: 'Least-privilege facility scope: lockers, lost & found, inventory, shift handover, and checklists with zero member PII or payments.',
    isSystem: true,
    baseRole: 'rep',
    permissions: {
      ...ALL_PERMISSIONS_FALSE,
      'dashboard.view': true,
      'operations.lockers': true,
      'operations.lost_found': true,
      'operations.manage_inventory': true,
      'operations.shift_handover': true,
      'tasks.view': true
    }
  },
  {
    name: 'Legal Counsel',
    description: 'Contract governance, compliance review, incident oversight, and club manuals without POS mutation.',
    isSystem: true,
    baseRole: 'rep',
    permissions: {
      ...ALL_PERMISSIONS_FALSE,
      'dashboard.view': true,
      'members.view': true,
      'packages.view': true,
      'reports.view_basic': true,
      'reports.view_audit_logs': true,
      'operations.complaints': true,
      'operations.quotes': true,
      'operations.club_manuals': true,
      'tasks.view': true,
      'tasks.assign': true
    }
  }
];

const JOB_TITLE_TEMPLATE_SLUG_MAP: Record<string, string> = {
  'ceo': 'sys-ceo',
  'general manager': 'sys-general-manager',
  'operations manager': 'sys-operations-floor-manager',
  'floor manager i': 'sys-operations-floor-manager',
  'floor manager ii': 'sys-operations-floor-manager',
  'maintenance': 'sys-facility-maintenance-housekeeping',
  'housekeeping': 'sys-facility-maintenance-housekeeping',
  'male housekeeping': 'sys-facility-maintenance-housekeeping',
  'female housekeeping': 'sys-facility-maintenance-housekeeping',
  'kitchen': 'sys-kitchen-earth-s-kitchen',
  'marketing manager': 'sys-marketing-team',
  'content creator': 'sys-marketing-team',
  'graphic designer': 'sys-marketing-team',
  'experience manager': 'sys-experience-manager',
  'front desk': 'sys-front-desk-receptionist',
  'fitness manager': 'sys-fitness-manager',
  'studio manager': 'sys-studio-manager',
  'sgf academy owner': 'sys-sgf-academy-owner',
  'nutritionist': 'sys-nutritionist',
  'zone head': 'sys-head-coach-fitness-director',
  'full-time trainer': 'sys-personal-trainer-coach',
  'part-time trainer': 'sys-personal-trainer-coach',
  'senior coach': 'sys-personal-trainer-coach',
  'coach': 'sys-personal-trainer-coach',
  'junior coach': 'sys-personal-trainer-coach',
  'financial manager': 'sys-financial-manager',
  'accountant': 'sys-accountant-finance-officer',
  'sales manager': 'sys-sales-manager',
  'assistant sales manager': 'sys-sales-manager',
  'client relationship manager': 'sys-sales-representative',
  'sales representative': 'sys-sales-representative',
  'legal counsel': 'sys-legal-counsel'
};

export function getRecommendedTemplateIdForJobTitle(jobTitle?: string | null): string | null {
  const key = String(jobTitle || '').trim().toLowerCase();
  if (!key) return null;
  return JOB_TITLE_TEMPLATE_SLUG_MAP[key] || null;
}

/**
 * Check if a user possesses a specific permission.
 * Evaluates:
 * 1. Super admin / CRM admin -> always true
 * 2. User custom explicit overrides (customPermissions)
 * 3. Assigned PermissionTemplate (permissionTemplateId)
 * 4. Default role permission set
 * 5. Legacy boolean flags (backward compatibility)
 */
export function hasPermission(
  user: User | null | undefined,
  permissionKey: string,
  templatesMap?: Record<string, PermissionTemplate>
): boolean {
  if (!user) return false;

  const role = user.role;

  // 1. Super Admins, CRM Admins, CEO, and General Manager have unrestricted power
  if (role === 'super_admin' || role === 'crm_admin' || isGeneralManagerOrCEO(user)) {
    return true;
  }

  // 2. Explicit custom user-level override takes precedence
  if (user.customPermissions && typeof user.customPermissions[permissionKey] === 'boolean') {
    return user.customPermissions[permissionKey];
  }

  // 2b. Quick per-user toggle flags for Transfer Leads & Blacklist
  if (permissionKey === 'leads.transfer' && typeof user.can_transfer_leads === 'boolean') {
    return user.can_transfer_leads;
  }
  if (permissionKey === 'members.blacklist' && typeof user.can_blacklist_members === 'boolean') {
    return user.can_blacklist_members;
  }

  // 3. Check assigned Permission Template (or auto-matched INZAN jobTitle template)
  const effectiveTemplateId =
    user.permissionTemplateId || getRecommendedTemplateIdForJobTitle(user.jobTitle);
  const builtInSystemTemplate = effectiveTemplateId
    ? DEFAULT_SYSTEM_TEMPLATES.find(t => getSystemTemplateId(t.name) === effectiveTemplateId)
    : undefined;
  const resolvedTemplate = effectiveTemplateId
    ? (templatesMap?.[effectiveTemplateId] || builtInSystemTemplate)
    : undefined;

  if (resolvedTemplate && resolvedTemplate.permissions) {
    const templatePerm = resolvedTemplate.permissions[permissionKey];
    if (typeof templatePerm === 'boolean') {
      return templatePerm;
    }
    const builtInPerm = builtInSystemTemplate?.permissions?.[permissionKey];
    if (typeof builtInPerm === 'boolean') {
      return builtInPerm;
    }
  }

  // Inzan restriction: untemplated Sales Reps cannot check in members, whereas Sales Manager or explicit templates can
  if (permissionKey === 'attendance.checkin' && isSalesRepOnly(user)) {
    return false;
  }

  // 3b. Role/Title-aware safeguards for untemplated Front Desk, Sales Manager, and Fitness Manager
  // Even while permissionTemplates are loading from Firestore, ensure untemplated roles have their essential access:
  if (
    !resolvedTemplate &&
    user.permissionTemplateId !== SALES_REP_FRONT_DESK_TEMPLATE_ID &&
    isFrontDeskUser(user) &&
    [
      'dashboard.view',
      'dashboard.view_attendance_trends',
      'dashboard.view_global',
      'payments.view',
      'payments.view_all_branches',
      'payments.create',
      'payments.create_guest',
      'payments.print_receipt',
      'members.view',
      'members.view_all_branches',
      'members.create',
      'members.edit_profile',
      'members.view_contact_info',
      'members.manage_packages',
      'members.log_interactions',
      'members.assign_rfid',
      'members.create_portal_account',
      'members.reset_password',
      'attendance.view',
      'attendance.checkin',
      'attendance.checkin_guests',
      'attendance.view_live_count',
      'classes.view',
      'classes.book_member',
      'classes.cancel_booking',
      'classes.view_roster',
      'classes.mark_attendance',
      'packages.view',
      'packages.create',
      'operations.pos_juice_bar',
      'operations.lockers',
      'operations.lost_found',
      'operations.shift_handover'
    ].includes(permissionKey)
  ) {
    return true;
  }

  if (
    isSalesManagerUser(user) &&
    [
      'dashboard.view',
      'dashboard.view_financials',
      'dashboard.view_rep_breakdown',
      'dashboard.view_attendance_trends',
      'dashboard.view_retention_metrics',
      'dashboard.view_global',
      'payments.view',
      'payments.view_all_branches',
      'payments.create',
      'payments.create_guest',
      'payments.edit',
      'payments.print_receipt',
      'payments.view_branch_totals',
      'members.view',
      'members.view_all_branches',
      'members.view_contact_info',
      'members.create',
      'members.edit_profile',
      'members.manage_packages',
      'members.freeze',
      'payments.upgrade',
      'members.reassign_sales_rep',
      'members.log_interactions',
      'leads.view_all',
      'leads.view_contact_info',
      'leads.create',
      'leads.edit',
      'leads.assign',
      'leads.transfer',
      'leads.convert',
      'members.blacklist',
      'attendance.view',
      'attendance.checkin',
      'attendance.checkin_guests',
      'attendance.view_live_count',
      'classes.view',
      'classes.book_member',
      'packages.view',
      'reports.view_basic',
      'reports.view_advanced',
      'operations.call_center'
    ].includes(permissionKey)
  ) {
    return true;
  }

  if (
    isFitnessManagerUser(user) &&
    [
      'dashboard.view',
      'dashboard.view_global',
      'dashboard.view_attendance_trends',
      'members.view',
      'members.view_all_branches',
      'members.view_contact_info',
      'members.edit_profile',
      'members.manage_packages',
      'members.adjust_balances',
      'members.freeze',
      'attendance.view',
      'classes.view',
      'classes.manage_schedule',
      'classes.cancel_class',
      'classes.book_member',
      'classes.cancel_booking',
      'classes.override_capacity',
      'classes.view_roster',
      'classes.mark_attendance',
      'coaches.view',
      'coaches.manage_profiles',
      'coaches.init_portal_login',
      'coaches.assign_members',
      'coaches.schedule_pt',
      'coaches.cancel_pt',
      'coaches.complete_pt',
      'coaches.view_payouts',
      'coaches.edit_payout_rates',
      'packages.view'
    ].includes(permissionKey)
  ) {
    return true;
  }

  // 4. Check legacy boolean flags for backward compatibility
  if (permissionKey === 'payments.delete' && typeof user.can_delete_payments === 'boolean') {
    return user.can_delete_payments;
  }
  if (permissionKey === 'dashboard.view_global' && typeof user.can_view_global_dashboard === 'boolean') {
    return user.can_view_global_dashboard;
  }
  if (permissionKey === 'settings.access' && typeof user.can_access_settings_and_history === 'boolean') {
    return user.can_access_settings_and_history;
  }
  if (permissionKey === 'reports.view_audit_logs' && typeof user.can_access_settings_and_history === 'boolean') {
    return user.can_access_settings_and_history;
  }
  if (permissionKey === 'members.delete' && (user.can_delete_records || user.can_delete_payments)) {
    return true;
  }
  if (permissionKey === 'leads.assign' && (user.can_assign_leads || user.can_access_settings_and_history)) {
    return true;
  }

  // 5. Check role-based template defaults
  const roleDefaults = DEFAULT_ROLE_PERMISSIONS[role];
  if (roleDefaults && typeof roleDefaults[permissionKey] === 'boolean') {
    return roleDefaults[permissionKey];
  }

  // Non-executive roles do not get automatic wildcard access
  return false;
}

/**
 * Returns a complete map of all permission keys -> resolved boolean for a user.
 */
export function getEffectiveUserPermissions(
  user: User | null | undefined,
  templatesMap?: Record<string, PermissionTemplate>
): Record<string, boolean> {
  const result: Record<string, boolean> = {};
  for (const def of PERMISSION_DEFINITIONS) {
    result[def.key] = hasPermission(user, def.key, templatesMap);
  }
  return result;
}

/**
 * Helper to sync legacy boolean fields on the User model with permission keys.
 */
export function syncLegacyFlags(permissions: Record<string, boolean>): Partial<User> {
  return {
    can_delete_payments: !!permissions['payments.delete'],
    can_view_global_dashboard: !!permissions['dashboard.view_global'] || !!permissions['members.view_all_branches'],
    can_access_settings_and_history: !!permissions['settings.access'],
    can_delete_records: !!permissions['members.delete'] || !!permissions['payments.delete'],
    can_assign_leads: !!permissions['leads.assign'],
    can_transfer_leads: !!permissions['leads.transfer'],
    can_blacklist_members: !!permissions['members.blacklist'],
  };
}

export type ClubOperationSubTabId = 'juicebar' | 'kitchen_inventory' | 'lockers' | 'guests' | 'petty_cash';

/**
 * Resolves which Club Operations sub-tabs are visible to the current user based on feature flags and permissions.
 */
export function getAllowedClubOperationsTabs(
  can: (key: string) => boolean,
  isManagerOrSama: boolean,
  features: { juiceBar?: boolean; kitchenInventory?: boolean; locker?: boolean; inzanSmartLockers?: boolean; guestInvites?: boolean },
  isInzan: boolean
): ClubOperationSubTabId[] {
  const useSmartLockers = features.inzanSmartLockers !== undefined ? features.inzanSmartLockers : isInzan;
  const tabs: ClubOperationSubTabId[] = [];
  if (features.juiceBar !== false && (isManagerOrSama || can('operations.pos_juice_bar'))) {
    tabs.push('juicebar');
  }
  if (
    features.juiceBar !== false &&
    features.kitchenInventory !== false &&
    (isManagerOrSama || can('operations.manage_inventory') || can('operations.pos_juice_bar'))
  ) {
    tabs.push('kitchen_inventory');
  }
  if ((useSmartLockers || features.locker !== false) && (isManagerOrSama || can('operations.lockers'))) {
    tabs.push('lockers');
  }
  if (features.guestInvites !== false && (isManagerOrSama || can('operations.guest_invites'))) {
    tabs.push('guests');
  }
  if (isInzan && (isManagerOrSama || can('operations.petty_cash') || can('operations.shift_handover'))) {
    tabs.push('petty_cash');
  }
  return tabs;
}

/**
 * Determines whether the current user is authorized to reassign or change
 * an existing member's assigned sales representative.
 * 
 * Business Rule:
 * "When a sales rep is assigned to a member they will always be locked to them
 * even when renewing. The only person that can change a member that is assigned
 * to a sales rep is the sales manager only."
 */
export function isTenantSubjectToInzanRules(tenantId?: string): boolean {
  try {
    if (typeof window !== 'undefined') {
      const tenant = (tenantId || getTenantId()).toLowerCase();
      return tenant.includes('inzan') || isTenantInzan();
    }
    if (tenantId) {
      return tenantId.toLowerCase().includes('inzan');
    }
    return true; // Default in Node test environment: test Inzan rules
  } catch {
    return false;
  }
}

/**
 * Determines whether a user has authority to reassign a member's locked sales representative.
 * 
 * Business Rule:
 * "When a sales rep is assigned to a member they will always be locked to them
 * even when renewing. The only person that can change a member that is assigned
 * to a sales rep is the sales manager only."
 */
export function canReassignMemberSalesRep(
  user: User | null | undefined,
  templatesMap?: Record<string, PermissionTemplate>,
  tenantId?: string
): boolean {
  if (!user) return false;

  // Strict multi-tenant isolation: sales rep locking is specific to Inzan Athletics.
  // For Strike Boxing and other tenants, sales reps can be assigned/reassigned normally.
  if (!isTenantSubjectToInzanRules(tenantId)) {
    return true;
  }

  // 1. Super admins, CRM admins, CEO, and General Manager have executive override
  if (isGeneralManagerOrCEO(user)) return true;

  // 2. Explicit granular permission override (via template or custom permissions)
  if (hasPermission(user, 'members.reassign_sales_rep', templatesMap)) return true;

  // 3. Job title / role / department checks for Sales Manager
  if (isSalesManagerUser(user)) return true;

  // Non-sales managers cannot reassign locked member sales reps
  return false;
}

/**
 * Checks if user is CEO, General Manager, Admin, or Super Admin.
 * Both CEO and General Manager have 100% unrestricted access to all modules and financials.
 */
export function isGeneralManagerOrCEO(user: User | null | undefined): boolean {
  if (!user) return false;
  const roleStr = String(user.role || '').trim().toLowerCase();
  if (roleStr === 'super_admin' || roleStr === 'crm_admin' || roleStr === 'owner') return true;
  const title = (user.jobTitle || '').trim().toLowerCase();
  const dept = (user.department || '').trim().toLowerCase();
  const tplId = (user.permissionTemplateId || '').trim().toLowerCase();
  const isGymOwnerTitle =
    (title.includes('owner') || title.includes('founder')) &&
    !title.includes('sgf') &&
    !title.includes('academy');
  if (
    isGymOwnerTitle ||
    tplId === 'sys-owner' ||
    tplId === 'sys-ceo' ||
    tplId === 'sys-general-manager' ||
    tplId === 'sys-super-admin' ||
    title === 'ceo' ||
    title.includes('chief executive') ||
    title === 'general manager' ||
    title === 'gm' ||
    title.includes('general manager') ||
    (user.role === 'manager' && dept === 'executive')
  ) {
    return true;
  }
  // P0-1 Fix: Do not let role='admin' bypass assigned non-executive templates or INZAN functional titles (e.g. Accountant)
  if (user.role === 'admin') {
    const execTemplateIds = new Set(['sys-super-admin', 'sys-ceo', 'sys-general-manager', 'sys-owner']);
    const hasScopedTemplate = Boolean(tplId) && !execTemplateIds.has(tplId);
    const hasNonExecTitle = Boolean(title) && dept !== 'executive';
    if (!hasScopedTemplate && !hasNonExecTitle) {
      return true;
    }
  }
  return false;
}

export function isFinanceOrAccountantUser(user: User | null | undefined): boolean {
  if (!user) return false;
  const title = (user.jobTitle || '').trim().toLowerCase();
  const tplId = (user.permissionTemplateId || '').trim().toLowerCase();
  return (
    title.includes('accountant') ||
    title.includes('financial manager') ||
    title.includes('finance director') ||
    title.includes('finance officer') ||
    tplId === 'sys-accountant-finance-officer' ||
    tplId === 'sys-financial-manager'
  );
}

/**
 * Checks if user is a Front Desk / Receptionist / Experience staff member.
 */
export function isFrontDeskUser(user: User | null | undefined): boolean {
  if (!user) return false;
  if (['super_admin', 'crm_admin', 'admin'].includes(user.role)) return false;
  const title = (user.jobTitle || '').trim().toLowerCase();
  const dept = (user.department || '').trim().toLowerCase();
  const tmpl = (user.permissionTemplateId || '').trim().toLowerCase();
  if (
    title.includes('front desk') ||
    title.includes('reception') ||
    title.includes('experience') ||
    tmpl.includes('front-desk') ||
    tmpl.includes('receptionist') ||
    dept === 'experience'
  ) {
    return true;
  }
  return false;
}

/**
 * Checks if user is a Sales Manager or Assistant Sales Manager.
 */
export function isSalesManagerUser(user: User | null | undefined): boolean {
  if (!user) return false;
  const title = (user.jobTitle || '').trim().toLowerCase();
  const dept = (user.department || '').trim().toLowerCase();
  if (
    title.includes('sales manager') ||
    title.includes('head of sales') ||
    title.includes('director of sales') ||
    title.includes('assistant sales manager')
  ) {
    return true;
  }
  if ((user.role as string) === 'sales_manager') return true;
  if (user.role === 'manager' && dept === 'sales') return true;
  return false;
}

/**
 * Privacy rule: Each sales team member must NOT see other sales members' numbers,
 * leaderboards, targets, or customer phone numbers. Only the Sales Manager (or CEO / GM / Super Admin)
 * can view all sales reps' numbers.
 */
export function canViewAllSalesRepNumbers(user: User | null | undefined): boolean {
  if (!user) return false;
  if (isGeneralManagerOrCEO(user)) return true;
  if (isSalesManagerUser(user)) return true;
  const tplId = (user.permissionTemplateId || '').trim().toLowerCase();
  if (
    tplId === 'sys-sales-manager' ||
    tplId === 'sys-assistant-sales-manager' ||
    tplId === 'sys-sales-team-leader'
  ) {
    return true;
  }
  return false;
}

/**
 * Strict revenue isolation: ONLY Gym Owner, General Manager / CEO, Super Admin, and CRM Admin
 * may view total gym monthly revenue or other sales reps' individual revenue figures.
 * Sales Reps and Sales Managers may ONLY see their own personal revenue.
 */
export function canViewFullGymAndTeamSalesRevenue(
  user: User | null | undefined,
  previewRole?: string | null
): boolean {
  const preview = String(previewRole || '').trim().toLowerCase();
  if (preview) {
    return preview === 'owner' || preview === 'super_admin' || preview === 'crm_admin';
  }
  return isGeneralManagerOrCEO(user);
}

/**
 * Filters a payment array down strictly to payments closed or collected by `user`.
 */
export function filterPaymentsToUser(
  payments: Payment[],
  user: User | null | undefined
): Payment[] {
  if (!user || !Array.isArray(payments)) return [];
  const uid = String(user.id || '').trim().toLowerCase();
  const uname = String(user.name || '').trim().toLowerCase();
  const uemail = String(user.email || '').trim().toLowerCase();
  if (!uid && !uname && !uemail) return [];

  return payments.filter((p) => {
    if (!p || p.deleted_at) return false;
    const repId = String(p.sales_rep_id || '').trim().toLowerCase();
    const repLegacy = String(p.salesRep || '').trim().toLowerCase();
    const repName = String(p.salesName || '').trim().toLowerCase();
    const collectedBy = String((p as any).collectedById || '').trim().toLowerCase();
    const createdBy = String((p as any).createdBy || '').trim().toLowerCase();

    if (uid && (repId === uid || repLegacy === uid || collectedBy === uid)) return true;
    if (uname && (repName === uname || repLegacy === uname || createdBy === uname)) return true;
    if (uemail && (repId === uemail || repName === uemail || createdBy === uemail)) return true;
    return false;
  });
}

export const SALES_WORKSPACE_ALLOWED_TABS = new Set(['leads', 'clients', 'guests-hub', 'notifications']);

/**
 * Returns true when the signed-in (or previewed) user should see ONLY the dedicated
 * Frappe-style Sales Hub left sidebar (hiding non-sales gym operations like lockers,
 * classes, workouts, accounting, etc.). Gym Owners / GMs / Admins see the full system.
 */
export function isDedicatedSalesWorkspaceUser(
  user: User | null | undefined,
  previewRole?: string | null
): boolean {
  const preview = String(previewRole || '').trim().toLowerCase();
  if (preview) {
    return preview === 'rep' || preview === 'sales_manager';
  }
  if (!user) return false;
  if (isGeneralManagerOrCEO(user) || isSgfAcademyOwnerUser(user)) return false;
  if (isSalesManagerUser(user)) return true;

  const roleStr = String(user.role || '').trim().toLowerCase();
  const title = (user.jobTitle || '').trim().toLowerCase();
  const dept = (user.department || '').trim().toLowerCase();
  const tplId = (user.permissionTemplateId || '').trim().toLowerCase();

  if (roleStr === 'rep' || roleStr === 'sales') return true;
  if (
    tplId === 'sys-sales-rep' ||
    tplId === 'sys-senior-sales' ||
    tplId === 'sys-sales-team-leader' ||
    tplId === 'sys-sales-manager' ||
    tplId === 'sys-assistant-sales-manager'
  ) {
    return true;
  }
  if (dept === 'sales' || title.includes('sales')) return true;
  return false;
}

/**
 * Returns true if a lead/member record is actively assigned to a DIFFERENT sales rep
 * (not unassigned, and not owned by `currentUser`).
 */
export function isOwnedByAnotherSalesRep(
  client: { assignedTo?: string; salesName?: string; salesRep?: string } | null | undefined,
  currentUser: User | null | undefined
): boolean {
  if (!client || !currentUser) return false;
  const assignedId = String(client.assignedTo || '').trim().toLowerCase();
  const salesName = String(client.salesName || client.salesRep || '').trim().toLowerCase();
  if ((!assignedId && !salesName) || assignedId === 'unassigned' || salesName === 'unassigned') {
    return false;
  }
  const myId = String(currentUser.id || '').trim().toLowerCase();
  const myName = String(currentUser.name || '').trim().toLowerCase();
  const myEmail = String(currentUser.email || '').trim().toLowerCase();
  if (myId && assignedId === myId) return false;
  if (myName && (assignedId === myName || salesName === myName)) return false;
  if (myEmail && (assignedId === myEmail || salesName === myEmail)) return false;
  return true;
}

/**
 * Returns true if the signed-in (or previewed) user is a regular Sales Rep who MUST
 * only see their own assigned leads, members, renewals, and payments.
 * Excludes Sales Managers, Assistant Sales Managers, Head of Sales, GM/CEO/Admins,
 * Front Desk/Reception, Finance, Fitness/Studio Managers, SGF Owner, Nutritionists,
 * Kitchen staff, and Coaches.
 */
export function isStrictlyScopedSalesRep(
  user: User | null | undefined,
  previewRole?: string | null
): boolean {
  const preview = String(previewRole || '').trim().toLowerCase();
  if (preview) {
    return preview === 'rep';
  }
  if (!user) return false;
  if (canViewAllSalesRepNumbers(user)) return false;
  if (
    isFrontDeskUser(user) ||
    isFinanceOrAccountantUser(user) ||
    isFitnessManagerUser(user) ||
    isStudioManagerUser(user) ||
    isSgfAcademyOwnerUser(user) ||
    isNutritionistUser(user) ||
    isKitchenUser(user)
  ) {
    return false;
  }
  const roleStr = String(user.role || '').trim().toLowerCase();
  if (roleStr === 'coach') return false;
  if (roleStr === 'rep' || roleStr === 'sales' || roleStr === 'sales_rep') return true;
  const title = (user.jobTitle || '').trim().toLowerCase();
  const dept = (user.department || '').trim().toLowerCase();
  const tplId = (user.permissionTemplateId || '').trim().toLowerCase();
  if (dept === 'sales') return true;
  if (
    tplId === 'sys-sales-rep' ||
    tplId === 'sys-sales-representative' ||
    tplId === 'sys-senior-sales'
  ) {
    return true;
  }
  if (title.includes('sales') || title.includes('client relationship')) return true;
  return false;
}

const REP_CANONICAL_ALIASES: Readonly<Record<string, string>> = {
  'a.adel': 'abdelrhman adel',
  'a adel': 'abdelrhman adel',
  'abdelrahman adel': 'abdelrhman adel',
  'abdelrhman adel': 'abdelrhman adel',
  '3abkar': 'abdelrhman adel',
  'akar': 'abdelrhman adel',
  'simary': 'abdelrahman simary',
  'a.simary': 'abdelrahman simary',
  'abdelrahman simary': 'abdelrahman simary',
  'kristen': 'kristen jacob',
  'kristen jacob': 'kristen jacob',
  'sherif': 'sherif ramadan',
  'sherif ramadan': 'sherif ramadan',
  'marwan': 'marwan emad',
  'marwan emad': 'marwan emad',
  'medo': 'ahmed abdelsalam',
  'a.abdelsalam': 'ahmed abdelsalam',
  'ahmed abdelsalam': 'ahmed abdelsalam',
  'hazem': 'hazem tarek',
  'h.hawas': 'hazem tarek',
  'hazem tarek': 'hazem tarek',
};

function normRepToken(raw: unknown): string {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return '';
  return REP_CANONICAL_ALIASES[s] || s;
}

/**
 * Returns true if a lead/member record is owned by the given sales rep user
 * (matching ID, email, name, or known sales alias across assignedTo/salesRep/salesName).
 */
export function isClientOwnedBySalesRep(
  client: { assignedTo?: string; salesName?: string; salesRep?: string } | null | undefined,
  user: User | null | undefined
): boolean {
  if (!client || !user) return false;
  const myId = String(user.id || '').trim().toLowerCase();
  const myName = normRepToken(user.name);
  const myEmail = String(user.email || '').trim().toLowerCase();
  if (!myId && !myName && !myEmail) return false;

  const assignedRaw = String(client.assignedTo || '').trim().toLowerCase();
  const salesRepRaw = String(client.salesRep || '').trim().toLowerCase();
  const salesNameRaw = String(client.salesName || '').trim().toLowerCase();

  if (myId && (assignedRaw === myId || salesRepRaw === myId || salesNameRaw === myId)) return true;
  if (myEmail && (assignedRaw === myEmail || salesRepRaw === myEmail || salesNameRaw === myEmail)) return true;
  if (myName) {
    if (normRepToken(assignedRaw) === myName) return true;
    if (normRepToken(salesRepRaw) === myName) return true;
    if (normRepToken(salesNameRaw) === myName) return true;
  }
  return false;
}

/**
 * Checks if user is a Fitness Manager.
 */
export function isFitnessManagerUser(user: User | null | undefined): boolean {
  if (!user) return false;
  if (user.role === 'fitness_manager' || user.isFitnessManager === true) return true;
  const title = (user.jobTitle || '').trim().toLowerCase();
  const dept = (user.department || '').trim().toLowerCase();
  if (title.includes('fitness manager') || title.includes('head of fitness')) return true;
  if (user.role === 'manager' && dept === 'fitness' && !title.includes('sgf') && !title.includes('mma')) {
    return true;
  }
  return false;
}

/**
 * Checks if user is a Studio Manager (dedicated group classes & studio operations lead under Fitness Manager).
 */
export function isStudioManagerUser(user: User | null | undefined): boolean {
  if (!user) return false;
  if (user.role === 'studio_manager') return true;
  const title = (user.jobTitle || '').trim().toLowerCase();
  return title.includes('studio manager');
}

/**
 * Checks if user is the SGF / MMA Academy Owner.
 */
export function isSgfAcademyOwnerUser(user: User | null | undefined): boolean {
  if (!user) return false;
  const id = (user.id || '').trim().toLowerCase();
  const email = (user.email || '').trim().toLowerCase();
  const title = (user.jobTitle || '').trim().toLowerCase();
  const name = (user.name || '').trim().toLowerCase();
  const role = String(user.role || '').trim().toLowerCase();
  if (
    role === 'sgf_owner' ||
    id === 'ohfnqq2vlnrok2ir8ceqgt49oaf3' ||
    email === 'ezzat@sgf.com' ||
    id === 'redgits-rep-ezzat-heidar' ||
    email === 'ezzat-heidar@inzanathletics.com' ||
    /\bezzat\s+(?:heidar|haidar)\b/i.test(name) ||
    title.includes('sgf') ||
    title.includes('mma academy') ||
    title.includes('academy owner') ||
    (user.permissionTemplateId || '').toLowerCase().includes('sgf') ||
    name.includes('sgf academy')
  ) {
    return true;
  }
  return false;
}

/**
 * Checks if user is a Nutritionist.
 */
export function isNutritionistUser(user: User | null | undefined): boolean {
  if (!user) return false;
  const title = (user.jobTitle || '').trim().toLowerCase();
  if (
    title.includes('nutritionist') ||
    title.includes('dietitian') ||
    (user.permissionTemplateId || '').toLowerCase().includes('nutrition')
  ) {
    return true;
  }
  return false;
}

/**
 * Checks if user is a Kitchen / Earth's Kitchen staff account.
 */
export function isKitchenUser(user: User | null | undefined): boolean {
  if (!user) return false;
  if (user.role === 'kitchen') return true;
  const title = (user.jobTitle || '').trim().toLowerCase();
  if (title === 'kitchen' || title.includes("earth's kitchen") || title.includes('earths kitchen')) {
    return true;
  }
  const dept = (String((user as any).department || '')).trim().toLowerCase();
  if (dept === 'kitchen' || dept.includes("earth's kitchen") || dept.includes('earths kitchen')) {
    return true;
  }
  return false;
}

/**
 * Checks if user is a Sales Representative (and NOT Front Desk, Receptionist, or Manager).
 * In Inzan Athletics, Sales Reps cannot check in members, whereas Sales Manager can.
 */
export function isSalesRepOnly(user: User | null | undefined, tenantId?: string): boolean {
  if (!user) return false;
  if (!isTenantSubjectToInzanRules(tenantId)) return false;
  if (isGeneralManagerOrCEO(user) || isSalesManagerUser(user) || isFitnessManagerUser(user)) return false;

  const title = (user.jobTitle || '').trim().toLowerCase();
  const dept = (user.department || '').trim().toLowerCase();

  if (title.includes('front desk') || title.includes('reception') || title.includes('experience')) {
    return false;
  }
  if (dept === 'sales' && user.role === 'rep') return true;
  if (title.includes('client relationship') || title.includes('sales rep') || title === 'sales') return true;
  return false;
}

export type RevenueScope = 'all' | 'memberships_only' | 'services_only' | 'sgf_only' | 'nutrition_only';

/**
 * Returns the departmental revenue visibility scope for the given user.
 * - GM / CEO / Admin / Finance: 'all'
 * - Sales Manager / Sales Rep: 'memberships_only'
 * - Fitness Manager: 'services_only' (PT, Classes/Instructors, Nutrition)
 * - SGF Academy Owner: 'sgf_only' (SGF / MMA Classes & MMA PT)
 * - Nutritionist: 'nutrition_only' (Nutrition payments)
 */
export function getRevenueScopeForUser(user: User | null | undefined, tenantId?: string): RevenueScope {
  if (!user) return 'all';
  if (!isTenantSubjectToInzanRules(tenantId)) return 'all';

  if (isGeneralManagerOrCEO(user)) return 'all';
  const dept = (user.department || '').trim().toLowerCase();
  const title = (user.jobTitle || '').trim().toLowerCase();
  if (dept === 'finance' || title.includes('financial') || title.includes('accountant')) return 'all';

  if (isSgfAcademyOwnerUser(user)) return 'sgf_only';
  if (isNutritionistUser(user)) return 'nutrition_only';
  if (isFitnessManagerUser(user)) return 'services_only';
  if (isSalesManagerUser(user) || isSalesRepOnly(user, tenantId)) return 'memberships_only';

  return 'all';
}

/**
 * Helper to check if a payment record matches a user's revenue scope.
 */
export function isPaymentInRevenueScope(
  payment: { packageType?: string | null; package_category_type?: string | null; notes?: string | null },
  scope: RevenueScope
): boolean {
  if (scope === 'all') return true;
  const pkgName = (payment.packageType || '').toLowerCase();
  const catType = (payment.package_category_type || '').toLowerCase();
  const combined = `${catType} ${pkgName} ${(payment.notes || '').toLowerCase()}`;

  const isNutrition = catType === 'nutrition' || combined.includes('nutrition') || combined.includes('diet') || combined.includes('inbody');
  const isSgfOrMma = combined.includes('sgf') || combined.includes('mma') || combined.includes('academy') || combined.includes('boxing') || combined.includes('kickboxing') || combined.includes('jiu');
  const isPt = catType === 'pt' || combined.includes('personal training') || /\bpt\b/.test(combined) || combined.includes('private');
  const isClasses = catType === 'classes' || combined.includes('class') || combined.includes('sgf') || combined.includes('gymnastics') || combined.includes('group');
  const isService = isNutrition || isPt || isClasses || catType === 'physio';

  if (scope === 'memberships_only') {
    return !isService;
  }
  if (scope === 'services_only') {
    return isService;
  }
  if (scope === 'sgf_only') {
    return isSgfOrMma;
  }
  if (scope === 'nutrition_only') {
    return isNutrition;
  }
  return true;
}

/**
 * Determines whether a payment can be edited or fixed by staff.
 * 
 * Business Rule:
 * "The receptionist when they record a payment and they accidentally have a mistake in it,
 * they only have a window of 1 day to fix the payment otherwise they cannot do anything to it."
 */
export function isPaymentEditableByStaff(
  payment: { created_at?: string | null; date?: string | null; recordedBy?: string | null; sales_rep_id?: string | null },
  user: User | null | undefined,
  canManagePayments: boolean = false,
  tenantId?: string
): { canEdit: boolean; reason?: string } {
  if (!user) return { canEdit: false, reason: 'Authentication required' };

  // Strict multi-tenant isolation: the 1-day receptionist window is specific to Inzan Athletics.
  // For Strike Boxing and other tenants, default to standard role-based / permission access.
  if (!isTenantSubjectToInzanRules(tenantId)) {
    return { canEdit: canManagePayments || ['manager', 'admin', 'super_admin', 'crm_admin'].includes(user.role) };
  }

  // Managers, admins, super_admins, or users with payments.edit permission can always edit
  if (
    canManagePayments ||
    ['manager', 'admin', 'super_admin', 'crm_admin'].includes(user.role)
  ) {
    return { canEdit: true };
  }

  // Check if current user is the staff member who recorded or created the payment
  const isRecorder = Boolean(
    (payment.recordedBy && payment.recordedBy === user.id) ||
    (payment.sales_rep_id && payment.sales_rep_id === user.id)
  );

  if (!isRecorder) {
    return { canEdit: false, reason: 'You did not record this payment.' };
  }

  // Check 1-day (24-hour) window
  const timestamp = payment.created_at || payment.date;
  if (!timestamp) {
    return { canEdit: true };
  }

  const paymentTime = new Date(timestamp).getTime();
  if (isNaN(paymentTime)) return { canEdit: true };

  const oneDayMs = 24 * 60 * 60 * 1000;
  const elapsed = Date.now() - paymentTime;

  if (elapsed <= oneDayMs) {
    return { canEdit: true };
  }

  return {
    canEdit: false,
    reason: 'The 1-day window to fix this payment has expired. Only a manager can modify it.'
  };
}

