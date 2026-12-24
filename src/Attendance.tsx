import { useEffect, useState, useRef, useMemo, useDeferredValue, memo } from 'react';
import type { Html5Qrcode } from 'html5-qrcode';
import { useAppData, useAppNavigationActions } from './context';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { 
  Camera, 
  CheckCircle, 
  User, 
  History, 
  AlertCircle, 
  MapPin, 
  Scan, 
  XCircle, 
  Printer, 
  Check, 
  Calendar, 
  AlertTriangle, 
  Clock,
  KeyRound,
  ChevronLeft,
  ChevronRight,
  UserPlus,
  RotateCcw,
  Search,
  CheckCheck,
  X,
  Phone,
  FileSpreadsheet,
  Globe,
  CalendarDays,
  ExternalLink,
  MessageCircle,
  ShieldAlert,
  Unlock,
  CreditCard,
  MessageSquare,
  Users,
  QrCode,
  Ticket,
  Briefcase,
  Snowflake,
  Dumbbell,
  Minus,
  Plus
} from 'lucide-react';
import { format, parseISO } from 'date-fns';
import { 
  safeFormatDate, 
  safeFormatTime, 
  toValidDate, 
  toSafeIsoDateTime, 
  safeFormatDistanceToNow 
} from './utils/dateUtils';
import { Branch } from './types';
import { isClientBlacklisted } from './utils/blacklist';
import { ActionProgressBar } from './components/ui/ActionProgressBar';
import { useLanguage } from './contexts/LanguageContext';
import { db, getTenantId, auth } from './firebase';
import { lookupCheckinMemberD1 } from './lib/d1FirestoreAdapter';
import { collection, query, where, getDoc, getDocs, limit, onSnapshot, doc, updateDoc, setDoc, arrayUnion, arrayRemove } from 'firebase/firestore';
import { getPreferredMemberCode, getMemberCodeSearchVariants, getInzanMemberCodeMeta } from './constants';
import { rankClientsForPicker } from './utils/memberSearch';
import { searchMembersLocal } from './services/localDb';
import { getEgyptPhoneVariants } from './utils/phoneUtils';
import { isFirestoreQuotaOrUnavailableError } from './utils/firestoreQuota';
import {
  dispatchQuotaFailoverEvent,
  fetchTenantBackupSnapshot,
  findMemberInBackupClients,
} from './utils/backupFailover';
import { ShiftHandoverDialog } from './components/ShiftHandoverDialog';
import { AttendanceReconciliationModal } from './components/attendance/AttendanceReconciliationModal';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { toCanonicalBranchId } from './utils/memberCategories';
import { validateNormalFreezeRequest, findTodayCheckinForMember, formatCairoDateTime } from './utils/inzanNote2Helpers';
import { toast } from 'sonner';

function formatReceptionNote(value: unknown): string[] {
  const text = String(value || '')
    .replace(/\r\n/g, '\n')
    .replace(/\s+(?=(?:This package transfer|Me[kh]a change type|Call Center|Upgraded|Will pass|Coming|Interested))/gi, '\n')
    .replace(/\s*(?=\[\d{4}-\d{2}-\d{2}\])/g, '\n')
    .trim();

  return text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
}
import { addAuditLog } from './services/auditService';
import {
  parseUniversalQrCode,
  evaluateCheckinGatekeeper,
  computeLiveFloorOccupancy,
  getCairoDateString,
  CheckinLookupMode,
  CheckinGatekeeperEvaluation,
  WrongEntryLogRecord,
} from './utils/universalQr';
import { getCachedDeviceFingerprint } from './utils/deviceFingerprint';
import { checkPhoneSimilarityForCandidate, maskEgyptianPhone } from './utils/phoneSimilarity';
import { matchesFuzzyNameSearch } from './utils/fuzzyNameSearch';
import {
  evaluateTurnstileGateAccess,
  triggerTurnstileRelay,
  TurnstileHardwareConfig,
  TurnstileGateDecision,
  DEFAULT_TURNSTILE_CONFIG,
} from './utils/turnstileGateBridge';
import {
  createGuestInvitationWithProfile,
  activatePendingGuestInvite,
} from './services/guestReferralService';
import { MemberPhotoCapture } from './components/member/MemberPhotoCapture';
import { resolveMemberPhotoUrl, getMemberPhotoFallbackUrl } from './services/storageService';
import { isSalesRepOnly } from './utils/permissions';
import { resolveClientForCheckIn, PRIMARY_CHECKIN_MATCH_SCORE } from './utils/memberLookup';
import { isD1AdapterActive } from './lib/d1FirestoreAdapter';
import { assignInzanLockerCardless } from './utils/inzanLockerClient';

