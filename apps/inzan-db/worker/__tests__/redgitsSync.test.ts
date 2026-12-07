import { describe, expect, it } from 'vitest';
import {
  computeRedgitsDiff,
  type ExistingD1Snapshot,
  type ScrapedRedgitsDatasets,
} from '../redgitsSync';

function emptyExisting(): ExistingD1Snapshot {
  return {
    users: [
      {
        id: 'n8JimhK2uUN5HQEX2kZ6NOKrbrz2',
        data: {
          id: 'n8JimhK2uUN5HQEX2kZ6NOKrbrz2',
          name: 'Nour Farid',
          email: 'nour@inzan.com',
          role: 'rep',
          permissions: { frontDesk: true },
          status: 'working',
        },
      },
    ],
    clients: [],
    payments: [],
    packages: [],
    coaches: [],
    nutritionistProfiles: [],
    guestInvites: [],
    attendance: [],
    counters: {},
  };
}

function emptyScraped(): ScrapedRedgitsDatasets {
  return {
    pkgCatalogRows: [],
    activeRows: [],
    expiredRows: [],
    guestRows: [],
    invRows: [],
    pkgListRows: [],
    natRows: [],
    staffRows: [],
    guestReportByRedgitsId: new Map(),
    liveCheckInRecords: [],
    fetchedPhonesByRedgitsId: new Map(),
    checkedMobileIds: new Set(),
  };
}

