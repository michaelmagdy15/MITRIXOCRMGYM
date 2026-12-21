import { doc, runTransaction, collection, addDoc } from 'firebase/firestore';
import { db } from '../firebase';
import { calculatePTBalanceTransition, ClientPTSnapshot, PTSessionSnapshot } from '../utils/ptAttendance';
import { classifyPtSessionForPayout, computeCancellationNoticeHours } from '../utils/ptPayoutRules';
import { addAuditLog } from './auditService';
import { cleanData } from '../utils';

export interface UpdatePTSessionOptions {
  authorName?: string;
  authorId?: string;
  reason?: string;
}

/**
 * Atomically updates a PT session's status and applies token deductions or restorations
 * to the client profile, package array, and active entitlements.
 */
export async function updatePTSessionStatus(
  sessionId: string,
  newStatus: 'Scheduled' | 'Attended' | 'No Show' | 'Coach No Show' | 'Cancelled' | 'Rescheduled',
  options: UpdatePTSessionOptions = {}
): Promise<{ actionTaken: string; reason: string }> {
  const sessionRef = doc(db, 'sessions', sessionId);
  const now = new Date();
  const nowIso = now.toISOString();

  let actionTaken = 'unchanged';
  let reasonMsg = '';
  let clientId = '';
  let clientName = '';
  let sessionCoachName = options.authorName || 'Coach';
  let sessionDate = '';
  let sessionTime = '';
  let remainingAfter: number | null = null;
  let noticeHoursRecorded: number | null = null;
  let forfeitedLateCancelFlag = false;

  await runTransaction(db, async (transaction) => {
    // 1. Read session doc
    const sessionSnap = await transaction.get(sessionRef);
    if (!sessionSnap.exists()) {
      throw new Error(`PT Session ${sessionId} not found`);
    }
    const sessionData = sessionSnap.data() as PTSessionSnapshot;
    clientId = sessionData.clientId;
    sessionCoachName = String((sessionData as any).coachName || (sessionData as any).trainerName || options.authorName || 'Coach');
    sessionDate = String(sessionData.date || '').slice(0, 10);
    sessionTime = String(sessionData.startTime || sessionData.time || '');

    // 2. Read client doc
    const clientRef = doc(db, 'clients', clientId);
    const clientSnap = await transaction.get(clientRef);
    if (!clientSnap.exists()) {
      throw new Error(`Client ${clientId} not found for session ${sessionId}`);
    }
    const clientData = clientSnap.data() as ClientPTSnapshot;
    clientName = clientData.name || clientId;

    // 3. Compute balance transition
    const transition = calculatePTBalanceTransition(sessionData, newStatus, clientData, now);
    actionTaken = transition.actionTaken;
    reasonMsg = transition.reason;

    const updatedRemRaw =
      (transition.clientUpdates as any).ptSessionsRemaining ??
      (transition.clientUpdates as any).sessionsRemaining ??
      (clientData as any).ptSessionsRemaining ??
      (clientData as any).sessionsRemaining;
    if (typeof updatedRemRaw === 'number' && Number.isFinite(updatedRemRaw)) {
      remainingAfter = updatedRemRaw;
    }

    // 4. Update client if balances changed
    if (Object.keys(transition.clientUpdates).length > 0) {
      transaction.update(clientRef, cleanData({
        ...transition.clientUpdates,
        lastContactDate: nowIso,
        updatedAt: nowIso
      }));

      // Add a client comment logging the attendance event
      const commentRef = doc(collection(db, 'clients', clientId, 'comments'));
      transaction.set(commentRef, {
        text: `Private Session: ${newStatus} (${transition.reason})`,
        date: nowIso,
        author: options.authorName || 'Staff'
      });
    }

    // 5. Update session doc (including 24h cancellation notice & payout eligibility metadata)
    const noticeHours =
      newStatus === 'Cancelled'
        ? computeCancellationNoticeHours(sessionData.date, sessionData.time, nowIso, sessionData.startTime)
        : null;
    noticeHoursRecorded = noticeHours;
    const forfeitedLateCancel =
      newStatus === 'Cancelled' &&
      (transition.actionTaken === 'forfeited_late_cancel' ||
        (noticeHours !== null && noticeHours < 24));
    forfeitedLateCancelFlag = forfeitedLateCancel;
    const payoutEval = classifyPtSessionForPayout({
      ...sessionData,
      status: newStatus,
      cancelledAt: newStatus === 'Cancelled' ? nowIso : undefined,
      forfeitedLateCancel,
    });

    const sessionUpdates: Record<string, any> = {
      status: newStatus,
      updatedAt: nowIso,
      statusChangedAt: nowIso,
      statusChangedBy: options.authorName || options.authorId || 'Staff',
      forfeitedLateCancel,
      payoutEligible: payoutEval.payoutEligible,
      payoutClassification: payoutEval.classification,
    };
    if (newStatus === 'Attended') {
      sessionUpdates.attendedAt = nowIso;
    } else if (newStatus === 'No Show') {
      sessionUpdates.noShowAt = nowIso;
    } else if (newStatus === 'Coach No Show') {
      sessionUpdates.coachNoShowAt = nowIso;
      sessionUpdates.coachNoShowCompensatedDays = 7;
    } else if (newStatus === 'Cancelled') {
      sessionUpdates.cancelledAt = nowIso;
      if (noticeHours !== null && Number.isFinite(noticeHours)) {
        sessionUpdates.cancellationNoticeHours = Math.round(noticeHours * 100) / 100;
      }
      if (options.reason) {
        sessionUpdates.cancellationReason = options.reason;
      }
    }
    if (newStatus !== 'Coach No Show' && Number(sessionData.coachNoShowCompensatedDays || 0) > 0) {
      sessionUpdates.coachNoShowCompensatedDays = 0;
    }

    transaction.update(sessionRef, cleanData(sessionUpdates));
  });

  // 6. Real-time member proof notification (non-blocking)
  if (
    clientId &&
    (newStatus === 'No Show' ||
      newStatus === 'Attended' ||
      newStatus === 'Coach No Show' ||
      newStatus === 'Cancelled')
  ) {
    try {
      const remSuffix = remainingAfter !== null ? ` Remaining sessions: ${remainingAfter}.` : '';
      const whenLabel = [sessionDate, sessionTime].filter(Boolean).join(' at ') || 'today';
      const loggedTimeLabel = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

      let title = `PT Session Updated: ${newStatus}`;
      let body = `Session on ${whenLabel} with Coach ${sessionCoachName} was marked ${newStatus} at ${loggedTimeLabel}.${remSuffix}`;
      const extra: Record<string, any> = {};

      if (newStatus === 'No Show') {
        title = 'PT Session Marked No-Show';
        body = `Coach ${sessionCoachName} marked your PT session on ${whenLabel} as No-Show at ${loggedTimeLabel}.${remSuffix} If this was logged in error, contact reception within 24 hours to review.`;
        extra.disputeWindowEndsAt = new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString();
      } else if (newStatus === 'Attended') {
        title = 'PT Session Completed';
        body = `1 PT session logged by Coach ${sessionCoachName} on ${whenLabel} (recorded at ${loggedTimeLabel}).${remSuffix}`;
      } else if (newStatus === 'Coach No Show') {
        title = 'Coach No-Show — +7 Day Extension Applied';
        body = `Your PT session on ${whenLabel} with Coach ${sessionCoachName} was recorded as Coach No-Show. Your session is preserved and a +7 day extension applies.${remSuffix}`;
      } else if (newStatus === 'Cancelled') {
        title = forfeitedLateCancelFlag
          ? 'PT Late Cancellation (< 24h Notice)'
          : 'PT Session Cancelled (Free Advance Cancel)';
        body = forfeitedLateCancelFlag
          ? `Your PT session on ${whenLabel} with Coach ${sessionCoachName} was cancelled with less than 24h notice (${noticeHoursRecorded !== null ? `${Math.max(0, Math.round(noticeHoursRecorded))}h` : '<24h'}) and 1 session was deducted.${remSuffix}`
          : `Your PT session on ${whenLabel} with Coach ${sessionCoachName} was cancelled in advance. No session was deducted.${remSuffix}`;
      }

      await addDoc(collection(db, 'notifications'), {
        recipientId: clientId,
        clientId,
        type: 'pt_session_proof',
        sessionId,
        status: newStatus,
        coachName: sessionCoachName,
        title,
        body,
        message: body,
        createdAt: nowIso,
        read: false,
        ...extra,
      });
    } catch (notifErr) {
      console.warn('[ptSessionService] Non-blocking proof notification failed:', notifErr);
    }
  }

  // 7. Audit log outside transaction
  await addAuditLog(
    'UPDATE',
    'SESSION',
    sessionId,
    `Updated PT session for ${clientName} to "${newStatus}". Action: ${actionTaken} (${reasonMsg})`,
    options.authorName
  );

  return { actionTaken, reason: reasonMsg };
}
