import { describe, it } from 'node:test';
import assert from 'node:assert';
import { canReassignMemberSalesRep, isPaymentEditableByStaff } from './permissions';
import { resolveClientSalesRep } from '../constants';
import {
  isCrmAdminOrPlatformCreator,
  isAssignableSalesUserForDropdown,
  filterAssignableSalesUsers,
  filterRecordedByUsers,
  resolveClientSalesRepForForm,
} from './salesAndPaymentRules';
import { User } from '../types';

describe('Sales Rep Lock & Reassignment Rules', () => {
  const superAdminUser: User = {
    id: 'u-super',
    name: 'Super Admin',
    email: 'admin@gym.com',
    role: 'super_admin'
  };

  const salesManagerUser: User = {
    id: 'u-sales-mgr',
    name: 'Atef Sales Manager',
    email: 'atef@gym.com',
    role: 'manager',
    jobTitle: 'Sales Manager',
    department: 'Sales'
  };

  const receptionistUser: User = {
    id: 'u-receptionist',
    name: 'Nour Front Desk',
    email: 'nour@gym.com',
    role: 'rep',
    jobTitle: 'Front Desk'
  };

  const salesRepUser: User = {
    id: 'u-rep',
    name: 'Simary Sales Rep',
    email: 'simary@gym.com',
    role: 'rep',
    jobTitle: 'Sales Representative'
  };

  const coachUser: User = {
    id: 'u-coach',
    name: 'Captain Tarek',
    email: 'tarek@gym.com',
    role: 'coach'
  };

  it('allows Super Admin and CRM Admin to reassign member sales rep', () => {
    assert.strictEqual(canReassignMemberSalesRep(superAdminUser), true);
    assert.strictEqual(canReassignMemberSalesRep({ ...superAdminUser, role: 'crm_admin' }), true);
  });

  it('allows Sales Manager to reassign member sales rep', () => {
    assert.strictEqual(canReassignMemberSalesRep(salesManagerUser), true);
    assert.strictEqual(canReassignMemberSalesRep({ ...receptionistUser, role: 'sales_manager' as any }), true);
  });

  it('allows user with explicit members.reassign_sales_rep custom permission', () => {
    const userWithPerm: User = {
      ...receptionistUser,
      customPermissions: { 'members.reassign_sales_rep': true }
    };
    assert.strictEqual(canReassignMemberSalesRep(userWithPerm), true);
  });

  it('denies Front Desk Receptionist from reassigning member sales rep', () => {
    assert.strictEqual(canReassignMemberSalesRep(receptionistUser), false);
  });

  it('denies Sales Rep from reassigning member sales rep', () => {
    assert.strictEqual(canReassignMemberSalesRep(salesRepUser), false);
  });

  it('denies Coach from reassigning member sales rep', () => {
    assert.strictEqual(canReassignMemberSalesRep(coachUser), false);
  });

  it('ALLOWS non-Inzan tenants (like Strike Boxing) to reassign sales reps without Inzan locking', () => {
    assert.strictEqual(canReassignMemberSalesRep(salesRepUser, undefined, 'strike'), true);
    assert.strictEqual(canReassignMemberSalesRep(receptionistUser, undefined, 'strike'), true);
  });
});

describe('Receptionist 1-Day Payment Edit Window Rules', () => {
  const staffRecorder: User = {
    id: 'u-staff-1',
    name: 'Front Desk Sara',
    email: 'sara@gym.com',
    role: 'rep'
  };

  const otherStaff: User = {
    id: 'u-staff-2',
    name: 'Front Desk Mona',
    email: 'mona@gym.com',
    role: 'rep'
  };

  const manager: User = {
    id: 'u-manager',
    name: 'General Manager',
    email: 'gm@gym.com',
    role: 'manager'
  };

  it('allows manager to edit payment anytime, even if 30 days old', () => {
    const oldPayment = {
      created_at: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString(),
      recordedBy: staffRecorder.id
    };
    const res = isPaymentEditableByStaff(oldPayment, manager);
    assert.strictEqual(res.canEdit, true);
  });

  it('allows recording receptionist to edit payment within 1 hour of recording', () => {
    const recentPayment = {
      created_at: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
      recordedBy: staffRecorder.id
    };
    const res = isPaymentEditableByStaff(recentPayment, staffRecorder);
    assert.strictEqual(res.canEdit, true);
  });

  it('allows recording receptionist to edit payment within 23 hours', () => {
    const recentPayment = {
      created_at: new Date(Date.now() - 23 * 60 * 60 * 1000).toISOString(),
      recordedBy: staffRecorder.id
    };
    const res = isPaymentEditableByStaff(recentPayment, staffRecorder);
    assert.strictEqual(res.canEdit, true);
  });

  it('BLOCKS recording receptionist after 25 hours (window expired)', () => {
    const expiredPayment = {
      created_at: new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString(),
      recordedBy: staffRecorder.id
    };
    const res = isPaymentEditableByStaff(expiredPayment, staffRecorder);
    assert.strictEqual(res.canEdit, false);
    assert.match(res.reason || '', /1-day window/i);
  });

  it('BLOCKS other staff members from editing even within 1 hour', () => {
    const recentPayment = {
      created_at: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
      recordedBy: staffRecorder.id
    };
    const res = isPaymentEditableByStaff(recentPayment, otherStaff);
    assert.strictEqual(res.canEdit, false);
    assert.match(res.reason || '', /did not record/i);
  });

  it('ALLOWS staff on non-Inzan tenants (like Strike) to edit payments based on standard permissions without 24-hr lock', () => {
    const expiredPayment = {
      created_at: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString(),
      recordedBy: staffRecorder.id
    };
    const resStaff = isPaymentEditableByStaff(expiredPayment, staffRecorder, true, 'strike');
    assert.strictEqual(resStaff.canEdit, true);
  });
});

