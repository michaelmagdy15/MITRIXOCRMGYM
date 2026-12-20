import { Pool } from 'pg';

let sharedBookingPgPool: Pool | null = null;

function getBookingPgPool(): Pool | null {
  const connStr = (
    process.env.DATABASE_URL_UNPOOLED ||
    process.env.NEON_DATABASE_URL ||
    process.env.DATABASE_URL ||
    ''
  ).trim();
  if (!connStr) return null;
  if (!sharedBookingPgPool) {
    sharedBookingPgPool = new Pool({
      connectionString: connStr,
      max: 6,
      connectionTimeoutMillis: 5_000,
      idleTimeoutMillis: 15_000,
    });
  }
  return sharedBookingPgPool;
}

export interface LockedClassScheduleSnapshot {
  capacity: number;
  bookedCount: number;
  attendees: string[];
  waitlist: string[];
}

/**
 * Wraps a class booking transaction (`POST /api/classes/book`) in an exclusive PostgreSQL
 * row lock (`SELECT capacity, booked_count FROM class_schedules WHERE tenant_id = $1 AND class_id = $2 FOR UPDATE`)
 * when PostgreSQL is configured, preventing 1:6 platform capacity overbooking races across concurrent workers.
 */
export async function withPgClassScheduleForUpdate<T>(options: {
  tenantId: string;
  classId: string;
  seedScheduleLoader: () => Promise<Record<string, any> | null>;
  runWithLock: (
    lockedRow: LockedClassScheduleSnapshot | null,
    commitScheduleState: (state: {
      capacity: number;
      attendees: string[];
      waitlist: string[];
      clientId: string;
      memberId: string;
      bookingStatus: 'booked' | 'waitlist' | 'cancelled';
      promotedClientId?: string | null;
    }) => void
  ) => Promise<T>;
}): Promise<T> {
  const pool = getBookingPgPool();
  const safeTenantId =
    String(options.tenantId || 'inzanathletics')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, '') || 'inzanathletics';

  if (!pool) {
    return options.runWithLock(null, () => {});
  }

  let client;
  try {
    client = await pool.connect();
  } catch (connErr) {
    console.warn('[pgClassCapacityLock] Postgres unavailable, falling back to primary store tx:', connErr);
    return options.runWithLock(null, () => {});
  }

  let pendingCommitState: {
    capacity: number;
    attendees: string[];
    waitlist: string[];
    clientId: string;
    memberId: string;
    bookingStatus: 'booked' | 'waitlist' | 'cancelled';
    promotedClientId?: string | null;
  } | null = null;

  try {
    await client.query('BEGIN');
    await client.query('SET LOCAL ROLE mitrixo_tenant_app');
    await client.query(`SELECT set_config('app.current_tenant', $1, true)`, [safeTenantId]);

    let lockRes = await client.query<{
      capacity: number;
      booked_count: number;
      attendees: unknown;
      waitlist: unknown;
    }>(
      `SELECT capacity, booked_count, attendees, waitlist
       FROM class_schedules
       WHERE tenant_id = $1 AND class_id = $2
       FOR UPDATE`,
      [safeTenantId, options.classId]
    );

    if (lockRes.rows.length === 0) {
      const seedData = await options.seedScheduleLoader();
      if (seedData) {
        const seedAttendees = Array.isArray(seedData.attendees)
          ? seedData.attendees.map((x: unknown) => String(x || '').trim()).filter(Boolean)
          : [];
        const seedWaitlist = Array.isArray(seedData.waitlist)
          ? seedData.waitlist.map((x: unknown) => String(x || '').trim()).filter(Boolean)
          : [];
        const rawCap = Math.max(0, Math.floor(Number(seedData.capacity ?? 6) || 6));
        const safeCap = Math.max(seedAttendees.length, rawCap > 0 ? rawCap : 6);
        const nowMs = Date.now();
        await client.query(
          `INSERT INTO class_schedules (
             tenant_id, class_id, branch_id, title, category,
             date_iso, capacity, booked_count, waitlist_count,
             attendees, waitlist, data, created_at, updated_at
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11::jsonb, $12::jsonb, $13, $13)
           ON CONFLICT (tenant_id, class_id) DO NOTHING`,
          [
            safeTenantId,
            options.classId,
            String(seedData.branch || 'Garden 8'),
            String(seedData.name || seedData.title || 'Class'),
            String(seedData.category || ''),
            String(seedData.date || String(seedData.startTime || '').slice(0, 10)),
            safeCap,
            seedAttendees.length,
            seedWaitlist.length,
            JSON.stringify(seedAttendees),
            JSON.stringify(seedWaitlist),
            JSON.stringify(seedData),
            nowMs,
          ]
        );
        lockRes = await client.query(
          `SELECT capacity, booked_count, attendees, waitlist
           FROM class_schedules
           WHERE tenant_id = $1 AND class_id = $2
           FOR UPDATE`,
          [safeTenantId, options.classId]
        );
      }
    }

    const row = lockRes.rows[0];
    const lockedSnapshot: LockedClassScheduleSnapshot | null = row
      ? {
          capacity: Number(row.capacity ?? 6),
          bookedCount: Number(row.booked_count ?? 0),
          attendees: Array.isArray(row.attendees) ? row.attendees.map(String) : [],
          waitlist: Array.isArray(row.waitlist) ? row.waitlist.map(String) : [],
        }
      : null;

    const out = await options.runWithLock(lockedSnapshot, (nextState) => {
      pendingCommitState = nextState;
    });

    if (pendingCommitState && row) {
      const st = pendingCommitState as {
        capacity: number;
        attendees: string[];
        waitlist: string[];
        clientId: string;
        memberId: string;
        bookingStatus: 'booked' | 'waitlist' | 'cancelled';
        promotedClientId?: string | null;
      };
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      if (st.attendees.length > st.capacity) {
        throw new Error(`Class capacity reached (${st.capacity}/${st.capacity})`);
      }
      await client.query(
        `UPDATE class_schedules
         SET booked_count = $3,
             waitlist_count = $4,
             attendees = $5::jsonb,
             waitlist = $6::jsonb,
             updated_at = $7
         WHERE tenant_id = $1 AND class_id = $2`,
        [
          safeTenantId,
          options.classId,
          st.attendees.length,
          st.waitlist.length,
          JSON.stringify(st.attendees),
          JSON.stringify(st.waitlist),
          nowMs,
        ]
      );

      const bookingId = `${options.classId}_${st.clientId}`;
      await client.query(
        `INSERT INTO class_bookings (
           tenant_id, booking_id, class_id, client_id, member_id,
           status, waitlist_position, booked_at, cancelled_at, data, created_at, updated_at
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8::timestamptz, $9::timestamptz, $10::jsonb, $11, $11)
         ON CONFLICT (tenant_id, class_id, client_id) DO UPDATE SET
           status = EXCLUDED.status,
           waitlist_position = EXCLUDED.waitlist_position,
           cancelled_at = EXCLUDED.cancelled_at,
           updated_at = EXCLUDED.updated_at`,
        [
          safeTenantId,
          bookingId,
          options.classId,
          st.clientId,
          st.memberId,
          st.bookingStatus,
          st.bookingStatus === 'waitlist' ? st.waitlist.indexOf(st.clientId) + 1 : null,
          nowIso,
          st.bookingStatus === 'cancelled' ? nowIso : null,
          JSON.stringify({
            classId: options.classId,
            clientId: st.clientId,
            status: st.bookingStatus,
            updatedAt: nowIso,
          }),
          nowMs,
        ]
      );
    }

    await client.query('COMMIT');
    return out;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}