function Attendance({
  isKiosk = false,
  isActiveTab = true,
  quickCheckInClientId,
  onConsumeQuickCheckIn,
}: {
  isKiosk?: boolean;
  isActiveTab?: boolean;
  quickCheckInClientId?: string | null;
  onConsumeQuickCheckIn?: () => void;
}) {
  const {
    currentUser,
    users,
    branches,
    ptPackageRecords,
    branding,
    features,
    clients,
    allClients,
    payments,
    packages,
    addClient,
    updateClient,
    createClientAccount,
    resetClientPortalPassword,
    attendances,
    recordAttendance,
  } = useAppData();
  const { setActiveTab, setActiveClientId } = useAppNavigationActions();
  const isInzan = getTenantId() === 'inzanathletics' || features?.shiftHandover === true || features?.commercialGymWorkspaces === true;
  const [isShiftHandoverOpen, setIsShiftHandoverOpen] = useState(false);
  const [lockerComboBanner, setLockerComboBanner] = useState<{ memberName: string; lockerName: string; pin?: string; error?: string } | null>(null);
  const [isTurnstileConfigOpen, setIsTurnstileConfigOpen] = useState(false);
  const [isActivatingMemberPortal, setIsActivatingMemberPortal] = useState(false);
  const [isResettingMemberPassword, setIsResettingMemberPassword] = useState(false);
  const [turnstileEval, setTurnstileEval] = useState<TurnstileGateDecision | null>(null);
  const [turnstileConfig, setTurnstileConfig] = useState<TurnstileHardwareConfig>(() => {
    try {
      const saved = localStorage.getItem('turnstile_gate_config');
      if (saved) return { ...DEFAULT_TURNSTILE_CONFIG, ...JSON.parse(saved) };
    } catch {}
    return DEFAULT_TURNSTILE_CONFIG;
  });
  const [isGuestInviteOpen, setIsGuestInviteOpen] = useState(false);
  const [guestName, setGuestName] = useState('');
  const [guestPhone, setGuestPhone] = useState('');
  const [guestNationalId, setGuestNationalId] = useState('');
  const [guestInviteCodeToActivate, setGuestInviteCodeToActivate] = useState('');
  const [guestInviteError, setGuestInviteError] = useState<string | null>(null);
  const [guestInviteErrorClientId, setGuestInviteErrorClientId] = useState<string | null>(null);
  const [isQuickFreezeOpen, setIsQuickFreezeOpen] = useState(false);
  const [quickFreezeDays, setQuickFreezeDays] = useState<number>(7);
  const [quickFreezeReason, setQuickFreezeReason] = useState<string>('');
  const [isCheckinActionBusy, setIsCheckinActionBusy] = useState(false);
  const [showDeskActions, setShowDeskActions] = useState(false);
  const [lastCheckinDoneBanner, setLastCheckinDoneBanner] = useState<{
    name: string;
    code: string;
    packageName?: string;
    time: string;
  } | null>(null);
  const checkinAutoResetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastScannedCodeRef = useRef<{ code: string; ts: number }>({ code: '', ts: 0 });
  const keepCardOpenRef = useRef(false);
  useEffect(() => {
    keepCardOpenRef.current = isQuickFreezeOpen || isGuestInviteOpen;
  }, [isQuickFreezeOpen, isGuestInviteOpen]);
  useEffect(() => {
    return () => {
      if (checkinAutoResetTimerRef.current) clearTimeout(checkinAutoResetTimerRef.current);
    };
  }, []);
  const { t, language, isRtl } = useLanguage();

  const [classes, setClasses] = useState<any[]>([]);
  useEffect(() => {
    const thirtyDaysAgoStr = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];
    const q = query(collection(db, 'classSchedules'), where('date', '>=', thirtyDaysAgoStr));
    const unsub = onSnapshot(q, (snap) => {
      setClasses(snap.docs.map(doc => {
        const data = doc.data();
        const dateStr = data.date || (data.startTime ? data.startTime.substring(0, 10) : '');
        const timeStr = data.time || (data.startTime && data.endTime 
          ? `${data.startTime.substring(11, 16)} - ${data.endTime.substring(11, 16)}` 
          : '10:00 - 11:15');

        return {
          ...data,
          id: doc.id,
          date: dateStr,
          time: timeStr
        };
      }));
    });
    return () => unsub();
  }, []);

  // ─── DAILY ATTENDANCE & HISTORICAL RECONCILIATION STATE ───
  const cairoTodayStr = useMemo(() => getCairoDateString(new Date()), []);
  const [rosterDate, setRosterDate] = useState<string>(() => getCairoDateString(new Date()));
  const [selectedSessionFilter, setSelectedSessionFilter] = useState<string>('all');
  const [rosterSearch, setRosterSearch] = useState<string>('');
  const [searchScope, setSearchScope] = useState<'day' | 'all'>('day');
  const [showLowCreditsOnly, setShowLowCreditsOnly] = useState<boolean>(false);
  const [rosterVisibleLimit, setRosterVisibleLimit] = useState<number>(80);
  const [isQuickAddOpen, setIsQuickAddOpen] = useState(false);
  const [quickAddSessionId, setQuickAddSessionId] = useState('');
  const [quickAddMemberId, setQuickAddMemberId] = useState('');
  const [quickAddSearch, setQuickAddSearch] = useState('');
  const deferredRosterSearch = useDeferredValue(rosterSearch);
  const deferredQuickAddSearch = useDeferredValue(quickAddSearch);
  const [actionLoadingAttendeeId, setActionLoadingAttendeeId] = useState<string | null>(null);
  const [isReconcileModalOpen, setIsReconcileModalOpen] = useState(false);

  // O(1) lookup maps for clients and users to eliminate O(N*M) linear .find() scans during render
  // Primary IDs (doc.id & memberId) are indexed first and never overwritten by legacy/secondary IDs.
  const clientLookupMap = useMemo(() => {
    const map = new Map<string, typeof clients[0]>();
    const pool = allClients && allClients.length > 0 ? allClients : clients;
    const indexCode = (raw: unknown, c: typeof clients[0], overwrite = false) => {
      if (raw === null || raw === undefined || typeof raw === 'object') return;
      const clean = String(raw).replace(/^#/, '').trim();
      if (!clean || clean === '{}' || clean.includes('[object Object]') || clean === 'null' || clean === 'undefined') {
        return;
      }
      const lower = clean.toLowerCase();
      const compact = lower.replace(/\s|-/g, '');
      const setKey = (k: string) => {
        if (overwrite || !map.has(k)) map.set(k, c);
      };
      setKey(clean);
      setKey(lower);
      setKey(compact);
      setKey(`#${clean}`);
      setKey(`#${lower}`);
    };

    // Pass 1: primary identifiers (doc.id and memberId)
    for (const c of pool) {
      if (c.id) map.set(c.id, c);
      indexCode(c.memberId, c, true);
    }

    // Pass 2: secondary/legacy identifiers (never overwrite primary memberId / doc.id)
    for (const c of pool) {
      indexCode((c as any).barcode, c, false);
      indexCode((c as any).memberCode, c, false);
      indexCode((c as any).cardId, c, false);
      if (Array.isArray((c as any).secondaryBarcodes)) {
        for (const sec of (c as any).secondaryBarcodes) {
          indexCode(sec, c, false);
        }
      }
      if ((c as any).redgitsId && typeof (c as any).redgitsId !== 'object') {
        const rg = String((c as any).redgitsId).trim();
        if (rg && !rg.includes('[object Object]')) {
          if (!map.has(rg)) map.set(rg, c);
          if (!map.has(`redgits-${rg}`)) map.set(`redgits-${rg}`, c);
        }
      }
    }
    return map;
  }, [allClients, clients]);

  const openMemberProfileFromAttendance = (record: {
    client?: any;
    clientId?: string;
    memberId?: string;
    name?: string;
    memberName?: string;
    clientName?: string;
  }) => {
    const pool = allClients && allClients.length > 0 ? allClients : clients;
    const rawCid = String(record.client?.id || record.clientId || '').trim();
    const rawMid = String(record.client?.memberId || record.memberId || '').replace(/^#/, '').trim();
    const rawName = String(record.client?.name || record.name || record.memberName || record.clientName || '').trim().toLowerCase();

    const matched =
      record.client ||
      (rawCid ? clientLookupMap.get(rawCid) : undefined) ||
      (rawMid && rawMid !== '—' ? clientLookupMap.get(rawMid) : undefined) ||
      (rawName
        ? pool.find((c) => String(c.name || '').trim().toLowerCase() === rawName)
        : undefined);

    const targetId = matched?.id || rawCid || (rawMid && rawMid !== '—' ? rawMid : '');
    if (targetId) {
      setActiveClientId(targetId);
      setActiveTab('clients');
    }
  };

  const userLookupMap = useMemo(() => {
    const map = new Map<string, typeof users[0]>();
    for (const u of users) {
      if (u.id) map.set(u.id, u);
    }
    return map;
  }, [users]);

  const todaysAttendances = useMemo(() => {
    const filtered = attendances.filter((a) => {
      if (!a.date) return false;
      const aAny = a as any;
      if (aAny.sessionDate) return aAny.sessionDate === cairoTodayStr;
      return getCairoDateString(a.date) === cairoTodayStr;
    });
    return filtered.sort((a, b) => {
      const timeB = Date.parse(String(b.date || '')) || 0;
      const timeA = Date.parse(String(a.date || '')) || 0;
      if (timeB !== timeA) return timeB - timeA;
      return String((b as any).checkInTime || '').localeCompare(String((a as any).checkInTime || ''));
    });
  }, [attendances, cairoTodayStr]);

  const handlePrevDay = () => {
    try {
      const d = toValidDate(rosterDate) || new Date();
      const prev = new Date(d.getTime() - 24 * 60 * 60 * 1000);
      setRosterDate(format(prev, 'yyyy-MM-dd'));
      setSelectedSessionFilter('all');
    } catch {
      setRosterDate(cairoTodayStr);
    }
  };

  const handleNextDay = () => {
    try {
      const d = toValidDate(rosterDate) || new Date();
      const next = new Date(d.getTime() + 24 * 60 * 60 * 1000);
      setRosterDate(format(next, 'yyyy-MM-dd'));
      setSelectedSessionFilter('all');
    } catch {
      setRosterDate(cairoTodayStr);
    }
  };

  const handleToday = () => {
    setRosterDate(cairoTodayStr);
    setSelectedSessionFilter('all');
  };

  const classesOnSelectedDate = useMemo(() => {
    return classes.filter(c => c.date === rosterDate);
  }, [classes, rosterDate]);

  const availableQuickAddClasses = useMemo(() => {
    if (classesOnSelectedDate.length > 0) return classesOnSelectedDate;
    return [...classes].sort((a, b) => (b.date || '').localeCompare(a.date || '')).slice(0, 30);
  }, [classes, classesOnSelectedDate]);

  const dailyRoster = useMemo(() => {
    const isGlobal = searchScope === 'all';

    // 1. Get check-ins for the active scope using fast Cairo date helper
    const scopedCheckins = attendances.filter(a => {
      if (!a.date) return false;
      if (isGlobal) return true;
      const aAny = a as any;
      if (aAny.sessionDate) return aAny.sessionDate === rosterDate;
      return getCairoDateString(a.date) === rosterDate;
    });

    // Map by clientId to see if they checked in
    const checkinMap = new Map<string, typeof scopedCheckins[0]>();
    scopedCheckins.forEach(c => {
      if (c.clientId) checkinMap.set(c.clientId, c);
      const rawMid = (c as any).memberId;
      if (rawMid && typeof rawMid !== 'object') {
        const cleanMid = String(rawMid).trim();
        if (cleanMid && !cleanMid.includes('[object Object]') && cleanMid !== '{}') {
          checkinMap.set(cleanMid, c);
        }
      }
      if (c.sessionId && c.clientId) checkinMap.set(`${c.sessionId}_${c.clientId}`, c);
    });

    const scheduledClientKeys = new Set<string>();

    // 2. Sourced from classes
    const classAttendees: any[] = [];
    classes.forEach(cls => {
      if (!isGlobal && cls.date !== rosterDate) return;
      if (selectedSessionFilter !== 'all' && cls.id !== selectedSessionFilter) return;

      const attendees = cls.attendees || [];
      attendees.forEach((clientId: string) => {
        const client = clientLookupMap.get(clientId);
        const matchedIds = [clientId, client?.id, client?.memberId, client?.portalUserId].filter(Boolean) as string[];
        const isCheckedIn = (cls.checkedIn || []).some((id: string) => matchedIds.includes(String(id))) ||
                            matchedIds.some(id => checkinMap.has(id));
        const isNoShow = !isCheckedIn && (cls.noShows || []).some((id: string) => matchedIds.includes(String(id)));
        const checkinRecord = matchedIds.map(id => checkinMap.get(id)).find(Boolean) || checkinMap.get(`${cls.id}_${clientId}`);

        const sessionsRemaining = client?.sessionsRemaining ?? (client as any)?.activePackage?.creditsLeft;
        const packageType = client?.packageType || client?.memberCategory || (client?.packages?.[0]?.packageName) || '';

        scheduledClientKeys.add(isGlobal ? `${clientId}_${cls.date}` : clientId);
        if (client?.id) scheduledClientKeys.add(isGlobal ? `${client.id}_${cls.date}` : client.id);

        classAttendees.push({
          clientId,
          client,
          memberId: client?.memberId || '—',
          name: client?.name || 'Member',
          phone: client?.phone || '',
          sessionsRemaining,
          packageType,
          slot: `${cls.name} (${cls.time})`,
          sessionId: cls.id,
          sessionTitle: cls.name,
          sessionTime: cls.time,
          sessionDate: cls.date,
          branch: cls.branch,
          checkedIn: isCheckedIn,
          isNoShow,
          checkinTime: checkinRecord?.date || (isCheckedIn ? toSafeIsoDateTime(cls.date, cls.time) : undefined),
          type: 'Class'
        });
      });
    });

    // 3. Sourced from private PT sessions
    const ptAttendees: any[] = [];
    ptPackageRecords.forEach(session => {
      if (!isGlobal && session.date !== rosterDate) return;
      if (session.status === 'Cancelled') return;
      if (selectedSessionFilter !== 'all' && selectedSessionFilter !== 'pt') return;

      const client = clientLookupMap.get(session.clientId);
      if (client) {
        const matchedIds = [session.clientId, client.id, client.memberId].filter(Boolean) as string[];
        const isSessionAttended = session.status === 'Attended';
        const hasCheckin = matchedIds.some(id => checkinMap.has(id)) || isSessionAttended;
        const isNoShow = session.status === 'No Show';

        const sessionsRemaining = client.sessionsRemaining ?? (client as any)?.activePackage?.creditsLeft;
        const packageType = client.packageType || client.memberCategory || 'Personal Training';

        scheduledClientKeys.add(isGlobal ? `${session.clientId}_${session.date}` : session.clientId);
        if (client.id) scheduledClientKeys.add(isGlobal ? `${client.id}_${session.date}` : client.id);

        ptAttendees.push({
          clientId: session.clientId,
          client,
          memberId: client.memberId || '—',
          name: client.name,
          phone: client.phone || '',
          sessionsRemaining,
          packageType,
          slot: `PT Session (${(session as any).time || safeFormatTime(session.date, 'h:mm a', '10:00 AM')})`,
          sessionId: session.id,
          sessionTitle: 'PT Session',
          sessionTime: (session as any).time || '10:00',
          sessionDate: session.date,
          branch: session.branch || '',
          checkedIn: hasCheckin,
          isNoShow,
          checkinTime: session.status === 'Attended' ? session.date : matchedIds.map(id => checkinMap.get(id)?.date).find(Boolean),
          type: 'PT'
        });
      }
    });

    // 4. Sourced from checkins not in classes/sessions (e.g. walk-ins)
    const walkins: any[] = [];
    if (selectedSessionFilter === 'all') {
      scopedCheckins.forEach(checkin => {
        const lookupKey = isGlobal ? `${checkin.clientId}_${checkin.date}` : checkin.clientId;
        if (!scheduledClientKeys.has(lookupKey)) {
          const checkinAny = checkin as any;
          const cleanMid = String(checkinAny.memberId || checkinAny.cardId || '').replace(/^#/, '').trim();
          const client =
            clientLookupMap.get(checkin.clientId) ||
            (cleanMid ? clientLookupMap.get(cleanMid) : undefined);
          const fallbackName = client?.name || checkinAny.memberName;
          if (client || fallbackName) {
            const checkinDateOnly = checkinAny.sessionDate || (checkin.date ? checkin.date.substring(0, 10) : rosterDate);
            const sessionsRemaining = client ? (client.sessionsRemaining ?? (client as any)?.activePackage?.creditsLeft) : undefined;
            const packageType = checkin.packageName || client?.packageType || client?.memberCategory || 'Walk-in Member';

            walkins.push({
              clientId: client?.id || checkin.clientId || cleanMid,
              client,
              memberId: client?.memberId || checkinAny.memberId || checkinAny.cardId || '—',
              name: fallbackName || 'Member',
              phone: client?.phone || '',
              sessionsRemaining,
              packageType,
              slot: `Walk-in (${safeFormatTime(checkin.date, 'h:mm a', 'Walk-in')})`,
              sessionId: '',
              sessionTitle: checkin.packageName || 'Walk-in',
              sessionTime: (checkin as any).checkInTime || safeFormatTime(checkin.date, 'HH:mm:ss', ''),
              sessionDate: checkinDateOnly,
              branch: checkin.branch,
              checkedIn: true,
              isNoShow: false,
              checkinTime: checkin.date,
              type: 'Walk-in'
            });
          }
        }
      });
    }

    // Combine all list items and deduplicate
    const combined = [...classAttendees, ...ptAttendees, ...walkins];
    const uniqueMap = new Map<string, any>();
    combined.forEach(item => {
      const key = `${item.sessionId || 'none'}_${item.sessionDate || 'nodate'}_${item.clientId}_${item.checkinTime || ''}`;
      const existing = uniqueMap.get(key);
      if (!existing) {
        uniqueMap.set(key, item);
      } else {
        if (existing.type === 'Walk-in' && item.type !== 'Walk-in') {
          uniqueMap.set(key, item);
        }
      }
    });

    let result = Array.from(uniqueMap.values());

    // Search filter across multiple fields
    if (deferredRosterSearch.trim()) {
      const q = deferredRosterSearch.toLowerCase().trim();
      result = result.filter(item => 
        matchesFuzzyNameSearch(item.name, q) ||
        String(item.memberId || '').toLowerCase().includes(q) ||
        String(item.phone || '').includes(q) ||
        String(item.slot || '').toLowerCase().includes(q) ||
        (item.sessionDate && String(item.sessionDate).includes(q)) ||
        (item.branch && String(item.branch).toLowerCase().includes(q)) ||
        (item.packageType && String(item.packageType).toLowerCase().includes(q))
      );
    }

    // Low credits filter
    if (showLowCreditsOnly) {
      result = result.filter(item => item.sessionsRemaining !== undefined && item.sessionsRemaining !== null && item.sessionsRemaining !== '—' && Number(item.sessionsRemaining) <= 2);
    }

    // Precompute sort timestamp once per item for fast O(N log N) sorting
    for (const item of result) {
      item._sortTs =
        (item.checkinTime ? Date.parse(String(item.checkinTime)) : 0) ||
        (item.sessionDate && item.sessionTime ? Date.parse(`${item.sessionDate}T${item.sessionTime}`) : 0) ||
        (item.sessionDate ? Date.parse(String(item.sessionDate)) : 0) ||
        0;
    }

    // Sort order: latest check-in time first (most recent on top)
    result.sort((a, b) => {
      if (b._sortTs !== a._sortTs) return b._sortTs - a._sortTs;
      return String(b.sessionTime || '').localeCompare(String(a.sessionTime || ''));
    });

    return result;
  }, [attendances, classes, ptPackageRecords, clientLookupMap, rosterDate, selectedSessionFilter, deferredRosterSearch, searchScope, showLowCreditsOnly]);

  // ─── RETROACTIVE & LIVE CHECK-IN HANDLERS ───
  const handleCheckInRosterItem = async (item: any) => {
    setActionLoadingAttendeeId(item.clientId);
    try {
      const client = clients.find(c => c.id === item.clientId || c.memberId === item.clientId);
      const targetClientId = client?.id || item.clientId;
      const matchedIds = [item.clientId, client?.id, client?.memberId, client?.portalUserId].filter(Boolean) as string[];

      if (item.type === 'Class' && item.sessionId) {
        const classRef = doc(db, 'classSchedules', item.sessionId);
        const cls = classes.find(c => c.id === item.sessionId);
        const filteredNoShows = (cls?.noShows || []).filter((id: string) => !matchedIds.includes(String(id)));
        const nextCheckedIn = Array.from(new Set([...(cls?.checkedIn || []), item.clientId]));

        await updateDoc(classRef, {
          checkedIn: nextCheckedIn,
          noShows: filteredNoShows
        });

        // Compute backdated timestamp safely
        const effectiveCheckInTime = toSafeIsoDateTime(item.sessionDate || rosterDate, item.sessionTime);

        // Update classBookings under all matching keys
        for (const id of matchedIds) {
          const bookingDocRef = doc(db, 'classBookings', `${item.sessionId}_${id}`);
          await updateDoc(bookingDocRef, {
            status: 'attended',
            checkedInAt: effectiveCheckInTime,
            updatedAt: new Date().toISOString()
          }).catch(() => {});
        }

        // Forgive no-show strike if penalized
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

        // Call server checkin endpoint (skip Render proxy in D1 mode; background + 3s timeout otherwise)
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
                  memberId: targetClientId,
                  clientId: targetClientId,
                  sessionId: item.sessionId,
                  sessionTitle: item.sessionTitle,
                  branchId: toCanonicalBranchId(item.branch || selectedBranch),
                  branchName: item.branch || selectedBranch,
                  sessionDate: item.sessionDate || rosterDate,
                  sessionTime: item.sessionTime,
                  status: 'ATTENDED',
                  checkedInBy: currentUser?.name || currentUser?.email || 'Staff',
                  deductCredit: false
                }),
                ...(controller ? { signal: controller.signal } : {})
              });
            } catch {} finally {
              if (timeoutId) clearTimeout(timeoutId);
            }
          })();
        }

        toast.success(`Checked in ${item.name} for ${item.slot}`);
      } else if (item.type === 'PT' && item.sessionId) {
        const ptRef = doc(db, 'sessions', item.sessionId);
        await updateDoc(ptRef, {
          status: 'Attended',
          attendedAt: new Date().toISOString()
        });
        toast.success(`Checked in ${item.name} for ${item.slot}`);
      }
    } catch (err: any) {
      console.error("Error checking in roster item:", err);
      toast.error(err?.message || "Failed to check in member");
    } finally {
      setActionLoadingAttendeeId(null);
    }
  };

  const handleUndoCheckIn = async (item: any) => {
    setActionLoadingAttendeeId(item.clientId);
    try {
      const client = clients.find(c => c.id === item.clientId || c.memberId === item.clientId);
      const matchedIds = [item.clientId, client?.id, client?.memberId, client?.portalUserId].filter(Boolean) as string[];

      if (item.type === 'Class' && item.sessionId) {
        const classRef = doc(db, 'classSchedules', item.sessionId);
        const cls = classes.find(c => c.id === item.sessionId);
        const filteredCheckedIn = (cls?.checkedIn || []).filter((id: string) => !matchedIds.includes(String(id)));

        await updateDoc(classRef, {
          checkedIn: filteredCheckedIn
        });

        for (const id of matchedIds) {
          const bookingDocRef = doc(db, 'classBookings', `${item.sessionId}_${id}`);
          await updateDoc(bookingDocRef, {
            status: 'booked',
            checkedInAt: null,
            updatedAt: new Date().toISOString()
          }).catch(() => {});
        }
        toast.info(`Undone check-in for ${item.name}`);
      }
    } catch (err: any) {
      console.error("Error undoing check-in:", err);
      toast.error("Failed to undo check-in");
    } finally {
      setActionLoadingAttendeeId(null);
    }
  };

  const handleBatchCheckInRemaining = async () => {
    const uncheked = dailyRoster.filter(item => !item.checkedIn && item.type === 'Class' && item.sessionId);
    if (uncheked.length === 0) {
      toast.info("All members on the roster are already checked in!");
      return;
    }
    const confirmed = window.confirm(`Check in all ${uncheked.length} remaining members for this date/class?`);
    if (!confirmed) return;

    setActionLoadingAttendeeId('batch-checkin');
    try {
      for (const item of uncheked) {
        await handleCheckInRosterItem(item);
      }
      toast.success(`Successfully checked in all ${uncheked.length} members!`);
    } catch (err: any) {
      console.error("Error during batch check-in:", err);
      toast.error("Some members could not be checked in");
    } finally {
      setActionLoadingAttendeeId(null);
    }
  };

  const handleQuickAddMember = async () => {
    if (!quickAddSessionId || !quickAddMemberId) {
      toast.error("Please select a session or walk-in, and a member.");
      return;
    }
    const rawQuick = quickAddMemberId.replace(/^#/, '').trim();
    const client =
      clientLookupMap.get(rawQuick) ||
      clientLookupMap.get(rawQuick.toLowerCase()) ||
      clients.find(c => c.id === quickAddMemberId || c.memberId === rawQuick);
    if (!client) {
      toast.error("Member not found.");
      return;
    }

    setActionLoadingAttendeeId('quick-add');
    try {
      if (quickAddSessionId === 'walkin_general') {
        const effectiveCheckInTime = toSafeIsoDateTime(rosterDate, '12:00 PM');
        const attendanceDocRef = doc(collection(db, 'attendances'));
        await setDoc(attendanceDocRef, {
          id: attendanceDocRef.id,
          clientId: client.id,
          memberName: client.name,
          memberId: client.memberId || '',
          date: effectiveCheckInTime,
          branch: selectedBranch || 'Main Studio',
          recordedBy: currentUser?.id || 'staff',
          recordedByName: currentUser?.name || 'Staff',
          type: 'Walk-In',
          checkInType: 'RETROACTIVE',
          notes: `Backdated general gym attendance for ${rosterDate}`,
          createdAt: new Date().toISOString()
        });

        // Decrement credit if member is on package-based pass
        const clientAny = client as any;
        if (clientAny.activePackage && typeof clientAny.activePackage.creditsLeft === 'number' && clientAny.activePackage.creditsLeft > 0) {
          const clientRef = doc(db, 'clients', client.id);
          const newCredits = Math.max(0, clientAny.activePackage.creditsLeft - 1);
          await updateDoc(clientRef, {
            'activePackage.creditsLeft': newCredits,
            sessionsRemaining: newCredits,
            updatedAt: new Date().toISOString()
          }).catch(() => {});
        } else if (typeof client.sessionsRemaining === 'number' && client.sessionsRemaining > 0) {
          const clientRef = doc(db, 'clients', client.id);
          const newCredits = Math.max(0, client.sessionsRemaining - 1);
          await updateDoc(clientRef, {
            sessionsRemaining: newCredits,
            updatedAt: new Date().toISOString()
          }).catch(() => {});
        }

        toast.success(`Backdated check-in recorded for ${client.name} on ${rosterDate}!`);
        setIsQuickAddOpen(false);
        setQuickAddMemberId('');
        setQuickAddSearch('');
        return;
      }

      const targetClass = classes.find(c => c.id === quickAddSessionId);
      if (!targetClass) {
        toast.error("Selected session not found.");
        return;
      }

      const classRef = doc(db, 'classSchedules', quickAddSessionId);
      const nextAttendees = Array.from(new Set([...(targetClass.attendees || []), client.id]));
      const nextCheckedIn = Array.from(new Set([...(targetClass.checkedIn || []), client.id]));
      const filteredNoShows = (targetClass.noShows || []).filter((id: string) => id !== client.id && id !== client.memberId);

      await updateDoc(classRef, {
        attendees: nextAttendees,
        checkedIn: nextCheckedIn,
        noShows: filteredNoShows
      });

      // Backdated timestamp safely constructed
      const effectiveCheckInTime = toSafeIsoDateTime(targetClass.date || rosterDate, targetClass.time);

      // Set booking doc
      const bookingDocRef = doc(db, 'classBookings', `${targetClass.id}_${client.id}`);
      await setDoc(bookingDocRef, {
        classId: targetClass.id,
        className: targetClass.name,
        classDate: targetClass.date,
        classTime: targetClass.time,
        branch: targetClass.branch || '',
        clientId: client.id,
        memberId: client.memberId || '',
        memberName: client.name,
        memberPhone: client.phone || '',
        status: 'attended',
        checkedInAt: effectiveCheckInTime,
        staffOverride: true,
        admittedBy: currentUser?.name || 'Staff',
        bookedAt: effectiveCheckInTime,
        createdAt: new Date().toISOString()
      }, { merge: true });

      // Call retroactive-checkin endpoint for atomic credit check & audit logging
      try {
        const token = await auth.currentUser?.getIdToken();
        await fetch(`/api/v1/sessions/${targetClass.id}/attendance/retroactive-checkin`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { 'Authorization': `Bearer ${token}` } : {})
          },
          body: JSON.stringify({
            memberId: client.id,
            sessionId: targetClass.id,
            reason: `Staff quick-add to past session (${targetClass.date || rosterDate})`,
            forceEnroll: true
          })
        });
      } catch {}

      toast.success(`${client.name} added to ${targetClass.name} and checked in!`);
      setIsQuickAddOpen(false);
      setQuickAddMemberId('');
      setQuickAddSearch('');
    } catch (err: any) {
      console.error("Error quick adding member:", err);
      toast.error(err?.message || "Failed to add member to session");
    } finally {
      setActionLoadingAttendeeId(null);
    }
  };
  const [isScanning, setIsScanning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const scannerRef = useRef<Html5Qrcode | null>(null);
  const manualInputRef = useRef<HTMLInputElement>(null);
  const [selectedBranch, setSelectedBranch] = useState<Branch>(() => {
    if (isKiosk) {
      const saved = localStorage.getItem('kioskBranch');
      if (saved) return saved as Branch;
    }
    return '' as Branch;
  });

  useEffect(() => {
    if (!selectedBranch && branches.length > 0) {
      setSelectedBranch(branches[0] || '');
    }
  }, [branches, selectedBranch]);
  const [lastScannedMember, setLastScannedMember] = useState<any>(null);
  const [isRecording, setIsRecording] = useState(false);
  const isRecordingRef = useRef(false);
  const [processingLabel, setProcessingLabel] = useState<string>('Processing check-in…');
  const [pendingCheckinConfirmation, setPendingCheckinConfirmation] = useState(false);
  const [alreadyCheckedInToday, setAlreadyCheckedInToday] = useState<any | null>(null);
  const [autoCheckInOnScan, setAutoCheckInOnScan] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('mitrixo_desk_auto_checkin_v2');
      return saved === 'true';
    } catch {
      return false;
    }
  });
  const toggleAutoCheckInOnScan = () => {
    setAutoCheckInOnScan((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('mitrixo_desk_auto_checkin_v2', next ? 'true' : 'false');
      } catch {}
      return next;
    });
  };
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [lookupMode, setLookupMode] = useState<CheckinLookupMode>('member_id');
  const [gatekeeperEval, setGatekeeperEval] = useState<CheckinGatekeeperEvaluation | null>(null);
  const [selectedPackageName, setSelectedPackageName] = useState<string>('');
  const [checkedOutClientIds, setCheckedOutClientIds] = useState<Set<string>>(() => new Set());
  const [wrongEntryLogs, setWrongEntryLogs] = useState<WrongEntryLogRecord[]>(() => {
    try {
      const todayKey = 'mitrixo_wrong_entries_' + new Date().toISOString().slice(0, 10);
      const saved = localStorage.getItem(todayKey);
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });

  const stationFingerprint = useMemo(() => getCachedDeviceFingerprint(), []);

  const floorOccupancy = useMemo(
    () => computeLiveFloorOccupancy(attendances, clients, selectedBranch, checkedOutClientIds),
    [attendances, clients, selectedBranch, checkedOutClientIds]
  );

  // Memoized referred people list for the currently scanned member (avoids O(N) filter every keystroke)
  const scannedMemberReferrals = useMemo(() => {
    if (!lastScannedMember) return [];
    const targetId = lastScannedMember.id;
    const targetNameLower = (lastScannedMember.name || '').toLowerCase();
    return clients.filter(
      (c) =>
        c.id !== targetId &&
        ((c as any).referredByClientId === targetId ||
          (c as any).invitedByClientId === targetId ||
          (c.referredBy &&
            (c.referredBy === targetId ||
              c.referredBy.toLowerCase() === targetNameLower)))
    );
  }, [clients, lastScannedMember]);

  // Memoized 7-digit similarity & exact Lead/Member matches for guest phone/National ID inputs
  const guestPhoneSimMatches = useMemo(() => {
    if (!isGuestInviteOpen || !guestPhone || guestPhone.replace(/\D/g, '').length < 8) return [];
    return checkPhoneSimilarityForCandidate(guestPhone, clients);
  }, [isGuestInviteOpen, guestPhone, clients]);

  const guestExactClientMatch = useMemo(() => {
    if (!isGuestInviteOpen) return null;
    const digits = guestPhone.replace(/\D/g, '');
    const cleanNat = guestNationalId.replace(/[^a-zA-Z0-9]/g, '').trim().toUpperCase();
    if (digits.length < 8 && cleanNat.length < 5) return null;
    const phoneVars = digits.length >= 8 ? new Set(getEgyptPhoneVariants(guestPhone)) : null;
    return (
      clients.find((c) => {
        if ((c as any).isDeleted) return false;
        if (phoneVars) {
          const p = String(c.phone || '').trim();
          const np = String((c as any).normalized_phone || '').trim();
          if ((p && phoneVars.has(p)) || (np && phoneVars.has(np))) return true;
        }
        if (cleanNat.length >= 5) {
          const cNat = String((c as any).nationalId || '').replace(/[^a-zA-Z0-9]/g, '').trim().toUpperCase();
          if (cNat && cNat === cleanNat) return true;
        }
        return false;
      }) || null
    );
  }, [isGuestInviteOpen, guestPhone, guestNationalId, clients]);

  const resolveMemberGuestPassesRemaining = (m: any): number => {
    if (!m) return 0;
    const pkgStr = String(m.packageType || m.activePackageName || '').toLowerCase();
    const pkgs: any[] = Array.isArray(m.packages) ? m.packages : [];
    const primaryPkg = pkgs.find((p) => p.status === 'Active') || pkgs[0];
    let rawInvTot = Number(m.invitationsTotal ?? primaryPkg?.benefits?.invitationsTotal ?? m.guestInvitations ?? 0);
    if (rawInvTot <= 0) {
      if (pkgStr.includes('12') || pkgStr.includes('year') || pkgStr.includes('annual')) rawInvTot = 8;
      else if (pkgStr.includes('6') || pkgStr.includes('half')) rawInvTot = 4;
      else if (pkgStr.includes('3') || pkgStr.includes('quarter')) rawInvTot = 2;
      else if (pkgStr.includes('1') || pkgStr.includes('month') || pkgStr.includes('30')) rawInvTot = 1;
    }
    const invUsed = Number(m.invitationsUsed ?? primaryPkg?.benefits?.invitationsUsed ?? 0);
    return Number(m.invitationsRemaining ?? m.guestInvitesRemaining ?? Math.max(0, rawInvTot - invUsed));
  };

  const appendWrongEntryLog = (entry: Omit<WrongEntryLogRecord, 'id' | 'timestamp' | 'stationFingerprint'>) => {
    const newRecord: WrongEntryLogRecord = {
      ...entry,
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      timestamp: new Date().toISOString(),
      stationFingerprint: stationFingerprint.fingerprintId,
    };
    setWrongEntryLogs((prev) => {
      const next = [newRecord, ...prev].slice(0, 50);
      try {
        const todayKey = 'mitrixo_wrong_entries_' + new Date().toISOString().slice(0, 10);
        localStorage.setItem(todayKey, JSON.stringify(next));
      } catch {
        // ignore quota errors
      }
      return next;
    });
  };

  const handleAutoCheckOutFloor = () => {
    setCheckedOutClientIds(new Set(floorOccupancy.activeClientIds));
  };

  const [kioskOverlay, setKioskOverlay] = useState<{
    show: boolean;
    type: 'success' | 'error' | 'warning';
    title: string;
    message: string;
    subText?: string;
  }>({
    show: false,
    type: 'success',
    title: '',
    message: ''
  });

  const checkMemberStatus = (member: any) => {
    const isArabic = language === 'ar';
    if (isClientBlacklisted(member)) {
      const note = member.blacklistReason ? ` (${member.blacklistReason})` : '';
      return {
        valid: false,
        reason: 'Blacklisted',
        message: isArabic
          ? `عضو محظور (القائمة السوداء) — ممنوع الدخول${note}. يرجى مراجعة الإدارة فوراً.`
          : `ACCESS DENIED — Member is BLACKLISTED / Rejected${note}. Please alert management immediately.`,
      };
    }
    if (member.membershipExpiry) {
      const expiry = new Date(member.membershipExpiry);
      if (expiry < new Date()) {
        const dateStr = expiry.toLocaleDateString(isArabic ? 'ar-EG' : 'en-GB');
        return { 
          valid: false, 
          reason: 'Expired', 
          message: isArabic 
            ? `انتهت صلاحية اشتراكك في ${dateStr}. يرجى التجديد عند الاستقبال.` 
            : `Membership expired on ${dateStr}. Please renew with staff.` 
        };
      }
    }
    if (member.status === 'Expired') {
      return { 
        valid: false, 
        reason: 'Expired', 
        message: isArabic 
          ? 'عضويتك منتهية الصلاحية. يرجى التجديد عند الاستقبال.' 
          : 'Membership is expired. Please renew with staff.' 
      };
    }
    if (member.status === 'Hold') {
      return { 
        valid: false, 
        reason: 'Hold', 
        message: isArabic 
          ? 'عضويتك معلقة مؤقتاً.' 
          : 'Membership is currently on hold.' 
      };
    }
    if (typeof member.sessionsRemaining === 'number' && member.sessionsRemaining <= 0) {
      return { 
        valid: false, 
        reason: 'No Sessions', 
        message: isArabic 
          ? 'نفدت جميع الجلسات المتبقية لديك. يرجى إعادة الشحن عند الاستقبال.' 
          : 'No sessions remaining. Please renew your membership with staff.' 
      };
    }
    return { 
      valid: true, 
      reason: 'Active', 
      message: isArabic 
        ? `مرحباً بك، ${member.name}!` 
        : `Welcome, ${member.name}!` 
    };
  };

  // Keep lastScannedMember synced with live Firestore client updates (for PT deductions & Freeze/Unfreeze)
  useEffect(() => {
    if (!lastScannedMember?.id) return;
    const fresh = clients.find((c) => c.id === lastScannedMember.id);
    if (fresh && fresh !== lastScannedMember) {
      setLastScannedMember(fresh);
      setGatekeeperEval(evaluateCheckinGatekeeper(fresh, payments || []));
    }
  }, [clients, payments, lastScannedMember]);

  const handleDeductCheckinPtSession = async (
    ptType: 'paid' | 'free',
    currentRem: number,
    currentTot: number
  ) => {
    if (!lastScannedMember || isCheckinActionBusy) return;
    if (currentRem <= 0) {
      toast.error(`No ${ptType === 'paid' ? 'Paid PT' : 'Free PT'} sessions remaining to deduct.`);
      return;
    }

    setIsCheckinActionBusy(true);
    setError(null);
    try {
      const m = lastScannedMember as any;
      const staffName = currentUser?.name || currentUser?.email || 'Reception';
      const nowIso = new Date().toISOString();

      if (ptType === 'paid') {
        const nextRem = Math.max(0, currentRem - 1);
        const nextUsed = Number(m.paidPtSessionsUsed ?? Math.max(0, currentTot - currentRem)) + 1;
        let deductedFromPkg = false;
        const updatedPackages = (m.packages || []).map((pkg: any) => {
          const pkgNameLower = String(pkg.packageName || '').toLowerCase();
          const isSecondaryOrPt =
            pkg.hierarchy === 'Secondary' ||
            pkgNameLower.includes('pt') ||
            pkgNameLower.includes('private') ||
            pkgNameLower.includes('complimentary');
          if (!deductedFromPkg && pkg.status === 'Active' && isSecondaryOrPt) {
            deductedFromPkg = true;
            const pkgRem = typeof pkg.sessionsRemaining === 'number'
              ? Math.max(0, pkg.sessionsRemaining - 1)
              : nextRem;
            return {
              ...pkg,
              sessionsRemaining: pkgRem,
              lastModifiedBy: staffName,
              lastModifiedAt: nowIso,
            };
          }
          return pkg;
        });

        const updates: Record<string, any> = {
          paidPtSessionsRemaining: nextRem,
          paidPtSessionsTotal: Math.max(currentTot, nextRem + nextUsed),
          paidPtSessionsUsed: nextUsed,
          ...(updatedPackages.length > 0 ? { packages: updatedPackages } : {}),
        };

        await updateClient(lastScannedMember.id, updates);
        await addAuditLog(
          'UPDATE',
          'CLIENT',
          lastScannedMember.id,
          `Deducted 1 Paid PT session from Check-in Window for ${lastScannedMember.name} (${nextRem}/${Math.max(currentTot, nextRem + nextUsed)} left)`,
          staffName
        );
        const nextMember = { ...lastScannedMember, ...updates };
        setLastScannedMember(nextMember);
        setGatekeeperEval(evaluateCheckinGatekeeper(nextMember, payments || []));
        setSuccessMessage(`1 Paid PT session deducted for ${lastScannedMember.name} (${nextRem} / ${Math.max(currentTot, nextRem + nextUsed)} remaining)`);
        toast.success(`Paid PT session deducted (${nextRem} remaining)`);
      } else {
        const nextRem = Math.max(0, currentRem - 1);
        const nextUsed = Number(m.freePtSessionsUsed ?? m.benefits?.freePtSessionsUsed ?? Math.max(0, currentTot - currentRem)) + 1;
        const effTot = Math.max(currentTot, nextRem + nextUsed);

        let updatedPrimary = false;
        const updatedPackages = (m.packages || []).map((pkg: any) => {
          if (!updatedPrimary && (pkg.status === 'Active' || pkg.packageName === selectedPackageName)) {
            updatedPrimary = true;
            return {
              ...pkg,
              freePtSessionsUsed: nextUsed,
              benefits: {
                ...(pkg.benefits || {}),
                freePtSessions: effTot,
                freePtSessionsUsed: nextUsed,
              },
            };
          }
          return pkg;
        });

        const updates: Record<string, any> = {
          freePtSessionsRemaining: nextRem,
          ptSessionsRemaining: nextRem,
          freePtSessionsTotal: effTot,
          freePtSessionsUsed: nextUsed,
          benefits: {
            ...(m.benefits || {}),
            freePtSessions: effTot,
            freePtSessionsUsed: nextUsed,
          },
          ...(updatedPackages.length > 0 ? { packages: updatedPackages } : {}),
        };

        await updateClient(lastScannedMember.id, updates);
        await addAuditLog(
          'UPDATE',
          'CLIENT',
          lastScannedMember.id,
          `Deducted 1 Free PT session from Check-in Window for ${lastScannedMember.name} (${nextRem}/${effTot} left)`,
          staffName
        );
        const nextMember = { ...lastScannedMember, ...updates };
        setLastScannedMember(nextMember);
        setGatekeeperEval(evaluateCheckinGatekeeper(nextMember, payments || []));
        setSuccessMessage(`1 Free PT session deducted for ${lastScannedMember.name} (${nextRem} / ${effTot} remaining)`);
        toast.success(`Free PT session deducted (${nextRem} remaining)`);
      }
    } catch (err: any) {
      setError(err instanceof Error ? err.message : 'Failed to deduct PT session');
      toast.error('Failed to deduct PT session');
    } finally {
      setIsCheckinActionBusy(false);
    }
  };

  const handleDirectFreezeOrUnfreeze = async (
    action: 'freeze' | 'unfreeze',
    freezeRem: number,
    freezeTot: number
  ) => {
    if (!lastScannedMember || isCheckinActionBusy) return;
    setIsCheckinActionBusy(true);
    setError(null);
    try {
      const m = lastScannedMember as any;
      const staffName = currentUser?.name || currentUser?.email || 'Reception';
      const nowIso = new Date().toISOString();
      const todayStr = nowIso.slice(0, 10);

      if (action === 'unfreeze') {
        const prevFreezeEnd = m.freezeEndDate || (m.packages || []).find((p: any) => p.status === 'Hold' || p.isOnHold)?.freezeEndDate;
        const unusedDays =
          prevFreezeEnd && new Date(prevFreezeEnd).getTime() > Date.now()
            ? Math.max(0, Math.floor((new Date(prevFreezeEnd).getTime() - Date.now()) / 86400000))
            : 0;
        const prevUsed = Number(m.freezeDaysUsed ?? m.benefits?.freezeDaysUsed ?? Math.max(0, freezeTot - freezeRem));
        const nextUsed = Math.max(0, prevUsed - unusedDays);
        const nextRem = freezeTot > 0 ? Math.min(freezeTot, freezeRem + unusedDays) : freezeRem + unusedDays;

        const subtractDaysFromIso = (dateStr?: string, dCount = 0) => {
          if (!dateStr || dCount <= 0) return dateStr || '';
          const d = new Date(dateStr);
          if (isNaN(d.getTime())) return dateStr;
          return new Date(d.getTime() - dCount * 86400000).toISOString().slice(0, 10);
        };

        const updatedPackages = (m.packages || []).map((pkg: any) =>
          pkg.status === 'Hold' || pkg.isOnHold
            ? {
                ...pkg,
                status: 'Active',
                isOnHold: false,
                holdReason: '',
                freezeEndDate: todayStr,
                freezeDaysUsed: nextUsed,
                ...(pkg.endDate && unusedDays > 0 ? { endDate: subtractDaysFromIso(pkg.endDate, unusedDays) } : {}),
                unfrozenAt: nowIso,
                unfrozenBy: staffName,
              }
            : pkg
        );

        const nextExpiry = m.membershipExpiry && unusedDays > 0
          ? subtractDaysFromIso(m.membershipExpiry, unusedDays)
          : m.membershipExpiry;

        const updates: Record<string, any> = {
          status: 'Active',
          isFrozen: false,
          freezeEndDate: todayStr,
          freezeReason: '',
          freezeDaysUsed: nextUsed,
          freezeDaysRemaining: nextRem,
          freezeCoins: nextRem,
          ...(nextExpiry ? { membershipExpiry: nextExpiry } : {}),
          benefits: {
            ...(m.benefits || {}),
            freezeDaysUsed: nextUsed,
          },
          ...(updatedPackages.length > 0 ? { packages: updatedPackages } : {}),
        };

        await updateClient(lastScannedMember.id, updates);
        await addAuditLog(
          'UPDATE',
          'CLIENT',
          lastScannedMember.id,
          `Unfroze membership from Check-in Window for ${lastScannedMember.name}${unusedDays > 0 ? ` (${unusedDays} unused freeze days refunded)` : ''}`,
          staffName
        );
        const nextMember = { ...lastScannedMember, ...updates };
        setLastScannedMember(nextMember);
        setGatekeeperEval(evaluateCheckinGatekeeper(nextMember, payments || []));
        setIsQuickFreezeOpen(false);
        setSuccessMessage(
          `Membership unfrozen for ${lastScannedMember.name} — Status is now Active!${unusedDays > 0 ? ` (${unusedDays}d refunded)` : ''}`
        );
        toast.success(`Membership unfrozen for ${lastScannedMember.name}`);
      } else {
        const daysToFreeze = Math.max(1, Number(quickFreezeDays) || 7);
        const freezeCheck = validateNormalFreezeRequest(freezeRem, daysToFreeze, 'Normal');
        if (!freezeCheck.allowed) {
          toast.error(
            freezeCheck.error || `Cannot freeze for ${daysToFreeze} days — only ${freezeRem} freeze day(s) remaining.`
          );
          setIsCheckinActionBusy(false);
          return;
        }

        const nextFreezeRem = Math.max(0, freezeRem - daysToFreeze);
        const prevFreezeUsed = Number(m.freezeDaysUsed ?? m.benefits?.freezeDaysUsed ?? Math.max(0, freezeTot - freezeRem));
        const nextFreezeUsed = prevFreezeUsed + daysToFreeze;
        const effFreezeTot = Math.max(freezeTot, nextFreezeRem + nextFreezeUsed);
        const freezeEndStr = new Date(Date.now() + daysToFreeze * 86400000).toISOString().slice(0, 10);
        const reasonStr = quickFreezeReason.trim() || `Frozen ${daysToFreeze}d from Check-in Desk by ${staffName}`;

        const addDaysToIso = (dateStr?: string) => {
          if (!dateStr) return '';
          const d = new Date(dateStr);
          if (isNaN(d.getTime())) return dateStr;
          return new Date(d.getTime() + daysToFreeze * 86400000).toISOString().slice(0, 10);
        };

        const basePackages = Array.isArray(m.packages) && m.packages.length > 0
          ? m.packages
          : m.packageType
            ? [
                {
                  id: 'primary-0',
                  packageName: m.packageType,
                  status: 'Active',
                  startDate: m.startDate || m.joinDate || todayStr,
                  endDate: m.membershipExpiry || '',
                  sessionsRemaining: m.sessionsRemaining ?? 'unlimited',
                  sessionsTotal: 'unlimited',
                },
              ]
            : [];

        const nextMembershipExpiry = addDaysToIso(m.membershipExpiry || basePackages[0]?.endDate);
        let frozePrimary = false;
        const updatedPackages = basePackages.map((pkg: any, idx: number) => {
          const isTarget =
            pkg.packageName === selectedPackageName ||
            (!frozePrimary && (pkg.status === 'Active' || idx === 0));
          if (isTarget && !frozePrimary) {
            frozePrimary = true;
            const nextPkgEnd = addDaysToIso(pkg.endDate || m.membershipExpiry) || pkg.endDate || nextMembershipExpiry || '';
            return {
              ...pkg,
              id: pkg.id || `pkg-${idx}`,
              status: 'Hold',
              isOnHold: true,
              holdReason: reasonStr,
              holdDate: nowIso,
              freezeStartDate: todayStr,
              freezeEndDate: freezeEndStr,
              freezeDaysUsed: nextFreezeUsed,
              ...(nextPkgEnd ? { endDate: nextPkgEnd } : {}),
              benefits: {
                ...(pkg.benefits || {}),
                freezeAllowanceDays: effFreezeTot,
                freezeDaysUsed: nextFreezeUsed,
              },
            };
          }
          return pkg;
        });

        const updates: Record<string, any> = {
          status: 'Hold',
          isFrozen: true,
          freezeStartDate: todayStr,
          freezeEndDate: freezeEndStr,
          freezeReason: reasonStr,
          freezeAllowanceDays: effFreezeTot,
          freezeDaysUsed: nextFreezeUsed,
          freezeDaysRemaining: nextFreezeRem,
          freezeCoins: nextFreezeRem,
          ...(nextMembershipExpiry ? { membershipExpiry: nextMembershipExpiry } : {}),
          benefits: {
            ...(m.benefits || {}),
            freezeAllowanceDays: effFreezeTot,
            freezeDaysUsed: nextFreezeUsed,
          },
          ...(updatedPackages.length > 0 ? { packages: updatedPackages } : {}),
        };

        await updateClient(lastScannedMember.id, updates);
        await addAuditLog(
          'UPDATE',
          'CLIENT',
          lastScannedMember.id,
          `Froze membership for ${daysToFreeze} days from Check-in Window (${todayStr} → ${freezeEndStr}) for ${lastScannedMember.name}. Remaining freeze days: ${nextFreezeRem}/${effFreezeTot}d.`,
          staffName
        );
        const nextMember = { ...lastScannedMember, ...updates };
        setLastScannedMember(nextMember);
        setGatekeeperEval(evaluateCheckinGatekeeper(nextMember, payments || []));
        setIsQuickFreezeOpen(false);
        setQuickFreezeReason('');
        setSuccessMessage(
          `Membership Frozen for ${daysToFreeze} days (${todayStr} → ${freezeEndStr}). Expiry extended & ${nextFreezeRem}/${effFreezeTot}d freeze allowance left.`
        );
        toast.success(`Froze ${lastScannedMember.name} for ${daysToFreeze} days!`);
      }
    } catch (err: any) {
      console.error('[CheckinFreeze] Error:', err);
      setError(err instanceof Error ? err.message : `Failed to ${action} membership`);
      toast.error(err instanceof Error ? err.message : `Failed to ${action} membership`);
    } finally {
      setIsCheckinActionBusy(false);
    }
  };

  const handleBreakFreezeAndCheckin = async () => {
    if (!lastScannedMember || isRecordingRef.current) return;
    isRecordingRef.current = true;
    setProcessingLabel(`Breaking freeze & checking in ${lastScannedMember.name}…`);
    setIsRecording(true);
    setError(null);
    try {
      const updatedPackages = (lastScannedMember.packages || []).map((pkg: any) =>
        pkg.status === 'Hold' || pkg.isOnHold
          ? { ...pkg, status: 'Active', isOnHold: false, holdReason: '' }
          : pkg
      );
      const updates = {
        status: 'Active' as const,
        isFrozen: false,
        freezeReason: '',
        packages: updatedPackages,
      };
      await updateClient(lastScannedMember.id, updates);
      await recordAttendance(lastScannedMember.id, selectedBranch);
      const nextMember = { ...lastScannedMember, ...updates };
      setLastScannedMember(nextMember);
      setGatekeeperEval(evaluateCheckinGatekeeper(nextMember, payments || []));
      setSuccessMessage(`Freeze cancelled & check-in recorded for ${lastScannedMember.name}`);
      setTimeout(() => {
        setSuccessMessage(null);
      }, 4000);
    } catch (err: any) {
      setError(err instanceof Error ? err.message : 'Failed to break freeze and record attendance');
    } finally {
      isRecordingRef.current = false;
      setIsRecording(false);
    }
  };

  const resetInputForNextCheckin = () => {
    if (manualInputRef.current) {
      manualInputRef.current.value = '';
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => manualInputRef.current?.focus());
      } else {
        manualInputRef.current.focus();
      }
    }
  };

  const clearCurrentCheckinCard = (focusInput = true) => {
    if (checkinAutoResetTimerRef.current) {
      clearTimeout(checkinAutoResetTimerRef.current);
      checkinAutoResetTimerRef.current = null;
    }
    setLastScannedMember(null);
    setGatekeeperEval(null);
    setTurnstileEval(null);
    setPendingCheckinConfirmation(false);
    setAlreadyCheckedInToday(null);
    setError(null);
    setGuestInviteError(null);
    setGuestInviteErrorClientId(null);
    setIsQuickFreezeOpen(false);
    setIsGuestInviteOpen(false);
    setShowDeskActions(false);
    if (focusInput) resetInputForNextCheckin();
  };

  const assignLockerAfterCheckin = async (member: any) => {
    try {
      const g = String(member.gender || '').toLowerCase();
      const groupId = g.startsWith('f') || g.includes('woman') || g.includes('female') ? 41 : 40;
      const res = await assignInzanLockerCardless({
        groupId,
        clientId: member.id,
        clientName: member.name,
        phone: member.phone || undefined,
        email: member.email || undefined,
      });
      const lockerName = res.locker?.name || (res.locker?.id ? `#${res.locker.id}` : 'Smart Locker');
      setLockerComboBanner({ memberName: member.name, lockerName, pin: res.pin || undefined });
      toast.success(`Check-in + Locker ${lockerName} assigned${res.pin ? ` · PIN: ${res.pin}` : ''}`);
    } catch (err: any) {
      const errMsg = err?.message || 'Could not auto-assign locker (assign manually in Lockers tab)';
      setLockerComboBanner({ memberName: member.name, lockerName: 'Manual Locker Needed', error: errMsg });
      toast.warning(`Checked in ✓, locker warning: ${errMsg}`);
    }
  };

  const confirmManualCheckIn = async (
    targetMember: any = lastScannedMember,
    targetEval: CheckinGatekeeperEvaluation | null = gatekeeperEval,
    targetTurnstileEval: any = turnstileEval,
    alsoAssignLocker = false
  ) => {
    if (!targetMember || isRecordingRef.current) return;
    isRecordingRef.current = true;
    const displayCode = getPreferredMemberCode(targetMember, isInzan) || targetMember.id;
    setProcessingLabel(
      alsoAssignLocker
        ? `Checking in & assigning locker for ${targetMember.name}…`
        : `Checking in ${targetMember.name}…`
    );
    setIsRecording(true);
    setPendingCheckinConfirmation(false);
    setLockerComboBanner(null);
    setError(null);
    try {
      await recordAttendance(targetMember.id, selectedBranch);
      if (turnstileConfig.enabled && targetTurnstileEval) {
        triggerTurnstileRelay(turnstileConfig, targetTurnstileEval, targetMember).catch(() => {});
      }
      if (isInzan && alsoAssignLocker) {
        await assignLockerAfterCheckin(targetMember);
      }
      const doneMsg = `Check-in Done ✓ — ${targetMember.name} (#${displayCode})`;
      setSuccessMessage(doneMsg);
      setLastCheckinDoneBanner({
        name: targetMember.name,
        code: displayCode,
        packageName:
          selectedPackageName ||
          targetEval?.activePackages?.[0]?.packageName ||
          targetMember.packageType ||
          '',
        time: format(new Date(), 'hh:mm:ss a'),
      });
      toast.success(`Check-in Done ✓ ${targetMember.name} (#${displayCode})`);
      resetInputForNextCheckin();

      // Auto-clear the card cleanly after 2.2s so reception can enter back-to-back IDs seamlessly
      checkinAutoResetTimerRef.current = setTimeout(() => {
        setSuccessMessage(null);
        if (!keepCardOpenRef.current) {
          setLastScannedMember(null);
          setGatekeeperEval(null);
          setTurnstileEval(null);
          setPendingCheckinConfirmation(false);
          setShowDeskActions(false);
        }
        resetInputForNextCheckin();
      }, 2200);
    } catch (err: any) {
      if ((targetMember as any)?._fromBackupSnapshot && isFirestoreQuotaOrUnavailableError(err)) {
        setError('Member verified via Cloud Backup Snapshot (Read-Only): live Firestore write skipped until Spark quota resets.');
      } else {
        setError(err instanceof Error ? err.message : t('attendance.failed_record_attendance'));
      }
      resetInputForNextCheckin();
      setTimeout(() => {
        setError(null);
      }, 4000);
    } finally {
      isRecordingRef.current = false;
      setIsRecording(false);
    }
  };

  const handleScanSuccess = async (decodedId: string) => {
    if (isRecordingRef.current) return;
    const isArabic = language === 'ar';
    const rawTrimmed = String(decodedId || '').trim();
    if (!rawTrimmed) return;

    // Prevent camera QR frames from re-firing on the same member within 1.5s, while manual back-to-back scans are instant
    const nowTs = Date.now();
    if (isScanning && rawTrimmed === lastScannedCodeRef.current.code && nowTs - lastScannedCodeRef.current.ts < 1500) {
      return;
    }
    lastScannedCodeRef.current = { code: rawTrimmed, ts: nowTs };

    // Immediately clear & re-focus input so reception can type/scan the next ID back-to-back without delay
    if (!isKiosk) {
      if (checkinAutoResetTimerRef.current) {
        clearTimeout(checkinAutoResetTimerRef.current);
        checkinAutoResetTimerRef.current = null;
      }
      resetInputForNextCheckin();
    }

    setError(null);

    if (isInzan && !isKiosk && isSalesRepOnly(currentUser)) {
      const msg = 'Sales Representatives are not permitted to check in members. Only Front Desk, Sales Manager, Fitness Manager, GM, or CEO can perform check-in.';
      setError(msg);
      toast.error(msg);
      return;
    }

    const parsedQr = parseUniversalQrCode(rawTrimmed);
    const lookupToken = parsedQr.tokenOrMemberId;
    if (!lookupToken) return;

    const tokenCompact = lookupToken.toLowerCase().trim().replace(/\s|-/g, '');
    const pool = allClients && allClients.length > 0 ? allClients : clients;

    // 1. Prioritized exact lookup in memory (doc_id / memberId / non-legacy barcode beat legacy redgitsId/cardId/secondary)
    const memoryMatch = resolveClientForCheckIn(pool, lookupToken);
    let member: any =
      memoryMatch && memoryMatch.score >= PRIMARY_CHECKIN_MATCH_SCORE ? memoryMatch.client : null;

    // 2. If not matched with primary confidence (e.g. Expired primary member not yet loaded or only legacy/secondary hit in memory),
    // query local DB / D1 / Firestore for ALL matching candidates and re-run prioritized resolution.
    if (!member) {
      const candidateById = new Map<string, any>();
      const pushCandidate = (docObj: any) => {
        if (docObj && typeof docObj === 'object' && docObj.id) {
          candidateById.set(docObj.id, docObj);
        }
      };
      if (memoryMatch?.client) pushCandidate(memoryMatch.client);

      if (!isD1AdapterActive()) {
        try {
          const localMatches = await searchMembersLocal(getTenantId(), lookupToken);
          if (Array.isArray(localMatches)) {
            for (const lm of localMatches) pushCandidate(lm);
          }
        } catch {}
      } else if (typeof navigator !== 'undefined' && navigator.onLine) {
        try {
          const fastLookup = await lookupCheckinMemberD1(lookupToken);
          if (fastLookup?.client) {
            pushCandidate(fastLookup.client);
            member = fastLookup.client;
          }
        } catch {}
      }

      if (!member && typeof navigator !== 'undefined' && navigator.onLine) {
        try {
          const idVariants = getMemberCodeSearchVariants(lookupToken);
          const fsQueries: Promise<any>[] = [];
          if (idVariants.length > 0) {
            fsQueries.push(
              getDocs(query(collection(db, 'clients'), where('memberId', 'in', idVariants), limit(5)))
            );
            if (/^\d+$/.test(tokenCompact)) {
              fsQueries.push(
                getDocs(query(collection(db, 'clients'), where('memberId', '==', Number(tokenCompact)), limit(5)))
              );
            }
            fsQueries.push(
              getDocs(query(collection(db, 'clients'), where('barcode', 'in', idVariants), limit(5))),
              getDocs(query(collection(db, 'clients'), where('secondaryBarcodes', 'array-contains-any', idVariants), limit(5)))
            );
          }
          if (tokenCompact.replace(/\D/g, '').length >= 8) {
            const pv = getEgyptPhoneVariants(lookupToken).slice(0, 10);
            if (pv.length > 0) {
              fsQueries.push(getDocs(query(collection(db, 'clients'), where('phone', 'in', pv), limit(5))));
            }
          }
          if (fsQueries.length > 0) {
            const snaps = (await Promise.race([
              Promise.all(fsQueries),
              new Promise<any[]>((_, reject) => setTimeout(() => reject(new Error('timeout')), 2500)),
            ])) as any[];
            for (const snap of snaps) {
              if (!snap || snap.empty || !Array.isArray(snap.docs)) continue;
              for (const d of snap.docs) {
                const docData = { id: d.id, ...(d.data() as any) };
                if (docData.mergedInto) {
                  try {
                    const targetSnap = await getDoc(doc(db, 'clients', docData.mergedInto));
                    if (targetSnap.exists()) {
                      pushCandidate({ id: targetSnap.id, ...(targetSnap.data() as any) });
                      continue;
                    }
                  } catch {}
                }
                pushCandidate(docData);
              }
            }
          }
        } catch {
          // Ignore lookup timeout/offline errors cleanly
        }
      }

      const resolved = resolveClientForCheckIn(Array.from(candidateById.values()), lookupToken);
      member = resolved?.client || null;
    }

    if (!member && typeof navigator !== 'undefined' && navigator.onLine) {
      try {
        const snap = await fetchTenantBackupSnapshot(getTenantId());
        if (snap?.collections?.clients) {
          const backupClients = Object.values(snap.collections.clients) as any[];
          const matchedBackup = findMemberInBackupClients(backupClients, lookupToken);
          if (matchedBackup) {
            member = { ...matchedBackup, _fromBackupSnapshot: true };
            dispatchQuotaFailoverEvent({
              active: true,
              lastBackupAt: snap.lastBackupAt,
              count: backupClients.length,
            });
            if (!isKiosk) {
              toast.info('Member verified via Cloud Backup Snapshot (Read-Only)');
            }
          }
        }
      } catch {
        // Ignore cloud backup lookup errors
      }
    }

    if (!member) {
      appendWrongEntryLog({
        memberId: lookupToken,
        clientName: parsedQr.isUniversal ? `Universal QR (${parsedQr.originHost})` : 'Unknown Member',
        branch: selectedBranch || 'MAIN',
        lookupMode: parsedQr.isUniversal ? 'qr_code' : lookupMode,
        reasonCode: 'NOT_FOUND',
        reasonMessage: 'Member ID, QR token, or Invitation serial not found in directory.',
      });
      if (isKiosk) {
        setKioskOverlay({
          show: true,
          type: 'error',
          title: isArabic ? 'لم يتم العثور على العضو' : 'Member Not Found',
          message: isArabic 
            ? 'الرمز المدخل غير مسجل لدينا. يرجى مراجعة موظف الاستقبال.' 
            : 'Member ID or phone not found. Please see reception desk.'
        });
        setIsScanning(false);
        setTimeout(() => {
          setKioskOverlay(prev => ({ ...prev, show: false }));
          if (manualInputRef.current) manualInputRef.current.value = '';
          setIsScanning(true);
        }, 3000);
      } else {
        setError(t('attendance.no_member_found'));
      }
      return;
    }

    const evaluation = evaluateCheckinGatekeeper(member, payments || []);
    const turnstileAccess = evaluateTurnstileGateAccess({
      member,
      payments: payments || [],
      cataloguePackages: packages || [],
      config: turnstileConfig,
    });
    setGatekeeperEval(evaluation);
    setTurnstileEval(turnstileAccess);
    setSelectedPackageName(
      evaluation.activePackages[0]?.packageName || member.packageType || ''
    );

    if ((!evaluation.allowed && evaluation.denialReasonCode && evaluation.denialMessage) || !turnstileAccess.allowRelayOpen) {
      appendWrongEntryLog({
        memberId: member.memberId || member.id,
        clientName: member.name,
        clientId: member.id,
        branch: selectedBranch || 'MAIN',
        lookupMode: parsedQr.isUniversal ? 'qr_code' : lookupMode,
        reasonCode: evaluation.denialReasonCode || (turnstileAccess.reasonCode as any) || 'EXPIRED',
        reasonMessage: !turnstileAccess.allowRelayOpen ? turnstileAccess.messageEn : (evaluation.denialMessage || 'Blocked'),
      });
    }

    if (isKiosk) {
      setIsScanning(false);
      const statusCheck = checkMemberStatus(member);
      if (statusCheck.valid && evaluation.allowed && turnstileAccess.allowRelayOpen) {
        setIsRecording(true);
        try {
          await recordAttendance(member.id, selectedBranch);
          if (turnstileConfig.enabled) {
            triggerTurnstileRelay(turnstileConfig, turnstileAccess, member).catch(() => {});
          }
          setKioskOverlay({
            show: true,
            type: 'success',
            title: isArabic ? 'تم تسجيل حضورك' : 'Check-in Recorded',
            message: isArabic ? turnstileAccess.messageAr : turnstileAccess.messageEn,
            subText: member.packageType ? `${isArabic ? 'الباقة:' : 'Package:'} ${member.packageType}` : ''
          });
        } catch (err: any) {
          setKioskOverlay({
            show: true,
            type: 'error',
            title: isArabic ? 'خطأ في تسجيل الحضور' : 'System Error',
            message: err instanceof Error ? err.message : 'Error recording check-in'
          });
        } finally {
          setIsRecording(false);
        }
      } else {
        setKioskOverlay({
          show: true,
          type: statusCheck.reason === 'Hold' || evaluation.isFrozen ? 'warning' : 'error',
          title: statusCheck.reason === 'Hold' || evaluation.isFrozen
            ? (isArabic ? 'حسابك معلق' : 'Membership on Hold') 
            : (isArabic ? 'تم رفض الدخول' : 'Entry Blocked'),
          message: isArabic
            ? (!turnstileAccess.allowRelayOpen ? turnstileAccess.messageAr : (evaluation.denialMessage || statusCheck.message))
            : (!turnstileAccess.allowRelayOpen ? turnstileAccess.messageEn : (evaluation.denialMessage || statusCheck.message))
        });
      }

      setTimeout(() => {
        setKioskOverlay(prev => ({ ...prev, show: false }));
        if (manualInputRef.current) manualInputRef.current.value = '';
        setIsScanning(true);
      }, 3000);

    } else {
      // Front-desk admin checkin flow with 6-stage gatekeeper + Turnstile Bridge rules
      const todayCairoStr = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date());
      const existingTodayCheckin = isInzan
        ? findTodayCheckinForMember(attendances || [], member, todayCairoStr)
        : null;
      setLastScannedMember(member);
      setShowDeskActions(Boolean(evaluation.isFrozen || lookupMode === 'invitation_id'));
      setError(null);
      setSuccessMessage(null);
      setPendingCheckinConfirmation(false);
      setAlreadyCheckedInToday(existingTodayCheckin);
      setIsGuestInviteOpen(lookupMode === 'invitation_id');

      if (!evaluation.allowed || !turnstileAccess.allowRelayOpen) {
        setError(
          !turnstileAccess.allowRelayOpen
            ? `${turnstileAccess.messageEn} (${turnstileAccess.messageAr})`
            : evaluation.denialMessage || 'Check-in blocked by membership gatekeeper.'
        );
        return;
      }

      if (existingTodayCheckin && lookupMode !== 'invitation_id') {
        const prevTime = formatCairoDateTime(
          existingTodayCheckin.date || existingTodayCheckin.checkedInAt || ''
        );
        const displayCode = getPreferredMemberCode(member, isInzan) || member.id;
        setError(
          `Member already checked in today (${prevTime}) — ${member.name} (#${displayCode})`
        );
        resetInputForNextCheckin();
        return;
      }

      if (lookupMode === 'invitation_id') {
        // Hold member card open so reception can enter guest invitation details and confirm
        return;
      }

      if (!autoCheckInOnScan) {
        // Default front-desk safety: preview member card & wait for explicit Confirm Check-In
        setPendingCheckinConfirmation(true);
        resetInputForNextCheckin();
        return;
      }

      await confirmManualCheckIn(member, evaluation, turnstileAccess);
    }
  };

  const handleScanSuccessRef = useRef(handleScanSuccess);
  useEffect(() => {
    handleScanSuccessRef.current = handleScanSuccess;
  }, [handleScanSuccess, clients, selectedBranch, language]);

  useEffect(() => {
    if (!quickCheckInClientId || !isActiveTab) return;
    if (handleScanSuccessRef.current) {
      const targetId = quickCheckInClientId;
      onConsumeQuickCheckIn?.();
      handleScanSuccessRef.current(targetId);
    }
  }, [quickCheckInClientId, isActiveTab, onConsumeQuickCheckIn]);

  const pendingConfirmStateRef = useRef<{
    pending: boolean;
    allowed: boolean;
    busy: boolean;
    confirmFn: () => Promise<void>;
  }>({
    pending: false,
    allowed: false,
    busy: false,
    confirmFn: async () => {},
  });

  useEffect(() => {
    pendingConfirmStateRef.current = {
      pending: pendingCheckinConfirmation,
      allowed: Boolean(lastScannedMember && gatekeeperEval?.allowed && turnstileEval?.allowRelayOpen !== false && !alreadyCheckedInToday),
      busy: isRecording,
      confirmFn: () => confirmManualCheckIn(),
    };
  });

  // Automatically pause camera scanning when Check-In tab is backgrounded (keep-alive)
  useEffect(() => {
    if (!isActiveTab && isScanning) {
      setIsScanning(false);
    }
  }, [isActiveTab, isScanning]);

  // Press "/" anywhere to focus ID input, "Escape" to clear the active check-in card, or 2nd "Enter" to confirm check-in
  useEffect(() => {
    if (!isActiveTab) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        clearCurrentCheckinCard(true);
        return;
      }
      if (e.key === 'Enter') {
        const tag = (e.target as HTMLElement)?.tagName;
        if (tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT' && tag !== 'BUTTON') {
          const st = pendingConfirmStateRef.current;
          if (st.pending && st.allowed && !st.busy) {
            e.preventDefault();
            void st.confirmFn();
            return;
          }
        }
      }
      if (e.key !== '/') return;
      const tag = (e.target as HTMLElement).tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      e.preventDefault();
      manualInputRef.current?.focus();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [isActiveTab]);

  useEffect(() => {
    // Expose native scan handler to window so WebView can inject results
    (window as any).handleNativeScan = (decodedText: string) => {
      if (handleScanSuccessRef.current) {
        handleScanSuccessRef.current(decodedText);
      }
    };
    return () => {
      delete (window as any).handleNativeScan;
    };
  }, []);

  useEffect(() => {
    if (!isScanning) return;

    // Check if running in Mobile App wrapper
    if ((window as any).ReactNativeWebView) {
      (window as any).ReactNativeWebView.postMessage(JSON.stringify({ type: 'START_SCANNER' }));
      return () => {
        (window as any).ReactNativeWebView.postMessage(JSON.stringify({ type: 'STOP_SCANNER' }));
      };
    }

    let isComponentMounted = true;
    let scannerStarted = false; // only true after .start() resolves — guards cleanup
    let scanner: Html5Qrcode | null = null;
    let Html5QrcodeRuntime: typeof Html5Qrcode | null = null;

    const config = {
      fps: 12,
      aspectRatio: 1.0,
      disableFlip: false,
      qrbox: (w: number, h: number) => {
        const safeW = w && w >= 80 ? w : 250;
        const safeH = h && h >= 80 ? h : 250;
        const side = Math.max(60, Math.min(Math.floor(Math.min(safeW, safeH) * 0.72), 260));
        return { width: side, height: side };
      },
    };

    const onScan = (decodedText: string) => {
      if (isComponentMounted && decodedText) {
        handleScanSuccessRef.current(decodedText);
      }
    };

    const createScannerInstance = () =>
      new Html5QrcodeRuntime!('qr-reader', {
        verbose: false,
        // Disable WebKit's experimental BarcodeDetector on iOS 17/18 Safari which fails silently on canvas frames
        experimentalFeatures: { useBarCodeDetectorIfSupported: false },
      } as any);

    const safeDestroy = (s: Html5Qrcode | null) => {
      if (!s) return;
      // clear() removes internal DOM + cancels polling timers even when start() failed
      try { s.clear(); } catch { /* ignore if already destroyed */ }
    };

    const timer = setTimeout(async () => {
      if (!isComponentMounted) return;
      try {
        if (!window.isSecureContext && window.location.hostname !== 'localhost' && window.location.hostname !== '127.0.0.1') {
          throw new Error('HTTPS_REQUIRED');
        }

        const mod = await import('html5-qrcode');
        Html5QrcodeRuntime = mod.Html5Qrcode;
        if (!isComponentMounted) return;

        scanner = createScannerInstance();
        scannerRef.current = scanner;

        try {
          // 1. Prefer rear camera via facingMode
          await scanner.start({ facingMode: 'environment' }, config, onScan, undefined);
        } catch (envErr: unknown) {
          const rawErrStr = typeof envErr === 'string' ? envErr : `${(envErr as any)?.name || ''} ${(envErr as any)?.message || ''}`;
          if (/NotAllowedError|PermissionDeniedError|permission/i.test(rawErrStr)) {
            throw envErr;
          }

          // 2. Fallback for iPhone / iOS Safari multi-lens cameras: enumerate devices and pick rear camera by ID
          safeDestroy(scanner);
          scanner = createScannerInstance();
          scannerRef.current = scanner;

          let startedWithDevice = false;
          try {
            const cameras = await Html5QrcodeRuntime.getCameras();
            if (cameras && cameras.length > 0) {
              const rearCam =
                cameras.find((c) => /back|rear|environment|wide|خلف/i.test(c.label || '')) ||
                cameras[cameras.length - 1] ||
                cameras[0];
              if (rearCam?.id) {
                await scanner.start(rearCam.id, config, onScan, undefined);
                startedWithDevice = true;
              }
            }
          } catch {
            // Fall through to facingMode: 'user'
          }

          if (!startedWithDevice) {
            safeDestroy(scanner);
            scanner = createScannerInstance();
            scannerRef.current = scanner;
            await scanner.start({ facingMode: 'user' }, config, onScan, undefined);
          }
        }

        // Ensure iOS Safari inline video playback attributes are set on the injected <video> element
        const videoEl = document.querySelector('#qr-reader video') as HTMLVideoElement | null;
        if (videoEl) {
          videoEl.setAttribute('playsinline', 'true');
          videoEl.setAttribute('webkit-playsinline', 'true');
          videoEl.setAttribute('muted', 'true');
          videoEl.muted = true;
        }

        scannerStarted = true;
      } catch (err: unknown) {
        console.error('[LiveScanner] Failed to start camera:', err);
        // Always destroy to stop internal polling timers
        safeDestroy(scanner);
        scannerRef.current = null;
        scanner = null;

        if (!isComponentMounted) return;
        const raw = typeof err === 'string' ? err : `${(err as { name?: string })?.name ?? ''} ${(err as { message?: string })?.message ?? ''}`;
        if (raw.includes('HTTPS_REQUIRED') || raw.includes('secure context')) {
          setError('Camera access on iPhone requires a secure HTTPS connection.');
        } else if (/NotReadableError|Could not start|hardware|in use/i.test(raw)) {
          setError(t('attendance.camera_in_use'));
        } else if (/NotAllowedError|PermissionDeniedError|not allowed/i.test(raw)) {
          setError(t('attendance.camera_permission_denied'));
        } else if (/NotFoundError|Requested device not found/i.test(raw)) {
          setError(t('attendance.no_camera_found'));
        } else {
          setError(t('attendance.could_not_start_camera'));
        }
        setIsScanning(false);
      }
    }, 30);

    return () => {
      isComponentMounted = false;
      clearTimeout(timer);
      if (scanner && scannerStarted) {
        // stop() then clear() for a clean teardown
        scanner.stop().catch(console.error).finally(() => safeDestroy(scanner));
      } else {
        // start() never succeeded — just destroy to cancel any stray timers
        safeDestroy(scanner);
      }
      scannerRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isScanning]);

  const handleRecordAttendance = async (assignLockerArg?: boolean | React.MouseEvent) => {
    if (!lastScannedMember || isRecordingRef.current) return;
    const alsoAssignLocker = assignLockerArg === true;
    if (isInzan && !isKiosk && isSalesRepOnly(currentUser)) {
      const msg = 'Sales Representatives are not permitted to check in members. Only Front Desk, Sales Manager, Fitness Manager, GM, or CEO can perform check-in.';
      setError(msg);
      toast.error(msg);
      return;
    }

    isRecordingRef.current = true;
    setProcessingLabel(
      alsoAssignLocker
        ? `Recording check-in + assigning locker for ${lastScannedMember.name}…`
        : `Recording check-in for ${lastScannedMember.name}…`
    );
    setIsRecording(true);
    setLockerComboBanner(null);
    setError(null);
    setSuccessMessage(null);
    try {
      await recordAttendance(lastScannedMember.id, selectedBranch);
      if (turnstileConfig.enabled && turnstileEval) {
        triggerTurnstileRelay(turnstileConfig, turnstileEval, lastScannedMember).catch(() => {});
      }
      if (isInzan && alsoAssignLocker) {
        await assignLockerAfterCheckin(lastScannedMember);
      }
      const displayCode = getPreferredMemberCode(lastScannedMember, isInzan) || lastScannedMember.id;
      const doneMsg = `Check-in Done ✓ — ${lastScannedMember.name} (#${displayCode})`;
      setSuccessMessage(doneMsg);
      setLastCheckinDoneBanner({
        name: lastScannedMember.name,
        code: displayCode,
        packageName: selectedPackageName || lastScannedMember.packageType || '',
        time: format(new Date(), 'hh:mm:ss a'),
      });
      toast.success(doneMsg);
      resetInputForNextCheckin();
      if (checkinAutoResetTimerRef.current) clearTimeout(checkinAutoResetTimerRef.current);
      checkinAutoResetTimerRef.current = setTimeout(() => {
        if (!keepCardOpenRef.current) {
          setLastScannedMember(null);
          setGatekeeperEval(null);
          setTurnstileEval(null);
          setShowDeskActions(false);
        }
        setSuccessMessage(null);
        resetInputForNextCheckin();
      }, 2000);
    } catch (err: any) {
      setError(err instanceof Error ? err.message : t('attendance.failed_record_attendance'));
      resetInputForNextCheckin();
    } finally {
      isRecordingRef.current = false;
      setIsRecording(false);
    }
  };

  const handleRedeemGuestInvitation = async () => {
    if (!lastScannedMember || isRecordingRef.current) return;

    // Mode A: Reception is activating an existing mobile-generated Invite Code (INV-XXXXXX)
    if (guestInviteCodeToActivate.trim()) {
      isRecordingRef.current = true;
      const cleanCode = guestInviteCodeToActivate.trim().toUpperCase();
      setProcessingLabel(`Activating invite ${cleanCode} & checking in guest…`);
      setIsRecording(true);
      setError(null);
      setGuestInviteError(null);
      setGuestInviteErrorClientId(null);
      setSuccessMessage(null);
      try {
        const snap = await getDocs(
          query(collection(db, 'guestInvites'), where('inviteCode', '==', cleanCode))
        );
        if (snap.empty) {
          throw new Error(`Invite Code "${cleanCode}" not found. Check the code or enter guest details below.`);
        }
        const invDoc = snap.docs[0]!;
        const invData = invDoc.data() as any;
        if (String(invData.status || '').trim().toLowerCase() === 'attended') {
          const err = new Error(`Invite Code "${cleanCode}" (${invData.guestName}) was already activated & attended on ${String(invData.attendedAt || '').slice(0, 10)}!`);
          (err as any).matchedClientId = invData.guestClientId || null;
          throw err;
        }

        const resolvedGuestBranch = selectedBranch || invData.branch || lastScannedMember.branch || branches[0] || 'MAIN';
        await activatePendingGuestInvite({
          inviteId: invDoc.id,
          sourceCollection: 'guestInvites',
          inviteData: {
            inviteCode: cleanCode,
            guestName: invData.guestName,
            guestPhone: invData.guestPhone,
            guestNationalId: guestNationalId.trim() || invData.guestNationalId,
            guestClientId: invData.guestClientId,
            hostClientId: invData.hostClientId || lastScannedMember.id,
            hostMemberId: invData.hostMemberId || lastScannedMember.memberId || '',
            hostName: invData.hostName || lastScannedMember.name,
            branch: resolvedGuestBranch,
          },
          confirmedBy: currentUser?.name || 'Reception',
        });

        const doneText = `Invite Code ${cleanCode} confirmed! Guest "${invData.guestName}" checked in & moved to Trial stage ✓`;
        setSuccessMessage(doneText);
        toast.success(doneText);
        setGuestInviteCodeToActivate('');
        setGuestName('');
        setGuestPhone('');
        setGuestNationalId('');
        setGuestInviteError(null);
        setGuestInviteErrorClientId(null);
        setIsGuestInviteOpen(false);
      } catch (err: any) {
        const msg = err instanceof Error ? err.message : 'Failed to activate invite code';
        setGuestInviteError(msg);
        setGuestInviteErrorClientId((err as any)?.matchedClientId || null);
        setError(msg);
        toast.error(msg);
      } finally {
        isRecordingRef.current = false;
        setIsRecording(false);
      }
      return;
    }

    // Mode B: Creating & redeeming a new Guest Pass (or activating matching Pending invite / linking uninvited Lead)
    const trimmedName = guestName.trim();
    const trimmedPhone = guestPhone.trim();
    const trimmedNatId = guestNationalId.trim();
    if (!trimmedName || !trimmedPhone || !trimmedNatId) {
      const msg = 'Please enter Guest Full Name, Phone Number, and National ID (or enter an existing INV-XXXXXX code above).';
      setGuestInviteError(msg);
      setGuestInviteErrorClientId(guestExactClientMatch?.id || null);
      toast.error(msg);
      return;
    }

    isRecordingRef.current = true;
    setProcessingLabel(`Checking in guest ${trimmedName}…`);
    setIsRecording(true);
    setError(null);
    setGuestInviteError(null);
    setGuestInviteErrorClientId(null);
    setSuccessMessage(null);
    try {
      const resolvedRem = resolveMemberGuestPassesRemaining(lastScannedMember);
      const resolvedGuestBranch = selectedBranch || lastScannedMember.branch || branches[0] || 'MAIN';
      const result = await createGuestInvitationWithProfile({
        hostClient: lastScannedMember,
        guestName: trimmedName,
        guestPhone: trimmedPhone,
        guestNationalId: trimmedNatId,
        status: 'Attended',
        createdBy: currentUser?.name || 'Reception',
        branch: resolvedGuestBranch,
        resolvedRemainingOverride: resolvedRem,
      });

      const updatedUsed = result.activatedExistingPending
        ? Number((lastScannedMember as any).invitationsUsed ?? 0)
        : Number((lastScannedMember as any).invitationsUsed ?? 0) + 1;

      setLastScannedMember((prev: any) =>
        prev
          ? {
              ...prev,
              guestInvitesRemaining: result.newRemaining,
              invitationsRemaining: result.newRemaining,
              invitationsUsed: updatedUsed,
            }
          : prev
      );

      const doneMsg = result.activatedExistingPending
        ? `Pending Invite (${result.inviteCode}) confirmed! Guest "${trimmedName}" checked in ✓ (${result.newRemaining} passes left)`
        : `Guest "${trimmedName}" checked in ✓ (Code: ${result.inviteCode}, ${result.newRemaining} passes left) & Lead profile updated in Sales Leads!`;

      setSuccessMessage(doneMsg);
      toast.success(doneMsg);
      setGuestName('');
      setGuestPhone('');
      setGuestNationalId('');
      setGuestInviteCodeToActivate('');
      setGuestInviteError(null);
      setGuestInviteErrorClientId(null);
      setIsGuestInviteOpen(false);
    } catch (err: any) {
      const msg = err instanceof Error ? err.message : 'Failed to redeem guest invitation pass';
      setGuestInviteError(msg);
      setGuestInviteErrorClientId((err as any)?.matchedClientId || guestExactClientMatch?.id || null);
      setError(msg);
      toast.error(msg);
    } finally {
      isRecordingRef.current = false;
      setIsRecording(false);
    }
  };

  return (
    <div className={`${isInzan ? 'space-y-5 sm:space-y-6' : 'space-y-4'} w-full max-w-[1600px] mx-auto px-2 sm:px-4`}>
      <div className={isInzan ? 'rounded-2xl border border-border/80 bg-card p-5 sm:p-6 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 no-print' : 'flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 no-print'}>
        <div>
          {isInzan && (
            <p className="inzan-eyebrow text-muted-foreground mb-1">[ INZAN ATHLETICS · CHECK-IN ]</p>
          )}
          <h2 className={isInzan ? 'inzan-display text-xl sm:text-2xl tracking-tight' : 'text-2xl sm:text-3xl font-bold tracking-tight'}>
            {isInzan ? 'Check-in Desk' : t('attendance.title')}
          </h2>
          {!isInzan && <p className="text-muted-foreground">{t('attendance.subtitle')}</p>}
        </div>
        
        <div className="flex flex-wrap items-center gap-2">
          {!isKiosk && (
            <>
              {features?.turnstileGateControl === true && (
                <Button
                  variant="outline"
                  size={isInzan ? 'default' : 'sm'}
                  onClick={() => setIsTurnstileConfigOpen(true)}
                  className={
                    isInzan
                      ? 'h-12 px-5 rounded-2xl text-sm font-extrabold gap-2'
                      : 'gap-1.5 font-medium border-emerald-500/40 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/10'
                  }
                >
                  <Unlock className="w-4 h-4" />
                  {turnstileConfig.enabled ? 'Turnstile: Online' : 'Turnstile Gate'}
                </Button>
              )}
              <Button
                variant="outline"
                size={isInzan ? 'default' : 'sm'}
                onClick={() => setIsShiftHandoverOpen(true)}
                className={
                  isInzan
                    ? 'h-12 px-5 rounded-2xl text-sm font-bold gap-2'
                    : 'gap-1.5 font-medium border-primary/30 hover:bg-primary/5'
                }
              >
                <Clock className={isInzan ? 'w-4 h-4' : 'w-4 h-4 text-primary'} />
                Shift Handover
              </Button>
            </>
          )}

          <div className={isInzan ? 'flex items-center gap-2 bg-muted/50 h-12 px-3 rounded-2xl border' : 'flex items-center gap-2 bg-muted/50 p-1.5 rounded-lg border'}>
            <MapPin className="h-4 w-4 text-muted-foreground mx-2" />
            <select 
              className="bg-transparent border-none text-sm font-medium focus:ring-0 cursor-pointer pe-8"
              value={selectedBranch}
              onChange={(e) => {
                const branch = e.target.value as Branch;
                setSelectedBranch(branch);
                if (isKiosk) {
                  localStorage.setItem('kioskBranch', branch);
                }
              }}
            >
              {branches.map((b) => (
                <option key={b} value={b}>
                  {b}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* Live Floor Occupancy Banner */}
      {!isKiosk && (
        <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-xl border bg-card shadow-sm no-print">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2">
              <Users className="h-4 w-4 text-primary" />
              <span className="text-sm font-bold">
                Active Members Now: <span className="text-primary">{floorOccupancy.totalActive}</span>
              </span>
            </div>
            <Badge variant="secondary" className="text-xs font-semibold">
              Male: {floorOccupancy.male}
            </Badge>
            <Badge variant="secondary" className="text-xs font-semibold">
              Female: {floorOccupancy.female}
            </Badge>
            <Badge variant="outline" className="text-[10px] font-mono opacity-75">
              {stationFingerprint.fingerprintId}
            </Badge>
          </div>
          <div className="flex items-center gap-2">
            {checkedOutClientIds.size > 0 && (
              <Button
                variant="ghost"
                size="sm"
                className="h-7 text-xs"
                onClick={() => setCheckedOutClientIds(new Set())}
              >
                Restore ({checkedOutClientIds.size})
              </Button>
            )}
            <Button
              variant="outline"
              size="sm"
              className="h-8 text-xs font-semibold"
              onClick={handleAutoCheckOutFloor}
              disabled={floorOccupancy.totalActive === 0}
            >
              Auto Check-Out ({floorOccupancy.totalActive})
            </Button>
          </div>
        </div>
      )}

      {/* Hero Full-Width Check-In Bar */}
      <Card className="overflow-hidden border-2 border-primary/25 shadow-lg py-0 gap-0 no-print bg-card">
        <div className="bg-primary/5 border-b border-border/60 py-3 px-5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="flex items-center text-primary text-sm font-bold me-1">
              <Scan className="me-2 h-4 w-4 shrink-0" />
              {t('attendance.live_scanner')}
            </span>
            {!isKiosk && (
              <div className="flex flex-wrap items-center gap-1.5">
                {([
                  { id: 'member_id', label: 'Member ID', icon: User },
                  { id: 'qr_code', label: 'QR / Universal', icon: QrCode },
                  { id: 'invitation_id', label: 'Invitation ID', icon: Ticket },
                  { id: 'service_member_id', label: 'Service ID', icon: Briefcase },
                ] as const).map((mode) => {
                  const Icon = mode.icon;
                  const active = lookupMode === mode.id;
                  return (
                    <button
                      key={mode.id}
                      type="button"
                      onClick={() => {
                        setLookupMode(mode.id);
                        manualInputRef.current?.focus();
                      }}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold border transition-all ${
                        active
                          ? 'bg-primary text-primary-foreground border-primary shadow-sm'
                          : 'bg-background text-muted-foreground border-border hover:border-primary/40 hover:text-foreground'
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5 shrink-0" />
                      <span>{mode.label}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {!isKiosk && (
              <button
                type="button"
                data-compact="true"
                onClick={toggleAutoCheckInOnScan}
                className={`h-8 px-3 rounded-lg text-xs font-bold border transition-colors ${
                  autoCheckInOnScan
                    ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/40'
                    : 'bg-background text-muted-foreground border-border hover:text-foreground'
                }`}
              >
                Auto Check-in: {autoCheckInOnScan ? 'ON' : 'OFF'}
              </button>
            )}
            <Button
              size="sm"
              variant={isScanning ? 'destructive' : 'default'}
              className="h-8 px-3.5 text-xs font-bold shrink-0"
              onClick={() => setIsScanning((prev) => !prev)}
            >
              <Camera className="h-3.5 w-3.5 me-1.5" />
              {isScanning ? t('common.cancel') : t('attendance.start_camera')}
            </Button>
          </div>
        </div>

        <div className={isScanning ? 'relative w-full bg-black border-b overflow-hidden' : 'hidden'}>
          <div
            id="qr-reader"
            className="w-full min-h-[260px] overflow-hidden [&_video]:w-full [&_video]:h-auto [&_video]:object-cover"
          />
        </div>

        <div className="p-4 sm:p-6 space-y-4 bg-muted/15">
          <div className="flex flex-col sm:flex-row gap-3 items-stretch">
            <Input
              ref={manualInputRef}
              aria-label="Member ID"
              placeholder={
                lookupMode === 'qr_code'
                  ? 'Scan or Enter QR Code'
                  : lookupMode === 'invitation_id'
                  ? 'Invitation Code'
                  : lookupMode === 'service_member_id'
                  ? 'Service Member ID'
                  : t('attendance.enter_member_id')
              }
              className="min-w-0 flex-1 h-16 sm:h-20 text-2xl sm:text-3xl font-mono font-bold tracking-wider px-5 sm:px-6 rounded-xl border-2 border-primary/50 bg-background text-foreground placeholder:text-muted-foreground/60 placeholder:font-sans placeholder:text-xl sm:placeholder:text-2xl placeholder:font-medium focus-visible:border-primary focus-visible:ring-4 focus-visible:ring-primary/20 shadow-sm"
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  if (isRecordingRef.current) {
                    e.preventDefault();
                    return;
                  }
                  const val = e.currentTarget.value.trim();
                  if (pendingCheckinConfirmation && lastScannedMember && gatekeeperEval?.allowed) {
                    const prevCode = lastScannedCodeRef.current.code.trim().toLowerCase();
                    if (!val || val.toLowerCase() === prevCode) {
                      e.preventDefault();
                      void confirmManualCheckIn();
                      return;
                    }
                  }
                  if (val) {
                    handleScanSuccess(val);
                  } else if (pendingCheckinConfirmation && lastScannedMember && gatekeeperEval?.allowed) {
                    void confirmManualCheckIn();
                  }
                }
              }}
            />
            <Button
              variant="default"
              className="h-16 sm:h-20 px-8 sm:px-12 text-lg sm:text-xl font-bold rounded-xl shrink-0 shadow-md"
              disabled={isRecording}
              onClick={() => {
                if (isRecordingRef.current) return;
                handleScanSuccess(manualInputRef.current?.value || '');
              }}
            >
              <Scan className="me-2 h-5 w-5" />
              {t('attendance.find_member')}
            </Button>
          </div>

          <ActionProgressBar
            active={isRecording}
            label={processingLabel}
            sublabel="Saving to cloud & local cache…"
          />

          {!isKiosk && isInzan && lastCheckinDoneBanner && (
            <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-3 flex items-center justify-between gap-3 animate-in fade-in duration-200">
              <div className="flex items-center gap-2.5 min-w-0">
                <CheckCircle className="h-5 w-5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <div className="min-w-0 flex flex-wrap items-baseline gap-x-2">
                  <p className="text-sm font-bold text-emerald-700 dark:text-emerald-300 truncate">
                    Check-in Done ✓ — {lastCheckinDoneBanner.name} (#{lastCheckinDoneBanner.code})
                  </p>
                  <span className="text-xs text-muted-foreground">
                    {lastCheckinDoneBanner.time}
                  </span>
                </div>
              </div>
              <button
                type="button"
                data-compact="true"
                onClick={() => setLastCheckinDoneBanner(null)}
                className="h-7 w-7 inline-flex items-center justify-center rounded-lg text-xs text-muted-foreground hover:text-foreground hover:bg-black/5 dark:hover:bg-white/10 shrink-0"
                title="Dismiss"
              >
                ✕
              </button>
            </div>
          )}

          {lockerComboBanner && (
            <div
              className={`mt-2 rounded-xl border p-3.5 flex items-center justify-between gap-3 ${
                lockerComboBanner.error
                  ? 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                  : 'border-teal-500/40 bg-teal-500/10 text-teal-800 dark:text-teal-200'
              }`}
            >
              <div className="flex items-center gap-3 min-w-0">
                <KeyRound className="h-5 w-5 shrink-0" />
                <div className="min-w-0">
                  <p className="text-sm font-extrabold truncate">
                    {lockerComboBanner.memberName} — {lockerComboBanner.lockerName}
                    {lockerComboBanner.pin ? ` · PIN: ${lockerComboBanner.pin}` : ''}
                  </p>
                  {lockerComboBanner.error && (
                    <p className="text-xs opacity-90">{lockerComboBanner.error}</p>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {!lockerComboBanner.error && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-8 text-xs font-bold"
                    onClick={() => setActiveTab('lockers')}
                  >
                    Open Lockers
                  </Button>
                )}
                <button
                  type="button"
                  onClick={() => setLockerComboBanner(null)}
                  className="h-7 w-7 rounded-lg hover:bg-black/10 text-xs font-bold"
                  title="Dismiss"
                >
                  ✕
                </button>
              </div>
            </div>
          )}

          {/* Legacy non-Inzan Quick Photo Card */}
          {!isKiosk && !isInzan && lastScannedMember && (
            <div className="mt-2 pt-3 border-t border-border/70 flex flex-wrap items-center gap-4 bg-background/80 rounded-xl p-3.5 shadow-sm">
              {(() => {
                const m = lastScannedMember as any;
                const rawPhoto = String(m.photoURL || m.photoUrl || m.avatar || '').trim();
                const displayPhoto = resolveMemberPhotoUrl(rawPhoto, m.photoLocal, getTenantId());
                return (
                  <button
                    type="button"
                    onClick={() => {
                      setActiveClientId(lastScannedMember.id);
                      setActiveTab('clients');
                    }}
                    title={`Click to open ${lastScannedMember.name}'s full member profile`}
                    className="group relative h-24 w-24 sm:h-28 sm:w-28 rounded-2xl overflow-hidden border-2 border-primary/50 bg-muted flex items-center justify-center shadow-md hover:ring-4 hover:ring-primary/30 transition-all cursor-pointer shrink-0"
                  >
                    <User className="h-12 w-12 text-muted-foreground/50" />
                    {displayPhoto && (
                      <img
                        src={displayPhoto}
                        alt={lastScannedMember.name}
                        className="absolute inset-0 h-full w-full object-cover group-hover:scale-105 transition-transform duration-200"
                        onError={(e) => {
                          const el = e.currentTarget as HTMLImageElement;
                          const fallback = getMemberPhotoFallbackUrl(displayPhoto, m.photoLocal);
                          if (fallback && !el.dataset.triedFallback) {
                            el.dataset.triedFallback = '1';
                            el.src = fallback;
                            return;
                          }
                          el.style.display = 'none';
                        }}
                      />
                    )}
                    <div className="absolute inset-x-0 bottom-0 bg-black/70 text-white py-1 px-1.5 text-[10px] font-bold flex items-center justify-center gap-1">
                      <ExternalLink className="h-2.5 w-2.5 shrink-0" />
                      <span>Open</span>
                    </div>
                  </button>
                );
              })()}
              <div className="space-y-1">
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('clients');
                    setActiveClientId(lastScannedMember.id);
                  }}
                  className="text-lg font-black text-primary hover:underline flex items-center gap-1.5 cursor-pointer"
                  title="Click to open member account"
                >
                  <span>{lastScannedMember.name}</span>
                  <ExternalLink className="h-4 w-4 shrink-0" />
                </button>
                <p className="text-xs font-mono font-bold text-muted-foreground">
                  {getPreferredMemberCode(lastScannedMember, isInzan)
                    ? `#${getPreferredMemberCode(lastScannedMember, isInzan)}`
                    : lastScannedMember.id}
                  {lastScannedMember.phone ? ` · ${lastScannedMember.phone}` : ''}
                </p>
              </div>
            </div>
          )}

          {lockerComboBanner && (
            <div
              className={`mt-2 rounded-xl border p-3.5 flex items-center justify-between gap-3 ${
                lockerComboBanner.error
                  ? 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                  : 'border-teal-500/40 bg-teal-500/10 text-teal-800 dark:text-teal-200'
              }`}
            >
              <div className="flex items-center gap-3 min-w-0">
                <KeyRound className="h-5 w-5 shrink-0" />
                <div className="min-w-0">
                  <p className="text-sm font-extrabold truncate">
                    {lockerComboBanner.memberName} — {lockerComboBanner.lockerName}
                    {lockerComboBanner.pin ? ` · PIN: ${lockerComboBanner.pin}` : ''}
                  </p>
                  {lockerComboBanner.error && (
                    <p className="text-xs opacity-90">{lockerComboBanner.error}</p>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {!lockerComboBanner.error && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-8 text-xs font-bold"
                    onClick={() => setActiveTab('lockers')}
                  >
                    Open Lockers
                  </Button>
                )}
                <button
                  type="button"
                  onClick={() => setLockerComboBanner(null)}
                  className="h-7 w-7 rounded-lg hover:bg-black/10 text-xs font-bold"
                  title="Dismiss"
                >
                  ✕
                </button>
              </div>
            </div>
          )}
        </div>
      </Card>

      <div className="grid grid-cols-1 lg:grid-cols-12 items-start no-print gap-6">
        {/* Member Info / Result Section */}
        <div className={`${isKiosk ? 'lg:col-span-12' : 'lg:col-span-8'} ${isInzan ? 'space-y-5' : 'space-y-4'}`}>
          {error && (
            <div className="bg-red-600 border-2 border-red-700 text-white p-4 rounded-xl flex items-start justify-between gap-3 shadow-lg animate-in fade-in slide-in-from-top-2">
              <div className="flex items-start gap-3">
                <AlertCircle className="h-5 w-5 mt-0.5 shrink-0" />
                <div>
                  <p className="text-sm font-bold uppercase tracking-wide">Gatekeeper Alert</p>
                  <p className="text-sm font-medium text-white/95">{error}</p>
                </div>
              </div>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                className="h-7 px-2.5 text-xs font-bold shrink-0"
                onClick={() => clearCurrentCheckinCard(true)}
              >
                Next (Esc)
              </Button>
            </div>
          )}

          {lockerComboBanner && (
            <div
              className={`mt-2 rounded-xl border p-3.5 flex items-center justify-between gap-3 ${
                lockerComboBanner.error
                  ? 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                  : 'border-teal-500/40 bg-teal-500/10 text-teal-800 dark:text-teal-200'
              }`}
            >
              <div className="flex items-center gap-3 min-w-0">
                <KeyRound className="h-5 w-5 shrink-0" />
                <div className="min-w-0">
                  <p className="text-sm font-extrabold truncate">
                    {lockerComboBanner.memberName} — {lockerComboBanner.lockerName}
                    {lockerComboBanner.pin ? ` · PIN: ${lockerComboBanner.pin}` : ''}
                  </p>
                  {lockerComboBanner.error && (
                    <p className="text-xs opacity-90">{lockerComboBanner.error}</p>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {!lockerComboBanner.error && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-8 text-xs font-bold"
                    onClick={() => setActiveTab('lockers')}
                  >
                    Open Lockers
                  </Button>
                )}
                <button
                  type="button"
                  onClick={() => setLockerComboBanner(null)}
                  className="h-7 w-7 rounded-lg hover:bg-black/10 text-xs font-bold"
                  title="Dismiss"
                >
                  ✕
                </button>
              </div>
            </div>
          )}

          {successMessage && (
            <div className="bg-green-600 border-2 border-green-700 text-white p-4 rounded-xl flex items-start gap-3 shadow-lg animate-in fade-in slide-in-from-top-2">
              <CheckCircle className="h-5 w-5 mt-0.5 shrink-0" />
              <div>
                <p className="text-sm font-bold uppercase tracking-wide">Check-in Done</p>
                <p className="text-sm font-medium text-white/95">{successMessage}</p>
              </div>
            </div>
          )}

          {lockerComboBanner && (
            <div
              className={`mt-2 rounded-xl border p-3.5 flex items-center justify-between gap-3 ${
                lockerComboBanner.error
                  ? 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                  : 'border-teal-500/40 bg-teal-500/10 text-teal-800 dark:text-teal-200'
              }`}
            >
              <div className="flex items-center gap-3 min-w-0">
                <KeyRound className="h-5 w-5 shrink-0" />
                <div className="min-w-0">
                  <p className="text-sm font-extrabold truncate">
                    {lockerComboBanner.memberName} — {lockerComboBanner.lockerName}
                    {lockerComboBanner.pin ? ` · PIN: ${lockerComboBanner.pin}` : ''}
                  </p>
                  {lockerComboBanner.error && (
                    <p className="text-xs opacity-90">{lockerComboBanner.error}</p>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {!lockerComboBanner.error && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-8 text-xs font-bold"
                    onClick={() => setActiveTab('lockers')}
                  >
                    Open Lockers
                  </Button>
                )}
                <button
                  type="button"
                  onClick={() => setLockerComboBanner(null)}
                  className="h-7 w-7 rounded-lg hover:bg-black/10 text-xs font-bold"
                  title="Dismiss"
                >
                  ✕
                </button>
              </div>
            </div>
          )}

          {lastScannedMember ? (
            <Card className={`border-2 border-green-500/20 shadow-xl animate-in zoom-in-95 duration-200 ${isInzan ? 'p-1 sm:p-2' : ''}`}>
              <CardHeader className={`${isInzan ? 'pb-4 space-y-4' : 'pb-2 space-y-2.5'}`}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2 mb-1.5">
                      <Badge
                        className={`w-fit ${
                          gatekeeperEval && !gatekeeperEval.allowed
                            ? 'bg-destructive hover:bg-destructive/90'
                            : alreadyCheckedInToday
                            ? 'bg-rose-600 hover:bg-rose-700 text-white'
                            : pendingCheckinConfirmation
                            ? 'bg-amber-500 hover:bg-amber-600 text-white'
                            : 'bg-green-500 hover:bg-green-600'
                        }`}
                      >
                        {gatekeeperEval && !gatekeeperEval.allowed
                          ? `Blocked: ${gatekeeperEval.denialReasonCode}`
                          : alreadyCheckedInToday
                          ? 'Already Checked In Today'
                          : pendingCheckinConfirmation
                          ? 'Preview — Confirm Check-In'
                          : 'Check-in Done'}
                      </Badge>
                      {(() => {
                        const prefCode = getPreferredMemberCode(lastScannedMember, isInzan);
                        const meta = getInzanMemberCodeMeta(prefCode);
                        return prefCode ? (
                          <Badge variant="outline" className={`font-mono text-xs font-bold ${meta ? meta.badgeClass : ''}`}>
                            #{prefCode}{meta ? ` · ${meta.prefix}` : ''}
                          </Badge>
                        ) : null;
                      })()}
                      {(lastScannedMember as any)?._fromBackupSnapshot && (
                        <Badge variant="outline" className="bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/35 text-[10px] font-bold">
                          Cloud Backup Verification (Read-Only)
                        </Badge>
                      )}
                    </div>
                    <CardTitle className="text-2xl sm:text-3xl font-bold">
                      <button
                        type="button"
                        onClick={() => {
                          setActiveTab('clients');
                          setActiveClientId(lastScannedMember.id);
                        }}
                        className="text-left hover:text-primary hover:underline inline-flex items-center gap-2 cursor-pointer transition-colors"
                        title={`Click to open ${lastScannedMember.name}'s account`}
                      >
                        <span>{lastScannedMember.name}</span>
                        <ExternalLink className="h-4 w-4 text-primary shrink-0" />
                      </button>
                    </CardTitle>
                  </div>
                  {!isKiosk && (
                    <div className="flex flex-wrap items-center gap-2">
                      {pendingCheckinConfirmation && gatekeeperEval?.allowed && !alreadyCheckedInToday && (
                        <>
                          <Button
                            type="button"
                            size="sm"
                            disabled={isRecording}
                            onClick={() => void confirmManualCheckIn(lastScannedMember, gatekeeperEval, turnstileEval, false)}
                            className="h-9 px-4 text-xs font-extrabold gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white shadow-md"
                          >
                            <CheckCircle className="h-4 w-4" />
                            {isRecording ? 'Checking In...' : 'Confirm Check-In (Enter)'}
                          </Button>
                          {isInzan && (
                            <Button
                              type="button"
                              size="sm"
                              disabled={isRecording}
                              onClick={() => void confirmManualCheckIn(lastScannedMember, gatekeeperEval, turnstileEval, true)}
                              className="h-9 px-3.5 text-xs font-extrabold gap-1.5 bg-teal-600 hover:bg-teal-700 text-white shadow-md"
                            >
                              <KeyRound className="h-4 w-4" />
                              Check In + Assign Locker
                            </Button>
                          )}
                        </>
                      )}
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setActiveTab('clients');
                          setActiveClientId(lastScannedMember.id);
                        }}
                        className="h-8 text-xs font-bold gap-1.5 border-primary/40 text-primary hover:bg-primary/10"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                        Open Account
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => clearCurrentCheckinCard(true)}
                        className="h-8 text-xs font-bold text-muted-foreground hover:text-foreground gap-1"
                        title="Clear card and enter next Member ID (Esc)"
                      >
                        <X className="h-3.5 w-3.5" />
                        Next (Esc)
                      </Button>
                    </div>
                  )}
                </div>
                {!isKiosk && (
                  <MemberPhotoCapture
                    client={lastScannedMember}
                    onUpdateClient={updateClient}
                    onPhotoSaved={(url) =>
                      setLastScannedMember((prev: any) => (prev ? { ...prev, photoURL: url } : prev))
                    }
                    onPhotoClick={() => {
                      setActiveTab('clients');
                      setActiveClientId(lastScannedMember.id);
                    }}
                    size={isInzan ? '2xl' : 'xl'}
                    showMissingAlert={true}
                    staffName={currentUser?.name || currentUser?.email || 'Reception'}
                  />
                )}
                {/* Member Portal Status & 1-Click Front Desk Activation + Password Reset (non-Inzan check-in view; Inzan lives in Member Account) */}
                {!isKiosk && !isInzan && (
                  <div className="p-2.5 rounded-xl border border-indigo-500/30 bg-indigo-500/5 flex flex-wrap items-center justify-between gap-2">
                    <div className="space-y-0.5 text-left">
                      <div className="flex items-center gap-2">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-indigo-600 dark:text-indigo-400">
                          Member App / Portal
                        </span>
                        {lastScannedMember.portalUserId ? (
                          <Badge className="bg-emerald-600 text-white text-[10px] h-4 px-1.5 font-bold">
                            Active
                          </Badge>
                        ) : (
                          <Badge variant="outline" className="text-[10px] h-4 px-1.5 font-bold border-amber-500/40 text-amber-600">
                            Not Activated
                          </Badge>
                        )}
                      </div>
                      <p className="text-[11px] font-mono text-muted-foreground">
                        Login ID: <strong className="text-foreground">#{lastScannedMember.memberId || lastScannedMember.id}</strong>
                        {lastScannedMember.phone ? (
                          <> · Phone: <strong className="text-foreground">{lastScannedMember.phone}</strong></>
                        ) : null}
                        {' '}· Default Pass: <strong className="text-foreground">12345678</strong>
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {!lastScannedMember.portalUserId && (
                        <Button
                          type="button"
                          size="sm"
                          disabled={isActivatingMemberPortal || isResettingMemberPassword}
                          onClick={async () => {
                            const effMemberId = String(lastScannedMember.memberId || lastScannedMember.id).replace(/^#/, '');
                            setIsActivatingMemberPortal(true);
                            try {
                              const { uid } = await createClientAccount(
                                lastScannedMember.id,
                                effMemberId,
                                lastScannedMember.name,
                                lastScannedMember.phone
                              );
                              setLastScannedMember((prev: any) => (prev ? { ...prev, portalUserId: uid } : prev));
                              toast.success(
                                `Member Portal activated for ${lastScannedMember.name}! Login ID: #${effMemberId} | Default Password: 12345678`
                              );
                            } catch (err: any) {
                              console.error('Failed to activate member portal:', err);
                              toast.error(err?.message || 'Failed to activate member portal');
                            } finally {
                              setIsActivatingMemberPortal(false);
                            }
                          }}
                          className="h-7 px-3 text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white gap-1.5"
                        >
                          <Unlock className="h-3.5 w-3.5" />
                          {isActivatingMemberPortal ? 'Activating...' : 'Activate Member Portal'}
                        </Button>
                      )}
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={isResettingMemberPassword || isActivatingMemberPortal}
                        onClick={async () => {
                          const effMemberId = String(lastScannedMember.memberId || lastScannedMember.id).replace(/^#/, '');
                          setIsResettingMemberPassword(true);
                          try {
                            const { uid } = await resetClientPortalPassword(
                              lastScannedMember.id,
                              effMemberId,
                              lastScannedMember.name,
                              lastScannedMember.portalUserId,
                              lastScannedMember.phone
                            );
                            setLastScannedMember((prev: any) => (prev ? { ...prev, portalUserId: uid } : prev));
                            toast.success(
                              `Portal password reset to 12345678 for ${lastScannedMember.name} (Login ID: #${effMemberId})`
                            );
                          } catch (err: any) {
                            console.error('Failed to reset member portal password:', err);
                            toast.error(err?.message || 'Failed to reset member portal password');
                          } finally {
                            setIsResettingMemberPassword(false);
                          }
                        }}
                        className="h-7 px-2.5 text-xs font-bold border-indigo-500/40 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-500/10 gap-1"
                        title="Reset member portal password to 12345678"
                      >
                        <RotateCcw className={`h-3 w-3 ${isResettingMemberPassword ? 'animate-spin' : ''}`} />
                        {isResettingMemberPassword ? 'Resetting...' : 'Reset Password (12345678)'}
                      </Button>
                    </div>
                  </div>
                )}
              </CardHeader>
              <CardContent className="space-y-4">
                {/* Stage 1: Multi-Package Selector */}
                {gatekeeperEval?.hasMultiplePackages && (
                  <div className="p-3 rounded-xl border bg-muted/40 space-y-2">
                    <Label className="text-xs font-bold uppercase text-primary">
                      Select Active Package for Check-In ({gatekeeperEval.activePackages.length})
                    </Label>
                    <div className="flex flex-wrap gap-1.5">
                      {gatekeeperEval.activePackages.map((pkg) => (
                        <button
                          key={pkg.id || pkg.packageName}
                          type="button"
                          onClick={() => setSelectedPackageName(pkg.packageName)}
                          className={`px-2.5 py-1 rounded-lg text-xs font-bold border transition-all ${
                            selectedPackageName === pkg.packageName
                              ? 'bg-primary text-primary-foreground border-primary'
                              : 'bg-background border-border hover:border-primary/50'
                          }`}
                        >
                          {pkg.packageName}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Stage 2: Freeze Interception with 1-Click Break Freeze */}
                {gatekeeperEval?.isFrozen && (
                  <div className="bg-blue-600/10 border-2 border-blue-500/40 text-blue-700 dark:text-blue-300 p-3.5 rounded-xl space-y-2.5">
                    <div className="flex items-start gap-2.5">
                      <Unlock className="h-5 w-5 shrink-0 mt-0.5" />
                      <div>
                        <p className="text-xs font-extrabold uppercase tracking-wide">
                          Membership Frozen / On Hold
                        </p>
                        <p className="text-xs mt-0.5">
                          {gatekeeperEval.freezeReason
                            ? `Reason: ${gatekeeperEval.freezeReason}`
                            : 'This member is currently in a freeze window.'}
                        </p>
                      </div>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      className="w-full bg-blue-600 hover:bg-blue-700 text-white font-bold gap-1.5"
                      onClick={handleBreakFreezeAndCheckin}
                      disabled={isRecording}
                    >
                      <Unlock className="h-4 w-4" />
                      Break / Cancel Freeze & Check In Now
                    </Button>
                  </div>
                )}

                {/* Stage 3: Overdue Installment / Debt Alert */}
                {gatekeeperEval?.hasOverdueDebt && (
                  <div className="bg-rose-500/10 border-2 border-rose-500/40 text-rose-700 dark:text-rose-300 p-3.5 rounded-xl flex items-center justify-between gap-2">
                    <div className="flex items-start gap-2.5">
                      <CreditCard className="h-5 w-5 shrink-0 mt-0.5" />
                      <div>
                        <p className="text-xs font-extrabold uppercase tracking-wide">
                          Member Must Pay Installment / Debt
                        </p>
                        <p className="text-xs font-bold mt-0.5">
                          Remaining Balance: LE {gatekeeperEval.unpaidAmount.toLocaleString()}
                        </p>
                      </div>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="border-rose-500/50 text-rose-700 dark:text-rose-300 text-xs font-bold shrink-0"
                      onClick={() => setActiveTab('debtors')}
                    >
                      Pay Debt
                    </Button>
                  </div>
                )}

                {/* Stage 4: Sticky Reception Note */}
                {gatekeeperEval?.stickyNote && (
                  <div className="bg-amber-500/10 border border-amber-500/40 text-amber-800 dark:text-amber-200 p-3 rounded-xl flex items-start gap-2.5">
                    <MessageSquare className="h-4 w-4 shrink-0 mt-0.5" />
                    <div className="text-xs min-w-0 max-h-56 overflow-y-auto pr-1 leading-relaxed">
                      <span className="font-bold uppercase block">Front-Desk Note:</span>
                      <div className="mt-1 space-y-1">
                        {formatReceptionNote(gatekeeperEval.stickyNote).map((line, index) => (
                          <p key={`${index}-${line.slice(0, 24)}`} className="break-words">
                            {line.startsWith('[') ? line : `• ${line}`}
                          </p>
                        ))}
                      </div>
                    </div>
                  </div>
                )}

                {(lastScannedMember.status === 'Nearly Expired' || (typeof lastScannedMember.sessionsRemaining === 'number' && lastScannedMember.sessionsRemaining > 0 && lastScannedMember.sessionsRemaining <= 3)) && (
                  <div className="bg-amber-500 border-2 border-amber-600 text-white p-3 rounded-xl flex items-start gap-3 shadow">
                    <AlertTriangle className="h-5 w-5 mt-0.5 shrink-0" />
                    <div>
                      <p className="text-sm font-bold uppercase tracking-wide">Nearly Expired</p>
                      <p className="text-sm font-medium text-white/95">
                        {lastScannedMember.status === 'Nearly Expired'
                          ? 'Membership is nearing its expiry date. Remind the member to renew.'
                          : `Only ${lastScannedMember.sessionsRemaining} sessions remaining. Remind the member to renew.`}
                      </p>
                    </div>
                  </div>
                )}
                {(() => {
                  const m = lastScannedMember as any;
                  const allClientPkgs: any[] = Array.isArray(m.packages) ? m.packages : [];
                  const isSecondaryLike = (p: any) => {
                    const nm = String(p?.packageName || '').toLowerCase();
                    return (
                      p?.hierarchy === 'Secondary' ||
                      nm.includes('pt') ||
                      nm.includes('private') ||
                      nm.includes('complimentary') ||
                      nm.includes('session')
                    );
                  };
                  const todayIsoStr = new Date().toISOString().slice(0, 10);
                  const primaryPkg =
                    allClientPkgs.find(
                      (p) =>
                        (p.status === 'Active' || p.status === 'Hold') &&
                        !isSecondaryLike(p) &&
                        !p.isQueuedRenewal &&
                        (!p.startDate || String(p.startDate).slice(0, 10) <= todayIsoStr)
                    ) ||
                    allClientPkgs.find((p) => (p.status === 'Active' || p.status === 'Hold') && !isSecondaryLike(p)) ||
                    allClientPkgs.find((p) => !isSecondaryLike(p)) ||
                    allClientPkgs[0] ||
                    null;
                  const secondaryPkg =
                    allClientPkgs.find(
                      (p) => p !== primaryPkg && (p.status === 'Active' || p.status === 'Hold') && isSecondaryLike(p)
                    ) ||
                    allClientPkgs.find((p) => p !== primaryPkg) ||
                    null;

                  const resolvedPkgName =
                    primaryPkg?.packageName ||
                    m.primaryPackageName ||
                    selectedPackageName ||
                    m.packageType ||
                    '—';
                  const catPkg = (packages || []).find(
                    (cp) => (cp.name || '').trim().toLowerCase() === String(resolvedPkgName).trim().toLowerCase()
                  );

                  const rawStart =
                    primaryPkg?.startDate ||
                    m.startDate ||
                    m.joinDate ||
                    (m.createdAt ? String(m.createdAt).slice(0, 10) : '');
                  const pkgStartDateStr = rawStart ? String(rawStart).slice(0, 10) : '—';

                  let rawEnd = primaryPkg?.endDate || m.membershipExpiry || '';
                  if (!rawEnd && rawStart) {
                    const startMs = new Date(rawStart).getTime();
                    if (!isNaN(startMs)) {
                      const lowerPkg = String(resolvedPkgName).toLowerCase();
                      const inferredDays =
                        catPkg?.expiryDays ||
                        (lowerPkg.includes('annual') || lowerPkg.includes('365') || lowerPkg.includes('12') || (lowerPkg.includes('year') && !lowerPkg.includes('half'))
                          ? 365
                          : lowerPkg.includes('half') || lowerPkg.includes('180') || lowerPkg.includes('6')
                          ? 180
                          : lowerPkg.includes('quarter') || lowerPkg.includes('90') || lowerPkg.includes('3')
                          ? 90
                          : 30);
                      rawEnd = new Date(startMs + inferredDays * 86400000).toISOString().slice(0, 10);
                    }
                  }
                  const pkgEndDateStr = rawEnd ? String(rawEnd).slice(0, 10) : '—';

                  let daysLeft = 0;
                  if (rawEnd) {
                    const endMs = new Date(rawEnd).getTime();
                    const startMs = rawStart ? new Date(rawStart).getTime() : NaN;
                    const nowMs = Date.now();
                    if (!isNaN(endMs)) {
                      if (!isNaN(startMs) && startMs > nowMs + 86400000) {
                        const rawPkgDays = Math.max(0, Math.round((endMs - startMs) / 86400000));
                        const lowerPkg = String(resolvedPkgName).toLowerCase();
                        const isAnnual =
                          lowerPkg.includes('annual') ||
                          lowerPkg.includes('year') ||
                          lowerPkg.includes('12') ||
                          lowerPkg.includes('basic') ||
                          lowerPkg.includes('premium') ||
                          (rawPkgDays >= 360 && rawPkgDays <= 370);
                        daysLeft = isAnnual ? Math.min(365, rawPkgDays) : rawPkgDays;
                      } else {
                        daysLeft = Math.max(0, Math.ceil((endMs - nowMs) / 86400000));
                      }
                    }
                  } else if (typeof m.daysRemaining === 'number' && m.daysRemaining > 0) {
                    daysLeft = m.daysRemaining;
                  }

                  const hasActiveFreezeWindow =
                    m.freezeEndDate && String(m.freezeEndDate).slice(0, 10) >= todayIsoStr &&
                    (!m.freezeStartDate || String(m.freezeStartDate).slice(0, 10) <= todayIsoStr);

                  const isMemberFrozen =
                    m.status === 'Hold' ||
                    Boolean(hasActiveFreezeWindow) ||
                    Boolean(gatekeeperEval?.isFrozen) ||
                    primaryPkg?.status === 'Hold' ||
                    Boolean(primaryPkg?.isOnHold);

                  // Parse "(3 Sessions" from Secondary Package name if sessionsTotal wasn't explicitly set
                  const secNameMatch = String(secondaryPkg?.packageName || '').match(/(\d+)\s*session/i);
                  const parsedSecSessions = secNameMatch ? parseInt(secNameMatch[1] || '0', 10) : 0;

                  const secPaidTot = Number(
                    m.paidPtSessionsTotal ??
                      (typeof secondaryPkg?.sessionsTotal === 'number' && secondaryPkg.sessionsTotal > 0
                        ? secondaryPkg.sessionsTotal
                        : parsedSecSessions) ??
                      0
                  );
                  const secPaidRem = Number(
                    m.paidPtSessionsRemaining ??
                      (typeof secondaryPkg?.sessionsRemaining === 'number' && secondaryPkg.sessionsRemaining < 300
                        ? secondaryPkg.sessionsRemaining
                        : Math.max(0, secPaidTot - Number(m.paidPtSessionsUsed ?? 0)))
                  );
                  const paidPtTot = Math.max(secPaidTot, secPaidRem);
                  const paidPtRem = Math.max(0, secPaidRem);

                  let rawFreePtTot = Number(
                    m.freePtSessionsTotal ??
                      m.freePtSessions ??
                      primaryPkg?.benefits?.freePtSessions ??
                      (m as any).benefits?.freePtSessions ??
                      catPkg?.benefits?.freePtSessions ??
                      (catPkg as any)?.freePtSessions ??
                      0
                  );
                  let rawInvTot = Number(
                    m.invitationsTotal ??
                      primaryPkg?.benefits?.guestInvitations ??
                      (m as any).guestInvitations ??
                      (m as any).benefits?.guestInvitations ??
                      catPkg?.benefits?.guestInvitations ??
                      (catPkg as any)?.guestInvitations ??
                      0
                  );
                  let rawFreezeTot = Number(
                    m.freezeAllowanceDays ??
                      primaryPkg?.benefits?.freezeAllowanceDays ??
                      (m as any).benefits?.freezeAllowanceDays ??
                      catPkg?.benefits?.freezeAllowanceDays ??
                      (catPkg as any)?.freezeAllowanceDays ??
                      0
                  );

                  if (rawFreezeTot === 0 && rawInvTot === 0 && rawFreePtTot === 0) {
                    const pkgStr = String(resolvedPkgName).toLowerCase();
                    if (pkgStr.includes('365') || pkgStr.includes('12') || pkgStr.includes('annual') || (pkgStr.includes('year') && !pkgStr.includes('half'))) {
                      rawFreezeTot = 30; rawInvTot = 10; rawFreePtTot = 2;
                    } else if (pkgStr.includes('180') || pkgStr.includes('half') || pkgStr.includes('6') || pkgStr.includes('semester')) {
                      rawFreezeTot = 15; rawInvTot = 5; rawFreePtTot = 1;
                    } else if (pkgStr.includes('3') || pkgStr.includes('quarter') || pkgStr.includes('90')) {
                      rawFreezeTot = 7; rawInvTot = 2; rawFreePtTot = 1;
                    } else if (pkgStr.includes('1') || pkgStr.includes('month') || pkgStr.includes('30')) {
                      rawFreezeTot = 0; rawInvTot = 1; rawFreePtTot = 0;
                    }
                  }

                  const freePtUsed = Number(
                    m.freePtSessionsUsed ??
                      primaryPkg?.benefits?.freePtSessionsUsed ??
                      (m as any).benefits?.freePtSessionsUsed ??
                      0
                  );
                  const freePtRem = Number(
                    m.freePtSessionsRemaining ??
                      m.ptSessionsRemaining ??
                      Math.max(0, rawFreePtTot - freePtUsed)
                  );
                  const freePtTot = Math.max(rawFreePtTot, freePtRem + freePtUsed);

                  const invUsed = Number((m as any).invitationsUsed ?? primaryPkg?.benefits?.invitationsUsed ?? 0);
                  const invRem = Number(
                    m.invitationsRemaining ??
                      (m as any).guestInvitesRemaining ??
                      Math.max(0, rawInvTot - invUsed)
                  );
                  const invTot = Math.max(rawInvTot, invRem + invUsed);

                  const freezeUsed = Number(
                    m.freezeDaysUsed ??
                      primaryPkg?.freezeDaysUsed ??
                      primaryPkg?.benefits?.freezeDaysUsed ??
                      (m as any).benefits?.freezeDaysUsed ??
                      0
                  );
                  const freezeRem = Number(
                    m.freezeDaysRemaining ??
                      m.freezeCoins ??
                      Math.max(0, rawFreezeTot - freezeUsed)
                  );
                  const freezeTot = Math.max(rawFreezeTot, freezeRem + freezeUsed);
                  const secondaryName =
                    m.secondaryPackageName || secondaryPkg?.packageName || '';

                  return (
                    <div className="space-y-3">
                      {/* Renewal Countdown & Membership Status Banner */}
                      <div
                        className={`flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl border text-xs font-bold ${
                          isMemberFrozen
                            ? 'bg-cyan-500/15 border-cyan-500/40 text-cyan-700 dark:text-cyan-300'
                            : m.status === 'Expired' || (rawEnd && daysLeft <= 0)
                            ? 'bg-destructive/15 border-destructive/40 text-destructive'
                            : daysLeft <= 7
                            ? 'bg-amber-500/15 border-amber-500/40 text-amber-700 dark:text-amber-300'
                            : 'bg-emerald-500/15 border-emerald-500/40 text-emerald-700 dark:text-emerald-300'
                        }`}
                      >
                        <div className="flex items-center gap-2">
                          <CalendarDays className="h-4 w-4 shrink-0" />
                          <span>
                            {isMemberFrozen
                              ? `❄️ Frozen / On Hold (${daysLeft} Days Remaining)`
                              : m.status === 'Expired' || (rawEnd && daysLeft <= 0)
                              ? '🔴 Expired — 0 Days Remaining (Renewal Required)'
                              : daysLeft <= 7
                              ? `🟠 Renew Soon — ${daysLeft} Day${daysLeft === 1 ? '' : 's'} Remaining to Renew`
                              : `🟢 Active — ${daysLeft} Day${daysLeft === 1 ? '' : 's'} Remaining to Renew`}
                          </span>
                        </div>
                        <Badge
                          variant="outline"
                          className="font-mono text-[10px] bg-background/80 border-current"
                        >
                          {pkgStartDateStr} → {pkgEndDateStr}
                        </Badge>
                      </div>

                      {/* Member Core Details + Package Start & End Dates Grid */}
                      <div className={`grid grid-cols-2 sm:grid-cols-3 rounded-xl border bg-background/60 ${isInzan ? 'gap-4 p-4' : 'gap-3 p-3'}`}>
                        <div className="space-y-0.5">
                          <Label className="text-[10px] text-muted-foreground uppercase font-bold tracking-wider">
                            {t('attendance.member_id')}
                          </Label>
                          <p className="font-mono text-sm font-bold">
                            {(() => {
                              const prefCode = getPreferredMemberCode(lastScannedMember, isInzan);
                              return prefCode ? `#${prefCode}` : '—';
                            })()}
                          </p>
                        </div>
                        <div className="space-y-0.5">
                          <Label className="text-[10px] text-muted-foreground uppercase font-bold tracking-wider">
                            {t('attendance.status')}
                          </Label>
                          <div>
                            <Badge
                              variant={
                                isMemberFrozen
                                  ? 'outline'
                                  : lastScannedMember.status === 'Active'
                                  ? 'secondary'
                                  : 'destructive'
                              }
                              className={`text-[10px] font-bold ${
                                isMemberFrozen
                                  ? 'bg-cyan-500/15 text-cyan-600 dark:text-cyan-400 border-cyan-500/40'
                                  : ''
                              }`}
                            >
                              {isMemberFrozen
                                ? 'On Hold / Frozen'
                                : lastScannedMember.status === 'Active'
                                ? t('members.tabs.active')
                                : lastScannedMember.status === 'Expired'
                                ? t('members.tabs.expired')
                                : lastScannedMember.status}
                            </Badge>
                          </div>
                        </div>
                        <div className="space-y-0.5">
                          <Label className="text-[10px] text-muted-foreground uppercase font-bold tracking-wider">
                            Visits / Sessions Left
                          </Label>
                          {lastScannedMember.sessionsRemaining === 'unlimited' ? (
                            <p className="text-sm font-extrabold text-emerald-600">
                              ∞ {t('attendance.unlimited')}
                            </p>
                          ) : (
                            <p
                              className={`text-sm font-extrabold ${
                                Number(lastScannedMember.sessionsRemaining) <= 0
                                  ? 'text-destructive'
                                  : 'text-green-600'
                              }`}
                            >
                              {lastScannedMember.sessionsRemaining} visits
                            </p>
                          )}
                        </div>
                        <div className="space-y-0.5">
                          <Label className="text-[10px] text-muted-foreground uppercase font-bold tracking-wider">
                            Package Start Date
                          </Label>
                          <p className="font-mono text-xs font-bold text-foreground">
                            {pkgStartDateStr}
                          </p>
                        </div>
                        <div className="space-y-0.5">
                          <Label className="text-[10px] text-muted-foreground uppercase font-bold tracking-wider">
                            Package End Date
                          </Label>
                          <p className="font-mono text-xs font-bold text-foreground">
                            {pkgEndDateStr}
                          </p>
                        </div>
                        <div className="space-y-0.5">
                          <Label className="text-[10px] text-muted-foreground uppercase font-bold tracking-wider">
                            Days to Renew
                          </Label>
                          <p
                            className={`font-mono text-xs font-black ${
                              daysLeft <= 0
                                ? 'text-destructive'
                                : daysLeft <= 7
                                ? 'text-amber-500'
                                : 'text-emerald-600 dark:text-emerald-400'
                            }`}
                          >
                            {daysLeft} Days Left
                          </p>
                        </div>
                      </div>

                      {/* Primary & Secondary Package + Interactive PT Deduction & Freeze/Unfreeze Tiles */}
                      <div className={`rounded-xl border border-border/60 bg-muted/20 ${isInzan ? 'p-4 space-y-4' : 'p-3 space-y-2.5'}`}>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                          <div className="p-2.5 rounded-lg bg-background border border-emerald-500/25 space-y-1 min-w-0">
                            <div className="flex flex-wrap items-center justify-between gap-1">
                              <span className="text-[10px] font-bold uppercase text-emerald-600 dark:text-emerald-400">
                                Primary Package
                              </span>
                              <Badge
                                variant="outline"
                                className={`text-[9px] h-4 px-1.5 font-bold shrink-0 ${
                                  daysLeft <= 0
                                    ? 'border-destructive/40 text-destructive'
                                    : daysLeft <= 7
                                    ? 'border-amber-500/40 text-amber-500'
                                    : 'border-emerald-500/40 text-emerald-600 dark:text-emerald-400'
                                }`}
                              >
                                {daysLeft}d to renew
                              </Badge>
                            </div>
                            <span className="font-bold text-foreground truncate block" title={resolvedPkgName}>
                              {resolvedPkgName}
                            </span>
                            <span className="text-[10px] font-mono text-muted-foreground block leading-relaxed">
                              Start: <strong className="text-foreground">{pkgStartDateStr}</strong> • End:{' '}
                              <strong className="text-foreground">{pkgEndDateStr}</strong>
                            </span>
                          </div>
                          <div className="p-2.5 rounded-lg bg-background border border-blue-500/25 space-y-1 min-w-0">
                            <div className="flex flex-wrap items-center justify-between gap-1">
                              <span className="text-[10px] font-bold uppercase text-blue-600 dark:text-blue-400">
                                Secondary Package
                              </span>
                              {secondaryPkg?.endDate && (
                                <span className="text-[9px] font-mono text-muted-foreground shrink-0">
                                  End: {String(secondaryPkg.endDate).slice(0, 10)}
                                </span>
                              )}
                            </div>
                            <span className="font-bold text-foreground truncate block" title={secondaryName || 'No Secondary Package'}>
                              {secondaryName || 'No Secondary Package'}
                            </span>
                            <span className="text-[10px] text-muted-foreground block leading-relaxed">
                              {paidPtTot > 0
                                ? `Paid PT: ${paidPtRem} / ${paidPtTot} sessions left`
                                : secondaryPkg?.startDate
                                ? `Start: ${String(secondaryPkg.startDate).slice(0, 10)}`
                                : 'Add-on / PT Tier'}
                            </span>
                          </div>
                        </div>

                        {/* Quick Desk Actions toggle on Inzan for breathing room (always shown on Strike / auto-open if needed) */}
                        {isInzan && !isKiosk && (
                          <div className="flex items-center justify-between pt-1">
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => setShowDeskActions((prev) => !prev)}
                              className="h-8 text-xs font-semibold gap-1.5"
                            >
                              {showDeskActions ? 'Hide Desk Actions' : 'Quick Desk Actions (Freeze / PT / Guest Pass)'}
                            </Button>
                            <span className="text-[11px] font-mono text-muted-foreground">
                              PT: {paidPtRem} paid · {freePtRem} free · Freeze: {freezeRem}d
                            </span>
                          </div>
                        )}

                        {/* 4 Interactive Entitlement & Action Tiles (Paid PT, Free PT, Invites, Freeze Days) */}
                        {(!isInzan || isKiosk || showDeskActions || isMemberFrozen || isQuickFreezeOpen || isGuestInviteOpen) && (
                        <>
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center text-xs">
                          {/* Tile 1: Paid PT + Direct -1 Deduct Button */}
                          <div className="p-2.5 rounded-lg bg-background border border-blue-500/25 flex flex-col justify-between gap-2 min-w-0">
                            <div className="space-y-0.5">
                              <span className="text-[9px] uppercase text-muted-foreground font-bold block tracking-tight">
                                Paid PT
                              </span>
                              <span className="font-black text-sm text-blue-500 block leading-tight">
                                {paidPtRem} / {paidPtTot}
                              </span>
                            </div>
                            {!isKiosk && (
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                disabled={isCheckinActionBusy || paidPtRem <= 0}
                                onClick={() => handleDeductCheckinPtSession('paid', paidPtRem, paidPtTot)}
                                className="h-7 px-2 text-[10px] font-bold border-blue-500/40 text-blue-600 dark:text-blue-400 hover:bg-blue-500/15 w-full gap-1 whitespace-nowrap"
                              >
                                <Minus className="h-2.5 w-2.5 shrink-0" />
                                <span className="truncate">Deduct PT</span>
                              </Button>
                            )}
                          </div>

                          {/* Tile 2: Free PT + Direct -1 Deduct Button */}
                          <div className="p-2.5 rounded-lg bg-background border border-purple-500/25 flex flex-col justify-between gap-2 min-w-0">
                            <div className="space-y-0.5">
                              <span className="text-[9px] uppercase text-muted-foreground font-bold block tracking-tight">
                                Free PT
                              </span>
                              <span className="font-black text-sm text-purple-500 block leading-tight">
                                {freePtRem} / {freePtTot}
                              </span>
                            </div>
                            {!isKiosk && (
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                disabled={isCheckinActionBusy || freePtRem <= 0}
                                onClick={() => handleDeductCheckinPtSession('free', freePtRem, freePtTot)}
                                className="h-7 px-2 text-[10px] font-bold border-purple-500/40 text-purple-600 dark:text-purple-400 hover:bg-purple-500/15 w-full gap-1 whitespace-nowrap"
                              >
                                <Minus className="h-2.5 w-2.5 shrink-0" />
                                <span className="truncate">Deduct PT</span>
                              </Button>
                            )}
                          </div>

                          {/* Tile 3: Guest Invites + Quick Open */}
                          <div className="p-2.5 rounded-lg bg-background border border-primary/25 flex flex-col justify-between gap-2 min-w-0">
                            <div className="space-y-0.5">
                              <span className="text-[9px] uppercase text-muted-foreground font-bold block tracking-tight">
                                Invites
                              </span>
                              <span className="font-black text-sm text-primary block leading-tight">
                                {invRem} / {invTot}
                              </span>
                            </div>
                            {!isKiosk && (
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                onClick={() => setIsGuestInviteOpen((prev) => !prev)}
                                className="h-7 px-2 text-[10px] font-bold border-primary/40 text-primary hover:bg-primary/15 w-full gap-1 whitespace-nowrap"
                              >
                                <Ticket className="h-2.5 w-2.5 shrink-0" />
                                <span className="truncate">{isGuestInviteOpen ? 'Close' : 'Use Invite'}</span>
                              </Button>
                            )}
                          </div>

                          {/* Tile 4: Freeze Days + Direct Freeze / Unfreeze Button */}
                          <div className="p-2.5 rounded-lg bg-background border border-cyan-500/30 flex flex-col justify-between gap-2 min-w-0">
                            <div className="space-y-0.5">
                              <span className="text-[9px] uppercase text-muted-foreground font-bold block tracking-tight">
                                Freeze Days
                              </span>
                              <span className="font-black text-sm text-cyan-500 block leading-tight">
                                {freezeRem} / {freezeTot}d
                              </span>
                            </div>
                            {!isKiosk && (
                              isMemberFrozen ? (
                                <Button
                                  type="button"
                                  size="sm"
                                  disabled={isCheckinActionBusy}
                                  onClick={() => handleDirectFreezeOrUnfreeze('unfreeze', freezeRem, freezeTot)}
                                  className="h-7 px-2 text-[10px] font-bold bg-emerald-600 hover:bg-emerald-700 text-white w-full gap-1 whitespace-nowrap"
                                >
                                  <Unlock className="h-2.5 w-2.5 shrink-0" />
                                  <span className="truncate">Unfreeze</span>
                                </Button>
                              ) : (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant={isQuickFreezeOpen ? 'secondary' : 'outline'}
                                  disabled={isCheckinActionBusy}
                                  onClick={() => {
                                    setQuickFreezeDays(freezeRem > 0 ? Math.min(7, freezeRem) : 1);
                                    setIsQuickFreezeOpen((prev) => !prev);
                                  }}
                                  className="h-7 px-2 text-[10px] font-bold border-cyan-500/40 text-cyan-600 dark:text-cyan-400 hover:bg-cyan-500/15 w-full gap-1 whitespace-nowrap"
                                >
                                  <Snowflake className="h-2.5 w-2.5 shrink-0" />
                                  <span className="truncate">{isQuickFreezeOpen ? 'Cancel' : 'Freeze'}</span>
                                </Button>
                              )
                            )}
                          </div>
                        </div>

                        {/* Inline Quick Freeze / Unfreeze Drawer directly inside Check-In Card */}
                        {!isKiosk && isQuickFreezeOpen && !isMemberFrozen && (() => {
                          const quickFreezeValidation = validateNormalFreezeRequest(
                            freezeRem,
                            quickFreezeDays > 0 ? quickFreezeDays : 1,
                            'Normal'
                          );
                          return (
                          <div className="p-3 rounded-xl border-2 border-cyan-500/40 bg-cyan-500/10 space-y-2.5 animate-in fade-in slide-in-from-top-1">
                            <div className="flex items-center justify-between">
                              <span className="text-xs font-extrabold uppercase tracking-wider text-cyan-700 dark:text-cyan-300 flex items-center gap-1.5">
                                <Snowflake className="h-3.5 w-3.5" />
                                Freeze Membership ({freezeRem} of {freezeTot} days available)
                              </span>
                              <button
                                type="button"
                                onClick={() => setIsQuickFreezeOpen(false)}
                                className="text-[11px] text-muted-foreground hover:text-foreground font-bold"
                              >
                                ✕
                              </button>
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5">
                              {[3, 7, 14, 30].map((dPreset) => (
                                <button
                                  key={dPreset}
                                  type="button"
                                  disabled={dPreset > freezeRem}
                                  onClick={() => setQuickFreezeDays(dPreset)}
                                  className={`px-2.5 py-1 rounded-lg text-xs font-bold border transition-all ${
                                    quickFreezeDays === dPreset
                                      ? 'bg-cyan-600 text-white border-cyan-600'
                                      : 'bg-background border-border hover:border-cyan-500/50 disabled:opacity-40'
                                  }`}
                                >
                                  {dPreset} Days
                                </button>
                              ))}
                              <div className="flex items-center gap-1 ml-auto">
                                <Label className="text-[10px] font-bold uppercase text-muted-foreground">
                                  Custom Days:
                                </Label>
                                <Input
                                  type="number"
                                  min={1}
                                  max={Math.max(0, freezeRem)}
                                  value={quickFreezeDays}
                                  onChange={(e) => setQuickFreezeDays(Math.max(1, parseInt(e.target.value) || 1))}
                                  className="h-7 w-16 text-xs font-mono bg-background text-center"
                                />
                              </div>
                            </div>
                            {!quickFreezeValidation.allowed && (
                              <div className="p-2 rounded-lg border border-rose-500/50 bg-rose-500/10 text-rose-600 dark:text-rose-300 text-xs font-semibold flex items-start gap-2">
                                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                                <span>{quickFreezeValidation.error}</span>
                              </div>
                            )}
                            <Input
                              placeholder="Optional reason (e.g. Travel, Medical, Exam period)..."
                              value={quickFreezeReason}
                              onChange={(e) => setQuickFreezeReason(e.target.value)}
                              className="h-8 text-xs bg-background"
                            />
                            <div className="flex gap-2">
                              <Button
                                type="button"
                                size="sm"
                                disabled={isCheckinActionBusy || !quickFreezeValidation.allowed || quickFreezeDays <= 0}
                                onClick={() => handleDirectFreezeOrUnfreeze('freeze', freezeRem, freezeTot)}
                                className="w-full h-8 text-xs font-bold bg-cyan-600 hover:bg-cyan-700 text-white gap-1.5"
                              >
                                <Snowflake className="h-3.5 w-3.5" />
                                Confirm Freeze for {quickFreezeDays} Day{quickFreezeDays === 1 ? '' : 's'} &amp; Extend Expiry
                              </Button>
                            </div>
                          </div>
                          );
                        })()}

                        {/* Member Referral & Conversion Counter Strip */}
                        {(() => {
                          const referredPeople = scannedMemberReferrals;
                          const localRefs: any[] = Array.isArray((lastScannedMember as any).referrals)
                            ? (lastScannedMember as any).referrals
                            : [];
                          const totalReferredCount = Math.max(referredPeople.length, localRefs.length);
                          const convertedMembersCount = referredPeople.filter(
                            (c) =>
                              c.stage === 'Won' ||
                              c.stage === 'Converted' ||
                              (c.status === 'Active' &&
                                ((Array.isArray(c.packages) && c.packages.length > 0) ||
                                  (c.packageType && c.packageType !== 'Unknown')))
                          ).length;

                          return (
                            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg bg-background border border-purple-500/25 text-xs">
                              <span className="font-bold text-purple-600 dark:text-purple-400 flex items-center gap-1.5">
                                <Users className="h-3.5 w-3.5" />
                                Member Referrals:
                              </span>
                              <div className="flex items-center gap-2 font-mono text-[11px]">
                                <Badge variant="secondary" className="text-[10px] font-bold">
                                  {totalReferredCount} Referred
                                </Badge>
                                <Badge className="bg-emerald-600 text-white text-[10px] font-bold">
                                  {convertedMembersCount} Became Member{convertedMembersCount === 1 ? '' : 's'}
                                </Badge>
                              </div>
                            </div>
                          );
                        })()}
                        </>
                        )}
                      </div>
                    </div>
                  );
                })()}

                {/* 1-Click Guest Invitation Pass Redemption */}
                {!isKiosk && (!isInzan || showDeskActions || isGuestInviteOpen) && (
                  <div className="rounded-xl border border-primary/25 bg-primary/5 p-3 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold uppercase tracking-wider text-primary flex items-center gap-1.5">
                        <Ticket className="h-3.5 w-3.5" />
                        Guest Invitation Pass
                      </span>
                      <Button
                        type="button"
                        variant={isGuestInviteOpen ? 'secondary' : 'outline'}
                        size="sm"
                        className="h-7 text-xs font-bold"
                        onClick={() => setIsGuestInviteOpen((prev) => !prev)}
                      >
                        {isGuestInviteOpen ? 'Close' : '+ Bring Guest'}
                      </Button>
                    </div>

                    {isGuestInviteOpen && (
                      <div className="space-y-2 pt-1 border-t border-primary/15">
                        <div className="p-2 rounded-lg bg-background/80 border border-primary/20 space-y-1.5">
                          <Label className="text-[10px] font-bold uppercase text-primary block">
                            Have a Mobile App Invite Code? (e.g. INV-123456)
                          </Label>
                          <Input
                            placeholder="Enter INV-XXXXXX code to confirm & activate..."
                            value={guestInviteCodeToActivate}
                            onChange={(e) => {
                              setGuestInviteCodeToActivate(e.target.value.toUpperCase());
                              setGuestInviteError(null);
                            }}
                            className="h-8 bg-background text-xs font-mono uppercase"
                          />
                        </div>
                        <div className="text-[10px] font-bold uppercase text-muted-foreground text-center">
                          — OR Register / Check-In Guest Visit (Full Name + Phone + National ID) —
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                          <Input
                            placeholder="Guest Full Name *"
                            value={guestName}
                            onChange={(e) => {
                              setGuestName(e.target.value);
                              setGuestInviteError(null);
                            }}
                            className="h-9 bg-background text-xs"
                          />
                          <Input
                            placeholder="Guest Phone (01XXXXXXXXX) *"
                            value={guestPhone}
                            onChange={(e) => {
                              setGuestPhone(e.target.value);
                              setGuestInviteError(null);
                            }}
                            className="h-9 bg-background text-xs font-mono"
                          />
                          <Input
                            placeholder="Guest National ID *"
                            value={guestNationalId}
                            onChange={(e) => {
                              setGuestNationalId(e.target.value);
                              setGuestInviteError(null);
                            }}
                            className="h-9 bg-background text-xs font-mono"
                          />
                        </div>
                        {guestExactClientMatch && (
                          <div
                            className={`p-2.5 rounded-lg border text-[11px] flex items-center justify-between gap-2 ${
                              String(guestExactClientMatch.status || '').toLowerCase() !== 'lead'
                                ? 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                                : 'border-blue-500/40 bg-blue-500/10 text-blue-700 dark:text-blue-300'
                            }`}
                          >
                            <div className="min-w-0">
                              <span className="font-bold">
                                {String(guestExactClientMatch.status || '').toLowerCase() !== 'lead'
                                  ? `Already a Member (${guestExactClientMatch.status}): `
                                  : (guestExactClientMatch as any).invitedAsGuest
                                  ? 'Invited Guest Lead Found: '
                                  : 'Existing Lead Found: '}
                              </span>
                              <span className="font-semibold">
                                {guestExactClientMatch.name}
                              </span>
                              {(guestExactClientMatch as any).guestSerial && (
                                <span className="ml-1 font-mono opacity-80">
                                  ({(guestExactClientMatch as any).guestSerial})
                                </span>
                              )}
                              {String(guestExactClientMatch.status || '').toLowerCase() === 'lead' && (
                                <span className="block text-[10px] opacity-85 mt-0.5">
                                  {(guestExactClientMatch as any).invitedAsGuest
                                    ? 'If their invite is still Pending, pressing confirm below activates & checks them in.'
                                    : 'Pressing confirm below links this Lead to the guest pass & checks them in.'}
                                </span>
                              )}
                            </div>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              className="h-7 px-2.5 text-[11px] font-bold shrink-0 gap-1"
                              onClick={() => {
                                setActiveClientId(guestExactClientMatch.id);
                                setActiveTab('clients');
                              }}
                            >
                              <ExternalLink className="h-3 w-3" />
                              Open Profile
                            </Button>
                          </div>
                        )}
                        {guestPhoneSimMatches.length > 0 && !guestExactClientMatch && (
                          <div className="p-2 rounded-lg border border-amber-500/40 bg-amber-500/10 text-[11px] text-amber-800 dark:text-amber-300">
                            <span className="font-bold">⚠️ 7-Digit Phone Match:</span>{' '}
                            {guestPhoneSimMatches.slice(0, 2).map((m) => `${m.matchedClient.name} (${maskEgyptianPhone(m.matchedClient.phone)})`).join(', ')}
                          </div>
                        )}
                        {guestInviteError && (
                          <div className="p-2.5 rounded-lg border border-rose-500/45 bg-rose-500/10 text-xs text-rose-700 dark:text-rose-300 flex items-center justify-between gap-2">
                            <div className="min-w-0 flex items-start gap-1.5">
                              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                              <span className="font-semibold leading-snug">{guestInviteError}</span>
                            </div>
                            {guestInviteErrorClientId && (
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                className="h-7 px-2.5 text-[11px] font-bold shrink-0 gap-1 border-rose-500/40"
                                onClick={() => {
                                  setActiveClientId(guestInviteErrorClientId);
                                  setActiveTab('clients');
                                }}
                              >
                                <ExternalLink className="h-3 w-3" />
                                Open Profile
                              </Button>
                            )}
                          </div>
                        )}
                        <ActionProgressBar
                          active={isRecording}
                          label={processingLabel}
                          sublabel="Checking eligibility & recording guest…"
                          compact
                        />
                        <Button
                          type="button"
                          size="sm"
                          className="w-full font-bold text-xs gap-1.5"
                          onClick={handleRedeemGuestInvitation}
                          disabled={isRecording}
                        >
                          <Ticket className="h-3.5 w-3.5" />
                          {isRecording ? 'Processing Guest Check-In…' : 'Redeem 1 Guest Pass, Create Lead & Check-In'}
                        </Button>
                      </div>
                    )}
                  </div>
                )}

                <div className="space-y-3 pt-2">
                  <ActionProgressBar
                    active={isRecording}
                    label={processingLabel}
                    sublabel="Please wait, do not double-click…"
                    compact
                  />
                  <div className={`grid gap-2 ${isInzan && !isKiosk ? 'sm:grid-cols-2' : 'grid-cols-1'}`}>
                    <Button
                      className="w-full py-6 text-lg font-bold shadow-lg"
                      onClick={() => void handleRecordAttendance(false)}
                      disabled={isRecording}
                    >
                      {isRecording ? t('attendance.recording') : t('attendance.confirm_attendance')}
                    </Button>
                    {isInzan && !isKiosk && (
                      <Button
                        type="button"
                        className="w-full py-6 text-base font-extrabold shadow-lg bg-teal-600 hover:bg-teal-700 text-white gap-2"
                        onClick={() => void handleRecordAttendance(true)}
                        disabled={isRecording}
                      >
                        <KeyRound className="h-5 w-5" />
                        Check In + Assign Locker
                      </Button>
                    )}
                  </div>
                  <Button 
                    variant="ghost" 
                    className="w-full text-muted-foreground"
                    onClick={() => clearCurrentCheckinCard(true)}
                  >
                    {t('attendance.dismiss_clear')}
                  </Button>
                </div>
              </CardContent>
            </Card>
          ) : (
            <Card className="border-dashed bg-muted/20">
              <CardContent className={`${isInzan ? 'min-h-[340px] p-10' : 'h-[300px] p-6'} flex flex-col items-center justify-center text-center text-muted-foreground`}>
                {lastCheckinDoneBanner ? (
                  <div className="space-y-3 max-w-md animate-in fade-in duration-200">
                    <div className="h-16 w-16 rounded-2xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center mx-auto">
                      <CheckCircle className="h-8 w-8 text-emerald-500" />
                    </div>
                    <p className="text-xl font-extrabold text-emerald-600 dark:text-emerald-400">
                      Check-in Done ✓
                    </p>
                    <p className="text-base font-semibold text-foreground">
                      {lastCheckinDoneBanner.name} (#{lastCheckinDoneBanner.code})
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {lastCheckinDoneBanner.time}
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2">
                    <User className="h-14 w-14 mx-auto opacity-25" />
                    <p className="text-lg font-semibold text-foreground/80">
                      {isInzan ? 'Ready for Check-In' : t('attendance.no_member_selected')}
                    </p>
                  </div>
                )}
              </CardContent>
            </Card>
          )}
        </div>

        {/* Right Column: Today's Attendance & Wrong Entry Log */}
        {!isKiosk && (
          <div className="lg:col-span-4 space-y-5">
            <Card>
              <CardHeader className="py-4 border-b flex flex-row items-center justify-between">
                <CardTitle className="text-base font-bold flex items-center">
                  <History className="me-2 h-4 w-4 text-primary" />
                  {t('attendance.todays_attendance')}
                </CardTitle>
                <Badge variant="secondary" className="text-xs font-bold">
                  {todaysAttendances.length}
                </Badge>
              </CardHeader>
              <CardContent className="p-0">
                <div className="max-h-[540px] overflow-y-auto">
                  {todaysAttendances.map(a => {
                      const aAny = a as any;
                      const client =
                        clientLookupMap.get(a.clientId) ||
                        (aAny.memberId ? clientLookupMap.get(String(aAny.memberId).replace(/^#/, '').trim()) : undefined);
                      const recorder = a.recordedBy ? userLookupMap.get(a.recordedBy) : undefined;
                      const displayMemberName = client?.name || aAny.memberName || aAny.clientName;
                      const displayRecorderName =
                        recorder?.name?.split(' ')[0] ||
                        aAny.recordedByName?.split(' ')[0] ||
                        (a.recordedBy && !a.recordedBy.startsWith('redgits-') ? a.recordedBy.split(' ')[0] : '') ||
                        'Admin';
                      return (
                        <div key={a.id} className="p-3.5 border-b last:border-0 flex items-center justify-between gap-2 hover:bg-muted/30 transition-colors">
                          <div className="space-y-0.5 min-w-0">
                            {client || displayMemberName ? (
                              <button
                                type="button"
                                onClick={() =>
                                  openMemberProfileFromAttendance({
                                    client,
                                    clientId: a.clientId,
                                    memberId: aAny.memberId,
                                    name: displayMemberName,
                                  })
                                }
                                className="text-primary hover:underline font-bold text-sm text-left block cursor-pointer truncate"
                              >
                                {client?.name || displayMemberName}
                              </button>
                            ) : (
                              <p className="text-sm font-bold">{t('attendance.unknown')}</p>
                            )}
                            <p className="text-xs text-muted-foreground flex items-center">
                              <MapPin className="h-3 w-3 me-1 shrink-0" /> {a.branch} · {safeFormatDate(a.date, 'h:mm a')}
                              {a.packageName ? ` · ${a.packageName}` : ''}
                            </p>
                          </div>
                          <Badge variant="outline" className="text-[11px] h-5 px-2 opacity-80 shrink-0">
                            {t('attendance.by')} {displayRecorderName}
                          </Badge>
                        </div>
                      );
                    })}
                  {todaysAttendances.length === 0 && (
                    <div className="p-10 text-center text-muted-foreground text-sm">
                      {t('attendance.no_records')}
                    </div>
                  )}
                </div>
              </CardContent>
            </Card>

            {/* Stage 6: Wrong Entry / Denied Scan Audit Log */}
            {wrongEntryLogs.length > 0 && (
              <Card className="border-rose-500/30">
                <CardHeader className="py-3 border-b bg-rose-500/5 flex flex-row items-center justify-between">
                  <CardTitle className="text-xs font-bold uppercase tracking-wider text-rose-600 flex items-center gap-1.5">
                    <ShieldAlert className="h-4 w-4" />
                    Wrong Entry / Denied Check-In Log ({wrongEntryLogs.length})
                  </CardTitle>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-6 text-[10px] text-muted-foreground"
                    onClick={() => {
                      setWrongEntryLogs([]);
                      try {
                        const todayKey = 'mitrixo_wrong_entries_' + new Date().toISOString().slice(0, 10);
                        localStorage.removeItem(todayKey);
                      } catch {}
                    }}
                  >
                    Clear
                  </Button>
                </CardHeader>
                <CardContent className="p-0">
                  <div className="max-h-[220px] overflow-y-auto divide-y">
                    {wrongEntryLogs.map((log) => (
                      <div key={log.id} className="p-2.5 text-xs flex items-start justify-between gap-2">
                        <div className="space-y-0.5">
                          <div className="font-bold flex items-center gap-1.5">
                            <span>{log.clientName}</span>
                            <span className="font-mono text-[10px] text-muted-foreground">#{log.memberId}</span>
                          </div>
                          <p className="text-[11px] text-rose-600 dark:text-rose-400 font-medium">
                            {log.reasonMessage}
                          </p>
                        </div>
                        <Badge variant="destructive" className="text-[9px] shrink-0">
                          {log.reasonCode}
                        </Badge>
                      </div>
                    ))}
                  </div>
                </CardContent>
              </Card>
            )}
          </div>
        )}
      </div>

      {/* Kiosk Mode Fullscreen Overlay */}
      {isKiosk && kioskOverlay.show && (
        <div className={`fixed inset-0 z-50 flex flex-col items-center justify-center p-6 text-center animate-in fade-in zoom-in-95 duration-300 backdrop-blur-2xl ${
          kioskOverlay.type === 'success' 
            ? 'bg-emerald-950/95 text-white' 
            : kioskOverlay.type === 'warning' 
              ? 'bg-amber-950/95 text-white' 
              : 'bg-rose-950/95 text-white'
        }`}>
          <div className={`p-8 rounded-full mb-6 border-4 animate-bounce ${
            kioskOverlay.type === 'success' 
              ? 'bg-emerald-500/20 border-emerald-500 text-emerald-400' 
              : kioskOverlay.type === 'warning' 
                ? 'bg-amber-500/20 border-amber-500 text-amber-400' 
                : 'bg-rose-500/20 border-rose-500 text-rose-400'
          }`}>
            {kioskOverlay.type === 'success' && <CheckCircle className="h-24 w-24" />}
            {kioskOverlay.type === 'warning' && <AlertCircle className="h-24 w-24" />}
            {kioskOverlay.type === 'error' && <XCircle className="h-24 w-24" />}
          </div>
          
          <h1 className="text-4xl sm:text-5xl font-black mb-4 font-sans tracking-tight uppercase">
            {kioskOverlay.title}
          </h1>
          <p className="text-lg sm:text-2xl font-medium text-white/80 max-w-2xl leading-relaxed font-sans">
            {kioskOverlay.message}
          </p>
          {kioskOverlay.subText && (
            <p className="text-sm sm:text-lg font-bold text-white/60 mt-4 font-sans">
              {kioskOverlay.subText}
            </p>
          )}
        </div>
      )}
      {/* Daily Attendance & Paper Sheet Reconciliation (Hidden in Kiosk Mode) */}
      {!isKiosk && features?.dailyAttendanceReconciliation === true && (
        <Card className="border-2 border-primary/10 shadow-lg no-print">
          <CardHeader className="bg-primary/5 border-b flex flex-col md:flex-row items-start md:items-center justify-between gap-4 py-4">
            <div>
              <div className="flex items-center gap-2">
                <CardTitle className="text-lg flex items-center text-primary font-black uppercase">
                  <Calendar className="me-2 h-5 w-5" />
                  Daily Attendance & Paper Sheet Reconciliation
                </CardTitle>
                {rosterDate < cairoTodayStr && (
                  <Badge variant="outline" className="border-amber-500/40 bg-amber-500/10 text-amber-600 font-bold text-[10px] px-2 py-0.5">
                    Past Sheet Mode ({rosterDate})
                  </Badge>
                )}
                {rosterDate === cairoTodayStr && (
                  <Badge variant="outline" className="border-emerald-500/40 bg-emerald-500/10 text-emerald-600 font-bold text-[10px] px-2 py-0.5">
                    Today
                  </Badge>
                )}
              </div>
              <p className="text-xs text-muted-foreground mt-0.5">
                Cross-verify physical attendance sheets with CRM records and backdate check-ins for past classes.
              </p>
            </div>

            {/* Controls Header */}
            <div className="flex flex-wrap items-center gap-2">
              {/* Date Nav Controls */}
              <div className="flex items-center bg-background rounded-lg border p-0.5 shadow-xs">
                <Button 
                  variant="ghost" 
                  size="sm" 
                  onClick={handlePrevDay} 
                  className="h-8 w-8 p-0"
                  title="Previous Day"
                >
                  <ChevronLeft className="h-4 w-4" />
                </Button>
                <Button 
                  variant="ghost" 
                  size="sm" 
                  onClick={handleToday} 
                  className="h-8 px-2 text-xs font-bold"
                  title="Jump to Today"
                >
                  Today
                </Button>
                <Button 
                  variant="ghost" 
                  size="sm" 
                  onClick={handleNextDay} 
                  className="h-8 w-8 p-0"
                  title="Next Day"
                >
                  <ChevronRight className="h-4 w-4" />
                </Button>
                <Input
                  type="date"
                  value={rosterDate}
                  onChange={(e) => {
                    if (e.target.value) {
                      setRosterDate(e.target.value);
                      setSelectedSessionFilter('all');
                    }
                  }}
                  className="h-8 text-xs w-[130px] border-0 focus-visible:ring-0 cursor-pointer"
                  title="Pick specific date for reconciliation"
                />
              </div>

              {/* Session / Class Filter */}
              <Select value={selectedSessionFilter} onValueChange={(val) => { if (val) setSelectedSessionFilter(val); }}>
                <SelectTrigger className="h-8 text-xs w-[180px] bg-background">
                  <SelectValue placeholder="All Sessions" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Sessions ({classesOnSelectedDate.length} classes)</SelectItem>
                  {classesOnSelectedDate.map(c => (
                    <SelectItem key={c.id} value={c.id}>
                      {c.time} — {c.name} ({c.attendees?.length || 0})
                    </SelectItem>
                  ))}
                  {ptPackageRecords.some(s => s.date === rosterDate && s.status !== 'Cancelled') && (
                    <SelectItem value="pt">Private PT Sessions</SelectItem>
                  )}
                </SelectContent>
              </Select>

              {/* Batch Check-In Remaining */}
              {dailyRoster.some(r => !r.checkedIn && r.type === 'Class') && (
                <Button
                  size="sm"
                  variant="default"
                  onClick={handleBatchCheckInRemaining}
                  disabled={actionLoadingAttendeeId === 'batch-checkin'}
                  className="h-8 text-xs font-bold gap-1 bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs"
                  title="Check in all remaining unverified members for this sheet"
                >
                  <CheckCheck className="h-3.5 w-3.5" />
                  {actionLoadingAttendeeId === 'batch-checkin' ? 'Checking in...' : `Check In All (${dailyRoster.filter(r => !r.checkedIn).length})`}
                </Button>
              )}

              {/* Quick Add Member to Session */}
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  const defaultSessionId = (selectedSessionFilter !== 'all' && selectedSessionFilter !== 'pt')
                    ? selectedSessionFilter
                    : (classesOnSelectedDate[0]?.id || availableQuickAddClasses[0]?.id || 'walkin_general');
                  setQuickAddSessionId(defaultSessionId);
                  setQuickAddMemberId('');
                  setQuickAddSearch('');
                  setIsQuickAddOpen(true);
                }}
                className="h-8 text-xs font-bold gap-1 border-primary/30 text-primary hover:bg-primary/10 shadow-xs"
                title="Add an unenrolled member or past walk-in to attendance roster"
              >
                <UserPlus className="h-3.5 w-3.5" />
                Add Member
              </Button>

              {/* Print Sheet */}
              <Button 
                variant="outline"
                size="sm"
                className="h-8 flex items-center gap-1.5 font-bold shadow-xs text-xs"
                onClick={() => window.print()}
                title="Print physical attendance roster sheet"
              >
                <Printer className="h-3.5 w-3.5" />
                Print
              </Button>

              {/* Dedicated Paper Reconciliation Workspace Modal */}
              <Button
                variant="outline"
                size="sm"
                onClick={() => setIsReconcileModalOpen(true)}
                className="h-8 flex items-center gap-1.5 font-bold shadow-xs text-xs border-indigo-500/30 text-indigo-600 bg-indigo-500/10 hover:bg-indigo-500/20"
                title="Open dedicated Paper Roster Reconciliation workspace"
              >
                <FileSpreadsheet className="h-3.5 w-3.5" />
                Paper Reconciliation
              </Button>
            </div>
          </CardHeader>

          {/* Quick Metrics Bar & Search Filter */}
          <div className="p-3 bg-muted/20 border-b flex flex-col lg:flex-row items-start lg:items-center justify-between gap-3">
            <div className="flex items-center gap-2 flex-wrap">
              <Badge variant="secondary" className="text-xs font-bold py-1">
                {searchScope === 'all' ? `Results: ${dailyRoster.length}` : `Total: ${dailyRoster.length}`}
              </Badge>
              <Badge className="bg-emerald-500/10 text-emerald-600 border border-emerald-500/20 text-xs font-bold py-1">
                Checked In: {dailyRoster.filter(r => r.checkedIn).length}
              </Badge>
              <Badge variant="outline" className="text-xs font-bold py-1 text-muted-foreground">
                Pending: {dailyRoster.filter(r => !r.checkedIn && !r.isNoShow).length}
              </Badge>
              {dailyRoster.some(r => r.isNoShow) && (
                <Badge className="bg-rose-500/10 text-rose-600 border border-rose-500/20 text-xs font-bold py-1">
                  No-Shows: {dailyRoster.filter(r => r.isNoShow).length}
                </Badge>
              )}

              {/* Quick Filter: Low / Expired Credits */}
              <button
                type="button"
                onClick={() => setShowLowCreditsOnly(!showLowCreditsOnly)}
                className={`text-[11px] font-bold px-2 py-0.5 rounded-full border transition-all flex items-center gap-1 ${
                  showLowCreditsOnly 
                    ? 'bg-amber-500 text-white border-amber-600 shadow-xs' 
                    : 'bg-background hover:bg-muted text-muted-foreground border-border'
                }`}
                title="Filter attendees with 2 or fewer remaining session credits"
              >
                <AlertTriangle className="h-3 w-3" />
                Low Credits (≤2)
              </button>
            </div>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 w-full lg:w-auto">
              {/* Search Scope Switcher */}
              <div className="inline-flex rounded-lg p-0.5 bg-muted/80 border text-[11px] font-bold shrink-0 self-start sm:self-auto">
                <button
                  type="button"
                  onClick={() => setSearchScope('day')}
                  className={`px-2.5 py-1 rounded-md transition-all ${
                    searchScope === 'day' 
                      ? 'bg-background text-foreground shadow-xs' 
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                  title="Search roster for the selected day only"
                >
                  📅 Selected Day
                </button>
                <button
                  type="button"
                  onClick={() => setSearchScope('all')}
                  className={`px-2.5 py-1 rounded-md transition-all flex items-center gap-1 ${
                    searchScope === 'all' 
                      ? 'bg-primary text-primary-foreground shadow-xs' 
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                  title="Search across all attendance dates across the entire CRM history"
                >
                  <Globe className="h-3 w-3" /> All System
                </button>
              </div>

              {/* Search Input Box */}
              <div className="relative w-full sm:w-72">
                <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
                <Input
                  placeholder={searchScope === 'all' ? "Search all attendance dates (name, phone, class)..." : "Search member, phone, or class..."}
                  value={rosterSearch}
                  onChange={e => setRosterSearch(e.target.value)}
                  className="h-8 pl-8 pr-7 text-xs bg-background"
                />
                {rosterSearch && (
                  <button 
                    type="button" 
                    onClick={() => setRosterSearch('')}
                    className="absolute right-2 top-2 text-muted-foreground hover:text-foreground"
                    title="Clear search"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>
          </div>

          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left border-collapse">
                <thead className="bg-muted/50 border-b text-xs uppercase font-bold text-muted-foreground">
                  <tr>
                    <th className="p-3">Member ID</th>
                    <th className="p-3">Member Name & Sessions</th>
                    <th className="p-3">Session / Class {searchScope === 'all' && ' & Date'}</th>
                    <th className="p-3 text-center">Status</th>
                    <th className="p-3 text-right">Reconciliation Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y text-xs">
                  {dailyRoster.slice(0, rosterVisibleLimit).map((item) => {
                    const isBusy = actionLoadingAttendeeId === item.clientId;
                    return (
                      <tr key={`${item.sessionId || 'nosess'}_${item.sessionDate || 'nodate'}_${item.clientId}_${item.checkinTime || ''}`} className="hover:bg-muted/30 transition-colors">
                        <td className="p-3 font-mono font-bold text-muted-foreground">#{item.memberId}</td>
                        <td className="p-3">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <button
                              type="button"
                              onClick={() => openMemberProfileFromAttendance(item)}
                              className="font-bold text-foreground hover:text-primary hover:underline text-left cursor-pointer"
                              title="Open member CRM profile"
                            >
                              {item.name}
                            </button>

                            {/* Remaining Sessions Badge Option */}
                            {item.sessionsRemaining !== undefined && item.sessionsRemaining !== null && item.sessionsRemaining !== '—' ? (
                              Number(item.sessionsRemaining) <= 0 ? (
                                <Badge variant="outline" className="border-rose-500/40 text-rose-600 bg-rose-500/10 text-[10px] font-bold px-1.5 py-0 h-4 inline-flex items-center gap-0.5">
                                  <AlertCircle className="h-2.5 w-2.5 inline" /> 0 sessions left
                                </Badge>
                              ) : Number(item.sessionsRemaining) <= 2 ? (
                                <Badge variant="outline" className="border-amber-500/40 text-amber-600 bg-amber-500/10 text-[10px] font-bold px-1.5 py-0 h-4 inline-flex items-center gap-0.5">
                                  <AlertTriangle className="h-2.5 w-2.5 inline" /> {item.sessionsRemaining} left (Low)
                                </Badge>
                              ) : (
                                <Badge variant="outline" className="border-emerald-500/30 text-emerald-600 bg-emerald-500/5 text-[10px] font-bold px-1.5 py-0 h-4">
                                  {item.sessionsRemaining} sessions left
                                </Badge>
                              )
                            ) : item.client?.membershipExpiry ? (
                              <Badge variant="outline" className="border-primary/30 text-primary bg-primary/5 text-[10px] font-bold px-1.5 py-0 h-4">
                                Exp: {safeFormatDate(item.client.membershipExpiry, 'dd/MM/yyyy')}
                              </Badge>
                            ) : (
                              <Badge variant="secondary" className="text-[10px] font-semibold px-1.5 py-0 h-4 opacity-75">
                                Active Pass
                              </Badge>
                            )}
                          </div>

                          <div className="flex items-center gap-2 mt-0.5">
                            {item.phone && (
                              <a href={`tel:${item.phone}`} className="text-[11px] text-muted-foreground flex items-center gap-1 hover:text-primary">
                                <Phone className="h-3 w-3" /> {item.phone}
                              </a>
                            )}
                            {item.packageType && (
                              <span className="text-[10px] text-muted-foreground/75 font-medium truncate max-w-[200px]" title={item.packageType}>
                                • {item.packageType}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="p-3">
                          {searchScope === 'all' && item.sessionDate && (
                            <div className="flex items-center gap-1.5 mb-1">
                              <Badge variant="secondary" className="text-[10px] font-bold px-1.5 py-0 h-4 bg-muted">
                                <CalendarDays className="h-3 w-3 mr-1 text-primary inline" />
                                {safeFormatDate(item.sessionDate, 'EEE, MMM d, yyyy')}
                              </Badge>
                              <span className="text-[10px] text-muted-foreground">
                                ({safeFormatDistanceToNow(item.sessionDate, { addSuffix: true })})
                              </span>
                            </div>
                          )}
                          <span className="font-semibold block text-foreground">{item.slot}</span>
                          <span className="text-[11px] text-muted-foreground flex items-center gap-1 mt-0.5">
                            <MapPin className="h-3 w-3" /> {item.branch || selectedBranch || 'Main Studio'}
                          </span>
                        </td>
                        <td className="p-3 text-center">
                          {item.checkedIn ? (
                            <div className="inline-flex flex-col items-center">
                              <Badge className="bg-emerald-500/10 text-emerald-600 border border-emerald-500/20 font-bold flex items-center gap-1 px-2.5 py-0.5 text-[11px]">
                                <Check className="h-3.5 w-3.5 stroke-[3]" /> Checked-In
                              </Badge>
                              {item.checkinTime && (
                                <span className="text-[10px] text-muted-foreground mt-0.5">
                                  {safeFormatDate(item.checkinTime, 'h:mm a', 'Checked In')}
                                </span>
                              )}
                            </div>
                          ) : item.isNoShow ? (
                            <Badge className="bg-rose-500/10 text-rose-600 border border-rose-500/20 font-bold px-2 py-0.5 text-[11px]">
                              No-Show
                            </Badge>
                          ) : (
                            <Badge variant="outline" className="text-muted-foreground font-semibold px-2 py-0.5 text-[11px]">
                              Booked / Unverified
                            </Badge>
                          )}
                        </td>
                        <td className="p-3 text-right">
                          <div className="flex items-center justify-end gap-1.5">
                            {!item.checkedIn ? (
                              <Button
                                size="sm"
                                disabled={isBusy}
                                onClick={() => handleCheckInRosterItem(item)}
                                className="h-7 px-2.5 text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white gap-1 shadow-xs"
                                title="Verify attendance and mark checked-in"
                              >
                                <Check className="h-3.5 w-3.5 stroke-[3]" />
                                {isBusy ? "Checking..." : "Check In"}
                              </Button>
                            ) : (
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={isBusy}
                                onClick={() => handleUndoCheckIn(item)}
                                className="h-7 px-2 text-xs font-bold text-muted-foreground hover:text-foreground gap-1"
                                title="Undo check-in for this member"
                              >
                                <RotateCcw className="h-3 w-3" />
                                Undo
                              </Button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  {dailyRoster.length > rosterVisibleLimit && (
                    <tr>
                      <td colSpan={5} className="p-3 text-center bg-muted/20">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => setRosterVisibleLimit((prev) => prev + 150)}
                          className="h-8 text-xs font-bold"
                        >
                          Show More ({dailyRoster.length - rosterVisibleLimit} more records)
                        </Button>
                      </td>
                    </tr>
                  )}
                  {dailyRoster.length === 0 && (
                    <tr>
                      <td colSpan={5} className="p-10 text-center text-muted-foreground italic">
                        {searchScope === 'all' 
                          ? (rosterSearch.trim() ? `No attendance records found matching "${rosterSearch}" across the system.` : 'No attendance records found.')
                          : `No members scheduled or checked in for ${rosterDate}.`
                        }
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Quick Add Member to Session Modal */}
      <Dialog open={isQuickAddOpen} onOpenChange={setIsQuickAddOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-base font-black uppercase tracking-tight flex items-center gap-2">
              <UserPlus className="h-5 w-5 text-primary" /> Add Member to Sheet Roster
            </DialogTitle>
            <DialogDescription className="text-xs">
              Directly enroll and retroactively check in a member from your physical attendance sheet.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2">
            <div className="space-y-1.5">
              <Label className="text-xs font-bold uppercase text-muted-foreground">Select Attendance Target ({rosterDate})</Label>
              <Select value={quickAddSessionId} onValueChange={(val) => { if (val) setQuickAddSessionId(val); }}>
                <SelectTrigger className="h-9 text-xs bg-background">
                  <SelectValue placeholder="Choose class or walk-in..." />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="walkin_general">
                    🏢 Open Gym / Facility Walk-In ({rosterDate})
                  </SelectItem>
                  {availableQuickAddClasses.map(c => (
                    <SelectItem key={c.id} value={c.id}>
                      {c.date === rosterDate ? '' : `[${c.date}] `}{c.time} — {c.name} ({c.branch || 'Main Studio'})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-bold uppercase text-muted-foreground">Select Member</Label>
              {(() => {
                const quickAddRanked = rankClientsForPicker(clients, deferredQuickAddSearch, 30);
                return (
                  <>
                    <div className="relative">
                      <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
                      <Input
                        placeholder="Type #ID (e.g. 821), name, or phone..."
                        value={quickAddSearch}
                        onChange={e => setQuickAddSearch(e.target.value)}
                        onKeyDown={e => {
                          if (e.key === 'Enter') {
                            const top = quickAddRanked[0]?.client;
                            if (top) {
                              e.preventDefault();
                              setQuickAddMemberId(top.id);
                            }
                          }
                        }}
                        className="h-9 pl-8 text-xs bg-background"
                      />
                    </div>

                    <div className="max-h-48 overflow-y-auto rounded-lg border bg-background divide-y mt-1">
                      {quickAddRanked.map(({ client: c, exact, matchReason }) => {
                        const isSelected = quickAddMemberId === c.id;
                        const isExactId = exact && matchReason.toLowerCase().includes('id');
                        return (
                          <button
                            key={c.id}
                            type="button"
                            onClick={() => setQuickAddMemberId(c.id)}
                            className={`w-full p-2 text-left flex items-center justify-between text-xs hover:bg-muted/50 transition-colors ${
                              isSelected ? 'bg-primary/10 font-bold' : ''
                            }`}
                          >
                            <div>
                              <p className="font-bold text-foreground flex items-center gap-1.5 flex-wrap">
                                <span>{c.name}</span>
                                {c.memberId && (
                                  <span className={`font-mono text-[10px] px-1 rounded border ${isExactId ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/40' : 'bg-muted text-muted-foreground border-border'}`}>
                                    #{c.memberId}
                                  </span>
                                )}
                                {isExactId && (
                                  <span className="text-[9px] font-bold uppercase px-1 rounded bg-emerald-600 text-white">Exact ID</span>
                                )}
                              </p>
                              <p className="text-[10px] text-muted-foreground">{c.phone || 'No phone'}</p>
                            </div>
                            {isSelected && <Check className="h-4 w-4 text-primary shrink-0" />}
                          </button>
                        );
                      })}
                    </div>
                  </>
                );
              })()}
            </div>
          </div>

          <DialogFooter className="gap-2">
            <Button variant="ghost" size="sm" onClick={() => setIsQuickAddOpen(false)} className="text-xs font-semibold">
              Cancel
            </Button>
            <Button
              size="sm"
              disabled={!quickAddSessionId || !quickAddMemberId || actionLoadingAttendeeId === 'quick-add'}
              onClick={handleQuickAddMember}
              className="text-xs font-bold bg-primary"
            >
              {actionLoadingAttendeeId === 'quick-add' ? 'Enrolling & Checking In...' : 'Enroll & Check In'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Hidden print container, styled via CSS for A4 print */}
      <div className="print-container hidden print:block font-sans">
        {/* Header Block */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '3px solid #18181b', paddingBottom: '16px', marginBottom: '24px' }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <div style={{ width: '12px', height: '24px', backgroundColor: '#ef4444', borderRadius: '2px' }}></div>
              <h1 style={{ fontSize: '24px', fontWeight: '800', letterSpacing: '0.025em', textTransform: 'uppercase', margin: 0, color: '#18181b' }}>Daily Attendance Roster</h1>
            </div>
            <p style={{ margin: '6px 0 0 0', fontSize: '13px', color: '#71717a', fontWeight: '500' }}>
              Gym Branch: <span style={{ color: '#18181b', fontWeight: '600' }}>{selectedBranch || 'MAIN'}</span> | Date: <span style={{ color: '#18181b', fontWeight: '600' }}>{rosterDate}</span>
            </p>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end' }}>
            {branding.logoUrl ? (
              <img src={branding.logoUrl} alt={branding.companyName || 'Logo'} style={{ height: '36px', width: 'auto', marginBottom: '2px', display: 'block' }} referrerPolicy="no-referrer" />
            ) : (
              <h2 style={{ fontSize: '18px', fontWeight: '900', letterSpacing: '0.05em', color: '#18181b', margin: 0 }}>
                {branding.companyName || 'STRIKE BOXING CLUB'}
              </h2>
            )}
            <p style={{ margin: 0, fontSize: '10px', color: '#a1a1aa', textTransform: 'uppercase', fontWeight: '700', letterSpacing: '0.05em' }}>Member Portal CRM</p>
          </div>
        </div>

        {/* Stats Summary Panel */}
        <div style={{ display: 'flex', gap: '24px', marginBottom: '24px', padding: '12px 18px', backgroundColor: '#f4f4f5', borderRadius: '8px', border: '1px solid #e4e4e7' }}>
          <div style={{ fontSize: '12px', color: '#71717a', fontWeight: '500' }}>
            Total Scheduled: <span style={{ color: '#18181b', fontWeight: '700' }}>{dailyRoster.length}</span>
          </div>
          <div style={{ fontSize: '12px', color: '#71717a', fontWeight: '500' }}>
            Checked In: <span style={{ color: '#10b981', fontWeight: '700' }}>{dailyRoster.filter(r => r.checkedIn).length}</span>
          </div>
          <div style={{ fontSize: '12px', color: '#71717a', fontWeight: '500' }}>
            Pending: <span style={{ color: '#f59e0b', fontWeight: '700' }}>{dailyRoster.filter(r => !r.checkedIn).length}</span>
          </div>
        </div>

        <table className="print-table" style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead>
            <tr>
              <th style={{ width: '15%', textTransform: 'uppercase', fontSize: '10px', letterSpacing: '0.05em', fontWeight: '700' }}>Member ID</th>
              <th style={{ width: '40%', textTransform: 'uppercase', fontSize: '10px', letterSpacing: '0.05em', fontWeight: '700' }}>Member Name</th>
              <th style={{ width: '25%', textTransform: 'uppercase', fontSize: '10px', letterSpacing: '0.05em', fontWeight: '700' }}>Time Slot / Class</th>
              <th style={{ width: '20%', textTransform: 'uppercase', fontSize: '10px', letterSpacing: '0.05em', fontWeight: '700' }}>Signature / Check-In</th>
            </tr>
          </thead>
          <tbody>
            {dailyRoster.map((item, idx) => (
              <tr key={item.clientId} style={{ backgroundColor: idx % 2 === 1 ? '#fafafa' : '#ffffff' }}>
                <td style={{ fontFamily: 'monospace', fontWeight: '600', fontSize: '12px', color: '#71717a' }}>#{item.memberId}</td>
                <td style={{ fontWeight: '700', fontSize: '13px', color: '#18181b' }}>{item.name}</td>
                <td style={{ fontSize: '13px', color: '#52525b' }}>{item.slot}</td>
                <td style={{ padding: '8px 14px' }}>
                  {item.checkedIn ? (
                    <div style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#059669', fontSize: '11px', fontWeight: '800', letterSpacing: '0.025em' }}>
                      ✓ CHECKED-IN
                    </div>
                  ) : (
                    <div style={{ borderBottom: '1px dashed #d4d4d8', width: '100%', height: '24px', margin: '4px 0' }}></div>
                  )}
                </td>
              </tr>
            ))}
            {dailyRoster.length === 0 && (
              <tr>
                <td colSpan={4} style={{ padding: '32px', textAlign: 'center', fontStyle: 'italic', color: '#71717a' }}>
                  No members scheduled or checked in for today.
                </td>
              </tr>
            )}
          </tbody>
        </table>
        
        {/* Footer */}
        <div style={{ marginTop: '40px', borderTop: '1px solid #e4e4e7', paddingTop: '12px', display: 'flex', justifyContent: 'space-between', fontSize: '10px', color: '#a1a1aa' }}>
          <div>Generated on {new Date().toLocaleString(language === 'ar' ? 'ar-EG' : 'en-GB')}</div>
          <div>{branding.companyName || 'STRIKE'} GYM CRM • Confidential</div>
        </div>
      </div>

      <Dialog open={isTurnstileConfigOpen} onOpenChange={setIsTurnstileConfigOpen}>
        <DialogContent className="sm:max-w-[520px]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Unlock className="h-5 w-5 text-emerald-500" />
              Turnstile & Biometric Gate Hardware Bridge
            </DialogTitle>
            <DialogDescription>
              Connect ZKTeco, Hikvision, or Shelly LAN HTTP relays to automatically unlock turnstile gates on valid QR/biometric check-in, enforce Morning Package windows, and manage Seasonal Pop-Up (North Coast / Sahel) branch passes.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="flex items-center justify-between p-3 rounded-xl border bg-muted/30">
              <div>
                <p className="text-sm font-bold">Auto-Pulse Turnstile on Valid Check-In</p>
                <p className="text-xs text-muted-foreground">Fires LAN HTTP relay pulse when gatekeeper + time-window pass</p>
              </div>
              <input
                type="checkbox"
                checked={turnstileConfig.enabled}
                onChange={(e) => {
                  const next = { ...turnstileConfig, enabled: e.target.checked };
                  setTurnstileConfig(next);
                  localStorage.setItem('turnstile_gate_config', JSON.stringify(next));
                }}
                className="h-4 w-4 accent-emerald-600"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs font-bold">Hardware Controller Type</Label>
                <select
                  value={turnstileConfig.controllerType}
                  onChange={(e) => {
                    const next = { ...turnstileConfig, controllerType: e.target.value as any };
                    setTurnstileConfig(next);
                    localStorage.setItem('turnstile_gate_config', JSON.stringify(next));
                  }}
                  className="w-full h-9 rounded-md border bg-background px-3 text-xs font-medium"
                >
                  <option value="Shelly_HTTP">Shelly HTTP Relay (Wi-Fi / LAN)</option>
                  <option value="ZKTeco">ZKTeco Turnstile Controller</option>
                  <option value="Hikvision">Hikvision MinMoe / ISAPI</option>
                  <option value="Custom_Webhook">Custom Local Webhook</option>
                </select>
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-bold">Relay Pulse Duration (ms)</Label>
                <Input
                  type="number"
                  value={turnstileConfig.relayPulseMs}
                  onChange={(e) => {
                    const next = { ...turnstileConfig, relayPulseMs: Number(e.target.value) || 1500 };
                    setTurnstileConfig(next);
                    localStorage.setItem('turnstile_gate_config', JSON.stringify(next));
                  }}
                  className="h-9 text-xs font-mono"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-bold">Local LAN Relay Endpoint URL</Label>
              <Input
                value={turnstileConfig.relayEndpointUrl}
                onChange={(e) => {
                  const next = { ...turnstileConfig, relayEndpointUrl: e.target.value };
                  setTurnstileConfig(next);
                  localStorage.setItem('turnstile_gate_config', JSON.stringify(next));
                }}
                placeholder="http://192.168.1.50/relay/0?turn=on&timer=3"
                className="h-9 text-xs font-mono"
              />
            </div>

            <div className="flex items-center justify-between p-3 rounded-xl border border-amber-500/30 bg-amber-500/5">
              <div>
                <p className="text-xs font-bold text-amber-700 dark:text-amber-400">
                  Seasonal / Pop-Up Branch Mode (North Coast / Sahel / Gouna)
                </p>
                <p className="text-[11px] text-muted-foreground">
                  Enforces seasonal branch pass limits for Cairo-only packages unless member holds an All-Passport / VIP tier.
                </p>
              </div>
              <input
                type="checkbox"
                checked={Boolean(turnstileConfig.isSeasonalSahelBranch)}
                onChange={(e) => {
                  const next = { ...turnstileConfig, isSeasonalSahelBranch: e.target.checked };
                  setTurnstileConfig(next);
                  localStorage.setItem('turnstile_gate_config', JSON.stringify(next));
                }}
                className="h-4 w-4 accent-amber-600"
              />
            </div>
          </div>
          <DialogFooter className="gap-2 sm:justify-between">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={async () => {
                const res = await triggerTurnstileRelay(
                  { ...turnstileConfig, enabled: true },
                  {
                    allowRelayOpen: true,
                    relayPulseMs: turnstileConfig.relayPulseMs || 1500,
                    statusColor: 'green',
                    reasonCode: 'GRANTED',
                    messageEn: 'Test Open Gate',
                    messageAr: 'فتح تجريبي للبوابة',
                  },
                  { id: 'TEST', name: 'Test Admin' }
                );
                if (res.triggered) {
                  toast.success(`Turnstile Relay Pulsed (${turnstileConfig.relayPulseMs || 1500}ms)`);
                } else {
                  toast.error(res.error || 'Relay unreachable');
                }
              }}
              className="gap-1.5 text-xs font-bold border-emerald-500/40 text-emerald-600"
            >
              <Unlock className="h-3.5 w-3.5" />
              Test Open Gate Relay Now
            </Button>
            <Button type="button" size="sm" onClick={() => setIsTurnstileConfigOpen(false)}>
              Done
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ShiftHandoverDialog
        open={isShiftHandoverOpen}
        onOpenChange={setIsShiftHandoverOpen}
        currentUser={currentUser}
        selectedBranch={selectedBranch}
      />

      <AttendanceReconciliationModal
        isOpen={isReconcileModalOpen}
        onClose={() => setIsReconcileModalOpen(false)}
        initialDate={rosterDate}
        initialSessionId={selectedSessionFilter !== 'pt' && selectedSessionFilter !== 'all' ? selectedSessionFilter : undefined}
      />
    </div>
  );
}

export default memo(Attendance);
