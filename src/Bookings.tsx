import React, { useState, useEffect, useMemo } from 'react';
import { useAppContext } from './context';
import { db, auth, getTenantId } from './firebase';
import { isTenantInzan } from './utils/inzanOrg';
import { normalizeBranchName } from './utils/memberCategories';
import { 
  collection, 
  onSnapshot, 
  doc, 
  getDoc,
  updateDoc, 
  query, 
  where, 
  getDocs, 
  setDoc, 
  arrayUnion, 
  arrayRemove,
  limit,
  runTransaction 
} from 'firebase/firestore';
import { toast } from 'sonner';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { 
  Check, 
  X, 
  Clock, 
  User, 
  Phone, 
  Mail, 
  Search, 
  ShieldAlert, 
  DollarSign, 
  MapPin, 
  CheckCircle, 
  Calendar, 
  Dumbbell, 
  ShoppingBag, 
  UserCheck, 
  UserX, 
  AlertCircle,
  Filter,
  RefreshCw,
  Sparkles,
  Scale
} from 'lucide-react';
import { processPaymentTransaction } from './services/transactionService';
import { updatePTSessionStatus } from './services/ptSessionService';
import { useOperationId } from './hooks/useOperationId';
import { Package, Branch } from './types';
import { ClassBooking, BookingStatus } from './types/class';
import { PaymentCategory, resolvePaymentCategory } from './utils/paymentCategories';
import { resolveAttendee } from './utils/attendeeUtils';
import { calculatePricing, formatCurrencyAmount } from './utils/pricing';
import PricingDiscountControls, { PricingControlsState, DEFAULT_PRICING_STATE } from './components/PricingDiscountControls';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { format, isToday, isTomorrow, isThisWeek, parseISO } from 'date-fns';
import {
  INBODY_SLOT_DURATION_MINUTES,
  InBodyBookingRecord,
  InBodyBookingStatus,
  formatInBodyTimeRange,
  formatInBodyTimeSlot,
  isInBodyBookingDoc,
  normalizeInBodyStatus,
} from './utils/inbodyBooking';

interface BookingItem {
  packageId: string;
  packageName: string;
  price: number;
  quantity: number;
  sessions: number;
  type: string;
  expiryDays: number;
}

interface BookingRequest {
  id: string;
  _collection?: string;
  clientName: string;
  clientPhone: string;
  clientEmail: string;
  clientId: string;
  items: BookingItem[];
  totalPrice: number;
  paymentMethod: string;
  instapayRef?: string;
  status: 'Pending' | 'Approved' | 'Rejected';
  createdAt: string;
  packageName?: string;
  type?: string;
}

interface PTSessionRecord {
  id: string;
  clientId: string;
  clientName?: string;
  clientPhone?: string;
  trainerId?: string;
  trainerName?: string;
  coachId?: string;
  coachName?: string;
  date: string;
  time?: string;
  startTime?: string;
  endTime?: string;
  branch?: string;
  status: 'Scheduled' | 'Attended' | 'No Show' | 'Cancelled';
  notes?: string;
  type?: string;
}

