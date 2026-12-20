import { collection, addDoc, updateDoc, doc, getDoc, getDocs, query, where, serverTimestamp, runTransaction } from 'firebase/firestore';
import { db, getTenantId } from '../firebase';
import {
  ApprovalChainTemplate,
  ApprovalRequest,
  ApprovalRequestType,
  ApprovalStage,
} from '../types/approval';
import { addAuditLog } from './auditService';
import { cleanData } from '../utils';

export const INZAN_DEFAULT_STAGE_MAP: Record<
  string,
  { requireExecutiveFinal: boolean; stages: Array<{ order: number; roleLabel: string; department: string; verificationPrompt: string; enabled: boolean }> }
> = {
  refund: {
    requireExecutiveFinal: true,
    stages: [
      { order: 1, roleLabel: 'Department Manager', department: 'Sales', verificationPrompt: 'Verify retention attempt was logged with member.', enabled: true },
      { order: 2, roleLabel: 'Finance Manager', department: 'Finance', verificationPrompt: 'Verify 72-hour refund window policy & session deductions.', enabled: true },
      { order: 3, roleLabel: 'General Manager', department: 'Executive', verificationPrompt: 'Operational sign-off.', enabled: true },
      { order: 4, roleLabel: 'Executive', department: 'Executive', verificationPrompt: 'Final owner approval.', enabled: true },
    ],
  },
  discount: {
    requireExecutiveFinal: true,
    stages: [
      { order: 1, roleLabel: 'Sales Manager', department: 'Sales', verificationPrompt: 'Confirm corporate or strategic rationale.', enabled: true },
      { order: 2, roleLabel: 'Finance Manager', department: 'Finance', verificationPrompt: 'Verify net margin compliance.', enabled: true },
      { order: 3, roleLabel: 'General Manager', department: 'Executive', verificationPrompt: 'GM sign-off.', enabled: true },
      { order: 4, roleLabel: 'Executive', department: 'Executive', verificationPrompt: 'Executive clearance.', enabled: true },
    ],
  },
  complimentary_membership: {
    requireExecutiveFinal: true,
    stages: [
      { order: 1, roleLabel: 'General Manager', department: 'Executive', verificationPrompt: 'Confirm VIP justification and duration cap.', enabled: true },
      { order: 2, roleLabel: 'Executive', department: 'Executive', verificationPrompt: 'Final owner biometric authorization.', enabled: true },
    ],
  },
  staff_leave: {
    requireExecutiveFinal: false,
    stages: [
      { order: 1, roleLabel: 'Direct Manager', department: 'Operations', verificationPrompt: 'Verify floor coverage, shift load, and overtime balance.', enabled: true },
      { order: 2, roleLabel: 'Accounting / HR', department: 'Finance', verificationPrompt: 'Cross-department audit & check for potential manager favoritism.', enabled: true },
      { order: 3, roleLabel: 'General Manager', department: 'Executive', verificationPrompt: 'Final GM leave sign-off.', enabled: true },
    ],
  },
  medical_request: {
    requireExecutiveFinal: false,
    stages: [
      { order: 1, roleLabel: 'Direct Manager', department: 'Experience', verificationPrompt: 'Inspect medical report / clinic note.', enabled: true },
      { order: 2, roleLabel: 'General Manager', department: 'Executive', verificationPrompt: 'Approve freeze/extension exception.', enabled: true },
    ],
  },
};

export async function buildInzanInitialApprovalStages(type: ApprovalRequestType): Promise<ApprovalStage[] | undefined> {
  if (getTenantId() !== 'inzanathletics') return undefined;
  try {
    const snap = await getDoc(doc(db, 'settings', 'inzan_approval_matrix')).catch(() => null);
    const savedTemplates: ApprovalChainTemplate[] =
      snap?.exists() && Array.isArray((snap.data() as any)?.templates)
        ? (snap.data() as any).templates
        : [];
    const customTpl = savedTemplates.find((t) => t.type === type);
    const fallbackTpl = INZAN_DEFAULT_STAGE_MAP[type] || INZAN_DEFAULT_STAGE_MAP.refund!;
    const requireExec = customTpl ? customTpl.requireExecutiveFinal : fallbackTpl.requireExecutiveFinal;
    const rawStages = customTpl ? customTpl.stages : fallbackTpl.stages;
    return rawStages
      .filter((s) => s.enabled && (requireExec || s.roleLabel !== 'Executive'))
      .map((s, idx) => ({
        order: idx + 1,
        roleLabel: s.roleLabel,
        department: s.department,
        verificationPrompt: s.verificationPrompt,
        status: 'pending' as const,
      }));
  } catch {
    return undefined;
  }
}

/**
 * Create a new approval request
 */
