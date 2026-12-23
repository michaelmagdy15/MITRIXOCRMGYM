import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_SYSTEM_TEMPLATES,
  PERMISSION_DEFINITIONS,
  SALES_REP_FRONT_DESK_TEMPLATE_ID,
  getAllowedClubOperationsTabs,
  getSystemTemplateId,
  hasPermission,
  isFrontDeskUser,
  isGeneralManagerOrCEO,
  isSalesManagerUser,
  isSgfAcademyOwnerUser,
  isNutritionistUser,
  isFitnessManagerUser,
  syncLegacyFlags,
} from './permissions';
import type { PermissionTemplate, User } from '../types';

function buildTemplatesMap(): Record<string, PermissionTemplate> {
  const map: Record<string, PermissionTemplate> = {};
  for (const tpl of DEFAULT_SYSTEM_TEMPLATES) {
    const id = getSystemTemplateId(tpl.name);
    map[id] = {
      ...tpl,
      id,
      createdAt: '2026-12-03T00:00:00.000Z',
      updatedAt: '2026-12-03T00:00:00.000Z',
    };
  }
  return map;
}

describe('Sales Rep / Front Desk Permission Template', () => {
  const templatesMap = buildTemplatesMap();
  const frontDeskTemplate = templatesMap[SALES_REP_FRONT_DESK_TEMPLATE_ID];

  const frontDeskSalesUser: User = {
    id: 'u-fd-sales-1',
    name: 'Nour Front Desk',
    email: 'frontdesk.rep@inzan.com',
    role: 'rep',
    department: 'Sales',
    jobTitle: 'Sales Rep',
    permissionTemplateId: SALES_REP_FRONT_DESK_TEMPLATE_ID,
  };

  const untemplatedSalesRep: User = {
    id: 'u-sales-only',
    name: 'Untemplated Sales Rep',
    email: 'sales@inzan.com',
    role: 'rep',
    department: 'Sales',
    jobTitle: 'Sales Rep',
  };

  const adminUser: User = {
    id: 'u-admin',
    name: 'Admin',
    email: 'admin@inzan.com',
    role: 'admin',
  };

  const ceoUser: User = {
    id: 'u-ceo',
    name: 'CEO',
    email: 'ceo@inzan.com',
    role: 'manager',
    jobTitle: 'CEO',
    department: 'Executive',
  };

  it('registers "Sales Rep / Front Desk" system template with sys-sales-rep-front-desk ID', () => {
    assert.ok(frontDeskTemplate, 'Expected sys-sales-rep-front-desk template to exist');
    assert.equal(frontDeskTemplate.name, 'Sales Rep / Front Desk');
    assert.equal(frontDeskTemplate.baseRole, 'rep');
    assert.equal(frontDeskTemplate.isSystem, true);
  });

  it('recognizes users with Sales Rep / Front Desk template via isFrontDeskUser without affecting admins', () => {
    assert.equal(isFrontDeskUser(frontDeskSalesUser), true);
    assert.equal(isFrontDeskUser(untemplatedSalesRep), false);
    assert.equal(isFrontDeskUser(adminUser), false);
  });

  it('allows attendance.checkin for Sales Rep assigned Sales Rep / Front Desk template while keeping untemplated Sales Reps blocked', () => {
    assert.equal(hasPermission(frontDeskSalesUser, 'attendance.checkin', templatesMap), true);
    assert.equal(hasPermission(frontDeskSalesUser, 'attendance.checkin'), true);
    assert.equal(hasPermission(untemplatedSalesRep, 'attendance.checkin', templatesMap), false);
  });

  it('exposes ONLY the exact 12 allowed sidebar tabs (including Packages, excluding Corporate Deals & Audit) and blocks all other 15 tabs', () => {
    const can = (key: string) => hasPermission(frontDeskSalesUser, key, templatesMap);
    const canAny = (keys: string[]) => keys.some(can);
    const effectiveRole = frontDeskSalesUser.role;
    const isManagerOrSama = ['manager', 'admin', 'super_admin', 'crm_admin'].includes(effectiveRole);
    const isInzan = true;
    const features = {
      leads: true,
      bookings: true,
      requests: true,
      pendingApprovals: true,
      classBookingSystem: true,
      nutrition: true,
      workoutLibrary: true,
      tasks: true,
      payments: true,
      attendance: true,
      reports: true,
      appQrGenerator: true,
      quotes: true,
      operations: true,
      juiceBar: true,
      kitchenInventory: true,
      locker: true,
      inzanSmartLockers: true,
      guestInvites: true,
      callCenter: true,
      lostAndFound: true,
      complaints: true,
    };

    const hasExplicitTemplate = Boolean(frontDeskSalesUser.permissionTemplateId);
    const canUseQuoteGenerator =
      isManagerOrSama ||
      isGeneralManagerOrCEO(frontDeskSalesUser) ||
      (hasExplicitTemplate ? can('operations.quotes') : true);

    const visibility: Record<string, boolean> = {
      dashboard: can('dashboard.view'),
      notifications: true,
      leads: features.leads !== false && canAny(['leads.view_all', 'leads.view_assigned_only', 'leads.create']),
      clients: can('members.view'),
      calendar: canAny(['classes.view', 'coaches.schedule_pt']),
      bookings: features.bookings !== false && canAny(['classes.book_member', 'coaches.schedule_pt']),
      packages:
        isManagerOrSama ||
        can('settings.access') ||
        isSalesManagerUser(frontDeskSalesUser) ||
        isGeneralManagerOrCEO(frontDeskSalesUser) ||
        canAny(['packages.view', 'packages.create', 'packages.edit']),
      requests:
        features.requests !== false &&
        (isManagerOrSama || isGeneralManagerOrCEO(frontDeskSalesUser) || isSalesManagerUser(frontDeskSalesUser)),
      'pending-approvals':
        features.pendingApprovals !== false &&
        (isManagerOrSama ||
          isGeneralManagerOrCEO(frontDeskSalesUser) ||
          isSalesManagerUser(frontDeskSalesUser) ||
          isFitnessManagerUser(frontDeskSalesUser)),
      'class-manager':
        (features.classBookingSystem === true || isSgfAcademyOwnerUser(frontDeskSalesUser)) &&
        (can('classes.manage_schedule') || isSgfAcademyOwnerUser(frontDeskSalesUser)),
      nutrition:
        features.nutrition === true &&
        (isManagerOrSama ||
          effectiveRole === 'coach' ||
          isNutritionistUser(frontDeskSalesUser) ||
          isFitnessManagerUser(frontDeskSalesUser) ||
          isGeneralManagerOrCEO(frontDeskSalesUser)),
      'workout-library':
        features.workoutLibrary !== false &&
        (isManagerOrSama ||
          effectiveRole === 'coach' ||
          can('operations.workout_library') ||
          (!frontDeskSalesUser.permissionTemplateId && !isInzan)),
      tasks: features.tasks !== false && canAny(['tasks.view', 'tasks.manage_templates', 'tasks.assign']),
      payments: features.payments !== false && can('payments.view'),
      attendance: features.attendance !== false && can('attendance.view'),
      reports: features.reports !== false && (can('reports.view_basic') || can('reports.view_advanced') || isManagerOrSama),
      audit: can('reports.view_audit_logs'),
      settings: can('settings.access'),
      qrcode: features.appQrGenerator !== false && can('settings.access'),
      quotes: features.quotes !== false && canUseQuoteGenerator,
      'corporate-accounts': isManagerOrSama || isSalesManagerUser(frontDeskSalesUser) || canAny(['packages.edit', 'packages.delete']),
      operations:
        features.operations !== false &&
        (isManagerOrSama ||
          canAny([
            'operations.pos_juice_bar',
            'operations.manage_inventory',
            'operations.lockers',
            'operations.guest_invites',
            'operations.petty_cash',
            'operations.shift_handover',
          ])),
      'admin-hub': isManagerOrSama,
      'inzan-ops':
        isInzan &&
        effectiveRole !== 'client' &&
        (isManagerOrSama ||
          isGeneralManagerOrCEO(frontDeskSalesUser) ||
          can('operations.club_manuals') ||
          !frontDeskSalesUser.permissionTemplateId),
      'call-center': features.callCenter === true && can('operations.call_center'),
      'lost-and-found': features.lostAndFound === true && can('operations.lost_found'),
      complaints: features.complaints === true && can('operations.complaints'),
    };

    const allowedTabs = Object.keys(visibility).filter((k) => visibility[k]).sort();
    const expectedAllowed = [
      'attendance',
      'calendar',
      'clients',
      'complaints',
      'dashboard',
      'lost-and-found',
      'notifications',
      'operations',
      'packages',
      'payments',
      'reports',
      'tasks',
    ].sort();

    assert.deepEqual(allowedTabs, expectedAllowed);
    assert.equal(allowedTabs.length, 12);

    assert.equal(can('packages.view'), true);
    assert.equal(can('packages.create'), true);
    assert.equal(can('members.manage_packages'), true);
    assert.equal(can('packages.edit'), false);
    assert.equal(can('packages.delete'), false);

    const expectedBlocked = [
      'admin-hub',
      'audit',
      'bookings',
      'call-center',
      'class-manager',
      'corporate-accounts',
      'inzan-ops',
      'leads',
      'nutrition',
      'pending-approvals',
      'qrcode',
      'quotes',
      'requests',
      'settings',
      'workout-library',
    ];
    for (const tab of expectedBlocked) {
      assert.equal(visibility[tab], false, `Expected ${tab} to be hidden`);
    }
  });

  it('exposes ONLY Lockers inside Club Operations for Sales Rep / Front Desk', () => {
    const can = (key: string) => hasPermission(frontDeskSalesUser, key, templatesMap);
    const opsTabs = getAllowedClubOperationsTabs(
      can,
      false,
      { juiceBar: true, kitchenInventory: true, locker: true, inzanSmartLockers: true, guestInvites: true },
      true
    );
    assert.deepEqual(opsTabs, ['lockers']);
  });

  it('does not leak Settings access through syncLegacyFlags when History is enabled', () => {
    const flags = syncLegacyFlags(frontDeskTemplate.permissions);
    assert.equal(flags.can_access_settings_and_history, false);
    assert.equal(flags.can_view_global_dashboard, true);
  });

  it('keeps Admin and CEO unrestricted across all defined permissions including new task/operation keys', () => {
    for (const def of PERMISSION_DEFINITIONS) {
      assert.equal(hasPermission(adminUser, def.key, templatesMap), true, `Admin missing ${def.key}`);
      assert.equal(hasPermission(ceoUser, def.key, templatesMap), true, `CEO missing ${def.key}`);
    }
  });
});