describe('Worker diff-only RedGITS sync engine (computeRedgitsDiff)', () => {
  it('1. Adds brand-new RedGITS members, leads, payments, check-ins, packages, invitations, coaches, and sales reps', () => {
    const existing = emptyExisting();
    const scraped = emptyScraped();

    scraped.pkgCatalogRows = [
      // [pkgCode, category, mustHavePrimary, name, col4, price, col6, targetRole, status, freezeMax, freezeMin, invBal, days, start, end]
      ['300', 'Personal Training', 'Yes', '12 Sessions - PT 1 on 1', '', '9500', '', 'PT', 'Active', '7', '1', '0', '30', '00:00', '23:59'],
      ['301', 'Classes', 'Yes', 'MMA Academy (12 Sessions)', '', '4000', '', 'Sales', 'Active', '0', '0', '0', '30', '00:00', '23:59'],
      ['302', 'Membership', 'No', 'Basic Membership', '', '37500', '', 'Sales', 'Active', '60', '7', '7', '365', '00:00', '23:59'],
    ];
    scraped.staffRows = [
      ['77', 'Coach Tarek', '01099887766', '', '', 'Fitness', 'Head Coach', '', '8000', '', '', '', '', '', 'Active', '', '29001010101010', '2024-01-01', '', 'tarek'],
    ];
    scraped.activeRows = [
      ['90001 [ID:90001]', 'Karim Nabil [ID:90001]', '5100', 'Basic Membership', 'Active', '2026-12-01', '2027-12-01', '', '', 'Nour Farid', 'Coach Tarek', '', 'Male', ''],
    ];
    scraped.guestRows = [
      ['90002', 'Salma Adel', 'Walk-in', 'Instagram', '2026-12-05', '', 'Omar Hassan', 'Nour', 'Female', ''],
    ];
    scraped.pkgListRows = [
      ['2026-12-05 14:22:00', 'Karim Nabil [ID:90001]', '5100', 'Basic Membership (365)', 'new', '37500', '19001', '', '01011223344', 'InstaPay', '2026-12-01', '2027-12-01', 'Nour Farid', 'Nour Farid'],
    ];
    scraped.invRows = [
      ['20501', 'Youssef Guest', '', '', 'Karim Nabil', '5100', 'Nour Farid', '2026-12-05 15:00:00', 'Nour Farid', 'VIP invite'],
    ];
    scraped.liveCheckInRecords = [
      {
        redgitsId: '90001',
        clientDocId: 'redgits-90001',
        memberName: 'Karim Nabil',
        cardMemberId: '5100',
        dateStr: '2026-12-05',
        dayName: 'Saturday',
        checkInTime: '14:30:00',
        checkOutTime: '',
        checkedInIso: '2026-12-05T14:30:00',
        packagePrimary: 'Primary Package',
        packageCategory: 'Membership',
        packageName: 'Basic Membership',
        locker: 'M12',
        noteCheckIn: '',
        createdBy: 'Nour Farid',
        notes: '',
      },
    ];

    const res = computeRedgitsDiff(existing, scraped, { nowIso: '2026-12-06T03:00:00.000Z' });

    expect(res.added.clients).toBe(1);
    expect(res.added.leads).toBe(1);
    expect(res.added.payments).toBe(1);
    expect(res.added.checkIns).toBe(1);
    expect(res.added.packages).toBe(3);
    expect(res.added.invitations).toBe(1);
    expect(res.added.coaches).toBe(1);
    expect(res.added.salesReps).toBe(1); // Omar Hassan added; Nour Farid matched existing user without touching!

    // PT requires primary, MMA Academy does NOT require primary, Basic Membership does NOT require primary
    const pkgOps = res.ops.filter((op) => op.col === 'packages');
    const ptPkg = pkgOps.find((p) => p.id === 'redgits-pkg-300')?.data;
    const mmaPkg = pkgOps.find((p) => p.id === 'redgits-pkg-301')?.data;
    const memPkg = pkgOps.find((p) => p.id === 'redgits-pkg-302')?.data;
    expect(ptPkg?.requiresPrimaryPackage).toBe(true);
    expect(mmaPkg?.requiresPrimaryPackage).toBe(false);
    expect(memPkg?.requiresPrimaryPackage).toBe(false);

    // Existing Nour Farid user was NEVER touched
    expect(res.ops.some((op) => op.col === 'users' && op.id === 'n8JimhK2uUN5HQEX2kZ6NOKrbrz2')).toBe(false);
  });

  it('2. Produces ZERO writes when re-running on already-synced data', () => {
    const existing = emptyExisting();
    const scraped = emptyScraped();

    scraped.pkgCatalogRows = [
      ['301', 'Classes', 'Yes', 'MMA Academy', '', '4000', '', 'Sales', 'Active', '0', '0', '0', '30', '00:00', '23:59'],
    ];
    scraped.activeRows = [
      ['90001 [ID:90001]', 'Karim Nabil [ID:90001]', '5100', 'MMA Academy', 'Active', '2026-12-01', '2026-12-31', '', '', 'Nour Farid', '', '', 'Male', ''],
    ];
    scraped.pkgListRows = [
      ['2026-12-05', 'Karim Nabil [ID:90001]', '5100', 'MMA Academy', 'new', '4000', '19001', '', '01011223344', 'Cash', '2026-12-01', '2026-12-31', 'Nour Farid', 'Nour Farid'],
    ];
    scraped.invRows = [
      ['20501', 'Youssef Guest', '', '', 'Karim Nabil', '5100', 'Nour Farid', '2026-12-05 15:00:00', 'Nour Farid', ''],
    ];

    const first = computeRedgitsDiff(existing, scraped, { nowIso: '2026-12-06T03:00:00.000Z' });
    expect(first.totalWritten).toBeGreaterThan(0);

    // Hydrate existing snapshot from first run ops
    const hydrated = emptyExisting();
    for (const op of first.ops) {
      if (op.col === 'clients' && op.data) hydrated.clients.push({ id: op.id, data: op.data });
      if (op.col === 'payments' && op.data) hydrated.payments.push({ id: op.id, data: op.data });
      if (op.col === 'packages' && op.data) hydrated.packages.push({ id: op.id, data: op.data });
      if (op.col === 'guestInvites' && op.data) hydrated.guestInvites.push({ id: op.id, data: op.data });
      if (op.col === 'users' && op.data) hydrated.users.push({ id: op.id, data: op.data });
      if (op.col === 'counters' && op.data) hydrated.counters[op.id] = op.data;
    }

    const second = computeRedgitsDiff(hydrated, scraped, { nowIso: '2026-12-06T04:00:00.000Z' });
    expect(second.totalWritten).toBe(0);
    expect(second.ops.length).toBe(0);
    expect(second.skippedUnchanged.clients).toBe(1);
    expect(second.skippedUnchanged.payments).toBe(1);
    expect(second.skippedUnchanged.packages).toBe(1);
    expect(second.skippedUnchanged.invitations).toBe(1);
  });

  it('3. Preserves CRM-edited fields & CRM-added packages while filling only missing fields and new packages', () => {
    const existing = emptyExisting();
    existing.packages.push({
      id: 'redgits-pkg-301',
      data: { id: 'redgits-pkg-301', name: 'MMA Academy (Custom CRM Price)', price: 4200, requiresPrimaryPackage: false },
    });
    existing.clients.push({
      id: 'redgits-32864',
      data: {
        id: 'redgits-32864',
        redgitsId: '32864',
        memberId: '5010',
        name: 'Omar Elshreay (CRM Edited)',
        phone: '01000009999',
        nationalId: '29501010101234',
        salesName: 'Nour Farid',
        frontDeskNote: 'Prefers evening classes',
        status: 'Active',
        membershipExpiry: '2027-06-01', // CRM renewed even further than RedGITS!
        packageType: 'Basic Membership',
        packages: [
          { id: 'crm-mma', packageName: 'MMA Academy', startDate: '2026-12-05', endDate: '2027-01-05', status: 'Active' },
        ],
      },
    });

    const scraped = emptyScraped();
    scraped.pkgCatalogRows = [
      ['301', 'Classes', 'Yes', 'MMA Academy', '', '4000', '', 'Sales', 'Active', '0', '0', '0', '30', '00:00', '23:59'],
    ];
    // RedGITS still shows older expiry & missing note, plus has a newly synced SGF package and a Birthday/DOB in natRows
    scraped.expiredRows = [
      ['Omar Elshreay [ID:32864]', '5010', '', 'SGF - 12 Sessions Group Class', '2026-12-01', '2026-12-31', 'Other Rep', '', ''],
    ];
    scraped.natRows = [
      ['32864', 'Omar Elshreay', '5010', '29501010101234', '1995-01-01', '', ''],
    ];

    const res = computeRedgitsDiff(existing, scraped, { nowIso: '2026-12-06T03:00:00.000Z' });

    // Custom CRM package price was NOT overwritten
    expect(res.ops.some((o) => o.col === 'packages')).toBe(false);
    expect(res.skippedUnchanged.packages).toBe(1);

    // Client received merge patch ONLY for missing dateOfBirth and new SGF package, without downgrading Active -> Expired or overwriting CRM edits!
    const clientPatch = res.ops.find((o) => o.col === 'clients' && o.id === 'redgits-32864');
    expect(clientPatch?.type).toBe('merge');
    expect(clientPatch?.data?.name).toBeUndefined();
    expect(clientPatch?.data?.phone).toBeUndefined();
    expect(clientPatch?.data?.salesName).toBeUndefined();
    expect(clientPatch?.data?.frontDeskNote).toBeUndefined();
    expect(clientPatch?.data?.status).toBeUndefined(); // stayed Active (NOT downgraded to Expired!)
    expect(clientPatch?.data?.membershipExpiry).toBeUndefined(); // kept CRM 2027-06-01!
    expect(clientPatch?.data?.dateOfBirth).toBe('1995-01-01'); // filled missing DOB!
    const mergedPkgs = clientPatch?.data?.packages as Array<Record<string, unknown>>;
    expect(mergedPkgs.length).toBe(2);
    expect(mergedPkgs.some((p) => p.packageName === 'MMA Academy')).toBe(true);
    expect(mergedPkgs.some((p) => p.packageName === 'SGF - 12 Sessions Group Class')).toBe(true);
  });

  it('4. Deduplicates CRM payments by fingerprint & patches missing checkOutTime on attendance', () => {
    const existing = emptyExisting();
    existing.clients.push({
      id: 'crm-custom-1',
      data: {
        id: 'crm-custom-1',
        name: 'Hana Mostafa',
        phone: '01234567890',
        memberId: '8801',
        status: 'Lead',
      },
    });
    // CRM already recorded Hana's 4000 LE MMA Academy payment on 2026-12-05 under custom doc ID
    existing.payments.push({
      id: 'pay-crm-999',
      data: {
        id: 'pay-crm-999',
        clientId: 'crm-custom-1',
        date: '2026-12-05T18:00:00.000Z',
        amount: 4000,
        packageType: 'MMA Academy',
      },
    });
    // Open check-in missing checkOutTime
    existing.attendance.push({
      id: 'redgits-checkin-77001-2026-12-05_140000',
      data: {
        id: 'redgits-checkin-77001-2026-12-05_140000',
        clientId: 'crm-custom-1',
        sessionDate: '2026-12-05',
        checkInTime: '14:00:00',
        checkOutTime: '',
      },
    });

    const scraped = emptyScraped();
    scraped.activeRows = [
      ['77001 [ID:77001]', 'Hana Mostafa [ID:77001]', '8801', 'Basic Membership', 'Active', '2026-12-05', '2027-12-05', '', '', 'Nour Farid', '', '', 'Female', ''],
    ];
    scraped.pkgListRows = [
      // Matches existing CRM payment by fingerprint -> must NOT duplicate!
      ['2026-12-05', 'Hana Mostafa [ID:77001]', '8801', 'MMA Academy (12)', 'new', '4000', '19555', '', '01234567890', 'Cash', '2026-12-05', '2027-01-05', 'Nour', 'Nour'],
      // Brand new Basic Membership payment -> MUST be added!
      ['2026-12-05', 'Hana Mostafa [ID:77001]', '8801', 'Basic Membership (365)', 'new', '37500', '19556', '', '01234567890', 'Cash', '2026-12-05', '2027-12-05', 'Nour', 'Nour'],
    ];
    scraped.liveCheckInRecords = [
      {
        redgitsId: '77001',
        clientDocId: 'redgits-77001',
        memberName: 'Hana Mostafa',
        cardMemberId: '8801',
        dateStr: '2026-12-05',
        dayName: 'Saturday',
        checkInTime: '14:00:00',
        checkOutTime: '16:15:00',
        checkedInIso: '2026-12-05T14:00:00',
        packagePrimary: 'Primary',
        packageCategory: 'Membership',
        packageName: 'Basic Membership',
        locker: 'F04',
        noteCheckIn: '',
        createdBy: 'Nour',
        notes: '',
      },
    ];

    const res = computeRedgitsDiff(existing, scraped, { nowIso: '2026-12-06T03:00:00.000Z' });

    // Matched existing crm-custom-1 by memberId/phone instead of creating duplicate redgits-77001, and promoted Lead -> Active!
    expect(res.added.clients).toBe(0);
    expect(res.updated.clients).toBe(1);
    const patch = res.ops.find((o) => o.col === 'clients' && o.id === 'crm-custom-1');
    expect(patch?.data?.status).toBe('Active');
    expect(patch?.data?.membershipExpiry).toBe('2027-12-05');

    // Only 1 new payment added (Basic Membership); 4000 LE MMA Academy skipped by fingerprint!
    expect(res.added.payments).toBe(1);
    expect(res.skippedUnchanged.payments).toBe(1);
    const addedPay = res.ops.find((o) => o.col === 'payments');
    expect(addedPay?.data?.amount).toBe(37500);
    expect(addedPay?.data?.clientId).toBe('crm-custom-1');

    // Open check-in patched with checkOutTime instead of creating duplicate!
    expect(res.added.checkIns).toBe(0);
    expect(res.updated.checkIns).toBe(1);
    const attPatch = res.ops.find((o) => o.col === 'attendance');
    expect(attPatch?.type).toBe('merge');
    expect(attPatch?.data?.checkOutTime).toBe('16:15:00');
  });

  it('6. Excludes Sales, Reception/Operation, Management, Accountants, Marketing, Nutrition, placeholders, and numeric rows from coaches', () => {
    const existing = emptyExisting();
    const scraped = emptyScraped();
    scraped.staffRows = [
      ['10', 'Beezo', '01001112233', '', '', 'Fitness Manager', 'Fitness Manager', '', '15000', '', '', '', '', '', 'Suspend', '', '', '2024-01-01', '', 'beezo'],
      ['153', 'Kareem Agina', '01277675743', '', '', 'Fitness', 'Trainer', '', '8000', '', '', '', '', '', 'Suspend', '', '', '2026-12-06', '', 'kareem'],
      ['160', 'Suspended Coach', '01009998877', '', '', 'Fitness', 'Trainer', '', '0', '', '', '', '', '', 'Suspended', '', '', '2025-01-01', '', 'susp'],
      ['38', 'Abdelrahman Simary', '01002223344', '', '', 'Sales', 'SalesMan', '', '0', '', '', '', '', '', 'Suspend', '', '', '2024-01-01', '', 'simary'],
      ['119', 'Nour Farid', '01094049666', '', '', 'Operation', 'Receptionist', '', '0', '', '', '', '', '', 'Suspend', '', '', '2024-01-01', '', 'nour'],
      ['26', 'Amr Hamdy', '01115657031', '', '', 'Accountants', 'Accountant Manager', '', '0', '', '', '', '', '', 'Suspend', '', '', '2024-01-01', '', 'amr'],
      ['40', 'Mr. Fady', '01000000001', '', '', 'Management', 'CEO', '', '0', '', '', '', '', '', 'Suspend', '', '', '2024-01-01', '', 'fady'],
      ['62', 'Habiba Wahdan', '01000000002', '', '', 'Marketing', 'Marketer', '', '0', '', '', '', '', '', 'Suspend', '', '', '2024-01-01', '', 'habiba'],
      ['118', 'Melissia Magdy', '01000000003', '', '', 'Nutrition', 'Nutrition Doctor', '', '0', '', '', '', '', '', 'Suspend', '', '', '2024-01-01', '', 'melissia'],
      ['37', 'INZAN ATHLETICS', '01000000004', '', '', 'Sales', 'SalesMan', '', '0', '', '', '', '', '', 'Suspend', '', '', '2024-01-01', '', 'inzan'],
      ['999', '28', '01000000005', '', '', 'Fitness', 'Trainer', '', '0', '', '', '', '', '', 'Suspend', '', '', '2024-01-01', '', 'num'],
    ];

    const res = computeRedgitsDiff(existing, scraped, { nowIso: '2026-12-07T12:00:00.000Z' });
    const coachOps = res.ops.filter((o) => o.col === 'coaches');
    expect(coachOps.length).toBe(3);
    expect(coachOps.map((o) => o.data?.name)).toEqual(['Beezo', 'Kareem Agina', 'Suspended Coach']);
    expect(coachOps[0].data?.active).toBe(true);
    expect(coachOps[0].data?.isFitnessManager).toBe(true);
    expect(coachOps[1].data?.active).toBe(true);
    expect(coachOps[1].data?.status).toBe('Active');
    expect(coachOps[2].data?.active).toBe(false);
    expect(coachOps[2].data?.status).toBe('Inactive');

    // Sales & Nutrition still populate their own collections
    expect(res.ops.some((o) => o.col === 'nutritionistProfiles' && o.data?.name === 'Melissia Magdy')).toBe(true);
    expect(res.ops.some((o) => o.col === 'users' && o.data?.name === 'Abdelrahman Simary')).toBe(true);
  });

  it('7. Treats RedGITS Hold action button on current packages as Active, marks [old rate] as Inactive, and skips garbage rows', () => {
    const existing = emptyExisting();
    const scraped = emptyScraped();
    scraped.pkgCatalogRows = [
      ['67', 'Personal Training', 'Yes', '16 Sessions - Group PT from 3 to 5 Persons', '', '7650', '', 'Sales', 'Hold', '7', '1', '0', '30', '00:00', '23:59'],
      ['20', 'Personal Training', 'Yes', '16 Sessions - Group PT [ 3 to 5 ] - [ old rate ]', '', '5520', '', 'Sales', 'Active', '7', '1', '0', '30', '00:00', '23:59'],
      ['105', 'Classes', 'No', '105', '', '0', '', 'Sales', 'Active', '0', '0', '0', '30', '00:00', '23:59'],
      ['package-code', 'Membership', 'No', 'Package Code', '', '0', '', 'Sales', 'Active', '0', '0', '0', '30', '00:00', '23:59'],
    ];

    const res = computeRedgitsDiff(existing, scraped, { nowIso: '2026-12-07T13:20:00.000Z' });
    const pkgOps = res.ops.filter((o) => o.col === 'packages');
    expect(pkgOps.length).toBe(2);

    const currentPt = pkgOps.find((o) => o.id === 'redgits-pkg-67')?.data;
    const oldRatePt = pkgOps.find((o) => o.id === 'redgits-pkg-20')?.data;
    expect(currentPt?.status).toBe('Active');
    expect(currentPt?.isActive).toBe(true);
    expect(oldRatePt?.status).toBe('Inactive');
    expect(oldRatePt?.isActive).toBe(false);
  });
});