export const createApprovalRequest = async (
  type: ApprovalRequestType,
  details: Record<string, any>,
  reason: string,
  requesterId: string,
  requesterName: string,
  requesterRole: string,
  targetEntityId: string,
  targetEntityType: 'class' | 'session' | 'payment' | 'client' | 'user',
  approverRole: string = 'manager'
): Promise<string> => {
  const initialStages = await buildInzanInitialApprovalStages(type);
  const requestData: Omit<ApprovalRequest, 'id'> = {
    type,
    status: 'pending',
    requesterId,
    requesterName,
    requesterRole,
    targetEntityId,
    targetEntityType,
    details,
    reason,
    approverRole: initialStages?.[0]?.roleLabel || approverRole,
    ...(initialStages && initialStages.length > 0
      ? { stages: initialStages, currentStageIndex: 0 }
      : {}),
    createdAt: new Date().toISOString()
  };

  const docRef = await addDoc(collection(db, 'approvalRequests'), cleanData(requestData));
  
  await addAuditLog(
    'CREATE', 
    'SYSTEM', 
    docRef.id, 
    `Created ${type} approval request targeting ${targetEntityType} ${targetEntityId}`,
    requesterName
  );
  
  return docRef.id;
};

/**
 * Approve a pending request and execute its side effects
 */
export const approveRequest = async (
  requestId: string,
  approverId: string,
  approverName: string
): Promise<void> => {
  const reqRef = doc(db, 'approvalRequests', requestId);
  const request = await runTransaction(db, async (txn) => {
    const snap = await txn.get(reqRef);
    if (!snap.exists()) {
      throw new Error('Approval request not found');
    }
    const data = snap.data() as ApprovalRequest;
    if (data.status !== 'pending') {
      throw new Error(`Request is already ${data.status}`);
    }
    if (data.requesterId && data.requesterId === approverId) {
      throw new Error('Maker cannot approve their own request. A secondary manager or General Manager must countersign.');
    }
    txn.update(reqRef, {
      status: 'approved',
      approvedBy: approverId,
      approvedAt: new Date().toISOString(),
      updatedAt: serverTimestamp()
    });
    return data;
  });

  // 1. Execute specific logic based on type
  await executeApprovalSideEffects(request, approverName);

  // 2. Audit log
  await addAuditLog(
    'UPDATE',
    'SYSTEM',
    requestId,
    `Approved ${request.type} request`,
    approverName
  );
};

/**
 * Reject a pending request
 */
export const rejectRequest = async (
  requestId: string,
  approverId: string,
  approverName: string,
  rejectionReason: string
): Promise<void> => {
  const reqRef = doc(db, 'approvalRequests', requestId);
  const reqSnap = await getDoc(reqRef);
  
  if (!reqSnap.exists()) throw new Error('Request not found');
  
  await updateDoc(reqRef, {
    status: 'rejected',
    approvedBy: approverId,
    rejectionReason,
    updatedAt: serverTimestamp()
  });

  await addAuditLog(
    'UPDATE',
    'SYSTEM',
    requestId,
    `Rejected ${reqSnap.data().type} request. Reason: ${rejectionReason}`,
    approverName
  );
};

/**
 * Helper to execute the actual business logic for an approved request
 */
