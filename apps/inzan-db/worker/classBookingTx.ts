import { toNormalizedClassScheduleRow } from '../shared/normalizedExtractors';
import {
  withTenantTx,
  type PgPoolFactory,
  type PgTxClient,
  type PostgresEnvBindings,
} from './pgClient';

export interface AtomicClassBookingRequest {
  tenantId: string;
  classId: string;
  clientId: string;
  memberId?: string;
  action: 'join' | 'leave';
  allowWaitlist?: boolean;
  defaultCapacity?: number;
  seedScheduleFromFallback?: () => Promise<Record<string, unknown> | null>;
}

export interface AtomicClassBookingResult {
  ok: boolean;
  status: 'booked' | 'waitlisted' | 'cancelled' | 'already_booked' | 'already_waitlisted' | 'capacity_full';
  httpStatus: number;
  error?: string;
  classId: string;
  tenantId: string;
  capacity: number;
  bookedCount: number;
  waitlistCount: number;
  attendees: string[];
  waitlist: string[];
  promotedClientId: string | null;
  updatedScheduleData: Record<string, unknown>;
}

function parseStringArray(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return Array.from(new Set(raw.map((x) => String(x || '').trim()).filter(Boolean)));
  }
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return Array.from(new Set(parsed.map((x) => String(x || '').trim()).filter(Boolean)));
      }
    } catch {
      return [];
    }
  }
  return [];
}

function parseJsonObject(raw: unknown): Record<string, unknown> {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    return { ...(raw as Record<string, unknown>) };
  }
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return {};
    }
  }
  return {};
}

async function lockClassScheduleRow(
  tx: PgTxClient,
  tenantId: string,
  classId: string
): Promise<{
  capacity: number;
  booked_count: number;
  waitlist_count: number;
  attendees: unknown;
  waitlist: unknown;
  data: unknown;
} | null> {
  // Explicit row-level write lock preventing 1:6 platform capacity race conditions
  const res = await tx.query<{
    capacity: number;
    booked_count: number;
    waitlist_count: number;
    attendees: unknown;
    waitlist: unknown;
    data: unknown;
  }>(
    `SELECT capacity, booked_count, waitlist_count, attendees, waitlist, data
     FROM class_schedules
     WHERE tenant_id = $1 AND class_id = $2
     FOR UPDATE`,
    [tenantId, classId]
  );
  return res.rows[0] ?? null;
}

/**
 * Atomically joins or leaves a class schedule using PostgreSQL row-level locking
 * (`SELECT ... FROM class_schedules WHERE tenant_id = $1 AND class_id = $2 FOR UPDATE`)
 * and enforces the `CHECK (booked_count <= capacity)` invariant (default 1:6 platform cap).
 */