export default function Bookings() {
  const { currentUser, users, packages, branches, clients, setActiveTab, setActiveClientId, can } = useAppContext();
  const isInzan = isTenantInzan() || getTenantId().toLowerCase().includes('inzan');

  // Active Hub Tab: 'classes' | 'pt' | 'inbody' | 'store'
  const [hubTab, setHubTab] = useState<'classes' | 'pt' | 'inbody' | 'store'>('classes');

  // =========================================================================
  // 1. GROUP CLASS BOOKINGS STATE (from 'classBookings' collection)
  // =========================================================================
  const [classBookings, setClassBookings] = useState<ClassBooking[]>([]);
  const [loadingClasses, setLoadingClasses] = useState(true);
  const [classSearchQuery, setClassSearchQuery] = useState('');
  const [classStatusFilter, setClassStatusFilter] = useState<'all' | 'booked' | 'attended' | 'waitlist' | 'cancelled' | 'no-show'>('all');
  const [classDateFilter, setClassDateFilter] = useState<'all' | 'today' | 'tomorrow' | 'week' | 'upcoming' | 'past'>('all');
  const [classSpecificDate, setClassSpecificDate] = useState<string>('');
  const [classBranchFilter, setClassBranchFilter] = useState<string>('all');
  
  // Action states for class bookings
  const [processingBookingId, setProcessingBookingId] = useState<string | null>(null);
  const [cancellingBooking, setCancellingBooking] = useState<ClassBooking | null>(null);
  const [isCancelConfirmOpen, setIsCancelConfirmOpen] = useState(false);
  const [cancelFeedback, setCancelFeedback] = useState<string | null>(null);

  // Real-time listener for classBookings (capped to 150 newest bookings to protect read quota)
  useEffect(() => {
    const q = query(collection(db, 'classBookings'), limit(150));
    const unsub = onSnapshot(q, (snap) => {
      const list = snap.docs.map(d => ({ id: d.id, ...d.data() })) as ClassBooking[];
      // Sort newest bookings first
      list.sort((a, b) => {
        const timeA = new Date(a.bookedAt || a.createdAt || a.classStartTime || 0).getTime();
        const timeB = new Date(b.bookedAt || b.createdAt || b.classStartTime || 0).getTime();
        return timeB - timeA;
      });
      setClassBookings(list);
      setLoadingClasses(false);
    }, (err) => {
      console.error("Error listening to classBookings:", err);
      setLoadingClasses(false);
    });

    return () => unsub();
  }, []);

  // =========================================================================
  // 2. 1-ON-1 PT SESSIONS STATE (from 'sessions' collection)
  // =========================================================================
  const [ptSessions, setPtSessions] = useState<PTSessionRecord[]>([]);
  const [loadingPt, setLoadingPt] = useState(true);
  const safeFormatBookingDate = (raw: any): string => {
    if (!raw) return '—';
    try {
      const d = typeof raw?.toDate === 'function' ? raw.toDate() : new Date(raw);
      if (isNaN(d.getTime())) return '—';
      return d.toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
    } catch {
      return '—';
    }
  };

  const safeRequestTotal = (req: any): number => {
    const direct = Number(req?.totalPrice ?? req?.price ?? req?.amount);
    if (Number.isFinite(direct) && direct >= 0) return direct;
    if (Array.isArray(req?.items)) {
      return req.items.reduce(
        (sum: number, item: any) => sum + (Number(item?.price) || 0) * (Number(item?.quantity) || 1),
        0
      );
    }
    return 0;
  };

  const [ptSearchQuery, setPtSearchQuery] = useState('');
  const [ptStatusFilter, setPtStatusFilter] = useState<'all' | 'Scheduled' | 'Attended' | 'Cancelled' | 'No Show'>('all');
  const [ptDateFilter, setPtDateFilter] = useState<'all' | 'today' | 'tomorrow' | 'week' | 'upcoming' | 'past'>('all');

  // Real-time listener for PT sessions (capped to 150 items to protect read quota)
  useEffect(() => {
    const q = query(collection(db, 'sessions'), limit(150));
    const unsub = onSnapshot(q, (snap) => {
      const list = snap.docs.map(d => {
        const data = d.data();
        return {
          id: d.id,
          clientId: data.clientId,
          clientName: data.clientName,
          clientPhone: data.clientPhone,
          trainerId: data.coachId || data.trainerId,
          trainerName: data.coachName || data.trainerName || 'Coach',
          date: data.date || (data.startTime ? data.startTime.substring(0, 10) : ''),
          time: data.time || (data.startTime ? data.startTime.substring(11, 16) : '10:00'),
          startTime: data.startTime,
          endTime: data.endTime,
          branch: data.branch || 'Main Studio',
          status: data.status || 'Scheduled',
          notes: data.notes || '',
          type: data.type || '1-on-1'
        } as PTSessionRecord;
      });

      // Sort chronological
      list.sort((a, b) => {
        const timeA = new Date(a.date ? `${a.date}T${a.time || '00:00'}` : 0).getTime();
        const timeB = new Date(b.date ? `${b.date}T${b.time || '00:00'}` : 0).getTime();
        return timeB - timeA;
      });

      setPtSessions(list);
      setLoadingPt(false);
    }, (err) => {
      console.error("Error listening to sessions:", err);
      setLoadingPt(false);
    });

    return () => unsub();
  }, []);

  // =========================================================================
  // 2B. INBODY / VISBODY SCAN BOOKINGS STATE (from 'bookings' collection)
  // =========================================================================
  const [inbodyBookings, setInbodyBookings] = useState<InBodyBookingRecord[]>([]);
  const [loadingInBody, setLoadingInBody] = useState(true);
  const [inbodySearchQuery, setInbodySearchQuery] = useState('');
  const [inbodyStatusFilter, setInbodyStatusFilter] = useState<'all' | InBodyBookingStatus>('all');
  const [inbodyDateFilter, setInbodyDateFilter] = useState<'all' | 'today' | 'tomorrow' | 'week' | 'upcoming' | 'past'>('all');
  const [inbodySpecificDate, setInbodySpecificDate] = useState<string>('');
  const [inbodyBranchFilter, setInbodyBranchFilter] = useState<string>('all');
  const [processingInBodyId, setProcessingInBodyId] = useState<string | null>(null);

  useEffect(() => {
    const q = query(collection(db, 'bookings'), limit(300));
    const unsub = onSnapshot(q, (snap) => {
      const list = snap.docs
        .map((d) => ({ id: d.id, ...d.data() }))
        .filter(isInBodyBookingDoc)
        .map((row) => ({
          ...row,
          status: normalizeInBodyStatus(row.status),
        })) as InBodyBookingRecord[];
      list.sort((a, b) => {
        const ka = `${a.date || ''}T${a.timeSlot || '00:00'}`;
        const kb = `${b.date || ''}T${b.timeSlot || '00:00'}`;
        return kb.localeCompare(ka);
      });
      setInbodyBookings(list);
      setLoadingInBody(false);
    }, (err) => {
      console.error('Error listening to InBody bookings:', err);
      setLoadingInBody(false);
    });
    return () => unsub();
  }, []);

  const handleUpdateInBodyStatus = async (booking: InBodyBookingRecord, nextStatus: InBodyBookingStatus) => {
    setProcessingInBodyId(booking.id);
    try {
      const nowIso = new Date().toISOString();
      await updateDoc(doc(db, 'bookings', booking.id), {
        status: nextStatus,
        updatedAt: nowIso,
        ...(nextStatus === 'completed' ? { completedAt: nowIso } : {}),
        ...(nextStatus === 'cancelled' ? { cancelledAt: nowIso } : {}),
        ...(nextStatus === 'booked' ? { cancelledAt: null, completedAt: null } : {}),
      });
      toast.success(`InBody booking for ${booking.memberName || 'member'} marked as ${nextStatus}.`);
    } catch (err: any) {
      console.error('Error updating InBody booking status:', err);
      toast.error(err?.message || 'Failed to update InBody booking status.');
    } finally {
      setProcessingInBodyId(null);
    }
  };

  // =========================================================================
  // 3. STOREFRONT PURCHASE REQUESTS STATE (from 'booking_requests' collection)
  // =========================================================================
  const [requests, setRequests] = useState<BookingRequest[]>([]);
  const [loadingStore, setLoadingStore] = useState(true);
  const [storeSearchQuery, setStoreSearchQuery] = useState('');
  const [storeStatusFilter, setStoreStatusFilter] = useState<'All' | 'Pending' | 'Approved' | 'Rejected'>('Pending');

  // Accept Dialog State
  const [selectedRequest, setSelectedRequest] = useState<BookingRequest | null>(null);
  const [isAcceptOpen, setIsAcceptOpen] = useState(false);

  const { operationId: acceptOperationId, resetOperationId: resetAcceptOperationId } = useOperationId();
  useEffect(() => { if (isAcceptOpen && selectedRequest) resetAcceptOperationId(); }, [isAcceptOpen, selectedRequest, resetAcceptOperationId]);
  const [clientName, setClientName] = useState('');
  const [clientPhone, setClientPhone] = useState('');
  const [clientEmail, setClientEmail] = useState('');
  const [clientBranch, setClientBranch] = useState<Branch | ''>('');
  const [clientGender, setClientGender] = useState('Prefer not to say');
  const [salesRepId, setSalesRepId] = useState('');
  const [bookingPricing, setBookingPricing] = useState<PricingControlsState>(DEFAULT_PRICING_STATE);
  const [processingAccept, setProcessingAccept] = useState(false);
  const [acceptError, setAcceptError] = useState('');

  // Reject Dialog State
  const [rejectingRequest, setRejectingRequest] = useState<BookingRequest | null>(null);
  const [isRejectOpen, setIsRejectOpen] = useState(false);
  const [rejectReason, setRejectReason] = useState('');
  const [processingReject, setProcessingReject] = useState(false);

  // Fetch booking requests in real-time from both collections to ensure no request is ever missed
  useEffect(() => {
    let requestsA: BookingRequest[] = [];
    let requestsB: BookingRequest[] = [];

    const mergeAndSet = () => {
      const mergedMap = new Map<string, BookingRequest>();
      for (const r of requestsB) mergedMap.set(r.id, r);
      for (const r of requestsA) mergedMap.set(r.id, r);

      const list = Array.from(mergedMap.values());
      list.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
      setRequests(list);
      setLoadingStore(false);
    };

    const qA = query(collection(db, 'bookingRequests'), limit(100));
    const unsubA = onSnapshot(qA, (snap) => {
      requestsA = snap.docs.map(d => ({ id: d.id, _collection: 'bookingRequests', ...d.data() } as BookingRequest));
      mergeAndSet();
    }, (err) => {
      console.warn("Error loading bookingRequests:", err);
      mergeAndSet();
    });

    const qB = query(collection(db, 'booking_requests'), limit(100));
    const unsubB = onSnapshot(qB, (snap) => {
      requestsB = snap.docs.map(d => ({ id: d.id, _collection: 'booking_requests', ...d.data() } as BookingRequest));
      mergeAndSet();
    }, (err) => {
      console.warn("Error loading booking_requests:", err);
      mergeAndSet();
    });

    return () => {
      unsubA();
      unsubB();
    };
  }, []);

  // Pre-fill accept dialog when selected
  useEffect(() => {
    if (selectedRequest) {
      setClientName(selectedRequest.clientName);
      setClientPhone(selectedRequest.clientPhone);
      setClientEmail(selectedRequest.clientEmail);
      setAcceptError('');
      
      if (selectedRequest.clientId && selectedRequest.clientId !== 'GUEST-LEAD') {
        const foundClient = clients.find(c => c.id === selectedRequest.clientId || c.memberId === selectedRequest.clientId);
        if (foundClient) {
          if (foundClient.branch) setClientBranch(foundClient.branch as Branch);
          if (foundClient.gender) setClientGender(foundClient.gender);
        } else {
          getDocs(query(collection(db, 'clients'), where('id', '==', selectedRequest.clientId))).then(snap => {
            if (!snap.empty && snap.docs[0]) {
              const data = snap.docs[0].data();
              if (data.branch) setClientBranch(data.branch);
              if (data.gender) setClientGender(data.gender);
            }
          }).catch(err => console.error("Error loading client record for accept dialog:", err));
        }
      }
    } else {
      setClientName('');
      setClientPhone('');
      setClientEmail('');
      setClientBranch('');
      setClientGender('Prefer not to say');
      setSalesRepId('');
      setBookingPricing(DEFAULT_PRICING_STATE);
    }
  }, [selectedRequest, clients]);

  // =========================================================================
  // CLASS BOOKINGS ACTIONS
  // =========================================================================
  const handleCheckInClassBooking = async (booking: ClassBooking) => {
    setProcessingBookingId(booking.id);
    try {
      const targetClientId = booking.clientId || booking.memberId;
      const client = clients.find(c => c.id === targetClientId || c.memberId === targetClientId);
      const matchedIds = Array.from(new Set([targetClientId, booking.clientId, booking.memberId, client?.id, client?.memberId, (client as any)?.portalUserId].filter(Boolean))) as string[];

      // Compute effective backdated timestamp if class was in the past
      const todayStr = format(new Date(), 'yyyy-MM-dd');
      const classDateStr = booking.classDate || (booking.classStartTime ? booking.classStartTime.substring(0, 10) : todayStr);
      let effectiveCheckInTime = new Date().toISOString();
      if (classDateStr < todayStr) {
        const rawTime = (booking.classStartTime ? booking.classStartTime.substring(11, 16) : '10:00').trim();
        const cleanTime = rawTime.length === 5 ? rawTime : '10:00';
        effectiveCheckInTime = `${classDateStr}T${cleanTime}:00.000Z`;
      }

      // 1. Update this classBookings record
      await updateDoc(doc(db, 'classBookings', booking.id), {
        status: 'attended',
        checkedInAt: effectiveCheckInTime,
        updatedAt: new Date().toISOString()
      });

      // Also update sibling key docs if present
      if (booking.classId) {
        for (const id of matchedIds) {
          if (id && `${booking.classId}_${id}` !== booking.id) {
            await updateDoc(doc(db, 'classBookings', `${booking.classId}_${id}`), {
              status: 'attended',
              checkedInAt: effectiveCheckInTime,
              updatedAt: new Date().toISOString()
            }).catch(() => {});
          }
        }
      }

      // 2. Update classSchedules checkedIn array and remove from noShows
      if (booking.classId) {
        const classRef = doc(db, 'classSchedules', booking.classId);
        const classDoc = await getDoc(classRef).catch(() => null);
        if (classDoc && classDoc.exists()) {
          const cData = classDoc.data();
          const currentCheckedIn = (cData.checkedIn || []) as string[];
          const currentNoShows = (cData.noShows || []) as string[];
          const nextCheckedIn = Array.from(new Set([...currentCheckedIn, targetClientId]));
          const nextNoShows = currentNoShows.filter(id => !matchedIds.includes(String(id)));
          await updateDoc(classRef, {
            checkedIn: nextCheckedIn,
            noShows: nextNoShows
          });
        }
      }

      // 3. If member had no-show strikes logged, forgive the strike and clear lockout
      if (client && typeof client.noShowStrikes === 'number' && client.noShowStrikes > 0) {
        const clientRef = doc(db, 'clients', client.id);
        const newStrikes = Math.max(0, client.noShowStrikes - 1);
        await updateDoc(clientRef, {
          noShowStrikes: newStrikes,
          strikes: newStrikes,
          ...(newStrikes < 3 ? { bookingBlockedUntil: null } : {}),
          updatedAt: new Date().toISOString()
        }).catch(() => {});
      }

      // 4. Record attendance via audit check-in endpoint (skip Render proxy in D1 mode; background + 3s timeout otherwise)
      if (import.meta.env.VITE_DB_BACKEND !== 'd1') {
        void (async () => {
          const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
          const timeoutId = controller ? setTimeout(() => controller.abort(), 3000) : null;
          try {
            const token = await auth.currentUser?.getIdToken();
            await fetch('/api/v1/attendance/check-in', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                ...(token ? { 'Authorization': `Bearer ${token}` } : {})
              },
              body: JSON.stringify({
                memberId: client?.id || targetClientId,
                clientId: client?.id || targetClientId,
                sessionId: booking.classId || '',
                sessionTitle: booking.className || 'Group Class',
                branchId: booking.branch || '',
                branchName: booking.branch || '',
                sessionDate: classDateStr,
                sessionTime: booking.classStartTime ? booking.classStartTime.substring(11, 16) : '10:00',
                status: 'ATTENDED',
                checkedInBy: (currentUser as any)?.name || (currentUser as any)?.email || 'Staff',
                deductCredit: false
              }),
              ...(controller ? { signal: controller.signal } : {})
            });
          } catch {
            // ignore network error
          } finally {
            if (timeoutId) clearTimeout(timeoutId);
          }
        })();
      }

      toast.success(`Checked in ${booking.memberName || 'member'} successfully!`);
    } catch (err) {
      console.error("Error checking in booking:", err);
      toast.error("Failed to check in attendee. Please try again.");
    } finally {
      setProcessingBookingId(null);
    }
  };

  const handleUndoCheckInClassBooking = async (booking: ClassBooking) => {
    setProcessingBookingId(booking.id);
    try {
      const targetClientId = booking.clientId || booking.memberId;
      const client = clients.find(c => c.id === targetClientId || c.memberId === targetClientId);
      const matchedIds = Array.from(new Set([targetClientId, booking.clientId, booking.memberId, client?.id, client?.memberId, (client as any)?.portalUserId].filter(Boolean))) as string[];

      await updateDoc(doc(db, 'classBookings', booking.id), {
        status: 'booked',
        checkedInAt: null,
        updatedAt: new Date().toISOString()
      });

      if (booking.classId) {
        for (const id of matchedIds) {
          if (id && `${booking.classId}_${id}` !== booking.id) {
            await updateDoc(doc(db, 'classBookings', `${booking.classId}_${id}`), {
              status: 'booked',
              checkedInAt: null,
              updatedAt: new Date().toISOString()
            }).catch(() => {});
          }
        }

        const classRef = doc(db, 'classSchedules', booking.classId);
        const classDoc = await getDoc(classRef).catch(() => null);
        if (classDoc && classDoc.exists()) {
          const cData = classDoc.data();
          const currentCheckedIn = (cData.checkedIn || []) as string[];
          const nextCheckedIn = currentCheckedIn.filter(id => !matchedIds.includes(String(id)));
          await updateDoc(classRef, {
            checkedIn: nextCheckedIn
          });
        }
      }

      toast.info(`Check-in undone for ${booking.memberName || 'member'}`);
    } catch (err) {
      console.error("Error undoing check-in:", err);
      toast.error("Failed to undo check-in.");
    } finally {
      setProcessingBookingId(null);
    }
  };

  const handleMarkNoShowClassBooking = async (booking: ClassBooking) => {
    setProcessingBookingId(booking.id);
    try {
      const targetClientId = booking.clientId || booking.memberId;
      const client = clients.find(c => c.id === targetClientId || c.memberId === targetClientId);
      const matchedIds = Array.from(new Set([targetClientId, booking.clientId, booking.memberId, client?.id, client?.memberId, (client as any)?.portalUserId].filter(Boolean))) as string[];

      // 1. Update classBookings status
      await updateDoc(doc(db, 'classBookings', booking.id), {
        status: 'no-show',
        updatedAt: new Date().toISOString()
      });

      if (booking.classId) {
        for (const id of matchedIds) {
          if (id && `${booking.classId}_${id}` !== booking.id) {
            await updateDoc(doc(db, 'classBookings', `${booking.classId}_${id}`), {
              status: 'no-show',
              updatedAt: new Date().toISOString()
            }).catch(() => {});
          }
        }
      }

      // 2. Update classSchedules noShows array
      if (booking.classId) {
        const classRef = doc(db, 'classSchedules', booking.classId);
        const classDoc = await getDoc(classRef).catch(() => null);
        if (classDoc && classDoc.exists()) {
          const cData = classDoc.data();
          const currentCheckedIn = (cData.checkedIn || []) as string[];
          const currentNoShows = (cData.noShows || []) as string[];
          const nextNoShows = Array.from(new Set([...currentNoShows, targetClientId]));
          const nextCheckedIn = currentCheckedIn.filter(id => !matchedIds.includes(String(id)));
          await updateDoc(classRef, {
            noShows: nextNoShows,
            checkedIn: nextCheckedIn
          });
        }
      }

      toast.info(`Marked ${booking.memberName || 'member'} as no-show.`);
    } catch (err) {
      console.error("Error marking no-show:", err);
      toast.error("Failed to mark no-show. Please try again.");
    } finally {
      setProcessingBookingId(null);
    }
  };

  const handleConfirmCancelClassBooking = async () => {
    if (!cancellingBooking) return;
    setProcessingBookingId(cancellingBooking.id);
    setCancelFeedback(null);

    const targetClassId = cancellingBooking.classId;
    const targetClientId = cancellingBooking.clientId || cancellingBooking.memberId;

    try {
      // Try backend endpoint first (handles transactions, balance refunds, waitlist FIFO promotion)
      let backendSuccess = false;
      try {
        const token = await auth.currentUser?.getIdToken();
        const res = await fetch('/api/classes/book', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { 'Authorization': `Bearer ${token}` } : {})
          },
          body: JSON.stringify({
            classId: targetClassId,
            action: 'leave',
            clientId: targetClientId
          })
        });
        if (res.ok) {
          backendSuccess = true;
        }
      } catch (e) {
        console.warn("Backend /api/classes/book call failed, falling back to direct Firestore update", e);
      }

      // If backend was not reached or returned error, perform direct Firestore refund
      if (!backendSuccess) {
        // Update booking doc
        await updateDoc(doc(db, 'classBookings', cancellingBooking.id), {
          status: 'cancelled',
          cancelledAt: new Date().toISOString(),
          updatedAt: new Date().toISOString()
        });

        // Remove from class attendees
        if (targetClassId) {
          await updateDoc(doc(db, 'classSchedules', targetClassId), {
            attendees: arrayRemove(targetClientId),
            checkedIn: arrayRemove(targetClientId)
          });
        }

        // Restore member's package session if they have a client doc
        if (targetClientId) {
          try {
            const clientDocRef = doc(db, 'clients', targetClientId);
            await runTransaction(db, async (t) => {
              const cSnap = await t.get(clientDocRef);
              if (cSnap.exists()) {
                const cData = cSnap.data();
                const packages = Array.isArray(cData.packages) ? [...cData.packages] : [];
                for (let i = 0; i < packages.length; i++) {
                  if (packages[i].usedSessions && packages[i].usedSessions > 0) {
                    packages[i].usedSessions = Math.max(0, packages[i].usedSessions - 1);
                    if (typeof packages[i].sessionsRemaining === 'number') {
                      packages[i].sessionsRemaining = packages[i].sessionsRemaining + 1;
                    }
                    break;
                  }
                }
                const rawRemaining = cData.sessionsRemaining;
                const newRemaining = typeof rawRemaining === 'number' ? rawRemaining + 1 : rawRemaining;
                t.update(clientDocRef, {
                  packages,
                  sessionsRemaining: newRemaining,
                  updatedAt: new Date().toISOString()
                });
              }
            });
          } catch (refundErr) {
            console.warn("Could not restore client session balance:", refundErr);
          }
        }
      }

      setIsCancelConfirmOpen(false);
      setCancellingBooking(null);
    } catch (err: any) {
      console.error("Error cancelling class booking:", err);
      setCancelFeedback(err?.message || "Failed to cancel booking. Please try again.");
    } finally {
      setProcessingBookingId(null);
    }
  };

  // =========================================================================
  // PT SESSIONS ACTIONS
  // =========================================================================
  const handleUpdatePtStatus = async (sessionId: string, newStatus: 'Scheduled' | 'Attended' | 'Cancelled' | 'No Show') => {
    try {
      const result = await updatePTSessionStatus(sessionId, newStatus, {
        authorName: (currentUser as any)?.name || 'Staff'
      });
      alert(`PT Session updated to ${newStatus}. ${result.reason}`);
    } catch (err: any) {
      console.error("Error updating PT session status:", err);
      alert(err?.message || "Failed to update session status.");
    }
  };

  // =========================================================================
  // STOREFRONT REQUEST ACTIONS (Accept / Decline)
  // =========================================================================
  const resolveCategory = (pkg: Package): PaymentCategory => resolvePaymentCategory(pkg.name);

  const handleAcceptConfirm = async () => {
    if (!selectedRequest) return;
    if (!clientBranch) {
      setAcceptError('Please select a branch for the member.');
      return;
    }
    if (!salesRepId) {
      setAcceptError('Please assign a sales representative for this booking.');
      return;
    }

    setProcessingAccept(true);
    setAcceptError('');

    try {
      const assignedRep = users.find(u => u.id === salesRepId);
      const repName = assignedRep?.name || 'Unassigned';

      const totalGross = selectedRequest.items.reduce((sum, item) => sum + item.price * item.quantity, 0);
      const pricing = calculatePricing({
        grossAmount: totalGross,
        discountType: bookingPricing.discountType,
        discountValue: bookingPricing.discountValue ? Number(bookingPricing.discountValue) : undefined,
        amountPaid: bookingPricing.amountPaid ? Number(bookingPricing.amountPaid) : undefined,
        discountReasonText: bookingPricing.discountReasonText || bookingPricing.discountExplanation,
      });
      if (!pricing.valid) {
        setAcceptError(pricing.error || 'Invalid pricing');
        setProcessingAccept(false);
        return;
      }

      // 1. Update the client's profile details on the spot
      if (selectedRequest.clientId && selectedRequest.clientId !== 'GUEST-LEAD') {
        await updateDoc(doc(db, 'clients', selectedRequest.clientId), {
          name: clientName,
          phone: clientPhone,
          branch: clientBranch,
          gender: clientGender,
          status: 'Active',
          lastContactDate: new Date().toISOString()
        });
      }

      // 2. Loop through items in booking request and run transaction for each package
      for (const item of selectedRequest.items) {
        const sysPkg = packages.find(p => p.id === item.packageId || p.name.toLowerCase() === item.packageName.toLowerCase());
        const category = sysPkg ? resolveCategory(sysPkg) : 'Memberships' as PaymentCategory;

        const isKidsPackage = item.packageName.toLowerCase().includes('kids') || item.packageName.toLowerCase().includes('junior');
        if (!isInzan && isKidsPackage && clientBranch && !['maxim', 'mivida', 'playa'].includes(normalizeBranchName(clientBranch))) {
          alert(`Booking rejected: "${item.packageName}" cannot be booked at the ${clientBranch} branch.`);
          return;
        }

        const itemGross = item.price * item.quantity;
        let itemNet = itemGross;
        let itemDiscountValue: number | undefined;
        if (pricing.discountType === 'percentage') {
          itemNet = Math.round(itemGross * (1 - pricing.discountValue / 100) * 100) / 100;
          itemDiscountValue = pricing.discountValue;
        } else if (pricing.discountType === 'amount' && totalGross > 0) {
          const allocatedDiscount = Math.round((itemGross / totalGross) * pricing.discountAmount * 100) / 100;
          itemNet = Math.max(0, itemGross - allocatedDiscount);
          itemDiscountValue = allocatedDiscount;
        }

        let itemPaid = itemNet;
        if (pricing.netAmount > 0) {
          itemPaid = Math.round(itemNet * (pricing.amountPaid / pricing.netAmount) * 100) / 100;
        } else if (pricing.netAmount === 0) {
          itemPaid = 0;
        }

        await processPaymentTransaction({
          clientId: selectedRequest.clientId,
          clientName: clientName,
          clientBranch: clientBranch,
          clientStatus: 'Active',
          amount: itemNet,
          originalAmount: itemGross,
          amount_paid: itemPaid,
          method: selectedRequest.paymentMethod as any,
          instapayRef: selectedRequest.instapayRef || undefined,
          packageType: item.packageName,
          packageCategory: category,
          recordedBy: currentUser?.id || 'admin',
          recordedByName: currentUser?.name || 'Admin',
          sales_rep_id: salesRepId,
          salesName: repName,
          paymentDate: new Date().toISOString(),
          startDate: new Date().toISOString(),
          systemPackage: sysPkg,
          discountType: pricing.discountType === 'none' ? undefined : pricing.discountType,
          discountValue: itemDiscountValue,
          discountedAmount: itemNet,
          discountReason: bookingPricing.discountReason !== 'Standard' ? bookingPricing.discountReason : undefined,
          discountReasonText: bookingPricing.discountType !== 'none' ? (bookingPricing.discountReasonText || bookingPricing.discountExplanation) : undefined,
          notes: `Storefront booking request approved. Method: ${selectedRequest.paymentMethod}`,
          operationId: acceptOperationId
        });
      }

      // 3. Mark the booking request as Approved in both collections for full sync
      const targetCol = selectedRequest._collection || 'bookingRequests';
      await updateDoc(doc(db, targetCol, selectedRequest.id), { status: 'Approved' }).catch(() => {});
      if (targetCol === 'bookingRequests') {
        await updateDoc(doc(db, 'booking_requests', selectedRequest.id), { status: 'Approved' }).catch(() => {});
      } else {
        await updateDoc(doc(db, 'bookingRequests', selectedRequest.id), { status: 'Approved' }).catch(() => {});
      }

      // 4. Create an automatic Follow Up task
      await setDoc(doc(db, 'tasks', crypto.randomUUID()), {
        title: `Follow up with ${clientName}`,
        description: `Follow up on recently activated package. Ensure everything is smooth.`,
        dueDate: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString().split('T')[0],
        assignedTo: salesRepId,
        status: 'Pending',
        type: 'Follow Up',
        createdAt: new Date().toISOString()
      });

      try {
        const { notifyClient } = await import('./services/pushService');
        const pkgNames = Array.isArray(selectedRequest.items)
          ? selectedRequest.items.map(item => item.packageName).join(', ')
          : (selectedRequest.packageName || 'Package');
        await notifyClient(
          selectedRequest.clientId,
          'Purchase Approved! 🎉',
          `Your request for ${pkgNames} has been approved and activated.`
        );
      } catch (err) {
        console.error('Failed to send client push notification:', err);
      }

      setIsAcceptOpen(false);
      setSelectedRequest(null);
    } catch (err: any) {
      console.error("Error accepting booking request:", err);
      setAcceptError(err.message || 'Failed to approve booking request.');
    } finally {
      setProcessingAccept(false);
    }
  };

  const handleRejectConfirm = async () => {
    if (!rejectingRequest) return;
    setProcessingReject(true);

    try {
      // Mark the booking request as Rejected in both collections
      const targetCol = rejectingRequest._collection || 'bookingRequests';
      await updateDoc(doc(db, targetCol, rejectingRequest.id), { 
        status: 'Rejected',
        rejectionReason: rejectReason || 'Declined by staff',
        rejectedAt: new Date().toISOString()
      }).catch(() => {});
      if (targetCol === 'bookingRequests') {
        await updateDoc(doc(db, 'booking_requests', rejectingRequest.id), { 
          status: 'Rejected',
          rejectionReason: rejectReason || 'Declined by staff',
          rejectedAt: new Date().toISOString()
        }).catch(() => {});
      } else {
        await updateDoc(doc(db, 'bookingRequests', rejectingRequest.id), { 
          status: 'Rejected',
          rejectionReason: rejectReason || 'Declined by staff',
          rejectedAt: new Date().toISOString()
        }).catch(() => {});
      }

      if (salesRepId) {
        await setDoc(doc(db, 'tasks', crypto.randomUUID()), {
          title: `Follow up with ${rejectingRequest.clientName} regarding rejected request`,
          description: `Reason: ${rejectReason}`,
          dueDate: new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString().split('T')[0],
          assignedTo: salesRepId,
          status: 'Pending',
          type: 'Follow Up',
          createdAt: new Date().toISOString()
        });
      }

      try {
        const { notifyClient } = await import('./services/pushService');
        await notifyClient(
          rejectingRequest.clientId,
          'Purchase Request Declined',
          `Your booking request has been declined. ${rejectReason ? `Reason: ${rejectReason}` : ''}`
        );
      } catch (err) {
        console.error('Failed to send client push notification:', err);
      }

      setIsRejectOpen(false);
      setRejectingRequest(null);
      setRejectReason('');
    } catch (err) {
      console.error("Error rejecting booking request:", err);
    } finally {
      setProcessingReject(false);
    }
  };

  // =========================================================================
  // FILTERED DATASETS
  // =========================================================================
  
  // 1. Filtered Class Bookings
  const filteredClassBookings = useMemo(() => {
    return classBookings.filter(b => {
      // Status filter
      if (classStatusFilter !== 'all' && b.status !== classStatusFilter) return false;

      // Branch filter
      if (classBranchFilter !== 'all' && b.branch && b.branch !== classBranchFilter) return false;

      // Date filter
      const dateStr = b.classDate || (b.classStartTime ? b.classStartTime.substring(0, 10) : '');
      if (classSpecificDate && dateStr !== classSpecificDate) return false;

      if (classDateFilter !== 'all' && dateStr) {
        try {
          const parsed = parseISO(dateStr);
          if (classDateFilter === 'today' && !isToday(parsed)) return false;
          if (classDateFilter === 'tomorrow' && !isTomorrow(parsed)) return false;
          if (classDateFilter === 'week' && !isThisWeek(parsed, { weekStartsOn: 0 })) return false;
          if (classDateFilter === 'upcoming') {
            const todayStr = format(new Date(), 'yyyy-MM-dd');
            if (dateStr < todayStr) return false;
          }
          if (classDateFilter === 'past') {
            const todayStr = format(new Date(), 'yyyy-MM-dd');
            if (dateStr >= todayStr) return false;
          }
        } catch {
          // keep if date parsing fails
        }
      }

      // Search Query
      if (classSearchQuery.trim()) {
        const q = classSearchQuery.toLowerCase().trim();
        const matchesName = String(b.memberName || '').toLowerCase().includes(q);
        const matchesPhone = String(b.memberPhone || '').includes(q);
        const matchesMemberId = String(b.memberId || '').toLowerCase().includes(q);
        const matchesClass = (b.className || '').toLowerCase().includes(q);
        const matchesBranch = (b.branch || '').toLowerCase().includes(q);
        const matchesCoach = (b.coachName || '').toLowerCase().includes(q);
        if (!matchesName && !matchesPhone && !matchesMemberId && !matchesClass && !matchesBranch && !matchesCoach) {
          return false;
        }
      }

      return true;
    });
  }, [classBookings, classStatusFilter, classBranchFilter, classDateFilter, classSpecificDate, classSearchQuery]);

  // 2. Filtered PT Sessions
  const filteredPtSessions = useMemo(() => {
    return ptSessions.filter(s => {
      // Status filter
      if (ptStatusFilter !== 'all' && s.status !== ptStatusFilter) return false;

      // Date filter
      if (ptDateFilter !== 'all' && s.date) {
        try {
          const parsed = parseISO(s.date);
          if (ptDateFilter === 'today' && !isToday(parsed)) return false;
          if (ptDateFilter === 'tomorrow' && !isTomorrow(parsed)) return false;
          if (ptDateFilter === 'week' && !isThisWeek(parsed, { weekStartsOn: 0 })) return false;
          if (ptDateFilter === 'upcoming') {
            const todayStr = format(new Date(), 'yyyy-MM-dd');
            if (s.date < todayStr) return false;
          }
          if (ptDateFilter === 'past') {
            const todayStr = format(new Date(), 'yyyy-MM-dd');
            if (s.date >= todayStr) return false;
          }
        } catch {
          // keep
        }
      }

      // Search Query
      if (ptSearchQuery.trim()) {
        const q = ptSearchQuery.toLowerCase().trim();
        const matchesClient = (s.clientName || '').toLowerCase().includes(q);
        const matchesPhone = (s.clientPhone || '').includes(q);
        const matchesTrainer = (s.trainerName || '').toLowerCase().includes(q);
        const matchesBranch = (s.branch || '').toLowerCase().includes(q);
        if (!matchesClient && !matchesPhone && !matchesTrainer && !matchesBranch) {
          return false;
        }
      }

      return true;
    });
  }, [ptSessions, ptStatusFilter, ptDateFilter, ptSearchQuery]);

  // 2B. Filtered InBody Bookings
  const filteredInBodyBookings = useMemo(() => {
    const todayStr = format(new Date(), 'yyyy-MM-dd');
    return inbodyBookings.filter((b) => {
      if (inbodyStatusFilter !== 'all' && b.status !== inbodyStatusFilter) return false;
      if (inbodyBranchFilter !== 'all' && String(b.branch || '').toLowerCase() !== inbodyBranchFilter.toLowerCase()) {
        return false;
      }
      if (inbodySpecificDate && b.date !== inbodySpecificDate) return false;
      if (inbodyDateFilter !== 'all' && b.date) {
        try {
          const parsed = parseISO(b.date);
          if (inbodyDateFilter === 'today' && !isToday(parsed)) return false;
          if (inbodyDateFilter === 'tomorrow' && !isTomorrow(parsed)) return false;
          if (inbodyDateFilter === 'week' && !isThisWeek(parsed, { weekStartsOn: 0 })) return false;
          if (inbodyDateFilter === 'upcoming' && b.date < todayStr) return false;
          if (inbodyDateFilter === 'past' && b.date >= todayStr) return false;
        } catch {
          // keep if date parsing fails
        }
      }
      if (inbodySearchQuery.trim()) {
        const q = inbodySearchQuery.toLowerCase().trim();
        const matchesName = String(b.memberName || '').toLowerCase().includes(q);
        const matchesPhone = String(b.memberPhone || '').includes(q);
        const matchesId = String(b.memberId || b.clientId || '').toLowerCase().includes(q);
        const matchesBranch = String(b.branch || '').toLowerCase().includes(q);
        const matchesNotes = String(b.notes || '').toLowerCase().includes(q);
        if (!matchesName && !matchesPhone && !matchesId && !matchesBranch && !matchesNotes) {
          return false;
        }
      }
      return true;
    });
  }, [inbodyBookings, inbodyStatusFilter, inbodyBranchFilter, inbodyDateFilter, inbodySpecificDate, inbodySearchQuery]);

  // 3. Filtered Store Requests
  const filteredRequests = useMemo(() => {
    return requests.filter(r => {
      const matchesStatus = storeStatusFilter === 'All' || r.status === storeStatusFilter;
      const q = storeSearchQuery.toLowerCase();
      const matchesSearch = 
        (r.clientName || '').toLowerCase().includes(q) || 
        (r.clientPhone || '').includes(q) || 
        (r.clientEmail || '').toLowerCase().includes(q) || 
        (r.instapayRef && r.instapayRef.includes(q)) ||
        (r.items || []).some(i => (i.packageName || '').toLowerCase().includes(q));

      return matchesStatus && matchesSearch;
    });
  }, [requests, storeStatusFilter, storeSearchQuery]);

  // Metrics Counters
  const pendingRequestsCount = requests.filter(r => r.status === 'Pending').length;
  const activeClassBookingsCount = classBookings.filter(b => b.status === 'booked').length;
  const todayClassBookingsCount = classBookings.filter(b => {
    const d = b.classDate || (b.classStartTime ? b.classStartTime.substring(0, 10) : '');
    return d === format(new Date(), 'yyyy-MM-dd');
  }).length;
  const activePtSessionsCount = ptSessions.filter(s => s.status === 'Scheduled').length;
  const activeInBodyCount = inbodyBookings.filter(b => b.status === 'booked').length;
  const todayInBodyCount = inbodyBookings.filter(b => b.date === format(new Date(), 'yyyy-MM-dd') && b.status !== 'cancelled').length;

  return (
    <div className="space-y-6">
      {/* Header & Section Title */}
      <div className={isTenantInzan() ? 'rounded-2xl border border-border/80 bg-card p-5 sm:p-6 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4' : 'flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 border-b pb-4'}>
        <div>
          {isTenantInzan() && (
            <p className="inzan-eyebrow text-muted-foreground mb-1">[ INZAN ATHLETICS · BOOKINGS ]</p>
          )}
          <h1 className={isTenantInzan() ? 'inzan-display text-xl sm:text-2xl text-foreground' : 'text-2xl font-black uppercase tracking-tight flex items-center gap-2'}>
            {!isTenantInzan() && <Calendar className="h-6 w-6 text-primary" />} Bookings &amp; Sessions Center
          </h1>
          <p className="text-xs sm:text-sm text-muted-foreground mt-1">
            Monitor real-time member bookings across group classes, 1-on-1 private training sessions, and storefront purchase requests.
          </p>
        </div>

        {/* Top-Level Navigation Tabs */}
        <div className="flex bg-muted p-1 rounded-xl border border-border/40 w-full sm:w-auto max-w-full overflow-x-auto no-scrollbar gap-1">
          <button
            data-pill="true"
            onClick={() => setHubTab('classes')}
            className={`flex-[1_0_auto] sm:flex-none whitespace-nowrap flex items-center justify-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all ${
              hubTab === 'classes' 
                ? 'bg-background text-foreground shadow-sm' 
                : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            <Dumbbell className="h-3.5 w-3.5 shrink-0" />
            Group Classes
            {activeClassBookingsCount > 0 && (
              <Badge variant="secondary" className="px-1.5 py-0 text-[10px] h-4 bg-primary/10 text-primary font-bold">
                {activeClassBookingsCount}
              </Badge>
            )}
          </button>

          <button
            data-pill="true"
            onClick={() => setHubTab('pt')}
            className={`flex-[1_0_auto] sm:flex-none whitespace-nowrap flex items-center justify-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all ${
              hubTab === 'pt' 
                ? 'bg-background text-foreground shadow-sm' 
                : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            <User className="h-3.5 w-3.5 shrink-0" />
            1-on-1 PT
            {activePtSessionsCount > 0 && (
              <Badge variant="secondary" className="px-1.5 py-0 text-[10px] h-4 bg-indigo-500/10 text-indigo-400 font-bold">
                {activePtSessionsCount}
              </Badge>
            )}
          </button>

          <button
            data-pill="true"
            onClick={() => setHubTab('inbody')}
            className={`flex-[1_0_auto] sm:flex-none whitespace-nowrap flex items-center justify-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all ${
              hubTab === 'inbody' 
                ? 'bg-background text-foreground shadow-sm' 
                : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            <Scale className="h-3.5 w-3.5 shrink-0 text-cyan-500" />
            InBody / Visbody
            {activeInBodyCount > 0 && (
              <Badge variant="secondary" className="px-1.5 py-0 text-[10px] h-4 bg-cyan-500/15 text-cyan-600 dark:text-cyan-300 font-bold">
                {activeInBodyCount}
              </Badge>
            )}
          </button>

          <button
            data-pill="true"
            onClick={() => setHubTab('store')}
            className={`flex-[1_0_auto] sm:flex-none whitespace-nowrap flex items-center justify-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all ${
              hubTab === 'store' 
                ? 'bg-background text-foreground shadow-sm' 
                : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            <ShoppingBag className="h-3.5 w-3.5 shrink-0" />
            Member Requests & Store
            {pendingRequestsCount > 0 && (
              <Badge className="px-1.5 py-0 text-[10px] h-4 bg-rose-500 text-white font-bold animate-pulse">
                {pendingRequestsCount} Pending
              </Badge>
            )}
          </button>
        </div>
      </div>

      {/* ===================================================================== */}
      {/* TAB 1: GROUP CLASS BOOKINGS */}
      {/* ===================================================================== */}
      {hubTab === 'classes' && (
        <div className="space-y-4">
          {/* Quick Metrics Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <Card className="bg-card/50 border shadow-xs">
              <CardContent className="p-3.5">
                <p className="text-[11px] font-bold text-muted-foreground uppercase">Today's Class Bookings</p>
                <div className="flex items-baseline justify-between mt-1">
                  <span className="text-xl font-black text-foreground">{todayClassBookingsCount}</span>
                  <Badge variant="outline" className="text-[10px] text-emerald-500 border-emerald-500/30 font-mono">Today</Badge>
                </div>
              </CardContent>
            </Card>

            <Card className="bg-card/50 border shadow-xs">
              <CardContent className="p-3.5">
                <p className="text-[11px] font-bold text-muted-foreground uppercase">Active Bookings</p>
                <div className="flex items-baseline justify-between mt-1">
                  <span className="text-xl font-black text-primary">{activeClassBookingsCount}</span>
                  <Badge variant="outline" className="text-[10px] text-primary border-primary/30">Confirmed</Badge>
                </div>
              </CardContent>
            </Card>

            <Card className="bg-card/50 border shadow-xs">
              <CardContent className="p-3.5">
                <p className="text-[11px] font-bold text-muted-foreground uppercase">Checked In Today</p>
                <div className="flex items-baseline justify-between mt-1">
                  <span className="text-xl font-black text-emerald-500">
                    {classBookings.filter(b => b.status === 'attended').length}
                  </span>
                  <UserCheck className="h-4 w-4 text-emerald-500" />
                </div>
              </CardContent>
            </Card>

            <Card className="bg-card/50 border shadow-xs">
              <CardContent className="p-3.5">
                <p className="text-[11px] font-bold text-muted-foreground uppercase">Cancelled / No-Show</p>
                <div className="flex items-baseline justify-between mt-1">
                  <span className="text-xl font-black text-rose-500">
                    {classBookings.filter(b => b.status === 'cancelled' || b.status === 'no-show').length}
                  </span>
                  <UserX className="h-4 w-4 text-rose-500" />
                </div>
              </CardContent>
            </Card>
          </div>

          {/* Filter Bar */}
          <Card className="border bg-card/40 shadow-xs">
            <CardContent className="p-3.5 flex flex-wrap gap-3 items-center justify-between">
              {/* Search */}
              <div className="relative w-full sm:w-80">
                <Search className="absolute start-3 top-2.5 h-4 w-4 text-muted-foreground" />
                <Input 
                  placeholder="Search member, phone, ID, class, coach..." 
                  className="ps-9 h-9 text-xs bg-background"
                  value={classSearchQuery}
                  onChange={(e) => setClassSearchQuery(e.target.value)}
                />
              </div>

              {/* Filter Controls */}
              <div className="flex flex-wrap items-center gap-2">
                {/* Date Filter */}
                <Select value={classDateFilter} onValueChange={(v: any) => {
                  setClassDateFilter(v);
                  if (v !== 'all') setClassSpecificDate('');
                }}>
                  <SelectTrigger className="h-9 text-xs w-[130px] bg-background">
                    <SelectValue placeholder="All Dates" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Dates</SelectItem>
                    <SelectItem value="today">Today</SelectItem>
                    <SelectItem value="tomorrow">Tomorrow</SelectItem>
                    <SelectItem value="week">This Week</SelectItem>
                    <SelectItem value="upcoming">Upcoming</SelectItem>
                    <SelectItem value="past">Past Bookings</SelectItem>
                  </SelectContent>
                </Select>

                {/* Specific Date Picker */}
                <div className="flex items-center gap-1">
                  <Input 
                    type="date"
                    value={classSpecificDate}
                    onChange={(e) => {
                      setClassSpecificDate(e.target.value);
                      if (e.target.value) setClassDateFilter('all');
                    }}
                    className="h-9 text-xs w-[135px] bg-background"
                    title="Jump to specific date"
                  />
                  {classSpecificDate && (
                    <Button 
                      size="sm" 
                      variant="ghost" 
                      onClick={() => setClassSpecificDate('')} 
                      className="h-7 w-7 p-0 text-muted-foreground hover:text-foreground"
                      title="Clear specific date"
                    >
                      <X className="h-3.5 w-3.5" />
                    </Button>
                  )}
                </div>

                {/* Branch Filter */}
                {branches && branches.length > 0 && (
                  <Select value={classBranchFilter} onValueChange={(val) => { if (val) setClassBranchFilter(val); }}>
                    <SelectTrigger className="h-9 text-xs w-[140px] bg-background">
                      <SelectValue placeholder="All Branches" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All Branches</SelectItem>
                      {branches.map(b => (
                        <SelectItem key={b} value={b}>{b}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}

                {/* Status Filter */}
                <div className="flex bg-muted p-0.5 rounded-lg border border-border/40">
                  {(['all', 'booked', 'attended', 'cancelled', 'no-show'] as const).map(tab => (
                    <button
                      key={tab}
                      onClick={() => setClassStatusFilter(tab)}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-bold capitalize transition-all ${
                        classStatusFilter === tab 
                          ? 'bg-background text-foreground shadow-xs' 
                          : 'text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      {tab}
                    </button>
                  ))}
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Group Class Bookings Table */}
          <Card className="border bg-card/40">
            <CardContent className="p-0">
              {loadingClasses ? (
                <div className="flex items-center justify-center py-16">
                  <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary" />
                </div>
              ) : filteredClassBookings.length === 0 ? (
                <div className="py-16 text-center text-muted-foreground text-xs italic">
                  No class bookings match the current filter criteria.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow className="bg-muted/20">
                        <TableHead className="uppercase font-bold text-[11px]">Member</TableHead>
                        <TableHead className="uppercase font-bold text-[11px]">Class & Facility</TableHead>
                        <TableHead className="uppercase font-bold text-[11px]">Date & Time</TableHead>
                        <TableHead className="uppercase font-bold text-[11px]">Booked At</TableHead>
                        <TableHead className="uppercase font-bold text-[11px] w-[110px]">Status</TableHead>
                        <TableHead className="text-right uppercase font-bold text-[11px] w-[170px]">Actions</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {filteredClassBookings.map(b => {
                        const isProcessing = processingBookingId === b.id;
                        const { client: clientInfo, displayName, displayPhone, displayId, rawId, isOrphaned } = resolveAttendee({
                          memberId: b.memberId,
                          clientId: b.clientId,
                          name: b.memberName,
                          phone: b.memberPhone
                        }, clients);

                        return (
                          <TableRow key={b.id} className="hover:bg-muted/30 transition-colors">
                            {/* Member info */}
                            <TableCell className="space-y-0.5">
                              <div className="flex items-center gap-2">
                                <div className="h-7 w-7 rounded-full bg-primary/10 text-primary font-black text-xs flex items-center justify-center shrink-0">
                                  {displayName.substring(0, 1).toUpperCase()}
                                </div>
                                <div>
                                  {clientInfo ? (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setActiveTab('clients');
                                        setActiveClientId(clientInfo.id);
                                      }}
                                      className="font-extrabold text-xs text-foreground flex items-center gap-1.5 hover:text-primary transition-colors text-left group"
                                      title="View member profile in CRM"
                                    >
                                      <span className="underline decoration-dotted group-hover:decoration-solid">{displayName}</span>
                                      {displayId && (
                                        <span className="text-[10px] font-mono text-muted-foreground font-medium">#{displayId.replace(/^#/, '')}</span>
                                      )}
                                    </button>
                                  ) : (
                                    <div className="flex items-center gap-1.5" title={`Profile no longer found (ID: ${rawId})`}>
                                      <span className="font-extrabold text-xs text-muted-foreground line-through opacity-70">
                                        {displayName}
                                      </span>
                                      <Badge variant="outline" className="border-amber-500/40 text-amber-500 bg-amber-500/10 text-[9px] px-1 py-0 h-4">
                                        Orphaned
                                      </Badge>
                                    </div>
                                  )}
                                  {displayPhone && (
                                    <a 
                                      href={`tel:${displayPhone}`} 
                                      className="text-[11px] text-muted-foreground hover:text-primary transition-colors flex items-center gap-1"
                                    >
                                      <Phone className="h-3 w-3" /> {displayPhone}
                                    </a>
                                  )}
                                </div>
                              </div>
                            </TableCell>

                            {/* Class & Facility */}
                            <TableCell className="space-y-0.5">
                              <p className="font-bold text-xs text-foreground uppercase">{b.className || 'Group Class'}</p>
                              <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                                <MapPin className="h-3 w-3 text-muted-foreground shrink-0" />
                                <span>{b.branch || 'Main Studio'}</span>
                                {b.coachName && (
                                  <>
                                    <span>•</span>
                                    <span>Coach: {b.coachName}</span>
                                  </>
                                )}
                              </div>
                            </TableCell>

                            {/* Date & Time */}
                            <TableCell className="space-y-0.5">
                              <p className="font-semibold text-xs text-foreground">
                                {b.classDate ? format(parseISO(b.classDate), 'EEE, MMM d, yyyy') : (b.classStartTime ? b.classStartTime.substring(0, 10) : '—')}
                              </p>
                              <p className="text-[11px] text-muted-foreground flex items-center gap-1">
                                <Clock className="h-3 w-3" /> {b.classTime || (b.classStartTime ? b.classStartTime.substring(11, 16) : '—')}
                              </p>
                            </TableCell>

                            {/* Booked At */}
                            <TableCell className="font-mono text-[11px] text-muted-foreground">
                              {safeFormatBookingDate(b.bookedAt)}
                            </TableCell>

                            {/* Status Badge */}
                            <TableCell>
                              <Badge 
                                className={`text-[10px] font-black uppercase tracking-wider ${
                                  b.status === 'attended'
                                    ? 'bg-emerald-500/10 text-emerald-600 border border-emerald-500/20'
                                    : b.status === 'booked'
                                    ? 'bg-indigo-500/10 text-indigo-400 border border-indigo-500/20'
                                    : b.status === 'waitlist' || b.status === 'waitlisted'
                                    ? 'bg-amber-500/10 text-amber-600 border border-amber-500/20'
                                    : b.status === 'cancelled'
                                    ? 'bg-zinc-500/10 text-zinc-400 border border-zinc-500/20'
                                    : 'bg-rose-500/10 text-rose-500 border border-rose-500/20'
                                }`}
                              >
                                {b.status}
                              </Badge>
                            </TableCell>

                            {/* Actions */}
                            <TableCell className="text-right">
                              <div className="flex items-center justify-end gap-1.5">
                                {(b.status === 'booked' || b.status === 'no-show') && (
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    disabled={isProcessing}
                                    onClick={() => handleCheckInClassBooking(b)}
                                    className="h-7 px-2 text-[11px] font-bold border-emerald-500/30 text-emerald-600 hover:bg-emerald-600 hover:text-white"
                                    title={b.status === 'no-show' ? "Retroactive Check-in (Forgive No-Show)" : "Check in attendee"}
                                  >
                                    <Check className="h-3 w-3 mr-0.5" /> {b.status === 'no-show' ? 'Check-in (Fix)' : 'Check-in'}
                                  </Button>
                                )}

                                {b.status === 'booked' && (
                                  <>
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      disabled={isProcessing}
                                      onClick={() => handleMarkNoShowClassBooking(b)}
                                      className="h-7 px-2 text-[11px] font-bold border-amber-500/30 text-amber-600 hover:bg-amber-600 hover:text-white"
                                      title="Mark as No-Show"
                                    >
                                      No-Show
                                    </Button>
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      disabled={isProcessing}
                                      onClick={() => { setCancellingBooking(b); setIsCancelConfirmOpen(true); }}
                                      className="h-7 px-2 text-[11px] font-bold text-rose-500 hover:bg-rose-500/10 hover:text-rose-600"
                                      title="Cancel booking and refund session"
                                    >
                                      <X className="h-3 w-3" />
                                    </Button>
                                  </>
                                )}

                                {b.status === 'attended' && (
                                  <div className="flex items-center gap-1.5">
                                    <span className="text-[11px] text-emerald-600 font-semibold flex items-center gap-1">
                                      <CheckCircle className="h-3.5 w-3.5" /> Checked In
                                    </span>
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      disabled={isProcessing}
                                      onClick={() => handleUndoCheckInClassBooking(b)}
                                      className="h-6 px-1.5 text-[10px] text-muted-foreground hover:text-foreground"
                                      title="Undo check-in"
                                    >
                                      Undo
                                    </Button>
                                  </div>
                                )}

                                {b.status === 'cancelled' && (
                                  <span className="text-[11px] text-muted-foreground italic">Cancelled</span>
                                )}

                                {b.status === 'no-show' && (
                                  <span className="text-[11px] text-rose-500 font-semibold">No-Show</span>
                                )}
                              </div>
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 2: 1-ON-1 PT SESSIONS */}
      {/* ===================================================================== */}
      {hubTab === 'pt' && (
        <div className="space-y-4">
          {/* PT Quick Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <Card className="bg-card/50 border shadow-xs">
              <CardContent className="p-3.5">
                <p className="text-[11px] font-bold text-muted-foreground uppercase">Scheduled PT Sessions</p>
                <div className="flex items-baseline justify-between mt-1">
                  <span className="text-xl font-black text-indigo-400">{activePtSessionsCount}</span>
                  <Badge variant="outline" className="text-[10px] text-indigo-400 border-indigo-400/30">Active</Badge>
                </div>
              </CardContent>
            </Card>

            <Card className="bg-card/50 border shadow-xs">
              <CardContent className="p-3.5">
                <p className="text-[11px] font-bold text-muted-foreground uppercase">Attended Sessions</p>
                <div className="flex items-baseline justify-between mt-1">
                  <span className="text-xl font-black text-emerald-500">
                    {ptSessions.filter(s => s.status === 'Attended').length}
                  </span>
                  <UserCheck className="h-4 w-4 text-emerald-500" />
                </div>
              </CardContent>
            </Card>

            <Card className="bg-card/50 border shadow-xs">
              <CardContent className="p-3.5">
                <p className="text-[11px] font-bold text-muted-foreground uppercase">Cancelled PT</p>
                <div className="flex items-baseline justify-between mt-1">
                  <span className="text-xl font-black text-muted-foreground">
                    {ptSessions.filter(s => s.status === 'Cancelled').length}
                  </span>
                  <UserX className="h-4 w-4 text-muted-foreground" />
                </div>
              </CardContent>
            </Card>

            <Card className="bg-card/50 border shadow-xs">
              <CardContent className="p-3.5">
                <p className="text-[11px] font-bold text-muted-foreground uppercase">Total PT Logged</p>
                <div className="flex items-baseline justify-between mt-1">
                  <span className="text-xl font-black text-foreground">{ptSessions.length}</span>
                  <Badge variant="secondary" className="text-[10px]">All time</Badge>
                </div>
              </CardContent>
            </Card>
          </div>

          {/* PT Filter Bar */}
          <Card className="border bg-card/40 shadow-xs">
            <CardContent className="p-3.5 flex flex-wrap gap-3 items-center justify-between">
              <div className="relative w-full sm:w-80">
                <Search className="absolute start-3 top-2.5 h-4 w-4 text-muted-foreground" />
                <Input 
                  placeholder="Search client, coach, branch..." 
                  className="ps-9 h-9 text-xs bg-background"
                  value={ptSearchQuery}
                  onChange={(e) => setPtSearchQuery(e.target.value)}
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Select value={ptDateFilter} onValueChange={(v: any) => setPtDateFilter(v)}>
                  <SelectTrigger className="h-9 text-xs w-[130px] bg-background">
                    <SelectValue placeholder="All Dates" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Dates</SelectItem>
                    <SelectItem value="today">Today</SelectItem>
                    <SelectItem value="tomorrow">Tomorrow</SelectItem>
                    <SelectItem value="week">This Week</SelectItem>
                    <SelectItem value="upcoming">Upcoming</SelectItem>
                    <SelectItem value="past">Past Sessions</SelectItem>
                  </SelectContent>
                </Select>

                <div className="flex bg-muted p-0.5 rounded-lg border border-border/40">
                  {(['all', 'Scheduled', 'Attended', 'Cancelled', 'No Show'] as const).map(tab => (
                    <button
                      key={tab}
                      onClick={() => setPtStatusFilter(tab)}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-bold capitalize transition-all ${
                        ptStatusFilter === tab 
                          ? 'bg-background text-foreground shadow-xs' 
                          : 'text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      {tab}
                    </button>
                  ))}
                </div>
              </div>
            </CardContent>
          </Card>

          {/* PT Sessions Table */}
          <Card className="border bg-card/40">
            <CardContent className="p-0">
              {loadingPt ? (
                <div className="flex items-center justify-center py-16">
                  <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary" />
                </div>
              ) : filteredPtSessions.length === 0 ? (
                <div className="py-16 text-center text-muted-foreground text-xs italic">
                  No 1-on-1 PT sessions recorded.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow className="bg-muted/20">
                        <TableHead className="uppercase font-bold text-[11px]">Client</TableHead>
                        <TableHead className="uppercase font-bold text-[11px]">Coach / Trainer</TableHead>
                        <TableHead className="uppercase font-bold text-[11px]">Date & Time</TableHead>
                        <TableHead className="uppercase font-bold text-[11px]">Branch</TableHead>
                        <TableHead className="uppercase font-bold text-[11px] w-[110px]">Status</TableHead>
                        <TableHead className="text-right uppercase font-bold text-[11px] w-[160px]">Actions</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {filteredPtSessions.map(s => {
                        const clientInfo = clients.find(c => c.id === s.clientId);
                        const displayName = s.clientName || clientInfo?.name || 'Member';
                        const displayPhone = s.clientPhone || clientInfo?.phone || '';

                        return (
                          <TableRow key={s.id} className="hover:bg-muted/30 transition-colors">
                            <TableCell className="space-y-0.5">
                              <p className="font-extrabold text-xs text-foreground uppercase">{displayName}</p>
                              {displayPhone && (
                                <p className="text-[11px] text-muted-foreground flex items-center gap-1">
                                  <Phone className="h-3 w-3" /> {displayPhone}
                                </p>
                              )}
                            </TableCell>

                            <TableCell className="text-xs font-semibold text-foreground">
                              {s.trainerName || 'Assigned Coach'}
                            </TableCell>

                            <TableCell className="space-y-0.5">
                              <p className="font-semibold text-xs text-foreground">
                                {s.date ? format(parseISO(s.date), 'EEE, MMM d, yyyy') : '—'}
                              </p>
                              <p className="text-[11px] text-muted-foreground flex items-center gap-1">
                                <Clock className="h-3 w-3" /> {s.time || '10:00'}
                              </p>
                            </TableCell>

                            <TableCell className="text-xs text-muted-foreground">
                              {s.branch || 'Main Studio'}
                            </TableCell>

                            <TableCell>
                              <Badge 
                                className={`text-[10px] font-black uppercase tracking-wider ${
                                  s.status === 'Attended'
                                    ? 'bg-emerald-500/10 text-emerald-600 border border-emerald-500/20'
                                    : s.status === 'Scheduled'
                                    ? 'bg-indigo-500/10 text-indigo-400 border border-indigo-500/20'
                                    : s.status === 'Cancelled'
                                    ? 'bg-zinc-500/10 text-zinc-400 border border-zinc-500/20'
                                    : 'bg-rose-500/10 text-rose-500 border border-rose-500/20'
                                }`}
                              >
                                {s.status}
                              </Badge>
                            </TableCell>

                            <TableCell className="text-right">
                              <div className="flex items-center justify-end gap-1.5">
                                {s.status === 'Scheduled' && (
                                  <>
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      onClick={() => handleUpdatePtStatus(s.id, 'Attended')}
                                      className="h-7 px-2 text-[11px] font-bold border-emerald-500/30 text-emerald-600 hover:bg-emerald-600 hover:text-white"
                                    >
                                      <Check className="h-3 w-3 mr-0.5" /> Attended
                                    </Button>
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      onClick={() => handleUpdatePtStatus(s.id, 'Cancelled')}
                                      className="h-7 px-2 text-[11px] font-bold text-rose-500 hover:bg-rose-500/10 hover:text-rose-600"
                                    >
                                      <X className="h-3 w-3" />
                                    </Button>
                                  </>
                                )}
                              </div>
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 2B: INBODY / VISBODY SCAN BOOKINGS */}
      {/* ===================================================================== */}
      {hubTab === 'inbody' && (
        <div className="space-y-4">
          {/* Quick Metrics Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <Card className="bg-card/50 border shadow-xs">
              <CardContent className="p-3.5">
                <p className="text-[11px] font-bold text-muted-foreground uppercase">Today's Scans</p>
                <div className="flex items-baseline justify-between mt-1">
                  <span className="text-xl font-black text-foreground">{todayInBodyCount}</span>
                  <Badge variant="outline" className="text-[10px] text-cyan-500 border-cyan-500/30 font-mono">Today</Badge>
                </div>
              </CardContent>
            </Card>

            <Card className="bg-card/50 border shadow-xs">
              <CardContent className="p-3.5">
                <p className="text-[11px] font-bold text-muted-foreground uppercase">Upcoming Booked</p>
                <div className="flex items-baseline justify-between mt-1">
                  <span className="text-xl font-black text-cyan-500">{activeInBodyCount}</span>
                  <Badge variant="outline" className="text-[10px] text-cyan-500 border-cyan-500/30">20-min Slots</Badge>
                </div>
              </CardContent>
            </Card>

            <Card className="bg-card/50 border shadow-xs">
              <CardContent className="p-3.5">
                <p className="text-[11px] font-bold text-muted-foreground uppercase">Completed</p>
                <div className="flex items-baseline justify-between mt-1">
                  <span className="text-xl font-black text-emerald-500">
                    {inbodyBookings.filter(b => b.status === 'completed').length}
                  </span>
                  <CheckCircle className="h-4 w-4 text-emerald-500" />
                </div>
              </CardContent>
            </Card>

            <Card className="bg-card/50 border shadow-xs">
              <CardContent className="p-3.5">
                <p className="text-[11px] font-bold text-muted-foreground uppercase">Cancelled / No-Show</p>
                <div className="flex items-baseline justify-between mt-1">
                  <span className="text-xl font-black text-rose-500">
                    {inbodyBookings.filter(b => b.status === 'cancelled' || b.status === 'no-show').length}
                  </span>
                  <UserX className="h-4 w-4 text-rose-500" />
                </div>
              </CardContent>
            </Card>
          </div>

          {/* Filter Bar */}
          <Card className="border bg-card/40 shadow-xs">
            <CardContent className="p-3.5 flex flex-wrap gap-3 items-center justify-between">
              <div className="relative w-full sm:w-80">
                <Search className="absolute start-3 top-2.5 h-4 w-4 text-muted-foreground" />
                <Input
                  placeholder="Search member, phone, ID, branch, notes..."
                  className="ps-9 h-9 text-xs bg-background"
                  value={inbodySearchQuery}
                  onChange={(e) => setInbodySearchQuery(e.target.value)}
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Select
                  value={inbodyDateFilter}
                  onValueChange={(v: any) => {
                    setInbodyDateFilter(v);
                    if (v !== 'all') setInbodySpecificDate('');
                  }}
                >
                  <SelectTrigger className="h-9 text-xs w-[130px] bg-background">
                    <SelectValue placeholder="All Dates" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Dates</SelectItem>
                    <SelectItem value="today">Today</SelectItem>
                    <SelectItem value="tomorrow">Tomorrow</SelectItem>
                    <SelectItem value="week">This Week</SelectItem>
                    <SelectItem value="upcoming">Upcoming</SelectItem>
                    <SelectItem value="past">Past Scans</SelectItem>
                  </SelectContent>
                </Select>

                <div className="flex items-center gap-1">
                  <Input
                    type="date"
                    value={inbodySpecificDate}
                    onChange={(e) => {
                      setInbodySpecificDate(e.target.value);
                      if (e.target.value) setInbodyDateFilter('all');
                    }}
                    className="h-9 text-xs w-[140px] bg-background"
                    title="Filter by specific scan date"
                  />
                  {inbodySpecificDate && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setInbodySpecificDate('')}
                      className="h-7 w-7 p-0 text-muted-foreground hover:text-foreground"
                      title="Clear specific date"
                    >
                      <X className="h-3.5 w-3.5" />
                    </Button>
                  )}
                </div>

                {branches && branches.length > 0 && (
                  <Select value={inbodyBranchFilter} onValueChange={(val) => { if (val) setInbodyBranchFilter(val); }}>
                    <SelectTrigger className="h-9 text-xs w-[140px] bg-background">
                      <SelectValue placeholder="All Branches" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All Branches</SelectItem>
                      {branches.map((b) => (
                        <SelectItem key={b} value={b}>{b}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}

                <div className="flex bg-muted p-0.5 rounded-lg border border-border/40 overflow-x-auto no-scrollbar max-w-full">
                  {(['all', 'booked', 'completed', 'cancelled', 'no-show'] as const).map((tab) => (
                    <button
                      key={tab}
                      type="button"
                      onClick={() => setInbodyStatusFilter(tab)}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-bold capitalize whitespace-nowrap transition-all ${
                        inbodyStatusFilter === tab
                          ? 'bg-background text-foreground shadow-xs'
                          : 'text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      {tab}
                    </button>
                  ))}
                </div>
              </div>
            </CardContent>
          </Card>

          {/* InBody Bookings Table */}
          <Card className="border bg-card/40">
            <CardContent className="p-0">
              {loadingInBody ? (
                <div className="flex items-center justify-center py-16">
                  <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-cyan-500" />
                </div>
              ) : filteredInBodyBookings.length === 0 ? (
                <div className="py-16 text-center text-muted-foreground text-xs italic">
                  No InBody / Visbody bookings match the current filter criteria.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow className="bg-muted/20">
                        <TableHead className="uppercase font-bold text-[11px]">Member</TableHead>
                        <TableHead className="uppercase font-bold text-[11px]">Branch &amp; Notes</TableHead>
                        <TableHead className="uppercase font-bold text-[11px]">Scan Date &amp; Slot</TableHead>
                        <TableHead className="uppercase font-bold text-[11px]">Booked At</TableHead>
                        <TableHead className="uppercase font-bold text-[11px] w-[110px]">Status</TableHead>
                        <TableHead className="text-right uppercase font-bold text-[11px] w-[220px]">Actions</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {filteredInBodyBookings.map((b) => {
                        const isProcessing = processingInBodyId === b.id;
                        const clientInfo = clients.find(
                          (c) => c.id === b.clientId || (b.memberId && c.memberId === b.memberId)
                        );
                        const displayName = b.memberName || clientInfo?.name || 'Member';
                        const displayPhone = b.memberPhone || clientInfo?.phone || '';
                        const displayId = b.memberId || clientInfo?.memberId || '';
                        const timeRangeLabel = b.endTimeSlot
                          ? `${formatInBodyTimeSlot(b.timeSlot)} – ${formatInBodyTimeSlot(b.endTimeSlot)}`
                          : formatInBodyTimeRange(b.timeSlot, b.durationMinutes);
                        const durationMins = b.durationMinutes || INBODY_SLOT_DURATION_MINUTES;

                        return (
                          <TableRow key={b.id} className="hover:bg-muted/30 transition-colors">
                            <TableCell className="space-y-0.5">
                              <div className="flex items-center gap-2">
                                <div className="h-7 w-7 rounded-full bg-cyan-500/15 text-cyan-600 dark:text-cyan-300 font-black text-xs flex items-center justify-center shrink-0">
                                  {displayName.substring(0, 1).toUpperCase()}
                                </div>
                                <div>
                                  {clientInfo ? (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setActiveTab('clients');
                                        setActiveClientId(clientInfo.id);
                                      }}
                                      className="font-extrabold text-xs text-foreground flex items-center gap-1.5 hover:text-cyan-500 transition-colors text-left group"
                                      title="View member profile in CRM"
                                    >
                                      <span className="underline decoration-dotted group-hover:decoration-solid">{displayName}</span>
                                      {displayId && (
                                        <span className="text-[10px] font-mono text-muted-foreground font-medium">#{String(displayId).replace(/^#/, '')}</span>
                                      )}
                                    </button>
                                  ) : (
                                    <span className="font-extrabold text-xs text-foreground">{displayName}</span>
                                  )}
                                  {displayPhone && (
                                    <a
                                      href={`tel:${displayPhone}`}
                                      className="text-[11px] text-muted-foreground hover:text-primary transition-colors flex items-center gap-1"
                                    >
                                      <Phone className="h-3 w-3" /> {displayPhone}
                                    </a>
                                  )}
                                </div>
                              </div>
                            </TableCell>

                            <TableCell className="space-y-0.5">
                              <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                                <MapPin className="h-3 w-3 text-cyan-500 shrink-0" />
                                <span>{b.branch || 'Main Studio'}</span>
                              </div>
                              {b.notes && (
                                <p className="text-[11px] text-muted-foreground max-w-[240px] truncate" title={b.notes}>
                                  {b.notes}
                                </p>
                              )}
                            </TableCell>

                            <TableCell className="space-y-0.5">
                              <p className="font-semibold text-xs text-foreground whitespace-nowrap">
                                {(() => {
                                  try {
                                    return b.date ? format(parseISO(b.date), 'EEE, MMM d, yyyy') : '—';
                                  } catch {
                                    return b.date || '—';
                                  }
                                })()}
                              </p>
                              <p className="text-[11px] text-muted-foreground flex items-center gap-1 whitespace-nowrap tabular-nums">
                                <Clock className="h-3 w-3 shrink-0" />
                                <span>{timeRangeLabel}</span>
                                <span className="text-[10px] font-mono text-cyan-600 dark:text-cyan-300">({durationMins}m)</span>
                              </p>
                            </TableCell>

                            <TableCell className="font-mono text-[11px] text-muted-foreground whitespace-nowrap">
                              {safeFormatBookingDate(b.bookedAt)}
                            </TableCell>

                            <TableCell>
                              <Badge
                                className={`text-[10px] font-black uppercase tracking-wider ${
                                  b.status === 'completed'
                                    ? 'bg-emerald-500/10 text-emerald-600 border border-emerald-500/20'
                                    : b.status === 'booked'
                                    ? 'bg-cyan-500/10 text-cyan-600 dark:text-cyan-300 border border-cyan-500/25'
                                    : b.status === 'cancelled'
                                    ? 'bg-zinc-500/10 text-zinc-400 border border-zinc-500/20'
                                    : 'bg-rose-500/10 text-rose-500 border border-rose-500/20'
                                }`}
                              >
                                {b.status}
                              </Badge>
                            </TableCell>

                            <TableCell className="text-right">
                              <div className="flex items-center justify-end gap-1.5 whitespace-nowrap">
                                {b.status === 'booked' && (
                                  <>
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      disabled={isProcessing}
                                      onClick={() => handleUpdateInBodyStatus(b, 'completed')}
                                      className="h-7 px-2 text-[11px] font-bold border-emerald-500/30 text-emerald-600 hover:bg-emerald-600 hover:text-white"
                                      title="Mark scan completed"
                                    >
                                      <Check className="h-3 w-3 mr-0.5" /> Complete
                                    </Button>
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      disabled={isProcessing}
                                      onClick={() => handleUpdateInBodyStatus(b, 'no-show')}
                                      className="h-7 px-2 text-[11px] font-bold border-amber-500/30 text-amber-600 hover:bg-amber-600 hover:text-white"
                                      title="Mark as No-Show (frees slot)"
                                    >
                                      No-Show
                                    </Button>
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      disabled={isProcessing}
                                      onClick={() => handleUpdateInBodyStatus(b, 'cancelled')}
                                      className="h-7 px-2 text-[11px] font-bold text-rose-500 hover:bg-rose-500/10 hover:text-rose-600"
                                      title="Cancel scan booking (frees slot)"
                                    >
                                      <X className="h-3 w-3" />
                                    </Button>
                                  </>
                                )}
                                {(b.status === 'cancelled' || b.status === 'no-show') && (
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    disabled={isProcessing}
                                    onClick={() => handleUpdateInBodyStatus(b, 'booked')}
                                    className="h-7 px-2 text-[11px] font-bold text-cyan-600 dark:text-cyan-300 hover:bg-cyan-500/10"
                                    title="Reopen booking"
                                  >
                                    Reopen
                                  </Button>
                                )}
                                {b.status === 'completed' && (
                                  <span className="text-[11px] text-emerald-600 font-semibold flex items-center gap-1">
                                    <CheckCircle className="h-3.5 w-3.5" /> Done
                                  </span>
                                )}
                              </div>
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 3: STOREFRONT PURCHASE REQUESTS */}
      {/* ===================================================================== */}
      {hubTab === 'store' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
            <div>
              <h2 className="text-lg font-black uppercase tracking-tight">Store Package Orders</h2>
              <p className="text-xs text-muted-foreground">Approve or reject package purchases made through the public mobile app store.</p>
            </div>
            
            {/* Status Filter Tab Group */}
            <div className="flex bg-muted p-1 rounded-xl border border-border/40 w-full sm:w-auto max-w-full overflow-x-auto no-scrollbar gap-1">
              {(['Pending', 'Approved', 'Rejected', 'All'] as const).map(tab => (
                <button
                  key={tab}
                  data-pill="true"
                  onClick={() => setStoreStatusFilter(tab)}
                  className={`flex-[1_0_auto] sm:flex-none whitespace-nowrap px-4 py-1.5 rounded-lg text-xs font-bold transition-all ${
                    storeStatusFilter === tab 
                      ? 'bg-background text-foreground shadow-sm' 
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {tab}
                  {tab === 'Pending' && pendingRequestsCount > 0 && (
                    <span className="ml-1.5 px-1.5 py-0.2 bg-rose-500 text-white rounded-full text-[10px]">
                      {pendingRequestsCount}
                    </span>
                  )}
                </button>
              ))}
            </div>
          </div>

          {/* Search Input */}
          <div className="relative w-full max-w-sm">
            <Search className="absolute start-3 top-3 h-4 w-4 text-muted-foreground" />
            <Input 
              placeholder="Search by name, phone, package, or reference..." 
              className="ps-9 bg-card border-none text-xs"
              value={storeSearchQuery}
              onChange={(e) => setStoreSearchQuery(e.target.value)}
            />
          </div>

          {/* Store Requests Table */}
          <Card className="border bg-card/40">
            <CardContent className="p-0">
              {loadingStore ? (
                <div className="flex items-center justify-center py-20">
                  <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary" />
                </div>
              ) : filteredRequests.length === 0 ? (
                <div className="py-20 text-center text-muted-foreground text-xs italic">
                  No storefront booking requests found.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="w-[150px] uppercase font-bold text-xs">Date</TableHead>
                        <TableHead className="uppercase font-bold text-xs">Client</TableHead>
                        <TableHead className="uppercase font-bold text-xs">Requested Package(s)</TableHead>
                        <TableHead className="uppercase font-bold text-xs">Price</TableHead>
                        <TableHead className="uppercase font-bold text-xs">Payment Method</TableHead>
                        <TableHead className="w-[120px] uppercase font-bold text-xs">Status</TableHead>
                        {storeStatusFilter === 'Pending' && <TableHead className="w-[200px] text-right uppercase font-bold text-xs">Actions</TableHead>}
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {filteredRequests.map(req => (
                        <TableRow key={req.id}>
                          <TableCell className="font-mono text-[11px] text-muted-foreground">
                            {safeFormatBookingDate(req.createdAt)}
                          </TableCell>
                          <TableCell className="space-y-0.5">
                            <p className="font-extrabold text-xs uppercase text-foreground">{req.clientName}</p>
                            <p className="text-[10px] text-muted-foreground">📞 {req.clientPhone}</p>
                            {req.clientEmail && <p className="text-[10px] text-zinc-500">✉️ {req.clientEmail}</p>}
                          </TableCell>
                          <TableCell className="space-y-1">
                            {Array.isArray(req.items) && req.items.length > 0 ? (
                              req.items.map((item, idx) => (
                                <div key={idx} className="flex items-center gap-1.5">
                                  <Badge variant="outline" className="text-[9px] py-0 border-zinc-700 text-zinc-400 font-bold">x{item.quantity}</Badge>
                                  <span className="text-xs font-semibold text-foreground uppercase">{item.packageName}</span>
                                  {item.sessions && <span className="text-[10px] text-muted-foreground font-medium">({item.sessions} sessions)</span>}
                                </div>
                              ))
                            ) : (
                              <div className="flex items-center gap-1.5">
                                <span className="text-xs font-semibold text-foreground uppercase">{req.packageName || req.type || 'Custom Request'}</span>
                              </div>
                            )}
                          </TableCell>
                          <TableCell className="font-black text-xs text-primary">
                            {safeRequestTotal(req).toLocaleString()} EGP
                          </TableCell>
                          <TableCell className="space-y-0.5">
                            <Badge variant="secondary" className="text-[9px] font-black uppercase tracking-wider">{req.paymentMethod}</Badge>
                            {req.paymentMethod === 'Instapay' && req.instapayRef && (
                              <p className="text-[10px] text-muted-foreground font-mono">Ref: {req.instapayRef}</p>
                            )}
                          </TableCell>
                          <TableCell>
                            <Badge 
                              className={`text-[9px] font-black uppercase tracking-wider ${
                                req.status === 'Approved' 
                                  ? 'bg-emerald-500/10 text-emerald-600 border border-emerald-500/20' 
                                  : req.status === 'Rejected'
                                  ? 'bg-rose-500/10 text-rose-600 border border-rose-500/20'
                                  : 'bg-amber-500/10 text-amber-600 border border-amber-500/20'
                              }`}
                            >
                              {req.status}
                            </Badge>
                          </TableCell>
                          {storeStatusFilter === 'Pending' && (
                            <TableCell className="text-right">
                              <div className="flex justify-end gap-2">
                                <Button 
                                  size="sm" 
                                  variant="outline" 
                                  className="h-8 text-xs font-bold border-rose-500/30 text-rose-500 hover:bg-rose-600 hover:text-white"
                                  onClick={() => { setRejectingRequest(req); setIsRejectOpen(true); }}
                                >
                                  <X className="h-3 w-3 mr-1" /> Decline
                                </Button>
                                <Button 
                                  size="sm" 
                                  className="h-8 text-xs font-bold bg-primary text-primary-foreground hover:bg-primary/90"
                                  onClick={() => { setSelectedRequest(req); setIsAcceptOpen(true); }}
                                >
                                  <Check className="h-3 w-3 mr-1" /> Accept
                                </Button>
                              </div>
                            </TableCell>
                          )}
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {/* ─── CANCEL CLASS BOOKING CONFIRMATION DIALOG ─── */}
      <Dialog open={isCancelConfirmOpen} onOpenChange={setIsCancelConfirmOpen}>
        <DialogContent className="w-[95vw] sm:max-w-lg md:max-w-xl rounded-2xl p-6 bg-card border">
          <DialogHeader>
            <DialogTitle className="text-base font-black uppercase tracking-tight text-rose-500 flex items-center gap-2">
              <AlertCircle className="h-5 w-5" /> Cancel Class Booking
            </DialogTitle>
            <DialogDescription className="text-xs">
              Cancelling will remove this member from the class roster, release their capacity slot, refund their session credit, and promote any waitlisted member.
            </DialogDescription>
          </DialogHeader>

          {cancelFeedback && (
            <Alert variant="destructive" className="py-2.5 rounded-xl">
              <AlertDescription className="text-xs font-semibold">{cancelFeedback}</AlertDescription>
            </Alert>
          )}

          {cancellingBooking && (
            <div className="bg-muted/40 p-4 rounded-xl border border-border/50 space-y-2 text-xs">
              <div className="flex justify-between">
                <span className="text-muted-foreground">Member:</span>
                <span className="font-bold text-foreground">{cancellingBooking.memberName}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Class:</span>
                <span className="font-bold text-foreground">{cancellingBooking.className}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Date & Time:</span>
                <span className="font-bold text-foreground">
                  {cancellingBooking.classDate} ({cancellingBooking.classTime})
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Branch:</span>
                <span className="font-bold text-foreground">{cancellingBooking.branch || 'Main Studio'}</span>
              </div>
            </div>
          )}

          <DialogFooter className="gap-2">
            <Button 
              variant="outline" 
              onClick={() => setIsCancelConfirmOpen(false)}
              disabled={!!processingBookingId}
              className="h-9 text-xs font-bold rounded-xl"
            >
              Keep Booking
            </Button>
            <Button 
              variant="destructive"
              onClick={handleConfirmCancelClassBooking}
              disabled={!!processingBookingId}
              className="h-9 text-xs font-bold rounded-xl"
            >
              {processingBookingId ? 'Cancelling & Refunding...' : 'Confirm Cancellation'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ─── ACCEPT STOREFRONT BOOKING DIALOG ─── */}
      <Dialog open={isAcceptOpen} onOpenChange={setIsAcceptOpen}>
        <DialogContent className="w-[95vw] sm:max-w-xl md:max-w-2xl max-h-[90vh] overflow-y-auto rounded-3xl p-6 md:p-8 bg-card border">
          <DialogHeader>
            <DialogTitle className="text-base font-black uppercase tracking-tight flex items-center gap-2">
              <CheckCircle className="h-5 w-5 text-emerald-500" /> Accept Booking & Profile Setup
            </DialogTitle>
            <DialogDescription className="text-xs">Verify member details, assign branch, and set sales attribution on the spot.</DialogDescription>
          </DialogHeader>

          {acceptError && (
            <Alert variant="destructive" className="py-2.5 rounded-xl">
              <AlertDescription className="text-xs font-semibold">{acceptError}</AlertDescription>
            </Alert>
          )}

          <div className="space-y-4 py-3">
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="memberName" className="text-xs font-bold text-muted-foreground uppercase">Member Name</Label>
                <Input 
                  id="memberName" 
                  value={clientName} 
                  onChange={(e) => setClientName(e.target.value)} 
                  className="h-10 bg-background"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="memberPhone" className="text-xs font-bold text-muted-foreground uppercase">Phone Number</Label>
                <Input 
                  id="memberPhone" 
                  value={clientPhone} 
                  onChange={(e) => setClientPhone(e.target.value)} 
                  className="h-10 bg-background"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="memberEmail" className="text-xs font-bold text-muted-foreground uppercase">Email Address (Optional)</Label>
              <Input 
                id="memberEmail" 
                value={clientEmail} 
                onChange={(e) => setClientEmail(e.target.value)} 
                className="h-10 bg-background"
              />
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="memberBranch" className="text-xs font-bold text-muted-foreground uppercase">Assigned Branch</Label>
                <Select value={clientBranch} onValueChange={(v) => v && setClientBranch(v as Branch)}>
                  <SelectTrigger id="memberBranch" className="h-10 bg-background">
                    <SelectValue placeholder="Select Branch" />
                  </SelectTrigger>
                  <SelectContent>
                    {branches.map(b => (
                      <SelectItem key={b} value={b}>{b}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="memberGender" className="text-xs font-bold text-muted-foreground uppercase">Gender</Label>
                <Select value={clientGender} onValueChange={(val) => setClientGender(val || '')}>
                  <SelectTrigger id="memberGender" className="h-10 bg-background">
                    <SelectValue placeholder="Select Gender" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="Male">Male</SelectItem>
                    <SelectItem value="Female">Female</SelectItem>
                    <SelectItem value="Prefer not to say">Prefer not to say</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="space-y-1.5 border-t pt-3 mt-2">
              <Label htmlFor="salesRep" className="text-xs font-bold text-primary uppercase">Attributed Sales Rep</Label>
              <Select value={salesRepId} onValueChange={(val) => setSalesRepId(val || '')}>
                <SelectTrigger id="salesRep" className="h-10 bg-background border-primary/20">
                  <SelectValue placeholder="Assign Sales Representative" />
                </SelectTrigger>
                <SelectContent>
                  {users.filter(u => u.role === 'rep' || u.role === 'manager' || u.role === 'crm_admin' || u.role === 'super_admin').map(rep => (
                    <SelectItem key={rep.id} value={rep.id}>{rep.name} ({rep.role === 'rep' ? 'Sales Rep' : rep.role})</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="bg-muted/40 p-3 rounded-xl border border-border/50 space-y-1">
              <p className="text-[10px] font-bold text-muted-foreground uppercase">Packages to Activate</p>
              {Array.isArray(selectedRequest?.items) && selectedRequest.items.length > 0 ? (
                selectedRequest.items.map((item, idx) => (
                  <div key={idx} className="flex justify-between text-xs font-semibold">
                    <span className="uppercase text-foreground">{item.packageName} x{item.quantity}</span>
                    <span className="text-primary">{(Number(item?.price || 0) * Number(item?.quantity || 1)).toLocaleString()} EGP</span>
                  </div>
                ))
              ) : (
                <div className="flex justify-between text-xs font-semibold">
                  <span className="uppercase text-foreground">{selectedRequest?.packageName || 'Selected Package'}</span>
                  <span className="text-primary">{safeRequestTotal(selectedRequest).toLocaleString()} EGP</span>
                </div>
              )}
            </div>

            <PricingDiscountControls
              grossAmount={safeRequestTotal(selectedRequest)}
              value={bookingPricing}
              onChange={setBookingPricing}
              canApplyDiscount={can('payments.apply_discount')}
              showAmountPaid
              showReason
              currency="EGP"
              idPrefix="booking"
            />
          </div>

          <DialogFooter className="gap-2">
            <Button 
              variant="outline" 
              onClick={() => setIsAcceptOpen(false)}
              disabled={processingAccept}
              className="h-10 text-xs font-bold rounded-xl"
            >
              Cancel
            </Button>
            <Button 
              onClick={handleAcceptConfirm}
              disabled={processingAccept}
              className="h-10 text-xs font-bold rounded-xl bg-primary text-primary-foreground hover:bg-primary/90"
            >
              {processingAccept ? 'Activating...' : 'Approve & Activate'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ─── DECLINE STOREFRONT BOOKING DIALOG ─── */}
      <Dialog open={isRejectOpen} onOpenChange={setIsRejectOpen}>
        <DialogContent className="w-[95vw] sm:max-w-md md:max-w-lg rounded-2xl p-6 bg-card border">
          <DialogHeader>
            <DialogTitle className="text-base font-black uppercase tracking-tight">Decline Booking Request</DialogTitle>
            <DialogDescription className="text-xs">Specify a reason for declining this storefront purchase request.</DialogDescription>
          </DialogHeader>

          <div className="space-y-3 py-2">
            <Label htmlFor="rejectReason" className="text-xs font-bold text-muted-foreground uppercase">Decline Reason (Optional)</Label>
            <Input 
              id="rejectReason" 
              placeholder="e.g. Reference number not found, unpaid request..." 
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              className="h-10 bg-background text-xs"
            />
          </div>

          <DialogFooter className="gap-2">
            <Button 
              variant="outline" 
              onClick={() => setIsRejectOpen(false)}
              disabled={processingReject}
              className="h-10 text-xs font-bold rounded-xl"
            >
              Cancel
            </Button>
            <Button 
              variant="destructive"
              onClick={handleRejectConfirm}
              disabled={processingReject}
              className="h-10 text-xs font-bold rounded-xl"
            >
              {processingReject ? 'Declining...' : 'Decline Request'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
