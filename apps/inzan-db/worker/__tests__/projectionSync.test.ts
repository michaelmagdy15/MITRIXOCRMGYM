import { describe, expect, it } from 'vitest';
import {
  extractAttendanceIdxRow,
  extractCallCenterLogIdxRow,
  extractClientIdxRow,
  extractGuestInviteIdxRow,
  extractPaymentIdxRow,
  isProjectionTrackedCol,
} from '../projectionSync';

describe('worker projectionSync', () => {
  it('tracks clients, payments, attendance, callCenterLog, and guestInvites collections', () => {
    expect(isProjectionTrackedCol('clients')).toBe(true);
    expect(isProjectionTrackedCol('payments')).toBe(true);
    expect(isProjectionTrackedCol('attendance')).toBe(true);
    expect(isProjectionTrackedCol('callCenterLog')).toBe(true);
    expect(isProjectionTrackedCol('guestInvites')).toBe(true);
    expect(isProjectionTrackedCol('tasks')).toBe(false);
  });

  it('extracts normalized relational row for clients_idx including come_from and has_last_call', () => {
    const row = extractClientIdxRow(
      'c-821',
      {
        name: '  Youssef Ahmed ',
        memberId: '٨٢١',
        barcode: 'Q1935',
        phone: '01012345678',
        email: 'Youssef@Example.COM',
        status: 'Nearly Expired',
        branch: 'Maxim Compound',
        salesName: 'Omar Tarek',
        category: 'Adults',
        comeFromType: 'Instagram',
        lastCall: { text: 'Booked Friday tour', author: 'Omar Tarek' },
        gender: 'Male',
        coachName: 'Coach Karim',
        packages: [{ name: '3M', isPendingConfirmation: true }],
        isNearlyExpired: true,
        isDeleted: false,
      },
      123456
    );

    expect(row.member_id).toBe('821');
    expect(row.normalized_phone).toBe('+201012345678');
    expect(row.email_lower).toBe('youssef@example.com');
    expect(row.status_lower).toBe('nearly expired');
    expect(row.sales_name_lower).toBe('omar tarek');
    expect(row.come_from).toBe('Instagram');
    expect(row.has_last_call).toBe(1);
    expect(row.has_pending_confirmation).toBe(1);
    expect(row.is_nearly_expired).toBe(1);
    expect(row.is_deleted).toBe(0);
    expect(row.updated_at).toBe(123456);
  });

  it('extracts callCenterLog and guestInvites projection rows cleanly', () => {
    const logRow = extractCallCenterLogIdxRow(
      'ccl-1',
      {
        clientDocId: 'c-821',
        memberId: '٨٢١',
        memberPhone: '01012345678',
        callType: 'Interested',
        createdBy: 'Nour',
        branch: 'Garden 8',
        createdAt: '2026-12-16T10:00:00Z',
      },
      555
    );
    expect(logRow.client_doc_id).toBe('c-821');
    expect(logRow.member_id).toBe('821');
    expect(logRow.member_phone).toBe('+201012345678');
    expect(logRow.created_at_iso).toBe('2026-12-16');

    const invRow = extractGuestInviteIdxRow(
      'inv-1',
      {
        hostClientId: 'c-821',
        guestPhone: '01122334455',
        guestNationalId: '29901010101010',
        inviteCode: 'INV99',
        status: 'Pending',
        createdAt: '2026-12-16T11:00:00Z',
      },
      777
    );
    expect(invRow.host_client_id).toBe('c-821');
    expect(invRow.normalized_phone).toBe('+201122334455');
    expect(invRow.invite_code).toBe('INV99');
    expect(invRow.status_lower).toBe('pending');
  });

  it('calculates collected and remaining debt accurately for payments_idx', () => {
    const partial = extractPaymentIdxRow('p-1', {
      clientId: 'c-1',
      clientName: 'Salma',
      date: '2026-12-16T10:00:00Z',
      branch: 'Mivida Compound',
      method: 'InstaPay',
      amount: 5000,
      amount_paid: 2000,
    });
    expect(partial.date_iso).toBe('2026-12-16');
    expect(partial.month_prefix).toBe('2026-12');
    expect(partial.collected).toBe(2000);
    expect(partial.remaining).toBe(3000);
    expect(partial.status_lower).toBe('paid');
    expect(partial.is_deleted).toBe(0);

    const overpaid = extractPaymentIdxRow('p-2', {
      amount: 3000,
      amount_paid: 4500,
      deleted_at: '2026-12-16T11:00:00Z',
    });
    expect(overpaid.collected).toBe(3000);
    expect(overpaid.remaining).toBe(0);
    expect(overpaid.is_deleted).toBe(1);
  });

  it('extracts date_iso cleanly for attendance_idx', () => {
    const att = extractAttendanceIdxRow('a-1', {
      clientId: 'c-1',
      memberId: '821',
      clientName: 'Youssef',
      timestamp: '2026-12-16T14:00:00+02:00',
      branch: 'Maxim Compound',
    });
    expect(att.date_iso).toBe('2026-12-16');
    expect(att.member_id).toBe('821');
    expect(att.branch).toBe('Maxim Compound');
  });
});