export async function bookOrLeaveClassAtomic(
  env: PostgresEnvBindings,
  req: AtomicClassBookingRequest,
  options?: { poolFactory?: PgPoolFactory; nowMs?: number }
): Promise<AtomicClassBookingResult> {
  const nowMs = options?.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const clientId = String(req.clientId || '').trim();
  const classId = String(req.classId || '').trim();
  const memberId = String(req.memberId || '').trim();

  if (!classId || !clientId) {
    throw new Error('Missing classId or clientId');
  }

  return withTenantTx(
    env,
    req.tenantId,
    async (tx, tenantId) => {
      let row = await lockClassScheduleRow(tx, tenantId, classId);

      // Zero-downtime bridge: if schedule exists only in D1 fallback before backfill completes, seed + lock it
      if (!row && req.seedScheduleFromFallback) {
        const fallbackData = await req.seedScheduleFromFallback();
        if (fallbackData) {
          const norm = toNormalizedClassScheduleRow(tenantId, classId, fallbackData, nowMs, nowMs);
          await tx.query(
            `INSERT INTO class_schedules (
               tenant_id, class_id, branch_id, title, category, instructor_id, instructor_name,
               date_iso, start_time, end_time, capacity, booked_count, waitlist_count,
               attendees, waitlist, data, created_at, updated_at
             )
             VALUES (
               $1, $2, $3, $4, $5, $6, $7,
               $8, $9::timestamptz, $10::timestamptz, $11, $12, $13,
               $14::jsonb, $15::jsonb, $16::jsonb, $17, $18
             )
             ON CONFLICT (tenant_id, class_id) DO NOTHING`,
            [
              norm.tenant_id,
              norm.class_id,
              norm.branch_id,
              norm.title,
              norm.category,
              norm.instructor_id,
              norm.instructor_name,
              norm.date_iso,
              norm.start_time,
              norm.end_time,
              norm.capacity,
              norm.booked_count,
              norm.waitlist_count,
              norm.attendees_json,
              norm.waitlist_json,
              norm.data_json,
              norm.created_at,
              norm.updated_at,
            ]
          );
          row = await lockClassScheduleRow(tx, tenantId, classId);
        }
      }

      if (!row) {
        return {
          ok: false,
          status: 'cancelled',
          httpStatus: 404,
          error: 'Class not found',
          classId,
          tenantId,
          capacity: 0,
          bookedCount: 0,
          waitlistCount: 0,
          attendees: [],
          waitlist: [],
          promotedClientId: null,
          updatedScheduleData: {},
        };
      }

      const capacity = Math.max(0, Number(row.capacity ?? req.defaultCapacity ?? 6));
      let attendees = parseStringArray(row.attendees);
      let waitlist = parseStringArray(row.waitlist);
      const scheduleData = parseJsonObject(row.data);
      let promotedClientId: string | null = null;

      const matchesCaller = (id: string) =>
        id === clientId || (memberId !== '' && id === memberId);

      const isAlreadyAttendee = attendees.some(matchesCaller);
      const isAlreadyWaitlisted = waitlist.some(matchesCaller);
      // Use accurate count reflecting whichever is larger (explicit counter vs array) so lock never undercounts
      const currentBookedCount = Math.max(Number(row.booked_count || 0), attendees.length);

      if (req.action === 'join') {
        if (isAlreadyAttendee) {
          return {
            ok: false,
            status: 'already_booked',
            httpStatus: 409,
            error: 'Already booked in this class',
            classId,
            tenantId,
            capacity,
            bookedCount: currentBookedCount,
            waitlistCount: waitlist.length,
            attendees,
            waitlist,
            promotedClientId: null,
            updatedScheduleData: scheduleData,
          };
        }
        if (isAlreadyWaitlisted) {
          return {
            ok: false,
            status: 'already_waitlisted',
            httpStatus: 409,
            error: 'Already on the waitlist for this class',
            classId,
            tenantId,
            capacity,
            bookedCount: currentBookedCount,
            waitlistCount: waitlist.length,
            attendees,
            waitlist,
            promotedClientId: null,
            updatedScheduleData: scheduleData,
          };
        }

        if (currentBookedCount < capacity) {
          attendees.push(clientId);
          const nextBookedCount = currentBookedCount + 1;
          const nextData: Record<string, unknown> = {
            ...scheduleData,
            capacity,
            attendees,
            waitlist,
            bookedCount: nextBookedCount,
            updatedAt: nowIso,
          };

          await tx.query(
            `UPDATE class_schedules
             SET booked_count = $3,
                 waitlist_count = $4,
                 attendees = $5::jsonb,
                 waitlist = $6::jsonb,
                 data = $7::jsonb,
                 updated_at = $8
             WHERE tenant_id = $1 AND class_id = $2`,
            [
              tenantId,
              classId,
              nextBookedCount,
              waitlist.length,
              JSON.stringify(attendees),
              JSON.stringify(waitlist),
              JSON.stringify(nextData),
              nowMs,
            ]
          );

          const bookingId = `${classId}_${clientId}`;
          await tx.query(
            `INSERT INTO class_bookings (
               tenant_id, booking_id, class_id, client_id, member_id,
               status, waitlist_position, booked_at, cancelled_at, data, created_at, updated_at
             )
             VALUES ($1, $2, $3, $4, $5, 'booked', NULL, $6::timestamptz, NULL, $7::jsonb, $8, $8)
             ON CONFLICT (tenant_id, class_id, client_id) DO UPDATE SET
               status = 'booked',
               waitlist_position = NULL,
               booked_at = EXCLUDED.booked_at,
               cancelled_at = NULL,
               data = EXCLUDED.data,
               updated_at = EXCLUDED.updated_at`,
            [
              tenantId,
              bookingId,
              classId,
              clientId,
              memberId,
              nowIso,
              JSON.stringify({ classId, clientId, memberId, status: 'booked', bookedAt: nowIso }),
              nowMs,
            ]
          );

          return {
            ok: true,
            status: 'booked',
            httpStatus: 200,
            classId,
            tenantId,
            capacity,
            bookedCount: nextBookedCount,
            waitlistCount: waitlist.length,
            attendees,
            waitlist,
            promotedClientId: null,
            updatedScheduleData: nextData,
          };
        }

        // Capacity reached (e.g. 6/6 on 1:6 platform)
        if (req.allowWaitlist === false) {
          return {
            ok: false,
            status: 'capacity_full',
            httpStatus: 409,
            error: `Class capacity reached (${capacity}/${capacity})`,
            classId,
            tenantId,
            capacity,
            bookedCount: currentBookedCount,
            waitlistCount: waitlist.length,
            attendees,
            waitlist,
            promotedClientId: null,
            updatedScheduleData: scheduleData,
          };
        }

        waitlist.push(clientId);
        const position = waitlist.length;
        const nextData: Record<string, unknown> = {
          ...scheduleData,
          capacity,
          attendees,
          waitlist,
          bookedCount: currentBookedCount,
          updatedAt: nowIso,
        };

        await tx.query(
          `UPDATE class_schedules
           SET waitlist_count = $3,
               waitlist = $4::jsonb,
               data = $5::jsonb,
               updated_at = $6
           WHERE tenant_id = $1 AND class_id = $2`,
          [
            tenantId,
            classId,
            waitlist.length,
            JSON.stringify(waitlist),
            JSON.stringify(nextData),
            nowMs,
          ]
        );

        const bookingId = `${classId}_${clientId}`;
        await tx.query(
          `INSERT INTO class_bookings (
             tenant_id, booking_id, class_id, client_id, member_id,
             status, waitlist_position, booked_at, cancelled_at, data, created_at, updated_at
           )
           VALUES ($1, $2, $3, $4, $5, 'waitlist', $6, $7::timestamptz, NULL, $8::jsonb, $9, $9)
           ON CONFLICT (tenant_id, class_id, client_id) DO UPDATE SET
             status = 'waitlist',
             waitlist_position = EXCLUDED.waitlist_position,
             cancelled_at = NULL,
             data = EXCLUDED.data,
             updated_at = EXCLUDED.updated_at`,
          [
            tenantId,
            bookingId,
            classId,
            clientId,
            memberId,
            position,
            nowIso,
            JSON.stringify({
              classId,
              clientId,
              memberId,
              status: 'waitlist',
              waitlistPosition: position,
              bookedAt: nowIso,
            }),
            nowMs,
          ]
        );

        return {
          ok: true,
          status: 'waitlisted',
          httpStatus: 200,
          classId,
          tenantId,
          capacity,
          bookedCount: currentBookedCount,
          waitlistCount: waitlist.length,
          attendees,
          waitlist,
          promotedClientId: null,
          updatedScheduleData: nextData,
        };
      }

      // action === 'leave'
      const wasAttendee = isAlreadyAttendee;
      attendees = attendees.filter((id) => !matchesCaller(id));
      waitlist = waitlist.filter((id) => !matchesCaller(id));

      let nextBookedCount = wasAttendee
        ? Math.max(attendees.length, currentBookedCount - 1)
        : currentBookedCount;

      // FIFO waitlist promotion while still holding FOR UPDATE lock
      if (wasAttendee && nextBookedCount < capacity && waitlist.length > 0) {
        promotedClientId = waitlist.shift() ?? null;
        if (promotedClientId) {
          attendees.push(promotedClientId);
          nextBookedCount += 1;
          const promotedBookingId = `${classId}_${promotedClientId}`;
          await tx.query(
            `INSERT INTO class_bookings (
               tenant_id, booking_id, class_id, client_id, member_id,
               status, waitlist_position, booked_at, cancelled_at, data, created_at, updated_at
             )
             VALUES ($1, $2, $3, $4, '', 'booked', NULL, $5::timestamptz, NULL, $6::jsonb, $7, $7)
             ON CONFLICT (tenant_id, class_id, client_id) DO UPDATE SET
               status = 'booked',
               waitlist_position = NULL,
               cancelled_at = NULL,
               data = EXCLUDED.data,
               updated_at = EXCLUDED.updated_at`,
            [
              tenantId,
              promotedBookingId,
              classId,
              promotedClientId,
              nowIso,
              JSON.stringify({
                classId,
                clientId: promotedClientId,
                status: 'booked',
                promotedFromWaitlistAt: nowIso,
              }),
              nowMs,
            ]
          );
        }
      }

      const nextData: Record<string, unknown> = {
        ...scheduleData,
        capacity,
        attendees,
        waitlist,
        bookedCount: nextBookedCount,
        updatedAt: nowIso,
      };

      await tx.query(
        `UPDATE class_schedules
         SET booked_count = $3,
             waitlist_count = $4,
             attendees = $5::jsonb,
             waitlist = $6::jsonb,
             data = $7::jsonb,
             updated_at = $8
         WHERE tenant_id = $1 AND class_id = $2`,
        [
          tenantId,
          classId,
          nextBookedCount,
          waitlist.length,
          JSON.stringify(attendees),
          JSON.stringify(waitlist),
          JSON.stringify(nextData),
          nowMs,
        ]
      );

      await tx.query(
        `UPDATE class_bookings
         SET status = 'cancelled',
             waitlist_position = NULL,
             cancelled_at = $4::timestamptz,
             updated_at = $5
         WHERE tenant_id = $1 AND class_id = $2 AND client_id = $3`,
        [tenantId, classId, clientId, nowIso, nowMs]
      );

      return {
        ok: true,
        status: 'cancelled',
        httpStatus: 200,
        classId,
        tenantId,
        capacity,
        bookedCount: nextBookedCount,
        waitlistCount: waitlist.length,
        attendees,
        waitlist,
        promotedClientId,
        updatedScheduleData: nextData,
      };
    },
    { poolFactory: options?.poolFactory }
  );
}