describe('CRM Admin & Platform Creator Exclusion + Legacy salesName Resolution Rules', () => {
  const platformCreatorCrmAdmin: User = {
    id: 'u-creator',
    name: 'Micheal Magdy',
    email: 'michaelmitry13@gmail.com',
    role: 'crm_admin',
  };

  const simaryCrmAdmin: User = {
    id: 'u-simary',
    name: 'Abdelrahman Simary',
    email: 'simary@inzan.com',
    role: 'crm_admin',
  };

  const otherStaff: User = {
    id: 'u-rep-2',
    name: 'Marwan Emad',
    email: 'marwan@inzan.com',
    role: 'rep',
    status: 'working',
  };

  it('excludes crm_admin and platform creator accounts from assignable sales rep & recorded-by dropdowns', () => {
    assert.strictEqual(isCrmAdminOrPlatformCreator(platformCreatorCrmAdmin), true);
    assert.strictEqual(isCrmAdminOrPlatformCreator(simaryCrmAdmin), true);
    assert.strictEqual(isAssignableSalesUserForDropdown(platformCreatorCrmAdmin), false);
    assert.strictEqual(isAssignableSalesUserForDropdown(simaryCrmAdmin), false);
    assert.strictEqual(isAssignableSalesUserForDropdown(otherStaff), true);

    const assignable = filterAssignableSalesUsers([platformCreatorCrmAdmin, simaryCrmAdmin, otherStaff]);
    assert.deepStrictEqual(assignable.map((u) => u.id), ['u-rep-2']);

    const frontDeskAdmin: User = {
      id: 'u-nour',
      name: 'Nour Farid',
      email: 'nour@inzan.com',
      role: 'admin',
      status: 'working',
    };
    const recordedBy = filterRecordedByUsers([platformCreatorCrmAdmin, simaryCrmAdmin, frontDeskAdmin]);
    assert.deepStrictEqual(recordedBy.map((u) => u.id), ['u-nour']);
  });

  it('deduplicates near-identical duplicate staff names (e.g. Khaled Afiifi vs Khaled Afifi)', () => {
    const khaledLegacyDup: User = {
      id: 'redgits-rep-khaled-afifi',
      name: 'Khaled Afifi',
      email: 'khaled-afifi@inzanathletics.com',
      role: 'manager',
      status: 'nonworking',
    };
    const khaledActive: User = {
      id: 'mKL0ZxZzh3NQTMMrgsR0cIcsNFk1',
      name: 'Khaled Afiifi',
      email: 'khaled@inzan.com',
      role: 'super_admin',
      status: 'working',
    };
    const khaledWorkingDup: User = {
      id: 'redgits-rep-khaled-2',
      name: 'Khaled Afifi',
      email: 'khaled2@inzanathletics.com',
      role: 'manager',
      status: 'working',
    };

    const recordedBy = filterRecordedByUsers([khaledLegacyDup, khaledWorkingDup, khaledActive]);
    assert.strictEqual(recordedBy.length, 1);
    assert.strictEqual(recordedBy[0]?.id, 'mKL0ZxZzh3NQTMMrgsR0cIcsNFk1');
  });

  it('resolves legacy client.salesName (SALES MAN) to matching user ID and locks assignment', () => {
    const legacyMember = {
      salesName: 'Abdelrahman Simary',
    };
    const res = resolveClientSalesRep(legacyMember, [otherStaff, simaryCrmAdmin], otherStaff);
    assert.strictEqual(res.hasAssignedRep, true);
    assert.strictEqual(res.repId, 'u-simary');
    assert.strictEqual(res.repName, 'Abdelrahman Simary');
    assert.strictEqual(res.isLegacyUnmatched, false);
  });

  it('never auto-defaults an unassigned member to a crm_admin user, while still falling back for regular sales reps', () => {
    const unassignedMember = {
      assignedTo: '',
      salesRep: '',
      salesName: '',
    };

    const resForCreator = resolveClientSalesRepForForm(
      unassignedMember,
      [otherStaff, platformCreatorCrmAdmin],
      platformCreatorCrmAdmin
    );
    assert.strictEqual(resForCreator.hasAssignedRep, false);
    assert.strictEqual(resForCreator.repId, 'unassigned');
    assert.strictEqual(resForCreator.repName, '');

    const resForRep = resolveClientSalesRepForForm(
      unassignedMember,
      [otherStaff, platformCreatorCrmAdmin],
      otherStaff
    );
    assert.strictEqual(resForRep.hasAssignedRep, false);
    assert.strictEqual(resForRep.repId, 'u-rep-2');
    assert.strictEqual(resForRep.repName, 'Marwan Emad');
  });
});