export async function executeApprovalSideEffects(req: ApprovalRequest, approverName?: string) {
  const { type, targetEntityId, details } = req;
  
  switch (type) {
    case 'class_cancellation': {
      // 1. Update classSchedules status to cancelled
      await updateDoc(doc(db, 'classSchedules', targetEntityId), {
        status: 'cancelled',
        cancelledAt: new Date().toISOString(),
        cancelledBy: req.approvedBy || approverName || 'Manager',
        cancellationReason: req.reason || 'Manager approved cancellation',
        updatedAt: serverTimestamp()
      });

      // 2. Refund all booked members and cancel bookings
      try {
        const bookingsSnap = await getDocs(
          query(collection(db, 'classBookings'), where('scheduleId', '==', targetEntityId))
        );
        for (const bDoc of bookingsSnap.docs) {
          const booking = bDoc.data();
          if (booking.status !== 'cancelled') {
            await updateDoc(bDoc.ref, {
              status: 'cancelled',
              cancelledAt: new Date().toISOString(),
              cancellationReason: 'Class cancelled by management'
            });

            // Refund 1 session token to client
            const memberClientId = booking.clientId || booking.memberId;
            if (memberClientId) {
              const cRef = doc(db, 'clients', memberClientId);
              const cSnap = await getDoc(cRef);
              if (cSnap.exists()) {
                const cData = cSnap.data();
                const curRemaining = cData.sessionsRemaining;
                if (typeof curRemaining === 'number') {
                  await updateDoc(cRef, { sessionsRemaining: curRemaining + 1 });
                }
              }

              // Create notification doc
              try {
                await addDoc(collection(db, 'notifications'), {
                  clientId: memberClientId,
                  title: 'Class Cancelled',
                  message: 'A booked class was cancelled by the gym. Your class credit has been restored.',
                  type: 'class_cancelled',
                  read: false,
                  createdAt: new Date().toISOString()
                });
              } catch (e) {
                console.warn('[approvalService] Notification failed:', e);
              }
            }
          }
        }
      } catch (e) {
        console.warn(`[approvalService] Bookings refund on class cancellation failed:`, e);
      }
      break;
    }

    case 'pt_override':
      // Update sessions status to newStatus
      if (details.newStatus) {
        await updateDoc(doc(db, 'sessions', targetEntityId), {
          status: details.newStatus,
          updatedAt: serverTimestamp()
        });
      }
      break;

    case 'discount':
      // Update payment amount
      if (details.newAmount !== undefined) {
        await updateDoc(doc(db, 'payments', targetEntityId), {
          amount: details.newAmount,
          isDiscounted: true,
          discountPercentage: details.discountPercentage,
          updatedAt: serverTimestamp()
        });
      }
      break;

    case 'refund': {
      // Update payment status (Preserve historical record, do NOT soft delete!)
      const paymentRef = doc(db, 'payments', targetEntityId);
      const paymentSnap = await getDoc(paymentRef);
      const paymentData = paymentSnap.exists() ? paymentSnap.data() : null;

      await updateDoc(paymentRef, {
        status: 'refunded',
        refundMethod: details.refundMethod || 'Cash',
        refundAmount: details.amount,
        refundedAt: new Date().toISOString(),
        refundedBy: req.approvedBy || approverName || 'Manager',
        updatedAt: serverTimestamp()
      });

      // Revoke linked entitlement if present
      const entitlementId = details.entitlementId || paymentData?.linkedEntitlementId;
      if (entitlementId) {
        try {
          await updateDoc(doc(db, 'entitlements', entitlementId), {
            status: 'revoked',
            revokedReason: 'Payment refunded',
            revokedAt: new Date().toISOString(),
            updatedAt: serverTimestamp()
          });
        } catch (e) {
          console.warn(`[approvalService] Entitlement ${entitlementId} revocation failed:`, e);
        }
      }

      // Expire client package if associated
      const targetClientId = details.clientId || paymentData?.clientId;
      if (targetClientId) {
        try {
          const clientRef = doc(db, 'clients', targetClientId);
          const clientSnap = await getDoc(clientRef);
          if (clientSnap.exists()) {
            const clientData = clientSnap.data();
            const pkgs = clientData.packages || [];
            const updatedPkgs = pkgs.map((p: any) => {
              if (p.packageName === details.packageType || p.packageName === paymentData?.packageType) {
                return { ...p, status: 'Refunded', refundedAt: new Date().toISOString() };
              }
              return p;
            });
            await updateDoc(clientRef, {
              packages: updatedPkgs,
              updatedAt: serverTimestamp()
            });
          }
        } catch (e) {
          console.warn(`[approvalService] Client package status update on refund failed:`, e);
        }
      }

      await addAuditLog(
        'UPDATE',
        'PAYMENT',
        targetEntityId,
        `Refund approved: ${details.amount} LE via ${details.refundMethod || 'Cash'}`,
        approverName
      );
      break;
    }

    case 'balance_adjustment':
      // Update client's package remaining sessions
      // Note: In a real app this might require a transaction to read and update correctly
      const clientRef = doc(db, 'clients', targetEntityId);
      const clientSnap = await getDoc(clientRef);
      if (clientSnap.exists()) {
        const clientData = clientSnap.data();
        const pkgs = clientData.packages || [];
        const updatedPkgs = pkgs.map((p: any) => {
          if (p.id === details.entitlementId || p.packageId === details.entitlementId) {
            return { ...p, sessionsRemaining: details.newTotal };
          }
          return p;
        });
        await updateDoc(clientRef, {
          packages: updatedPkgs,
          updatedAt: serverTimestamp()
        });
      }
      break;

    case 'permission_change':
      // Update user role
      if (details.newRole) {
        await updateDoc(doc(db, 'users', targetEntityId), {
          role: details.newRole,
          updatedAt: serverTimestamp()
        });
      }
      break;

    case 'complimentary_membership':
    case 'staff_leave':
    case 'medical_request':
      await addAuditLog(
        'UPDATE',
        'SYSTEM',
        targetEntityId || req.id,
        `Final multi-stage approval completed for ${type}: ${(details as any)?.subject || req.reason}`,
        approverName
      );
      break;

    default:
      console.warn(`No side-effects configured for approval type: ${type}`);
  }
}
