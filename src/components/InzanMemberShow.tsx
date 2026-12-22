import React, { useState, useRef } from 'react';
import { Client, Payment, Attendance, User, Package } from '../types';
import { getInzanMemberCodeMeta, getPreferredMemberCode, getMemberCodeSearchVariants } from '../constants';
import { getEgyptPhoneVariants, normalizeEgyptPhone } from '../utils/phoneUtils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { 
  User as UserIcon, 
  Lock, 
  Unlock, 
  Plus, 
  AlertCircle,
  FileCheck,
  Camera,
  Loader2,
  Phone
} from 'lucide-react';
import { openClickToCallModal } from '../services/clickToCallService';
import { openWhatsAppChat } from '../utils/whatsappTemplates';
import { format } from 'date-fns';
import { ClientTrainingContextPanel } from './ClientTrainingContextPanel';
import { evaluateClientIncomplete } from '../utils/incompleteRecords';

const MemberCoachSessionsInline: React.FC<{ clientId: string }> = ({ clientId }) => {
  const [rows, setRows] = React.useState<any[]>([]);
  React.useEffect(() => {
    if (!clientId) return;
    let active = true;
    const q = query(collection(db, 'sessions'), where('clientId', '==', clientId), limit(10));
    getDocs(q)
      .then((snap) => {
        if (!active) return;
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as any) }))
          .sort((a, b) => String(b.date || b.startTime || '').localeCompare(String(a.date || a.startTime || '')));
        setRows(list.slice(0, 6));
      })
      .catch(() => {
        if (active) setRows([]);
      });
    return () => {
      active = false;
    };
  }, [clientId]);
  if (rows.length === 0) return null;
  return (
    <div className="rounded-xl border border-border/70 bg-card p-3 space-y-2">
      <div className="flex items-center justify-between">
        <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
          Recent Coach / PT Sessions ({rows.length})
        </span>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
        {rows.map((s) => (
          <div key={s.id} className="rounded-lg border bg-muted/20 px-2.5 py-2 text-xs space-y-0.5">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono font-semibold text-foreground">{String(s.date || '').slice(0, 10) || '—'}</span>
              <Badge variant="outline" className="text-[10px] px-1.5 py-0 h-4">{s.status || 'Scheduled'}</Badge>
            </div>
            <div className="text-[11px] text-muted-foreground truncate">
              {s.startTime ? `${s.startTime} · ` : ''}{s.coachName || s.trainerName || 'Coach'}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};
import { safeFormatDate, safeGetAge, toValidDate } from '../utils/dateUtils';
import {
  isSecondaryPackageLike,
  deduplicateClientPackages,
  computeActiveSessionSummary,
  isPackageExpired,
  formatCairoDateTime,
  validateNormalFreezeRequest,
  normalizeBasePackageName,
  resolvePackageUpgradeNote,
} from '../utils/inzanNote2Helpers';
import { isWrongEntryPackage } from '../utils/memberLifecycle';
import { mergeMemberTimelineEntries } from '../utils/memberTimeline';
import { Textarea } from '@/components/ui/textarea';
import { auth, db, getTenantId } from '../firebase';
import {
  buildSgfInstructorsList,
  filterAssignableCoachUsers,
  shouldRestrictClientCoachToSgf,
} from '../utils/coachDirectory';
import { isSgfAcademyClient, isSgfAcademyPackageName } from '../utils/sgfScope';
import { uploadTenantAsset, resolveMemberPhotoUrl, getMemberPhotoFallbackUrl } from '../services/storageService';
import { collection, query, where, onSnapshot, addDoc, orderBy, limit, getDocs, getDoc, doc, updateDoc } from 'firebase/firestore';
import { SalesTransferLog, TrainerTransferLog } from '../types';
import { toast } from 'sonner';
import { MessageSquare, ArrowRightLeft, Heart, Stethoscope, Clock, Palette, ArrowLeft, Gift, Sparkles, ShieldCheck, Edit3, RefreshCw, UserPlus, Users, X } from 'lucide-react';
import { rankClientsForPicker } from '../utils/memberSearch';
import { compressImage } from '../utils/imageUtils';
import EntitlementManager from './EntitlementManager';
import { AdjustPackageDatesDialog, canOverridePackageDates, buildPackageUpdates } from './AdjustPackageDatesDialog';
import { ConfirmDialog } from './ConfirmDialog';
import { addAuditLog } from '../services/auditService';
import { resolveCoachAssignmentInfo, notifyCoachClientAssigned } from '../services/transactionService';
import { canReassignMemberSalesRep, isSalesManagerUser, isGeneralManagerOrCEO, isFitnessManagerUser } from '../utils/permissions';
import { Trash2, CalendarClock, TrendingUp, Key, ExternalLink, RotateCcw, AlertOctagon } from 'lucide-react';
import { BlacklistQuickButton } from './BlacklistActionTools';
import { SourceWithReferrerLink } from './SourceWithReferrerLink';
import { MemberGuestInvitationsTab } from './member/MemberGuestInvitationsTab';
import { createMemberReferralWithProfile } from '../services/guestReferralService';
import { resolveReferralTargetClient, resolveReferrerClient, getReferralsByReferrerId } from '../utils/referralLinkHelpers';
import { MemberDocumentUploader } from './member/MemberDocumentUploader';
import MemberInBodyPanel from './MemberInBodyPanel';
import { Scale } from 'lucide-react';
import { isFieldLockedForUser, sanitizeMemberProfileUpdates } from '../utils/memberProfileLocking';
import { useAppContext } from '../context';
import {
  fetchMemberLockerStatus,
  memberClaimLocker,
  memberOpenLocker,
  memberExtendLocker,
  memberReleaseLocker,
  reissueInzanLockerPin,
  sendInzanLockerCommand,
  formatLockerTimeRemaining,
  isHardwareLockerOnline,
  InzanMemberLockerStatus,
} from '../utils/inzanLockerClient';

const getSafeCleanMemberId = (val: any): string | null => {
  if (!val) return null;
  if (typeof val === 'object') return null;
  const s = String(val).trim();
  if (!s || s.includes('[object Object]') || s === '{}' || s === 'null' || s === 'undefined' || /^code\s*\(/i.test(s)) {
    return null;
  }
  return s;
};

interface InzanMemberShowProps {
  client: Client;
  onClose: () => void;
  onUpdateClient: (id: string, updates: Partial<Client>) => Promise<void>;
  payments: Payment[];
  attendances: Attendance[];
  users: User[];
  packages: Package[];
  currentUser: User | null;
  setUpgradeDialogClientId: (id: string | null) => void;
  setUpgradePkgName: (name: string) => void;
  setUpgradeStartDate: (date: string) => void;
  setAddPackageDialogClientId?: (id: string | null) => void;
  setRenewDialogClientId?: (id: string | null) => void;
  setRenewPkgName?: (name: string) => void;
  setRenewStartDate?: (date: string) => void;
}

type TabType = 
  | 'member_data'
  | 'package_data'
  | 'financials'
  | 'freezing'
  | 'activities'
  | 'invitations'
  | 'files'
  | 'others'
  | 'comments'
  | 'transfers'
  | 'entitlements'
  | 'inbody';

export function InzanMemberShow({
  client,
  onClose,
  onUpdateClient,
  payments,
  attendances,
  users,
  packages,
  currentUser,
  setUpgradeDialogClientId,
  setUpgradePkgName,
  setUpgradeStartDate,
  setAddPackageDialogClientId,
  setRenewDialogClientId,
  setRenewPkgName,
  setRenewStartDate
}: InzanMemberShowProps) {
  const { createClientAccount, resetClientPortalPassword, allClients: ctxAllClients, coaches, setActiveClientId, setActiveTab: setAppActiveTab } = useAppContext();
  const [activeTab, setActiveTabState] = useState<TabType>(() => {
    if (typeof window === 'undefined') return 'member_data';
    const sec = new URLSearchParams(window.location.search).get('section') as TabType | null;
    return sec || 'member_data';
  });
  const setActiveTab = React.useCallback((nextTab: TabType) => {
    setActiveTabState(nextTab);
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      params.set('section', nextTab);
      window.history.pushState(
        { activeTab: params.get('tab') || 'clients', activeClientId: client.id, section: nextTab },
        '',
        `${window.location.pathname}?${params.toString()}`
      );
    }
  }, [client.id]);
  React.useEffect(() => {
    if (typeof window === 'undefined') return;
    const handlePop = () => {
      const sec = new URLSearchParams(window.location.search).get('section') as TabType | null;
      if (sec) setActiveTabState(sec);
      else setActiveTabState('member_data');
    };
    window.addEventListener('popstate', handlePop);
    return () => window.removeEventListener('popstate', handlePop);
  }, []);
  const [isActivatingPortal, setIsActivatingPortal] = useState(false);
  const [isResettingPortalPassword, setIsResettingPortalPassword] = useState(false);
  const [showAllProfileFields, setShowAllProfileFields] = useState(false);
  const [showPortalControls, setShowPortalControls] = useState(false);
  const [familySearchQuery, setFamilySearchQuery] = useState('');
  const [familyActionBusy, setFamilyActionBusy] = useState(false);

  const familyPool = React.useMemo(() => {
    return (ctxAllClients || []).filter((c) => c.status !== 'Merged' && !(c as any).mergedInto);
  }, [ctxAllClients]);

  const linkedFamilyClients = React.useMemo(() => {
    const ids = Array.isArray(client.linkedClientIds) ? client.linkedClientIds : [];
    if (ids.length === 0) return [];
    const byId = new Map(familyPool.map((c) => [c.id, c]));
    return ids.map((id) => byId.get(id)).filter((c): c is Client => Boolean(c && c.id !== client.id));
  }, [familyPool, client.linkedClientIds, client.id]);

  const unlinkedSharedPhoneClients = React.useMemo(() => {
    const linkedSet = new Set(Array.isArray(client.linkedClientIds) ? client.linkedClientIds : []);
    const p9 = String(client.phone || '').replace(/[^0-9]/g, '').slice(-9);
    const pp9 = String((client as any).parentPhone || '').replace(/[^0-9]/g, '').slice(-9);
    const parentId = String((client as any).parentId || '').trim();
    if (p9.length < 8 && pp9.length < 8 && !parentId) return [];
    return familyPool.filter((c) => {
      if (c.id === client.id || linkedSet.has(c.id)) return false;
      const c9 = String(c.phone || '').replace(/[^0-9]/g, '').slice(-9);
      const cp9 = String((c as any).parentPhone || '').replace(/[^0-9]/g, '').slice(-9);
      if (p9.length >= 8 && (c9 === p9 || cp9 === p9)) return true;
      if (pp9.length >= 8 && (c9 === pp9 || cp9 === pp9)) return true;
      if (parentId && String((c as any).parentId || '').trim() === parentId) return true;
      return false;
    });
  }, [familyPool, client.id, client.phone, (client as any).parentPhone, (client as any).parentId, client.linkedClientIds]);

  const manualFamilySearchResults = React.useMemo(() => {
    const q = familySearchQuery.trim();
    if (q.length < 2) return [];
    const excluded = new Set([client.id, ...(Array.isArray(client.linkedClientIds) ? client.linkedClientIds : [])]);
    const candidates = familyPool.filter((c) => !excluded.has(c.id));
    return rankClientsForPicker(candidates, q, 8).map((r) => r.client);
  }, [familyPool, familySearchQuery, client.id, client.linkedClientIds]);

  const handleLinkFamilyMember = async (target: Client) => {
    if (familyActionBusy) return;
    setFamilyActionBusy(true);
    try {
      const hostLinked = Array.from(new Set([...(client.linkedClientIds || []), target.id]));
      const targetLinked = Array.from(new Set([...(target.linkedClientIds || []), client.id]));
      await Promise.all([
        onUpdateClient(client.id, { linkedClientIds: hostLinked }),
        onUpdateClient(target.id, { linkedClientIds: targetLinked }),
      ]);
      toast.success(`Linked ${target.name} as Family / Sibling`);
      setFamilySearchQuery('');
    } catch (err: any) {
      toast.error(err?.message || 'Failed to link family member');
    } finally {
      setFamilyActionBusy(false);
    }
  };

  const handleLinkAllSharedPhone = async () => {
    if (familyActionBusy || unlinkedSharedPhoneClients.length === 0) return;
    setFamilyActionBusy(true);
    try {
      const householdIds = Array.from(
        new Set([client.id, ...(client.linkedClientIds || []), ...unlinkedSharedPhoneClients.map((c) => c.id)])
      );
      await onUpdateClient(client.id, {
        linkedClientIds: householdIds.filter((id) => id !== client.id),
      });
      await Promise.all(
        unlinkedSharedPhoneClients.map((sib) =>
          onUpdateClient(sib.id, {
            linkedClientIds: Array.from(
              new Set([...(sib.linkedClientIds || []), ...householdIds.filter((id) => id !== sib.id)])
            ),
          })
        )
      );
      toast.success(`Linked ${unlinkedSharedPhoneClients.length} family member(s) sharing this phone`);
    } catch (err: any) {
      toast.error(err?.message || 'Failed to link household members');
    } finally {
      setFamilyActionBusy(false);
    }
  };

  const handleUnlinkFamilyMember = async (target: Client) => {
    if (familyActionBusy) return;
    setFamilyActionBusy(true);
    try {
      const nextHost = (client.linkedClientIds || []).filter((id) => id !== target.id);
      const nextTarget = (target.linkedClientIds || []).filter((id) => id !== client.id);
      await Promise.all([
        onUpdateClient(client.id, { linkedClientIds: nextHost }),
        onUpdateClient(target.id, { linkedClientIds: nextTarget }),
      ]);
      toast.success(`Unlinked ${target.name} from Family map`);
    } catch (err: any) {
      toast.error(err?.message || 'Failed to unlink family member');
    } finally {
      setFamilyActionBusy(false);
    }
  };
  const preferredMemberCode = getPreferredMemberCode(client, true);
  const memberReferrals: any[] = Array.isArray((client as any).referrals) ? (client as any).referrals : [];
  const referrerInfo = React.useMemo(() => resolveReferrerClient(client, ctxAllClients), [client, ctxAllClients]);
  const allReferredByThisMember = React.useMemo(() => {
    const pool = ctxAllClients.some((c) => c.id === client.id)
      ? ctxAllClients
      : [client, ...ctxAllClients];
    return getReferralsByReferrerId(pool, client.id);
  }, [ctxAllClients, client]);
  const canAdjustDates = canOverridePackageDates(currentUser);
  const canDeleteMemberPackage = ['crm_admin', 'super_admin', 'admin'].includes((currentUser?.role || '').toLowerCase());
  const [adjustPkgId, setAdjustPkgId] = useState<string | null>(null);
  const [wrongEntryTarget, setWrongEntryTarget] = useState<{
    id?: string;
    packageName: string;
    startDate?: string;
    isLegacyOnly?: boolean;
  } | null>(null);
  const [wrongEntryReason, setWrongEntryReason] = useState<string>('Wrong entry');
  const isLeadAccount = (client.status || '').toLowerCase().trim() === 'lead';
  const resolvedTypeOfClient = React.useMemo(() => {
    const explicit = String(client.typeOfClient || '').trim();
    if (explicit && explicit !== '-' && explicit !== '—') return explicit;
    const comeFrom = String((client as any).comeFromType || '').trim();
    if (comeFrom && comeFrom !== '-' && comeFrom !== '—') return comeFrom;
    const cat = String((client as any).category || '').trim();
    if (cat && cat.toLowerCase() !== 'none' && cat !== '-') return cat;
    const adv = String(client.advertisingSource || client.source || '').trim();
    if (adv && adv !== '-' && adv !== '—') return adv;
    return isLeadAccount ? 'Walk-in (New Lead)' : (client.memberCategory || 'Direct Member');
  }, [client, isLeadAccount]);
  const adjustPkg = adjustPkgId ? (client.packages || []).find(p => p.id === adjustPkgId) ?? null : null;
  const [isEditing, setIsEditing] = useState(false);
  const [formData, setFormData] = useState<Partial<Client>>({});
  const [isSaving, setIsSaving] = useState(false);

  // Freezing management state
  const [freezePkgId, setFreezePkgId] = useState<string>('');
  const [freezeType, setFreezeType] = useState<'Normal' | 'Back' | 'Medical'>('Normal');
  const [freezeStartDate, setFreezeStartDate] = useState<string>(() => format(new Date(), 'yyyy-MM-dd'));
  const [freezeEndDate, setFreezeEndDate] = useState<string>('');
  const [freezeReason, setFreezeReason] = useState<string>('');
  const [isApplyingFreeze, setIsApplyingFreeze] = useState<boolean>(false);

  // Quick Guest Invite state on Overview
  const [showQuickInviteForm, setShowQuickInviteForm] = useState(false);
  const [quickGuestName, setQuickGuestName] = useState('');
  const [quickGuestPhone, setQuickGuestPhone] = useState('');
  const [isSubmittingQuickInvite, setIsSubmittingQuickInvite] = useState(false);

  // Unlimited Referrals state (Overview quick-action)
  const [showAddReferralForm, setShowAddReferralForm] = useState(false);
  const [referralName, setReferralName] = useState('');
  const [referralPhone, setReferralPhone] = useState('');
  const [referralNotes, setReferralNotes] = useState('');
  const [isSubmittingReferral, setIsSubmittingReferral] = useState(false);

  const handleSendQuickGuestInvite = async () => {
    if (!quickGuestName.trim() || !quickGuestPhone.trim()) {
      toast.error('Please enter guest name and phone number.');
      return;
    }
    const invRem = Number(client.guestInvitesRemaining ?? (client as any).invitationsRemaining ?? 0);
    if (invRem <= 0) {
      toast.error('Member has 0 guest invitation passes remaining.');
      return;
    }
    setIsSubmittingQuickInvite(true);
    try {
      const nowIso = new Date().toISOString();
      const code = `INV-${Math.floor(100000 + Math.random() * 900000)}`;
      const newUsed = Number((client as any).invitationsUsed || 0) + 1;
      const newRem = Math.max(0, invRem - 1);

      await addDoc(collection(db, 'guestInvites'), {
        hostClientId: client.id,
        hostId: client.id,
        hostMemberId: client.memberId || client.legacyMemberId || '',
        hostName: client.name || '',
        guestName: quickGuestName.trim(),
        guestPhone: quickGuestPhone.trim(),
        inviteCode: code,
        status: 'Pending',
        visitDate: nowIso.slice(0, 10),
        attendanceDate: nowIso,
        createdAt: nowIso,
        updatedAt: nowIso,
        source: 'front_desk_overview',
      });

      await onUpdateClient(client.id, {
        guestInvitesRemaining: newRem,
        invitationsRemaining: newRem,
        invitationsUsed: newUsed,
      } as any);

      toast.success(`Guest invitation pass (${code}) issued for ${quickGuestName.trim()}! (1 pass deducted, ${newRem} remaining)`);
      setQuickGuestName('');
      setQuickGuestPhone('');
      setShowQuickInviteForm(false);
    } catch (err: any) {
      console.error('Failed to issue quick guest invite:', err);
      toast.error(err?.message || 'Failed to issue guest invitation.');
    } finally {
      setIsSubmittingQuickInvite(false);
    }
  };

  // Per-Package Same-Day Edit & Transfer state
  const [editingPkgId, setEditingPkgId] = useState<string | null>(null);
  const [pkgSearchFilter, setPkgSearchFilter] = useState('');
  const [editPkgForm, setEditPkgForm] = useState<{ packageName: string; startDate: string; endDate: string; sessionsRemaining: string }>({
    packageName: '',
    startDate: '',
    endDate: '',
    sessionsRemaining: '',
  });
  const [transferPkgId, setTransferPkgId] = useState<string | null>(null);
  const [transferTargetQuery, setTransferTargetQuery] = useState('');
  const [isTransferringPkg, setIsTransferringPkg] = useState(false);

  const cleanFrontDeskNoteString = (raw: any): string => {
    const str = String(raw || '');
    if (!str.trim()) return '';
    return str
      .split('\n')
      .map(line => line.trim())
      .filter(
        line =>
          line &&
          !/^Freezes\s*\(\d+\):/i.test(line) &&
          !/^Call Center\s*\(\d+\):/i.test(line) &&
          !/package transfer/i.test(line)
      )
      .join('\n')
      .trim();
  };

  // Instant Member Feedback state (editable by any staff member on Overview)
  const [quickFeedbackText, setQuickFeedbackText] = useState<string>(
    cleanFrontDeskNoteString((client as any).frontDeskNote || client.legacyNotes || '')
  );
  const [newFeedbackEntry, setNewFeedbackEntry] = useState('');
  const [isSavingFeedback, setIsSavingFeedback] = useState(false);

  // Smart Locker Hardware Control state
  const [lockerStatus, setLockerStatus] = useState<InzanMemberLockerStatus | null>(null);
  const [isLoadingLocker, setIsLoadingLocker] = useState<boolean>(false);
  const [isOperatingLocker, setIsOperatingLocker] = useState<boolean>(false);
  const [issuedPinOverride, setIssuedPinOverride] = useState<string | null>(null);
  const [lockerError, setLockerError] = useState<string | null>(null);

  const lastFetchedLockerClientIdRef = React.useRef<string | null>(null);

  const loadMemberLockerStatus = React.useCallback(async (silent = false) => {
    if (!client?.id || !auth.currentUser) return;
    if (!silent) setIsLoadingLocker(true);
    setLockerError(null);
    lastFetchedLockerClientIdRef.current = client.id;
    try {
      const res = await fetchMemberLockerStatus(client.id);
      setLockerStatus(res);
      if (res.pin) {
        setIssuedPinOverride(res.pin);
      }
    } catch (err: any) {
      const status = typeof err?.status === 'number' ? err.status : undefined;
      if (status === 401 || status === 403 || status === 503) {
        console.warn(`Locker status unavailable (${status}):`, err?.message || err);
      } else {
        console.error('Failed to fetch member locker status:', err);
      }
      setLockerError(err?.message || 'Unable to reach Smart Locker server.');
    } finally {
      if (!silent) setIsLoadingLocker(false);
    }
  }, [client.id]);

  React.useEffect(() => {
    setIssuedPinOverride(null);
    if (!client?.id || !auth.currentUser) return;
    if (lastFetchedLockerClientIdRef.current === client.id) return;
    loadMemberLockerStatus();
  }, [client.id, loadMemberLockerStatus]);

  const handleFrontDeskOpenLocker = async () => {
    const assigned = lockerStatus?.assignedLocker;
    if (!assigned) return;
    setIsOperatingLocker(true);
    try {
      try {
        await memberOpenLocker({ clientId: client.id, lockerId: assigned.id });
      } catch {
        await sendInzanLockerCommand(assigned.id, 'openlock');
      }
      toast.success(`Pulse relay sent — Locker ${assigned.name} opened!`);
    } catch (err: any) {
      console.error('Failed to open locker:', err);
      toast.error(err?.message || `Failed to open Locker ${assigned.name}.`);
    } finally {
      setIsOperatingLocker(false);
    }
  };

  const handleFrontDeskReissuePin = async () => {
    const assigned = lockerStatus?.assignedLocker;
    if (!assigned) return;
    setIsOperatingLocker(true);
    try {
      const res = await reissueInzanLockerPin(assigned.id);
      if (res.pin) {
        setIssuedPinOverride(res.pin);
        toast.success(`New 6-digit PIN issued for Locker ${assigned.name}: ${res.pin}`);
      } else {
        toast.success(`PIN re-issued for Locker ${assigned.name}.`);
      }
      await loadMemberLockerStatus(true);
    } catch (err: any) {
      console.error('Failed to reissue PIN:', err);
      toast.error(err?.message || 'Failed to reissue locker PIN.');
    } finally {
      setIsOperatingLocker(false);
    }
  };

  const handleFrontDeskExtendLocker = async () => {
    const assigned = lockerStatus?.assignedLocker;
    if (!assigned) return;
    setIsOperatingLocker(true);
    try {
      const res = await memberExtendLocker({
        clientId: client.id,
        lockerId: assigned.id,
        userId: lockerStatus?.occupant?.id,
      });
      toast.success(`Locker ${assigned.name} extended (+3h)! New expiry: ${safeFormatDate(res.expires_at, 'HH:mm')}`);
      await loadMemberLockerStatus(true);
    } catch (err: any) {
      console.error('Failed to extend locker:', err);
      toast.error(err?.message || 'Failed to extend locker session.');
    } finally {
      setIsOperatingLocker(false);
    }
  };

  const handleFrontDeskReleaseLocker = async () => {
    const assigned = lockerStatus?.assignedLocker;
    if (!assigned) return;
    setIsOperatingLocker(true);
    try {
      await memberReleaseLocker({
        clientId: client.id,
        lockerId: assigned.id,
      });
      setIssuedPinOverride(null);
      toast.success(`Locker ${assigned.name} released and unassigned from ${client.name}.`);
      await loadMemberLockerStatus(true);
    } catch (err: any) {
      console.error('Failed to release locker:', err);
      toast.error(err?.message || 'Failed to release locker.');
    } finally {
      setIsOperatingLocker(false);
    }
  };

  const handleFrontDeskClaimLocker = async (groupId?: number, genderHint?: string) => {
    setIsOperatingLocker(true);
    try {
      const res = await memberClaimLocker({
        clientId: client.id,
        clientName: client.name,
        gender: genderHint || client.gender,
        groupId,
        phone: client.phone,
        email: client.email,
      });
      if (res.pin) {
        setIssuedPinOverride(res.pin);
      }
      toast.success(
        `Assigned Locker ${res.locker.name} to ${client.name}${res.pin ? ` (PIN: ${res.pin})` : ''}!`
      );
      await loadMemberLockerStatus(true);
    } catch (err: any) {
      console.error('Failed to assign smart locker:', err);
      toast.error(err?.message || 'Failed to assign smart locker.');
    } finally {
      setIsOperatingLocker(false);
    }
  };

  React.useEffect(() => {
    setQuickFeedbackText(cleanFrontDeskNoteString((client as any).frontDeskNote || client.legacyNotes || ''));
  }, [client.id, (client as any).frontDeskNote, client.legacyNotes]);

  const isSecondaryPackageItem = (pkg: any): boolean => {
    if (!pkg) return false;
    const catMatch = packages.find(
      cp => (cp.name || '').trim().toLowerCase() === String(pkg.packageName || pkg.name || '').trim().toLowerCase() || cp.id === pkg.packageId
    ) as any;
    return isSecondaryPackageLike(pkg, catMatch?.category, catMatch?.hierarchyType || catMatch?.hierarchy);
  };

  const getDaysRemainingToRenew = (endDateStr?: string | null, startDateStr?: string | null, pkgNameStr?: string | null): number => {
    if (!endDateStr) return Number((client as any).daysRemaining || 0);
    const endDt = toValidDate(endDateStr);
    if (!endDt) return Number((client as any).daysRemaining || 0);
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    const endStart = new Date(endDt);
    endStart.setHours(0, 0, 0, 0);

    const startDt = startDateStr ? toValidDate(startDateStr) : null;
    if (startDt) {
      const startStart = new Date(startDt);
      startStart.setHours(0, 0, 0, 0);
      if (startStart.getTime() > todayStart.getTime()) {
        const durDays = Math.max(0, Math.round((endStart.getTime() - startStart.getTime()) / 86400000));
        const lowerName = String(pkgNameStr || client.packageType || '').toLowerCase();
        if (durDays >= 360 && durDays <= 366 && (lowerName.includes('year') || lowerName.includes('annual') || lowerName.includes('basic') || lowerName.includes('premium') || lowerName.includes('12'))) {
          return 365;
        }
        return durDays;
      }
    }

    return Math.max(0, Math.round((endStart.getTime() - todayStart.getTime()) / 86400000));
  };

  const handleSaveMemberFeedback = async () => {
    setIsSavingFeedback(true);
    try {
      const nowIso = new Date().toISOString();
      const authorName = currentUser?.name || currentUser?.email || 'Staff';
      const updates: Record<string, any> = {
        frontDeskNote: quickFeedbackText.trim(),
        legacyNotes: quickFeedbackText.trim(),
        lastFeedbackBy: authorName,
        lastFeedbackAt: nowIso,
      };
      if (newFeedbackEntry.trim()) {
        updates.comments = [
          ...(client.comments || []),
          {
            id: `fb_${Date.now()}`,
            text: `[Member Feedback] ${newFeedbackEntry.trim()}`,
            date: nowIso,
            author: authorName,
          },
        ];
      }
      await onUpdateClient(client.id, updates as Partial<Client>);
      setNewFeedbackEntry('');
      toast.success('Member feedback saved & logged.');
    } catch (err) {
      console.error('Failed to save member feedback:', err);
      toast.error('Failed to save member feedback.');
    } finally {
      setIsSavingFeedback(false);
    }
  };

  const resolvePackageBenefits = (pkg: any) => {
    const pkgNameNorm = String(pkg?.packageName || pkg?.name || client.packageType || '').trim().toLowerCase();
    const catalogMatch = packages.find(
      cp => (cp.name || '').trim().toLowerCase() === pkgNameNorm || cp.id === pkg?.packageId
    ) as any;
    const rawClient = client as any;
    const pb = pkg?.benefits || {};
    const cb = rawClient.benefits || {};
    const catB = catalogMatch?.benefits || {};
    const isSecondary = isSecondaryPackageItem(pkg);
    const hasExplicitFreezeField =
      pb.freezeAllowanceDays !== undefined ||
      pkg?.freezeAllowanceDays !== undefined ||
      catB.freezeAllowanceDays !== undefined ||
      catalogMatch?.freezeAllowanceDays !== undefined;

    let freezeTotal = isSecondary
      ? Number(pb.freezeAllowanceDays ?? pkg?.freezeAllowanceDays ?? catB.freezeAllowanceDays ?? catalogMatch?.freezeAllowanceDays ?? 0)
      : Number(pb.freezeAllowanceDays ?? pkg?.freezeAllowanceDays ?? catB.freezeAllowanceDays ?? catalogMatch?.freezeAllowanceDays ?? cb.freezeAllowanceDays ?? rawClient.freezeAllowanceDays ?? 0);
    const freezeUsed = isSecondary
      ? Number(pb.freezeDaysUsed ?? pkg?.freezeDaysUsed ?? 0)
      : Number(pb.freezeDaysUsed ?? pkg?.freezeDaysUsed ?? cb.freezeDaysUsed ?? rawClient.freezeDaysUsed ?? 0);
    let invTotal = Number(pb.guestInvitations ?? pkg?.guestInvitations ?? catB.guestInvitations ?? catalogMatch?.guestInvitations ?? cb.guestInvitations ?? rawClient.guestInvitations ?? 0);
    const invUsed = Number(pb.invitationsUsed ?? pkg?.invitationsUsed ?? cb.invitationsUsed ?? rawClient.invitationsUsed ?? 0);
    let freePtTotal = Number(pb.freePtSessions ?? pkg?.freePtSessions ?? catB.freePtSessions ?? catalogMatch?.freePtSessions ?? cb.freePtSessions ?? rawClient.freePtSessions ?? rawClient.freePtSessionsTotal ?? 0);
    const freePtUsed = Number(pb.freePtSessionsUsed ?? pkg?.freePtSessionsUsed ?? cb.freePtSessionsUsed ?? rawClient.freePtSessionsUsed ?? 0);
    let classTotal = Number(pb.freeClassTrials ?? pkg?.freeClassTrials ?? catB.freeClassTrials ?? catalogMatch?.freeClassTrials ?? cb.freeClassTrials ?? rawClient.freeClassTrials ?? rawClient.freeClassTrialsTotal ?? 0);
    const classUsed = Number(pb.classTrialsUsed ?? pkg?.classTrialsUsed ?? pkg?.freeClassTrialsUsed ?? cb.classTrialsUsed ?? rawClient.freeClassTrialsUsed ?? 0);

    // Redgits / DB zero-benefit fallback (Primary packages without explicit freeze fields only):
    if (!isSecondary && !hasExplicitFreezeField && freezeTotal === 0 && invTotal === 0 && freePtTotal === 0) {
      const s = `${pkgNameNorm} ${catalogMatch?.name || ''} ${pkg?.expiryDays || catalogMatch?.expiryDays || ''}`.toLowerCase();
      if (/\b(12\s*month|year|annual|365)\b/i.test(s) && !/\bhalf\b/i.test(s)) {
        freezeTotal = 30; invTotal = 10; freePtTotal = 2; classTotal = 2;
      } else if (/\b(6\s*month|half|semester|180)\b/i.test(s)) {
        freezeTotal = 15; invTotal = 5; freePtTotal = 1; classTotal = 1;
      } else if (/\b(3\s*month|quarter|90)\b/i.test(s)) {
        freezeTotal = 7; invTotal = 2; freePtTotal = 1; classTotal = 0;
      } else if (/\b(1\s*month|monthly|30\s*day)\b/i.test(s)) {
        freezeTotal = 0; invTotal = 1; freePtTotal = 0; classTotal = 0;
      }
    }

    return {
      freezeTotal,
      freezeUsed,
      freezeRem: Math.max(0, freezeTotal - freezeUsed),
      invTotal,
      invUsed,
      invRem: Math.max(0, invTotal - invUsed),
      freePtTotal,
      freePtUsed,
      freePtRem: Math.max(0, freePtTotal - freePtUsed),
      classTotal,
      classUsed,
      classRem: Math.max(0, classTotal - classUsed),
    };
  };

  const getSameDayEditState = (pkg: any) => {
    const createdRaw = pkg?.createdAt || client.createdAt;
    const createdDate = toValidDate(createdRaw);
    const nowMs = Date.now();
    const ageHours = createdDate ? (nowMs - createdDate.getTime()) / (1000 * 60 * 60) : 999;
    const isWithin24h = ageHours >= 0 && ageHours <= 24;
    const isFinanceConfirmed = Boolean(pkg?.financeConfirmed);
    const canSameDayEdit = isWithin24h && !isFinanceConfirmed;
    const hoursLeft = isWithin24h ? Math.max(1, Math.ceil(24 - ageHours)) : 0;
    return {
      isWithin24h,
      isFinanceConfirmed,
      canSameDayEdit,
      hoursLeft,
    };
  };

  const handleAddUnlimitedReferral = async () => {
    if (!referralName.trim() || !referralPhone.trim()) {
      toast.error('Please enter both Referral Name and Phone Number.');
      return;
    }
    setIsSubmittingReferral(true);
    try {
      const { referralEntry } = await createMemberReferralWithProfile({
        hostClient: client,
        referralName: referralName.trim(),
        referralPhone: referralPhone.trim(),
        referralNotes: referralNotes.trim(),
        createdBy: currentUser?.name || 'Staff',
      });
      const existingRefs = Array.isArray((client as any).referrals) ? (client as any).referrals : [];
      await onUpdateClient(client.id, {
        referrals: [referralEntry, ...existingRefs],
      } as any);
      setReferralName('');
      setReferralPhone('');
      setReferralNotes('');
      setShowAddReferralForm(false);
      toast.success(`Referral "${referralEntry.name}" added & Lead profile created in Leads (0 guest quota used)!`);
    } catch (err: any) {
      console.error('Failed to add referral:', err);
      toast.error(err?.message || 'Failed to save referral.');
    } finally {
      setIsSubmittingReferral(false);
    }
  };

  const handleApplyPackageFreeze = async (targetPkgId?: string) => {
    const pkgIdToFreeze = targetPkgId || freezePkgId;
    if (!pkgIdToFreeze) {
      toast.error('Please select a package to freeze.');
      return;
    }
    if (!freezeStartDate || !freezeEndDate) {
      toast.error('Please select freeze start and end dates.');
      return;
    }
    const reqDays = Math.round((new Date(freezeEndDate).getTime() - new Date(freezeStartDate).getTime()) / 86400000);
    if (reqDays <= 0) {
      toast.error('Freeze end date must be after freeze start date.');
      return;
    }

    const currentPkgs = Array.isArray(client.packages) ? [...client.packages] : [];
    const idx = currentPkgs.findIndex(p => p.id === pkgIdToFreeze);
    if (idx === -1 || !currentPkgs[idx]) {
      toast.error('Selected package not found.');
      return;
    }
    const p = currentPkgs[idx]!;
    const pkgBenefits = resolvePackageBenefits(p);
    const remainingFreezeDays = pkgBenefits.freezeRem;
    const freezeCheck = validateNormalFreezeRequest(remainingFreezeDays, reqDays, freezeType);
    if (!freezeCheck.allowed) {
      toast.error(freezeCheck.error || 'Insufficient freeze allowance remaining on this package.');
      return;
    }

    setIsApplyingFreeze(true);
    try {
      const curUsed = Number(p.freezeDaysUsed ?? pkgBenefits.freezeUsed ?? 0);
      const newUsed = curUsed + reqDays;

      let newEndIso = p.endDate;
      if (p.endDate) {
        const curEnd = new Date(p.endDate);
        curEnd.setDate(curEnd.getDate() + reqDays);
        newEndIso = curEnd.toISOString();
      }

      const isEndedInPast = new Date(freezeEndDate).getTime() <= Date.now();
      const shouldStayActive = freezeType === 'Back' && isEndedInPast;
      const reasonWithTag = `[${freezeType} Freeze] ${freezeReason || 'Member requested freeze'}`;

      currentPkgs[idx] = {
        ...p,
        status: shouldStayActive ? 'Active' : 'Hold',
        isOnHold: !shouldStayActive,
        holdReason: reasonWithTag,
        holdDate: new Date().toISOString(),
        freezeDaysUsed: freezeType === 'Medical' ? curUsed : newUsed,
        endDate: newEndIso,
      };

      const nowIso = new Date().toISOString();
      const newLog = {
        packageId: pkgIdToFreeze,
        packageName: p.packageName,
        freezeType,
        startDate: freezeStartDate,
        endDate: freezeEndDate,
        days: reqDays,
        reason: reasonWithTag,
        appliedBy: currentUser?.name || 'Staff',
        appliedAt: nowIso,
      };

      const existingLogs = Array.isArray((client as any).freezeLogs) ? (client as any).freezeLogs : [];
      const curClientUsed = freezeType === 'Medical' ? Number((client as any).freezeDaysUsed ?? pkgBenefits.freezeUsed ?? 0) : Number((client as any).freezeDaysUsed ?? pkgBenefits.freezeUsed ?? 0) + reqDays;
      const curClientRem = freezeType === 'Medical'
        ? remainingFreezeDays
        : Math.max(0, remainingFreezeDays - reqDays);

      await onUpdateClient(client.id, {
        status: shouldStayActive ? 'Active' : 'Hold',
        packages: currentPkgs,
        freezeDaysUsed: curClientUsed,
        freezeDaysRemaining: curClientRem,
        freezeLogs: [newLog, ...existingLogs],
      } as any);

      await addAuditLog('UPDATE', 'PACKAGE_RECORD', client.id, `Applied ${freezeType} Freeze on package "${p.packageName}" for ${reqDays} days (${freezeStartDate} to ${freezeEndDate}).`);
      toast.success(`${freezeType} Freeze applied to "${p.packageName}" for ${reqDays} days! Expiry extended.`);
      setFreezeReason('');
      setFreezeEndDate('');
      setFreezePkgId('');
    } catch (err: any) {
      console.error('Failed to freeze package:', err);
      toast.error(err?.message || 'Failed to apply package freeze.');
    } finally {
      setIsApplyingFreeze(false);
    }
  };

  const handleUnfreezePackageDirect = async (pkgId: string) => {
    const currentPkgs = Array.isArray(client.packages) ? [...client.packages] : [];
    const idx = currentPkgs.findIndex(p => p.id === pkgId);
    if (idx === -1 || !currentPkgs[idx]) return;
    const p = currentPkgs[idx]!;

    try {
      currentPkgs[idx] = {
        ...p,
        status: 'Active',
        isOnHold: false,
        holdReason: '',
        holdDate: '',
      };

      const stillHasFrozen = currentPkgs.some(pkg => pkg.status === 'Hold' || (pkg as any).isOnHold);

      await onUpdateClient(client.id, {
        status: stillHasFrozen ? 'Hold' : 'Active',
        packages: currentPkgs,
      } as any);

      await addAuditLog('UPDATE', 'PACKAGE_RECORD', client.id, `Unfroze package "${p.packageName}". Status restored to Active.`);
      toast.success(`Package "${p.packageName}" unfrozen and restored to Active!`);
    } catch (err: any) {
      console.error('Failed to unfreeze package:', err);
      toast.error(err?.message || 'Failed to unfreeze package.');
    }
  };

  const handleSaveSameDayPkgEdit = async (pkgId: string) => {
    const targetPkg = (client.packages || []).find(p => p.id === pkgId);
    const editCheck = getSameDayEditState(targetPkg || {});
    if (!editCheck.canSameDayEdit) {
      toast.error('Package is locked (>24 hours since creation or confirmed by Accounting).');
      setEditingPkgId(null);
      return;
    }

    const nowIso = new Date().toISOString();
    const editorName = currentUser?.name || currentUser?.email || 'Staff';
    const currentList = Array.isArray(client.packages) && client.packages.length > 0
      ? [...client.packages]
      : [{
          id: pkgId,
          packageId: '',
          packageName: client.packageType || 'Membership Package',
          startDate: (client as any).joinDate || client.startDate || nowIso.slice(0, 10),
          endDate: (client as any).expiryDate || client.membershipExpiry || nowIso.slice(0, 10),
          sessionsTotal: ((client as any).totalSessions || 0) || 'unlimited',
          sessionsRemaining: client.sessionsRemaining ?? 'unlimited',
          status: (client.status === 'Active' ? 'Active' : 'Expired') as any,
          createdAt: client.createdAt || nowIso,
          createdBy: editorName,
          createdByName: editorName,
        }];

    const updated = currentList.map(p => {
      if (p.id !== pkgId) return p;
      const parsedRem = editPkgForm.sessionsRemaining === 'unlimited' || editPkgForm.sessionsRemaining === ''
        ? p.sessionsRemaining
        : Number(editPkgForm.sessionsRemaining);
      return {
        ...p,
        packageName: editPkgForm.packageName || p.packageName,
        startDate: editPkgForm.startDate || p.startDate,
        endDate: editPkgForm.endDate || p.endDate,
        sessionsRemaining: parsedRem as any,
        updatedAt: nowIso,
        lastModifiedAt: nowIso,
        lastModifiedBy: editorName,
      };
    });

    await onUpdateClient(client.id, buildPackageUpdates(updated as any) as Partial<Client>);
    await addAuditLog(
      'UPDATE',
      'PACKAGE_RECORD',
      client.id,
      `Same-day (<24h) package edit by ${editorName} on "${editPkgForm.packageName}" for ${client.name}`,
      editorName
    );
    setEditingPkgId(null);
    setPkgSearchFilter('');
    toast.success(`Package updated within 24h window (logged by ${editorName}).`);
  };

  const handleToggleFinanceConfirmPkg = async (pkgId: string, confirmState: boolean) => {
    const currentList = Array.isArray(client.packages) ? [...client.packages] : [];
    const updated = currentList.map(p => p.id === pkgId ? {
      ...p,
      financeConfirmed: confirmState,
      financeConfirmedAt: confirmState ? new Date().toISOString() : null,
      financeConfirmedBy: confirmState ? (currentUser?.name || 'Finance') : null,
    } : p);
    await onUpdateClient(client.id, { packages: updated as any });
    toast.success(confirmState ? 'Package confirmed by Accounting — same-day edits are now locked.' : 'Accounting lock removed.');
  };

  const handleExecutePackageTransfer = async (pkgId: string) => {
    if (!transferTargetQuery.trim()) {
      toast.error('Enter recipient Member ID, Phone, or Name.');
      return;
    }
    setIsTransferringPkg(true);
    try {
      const rawTrimmed = transferTargetQuery.trim().replace(/^#/, '');
      const qTerm = rawTrimmed.toLowerCase();
      const digitsTerm = qTerm.replace(/\D/g, '');
      const matchesCandidate = (c: any): boolean => {
        if (!c || c.id === client.id) return false;
        const prefCode = getPreferredMemberCode(c, true).toLowerCase();
        return (
          String(c.memberId || '').toLowerCase() === qTerm ||
          String(c.barcode || '').toLowerCase() === qTerm ||
          prefCode === qTerm ||
          String(c.id || '').toLowerCase() === qTerm ||
          (c.phone != null && digitsTerm.length >= 6 && String(c.phone).replace(/\D/g, '').includes(digitsTerm)) ||
          (c.name != null && String(c.name).trim().toLowerCase() === qTerm)
        );
      };

      // 1. Resolve from already-loaded in-memory clients first (0 Firestore reads)
      let targetClient: Client | undefined = (ctxAllClients || []).find(matchesCandidate);

      // 2. Fallback to targeted indexed Firestore queries (never scan full 10k+ clients collection)
      if (!targetClient) {
        const candidates = new Map<string, Client>();
        const addSnap = (s: any) => {
          s?.docs?.forEach((d: any) => candidates.set(d.id, { ...d.data(), id: d.id } as Client));
        };
        const codeVariants = getMemberCodeSearchVariants(rawTrimmed).slice(0, 10);
        const queries: Promise<any>[] = [];
        if (rawTrimmed && !rawTrimmed.includes('/')) {
          queries.push(
            getDoc(doc(db, 'clients', rawTrimmed))
              .then((snap) => {
                if (snap.exists()) candidates.set(snap.id, { ...snap.data(), id: snap.id } as Client);
              })
              .catch(() => {})
          );
        }
        if (codeVariants.length > 0) {
          queries.push(getDocs(query(collection(db, 'clients'), where('barcode', 'in', codeVariants), limit(5))).then(addSnap).catch(() => {}));
          queries.push(getDocs(query(collection(db, 'clients'), where('memberId', 'in', codeVariants), limit(5))).then(addSnap).catch(() => {}));
          queries.push(getDocs(query(collection(db, 'clients'), where('secondaryBarcodes', 'array-contains-any', codeVariants), limit(5))).then(addSnap).catch(() => {}));
        }
        if (/^\d+$/.test(rawTrimmed)) {
          queries.push(getDocs(query(collection(db, 'clients'), where('memberId', '==', Number(rawTrimmed)), limit(5))).then(addSnap).catch(() => {}));
        }
        if (digitsTerm.length >= 6) {
          const phoneVars = getEgyptPhoneVariants(rawTrimmed).slice(0, 10);
          const normPhone = normalizeEgyptPhone(rawTrimmed);
          if (phoneVars.length > 0) {
            queries.push(getDocs(query(collection(db, 'clients'), where('phone', 'in', phoneVars), limit(5))).then(addSnap).catch(() => {}));
          }
          if (normPhone) {
            queries.push(getDocs(query(collection(db, 'clients'), where('normalized_phone', '==', normPhone), limit(5))).then(addSnap).catch(() => {}));
          }
        }
        await Promise.all(queries);
        targetClient = Array.from(candidates.values()).find((c) => c.id !== client.id);
      }
      if (!targetClient) {
        toast.error(`No matching recipient member found for "${transferTargetQuery}". Try their exact Member ID or Phone.`);
        setIsTransferringPkg(false);
        return;
      }

      const sourcePackages = Array.isArray(client.packages) ? [...client.packages] : [];
      const pkgToMove = sourcePackages.find(p => p.id === pkgId);
      if (!pkgToMove) {
        toast.error('Package not found on source member.');
        setIsTransferringPkg(false);
        return;
      }

      const nowIso = new Date().toISOString();
      const remainingSourcePackages = sourcePackages.filter(p => p.id !== pkgId);
      const targetPackages = Array.isArray(targetClient.packages) ? [...targetClient.packages] : [];
      const transferredPkg = {
        ...pkgToMove,
        transferredFromClientId: client.id,
        transferredFromName: client.name,
        transferredAt: nowIso,
        transferredBy: currentUser?.name || 'Staff',
      };

      await onUpdateClient(client.id, buildPackageUpdates(remainingSourcePackages as any) as Partial<Client>);
      await updateDoc(doc(db, 'clients', targetClient.id), {
        ...buildPackageUpdates([transferredPkg as any, ...targetPackages]),
        updatedAt: nowIso,
      });

      await addAuditLog(
        'UPDATE',
        'PACKAGE_RECORD',
        client.id,
        `Transferred package "${pkgToMove.packageName}" from ${client.name} to ${targetClient.name} (#${targetClient.memberId || targetClient.id})`,
        currentUser?.name
      );

      setTransferPkgId(null);
      setTransferTargetQuery('');
      toast.success(`Transferred "${pkgToMove.packageName}" to ${targetClient.name} (#${targetClient.memberId || targetClient.id})!`);
    } catch (err) {
      console.error('Error transferring package:', err);
      toast.error('Failed to transfer package.');
    } finally {
      setIsTransferringPkg(false);
    }
  };

  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isUploadingPhoto, setIsUploadingPhoto] = useState(false);
  const [photoUploadStatus, setPhotoUploadStatus] = useState<string | null>(null);

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!file.type.startsWith('image/')) {
      toast.error('Please select an image file.');
      return;
    }

    setIsUploadingPhoto(true);
    setPhotoUploadStatus('Compressing...');
    try {
      const compressed = await compressImage(file);
      setPhotoUploadStatus('Uploading...');
      const url = await uploadTenantAsset(`member_photos/${client.id}`, compressed, {
        contentType: 'image/jpeg',
        kind: 'avatar',
      });
      
      await onUpdateClient(client.id, { photoURL: url, photoStatus: 'APPROVED', pendingPhotoURL: '' });
      
      if (isEditing) {
        setFormData(prev => ({ ...prev, photoURL: url }));
      }
      
      toast.success('Member photo updated successfully!');
    } catch (err: any) {
      console.error(err);
      toast.error('Failed to upload member photo.');
    } finally {
      setIsUploadingPhoto(false);
      setPhotoUploadStatus(null);
    }
  };

  // Premium features state
  const [newComment, setNewComment] = useState('');
  const [isSavingComment, setIsSavingComment] = useState(false);
  const [salesTransfers, setSalesTransfers] = useState<SalesTransferLog[]>([]);
  const [trainerTransfers, setTrainerTransfers] = useState<TrainerTransferLog[]>([]);
  const [memberUpgrades, setMemberUpgrades] = useState<any[]>([]);
  const [memberStatusChanges, setMemberStatusChanges] = useState<any[]>([]);
  const [remoteClientPayments, setRemoteClientPayments] = useState<Payment[]>([]);
  const [loadingClientPayments, setLoadingClientPayments] = useState(false);
  const [remotePtRecords, setRemotePtRecords] = useState<any[]>([]);
  const [subcolAttendances, setSubcolAttendances] = useState<any[]>([]);
  const [loadingArchivedAttendances, setLoadingArchivedAttendances] = useState(false);
  const [activitiesVisibleLimit, setActivitiesVisibleLimit] = useState(50);

  const clientAliasIds = React.useMemo(() => {
    const raw = (client as any)?.mergedClientIds;
    const extras = Array.isArray(raw) ? raw.map((x: any) => String(x || '').trim()).filter(Boolean) : [];
    return Array.from(new Set([client.id, ...extras].filter(Boolean)));
  }, [client.id, (client as any)?.mergedClientIds]);

  React.useEffect(() => {
    setActivitiesVisibleLimit(50);
  }, [client.id]);

  // Direct D1 fetch of full historical payments for this member (bypasses usePayments's 30-day realtime window)
  React.useEffect(() => {
    if (!client?.id) {
      setRemoteClientPayments([]);
      return;
    }
    let active = true;
    setLoadingClientPayments(true);
    (async () => {
      try {
        const docsMap = new Map<string, Payment>();
        const cleanMemberId = client.memberId ? String(client.memberId).replace(/^#/, '').trim() : '';
        const cleanRgId = (client as any).redgitsId ? String((client as any).redgitsId).trim() : '';
        const clientNameLower = String(client.name || '').toLowerCase().trim();

        const queries: Array<Promise<any>> = clientAliasIds.slice(0, 6).map((id) =>
          getDocs(query(collection(db, 'payments'), where('clientId', '==', id), limit(500))).catch(() => null)
        );
        if (cleanRgId) {
          queries.push(
            getDocs(query(collection(db, 'payments'), where('redgitsId', '==', cleanRgId), limit(250))).catch(() => null)
          );
        }
        if (cleanMemberId) {
          queries.push(
            getDocs(query(collection(db, 'payments'), where('memberId', '==', cleanMemberId), limit(150))).catch(() => null)
          );
        }

        const snaps = await Promise.all(queries);
        if (!active) return;
        for (const snap of snaps) {
          if (!snap) continue;
          for (const d of snap.docs) {
            const p = { id: d.id, ...d.data() } as any;
            if (p.deleted_at) continue;
            const belongsByClientId = p.clientId && clientAliasIds.includes(String(p.clientId));
            const belongsByRgId = cleanRgId && String(p.redgitsId || '').trim() === cleanRgId;
            const pName = String(p.clientName || p.client_name || '').toLowerCase().trim();
            const belongsBySafeMemberId =
              cleanMemberId &&
              String(p.memberId || '').replace(/^#/, '').trim() === cleanMemberId &&
              (!p.clientId || clientAliasIds.includes(String(p.clientId))) &&
              Boolean(clientNameLower && pName && pName === clientNameLower);
            if (belongsByClientId || belongsByRgId || belongsBySafeMemberId) {
              docsMap.set(d.id, p as Payment);
            }
          }
        }
        setRemoteClientPayments(Array.from(docsMap.values()));
      } catch {
        // Non-fatal payment history fetch error
      } finally {
        if (active) setLoadingClientPayments(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [clientAliasIds, client.memberId, client.name, (client as any).redgitsId]);

  // Fetch attendance_history subcollection + root attendance directly from D1 when Activities tab is open
  React.useEffect(() => {
    if (!client?.id || activeTab !== 'activities') return;
    let active = true;
    setLoadingArchivedAttendances(true);
    (async () => {
      try {
        const subPromises = clientAliasIds.slice(0, 6).map((id) =>
          getDocs(query(collection(db, 'clients', id, 'attendance_history'), limit(500))).catch(() => null)
        );
        const rootPromises = clientAliasIds.slice(0, 6).map((id) =>
          getDocs(query(collection(db, 'attendance'), where('clientId', '==', id), limit(500))).catch(() => null)
        );
        const [subSnaps, rootSnaps] = await Promise.all([Promise.all(subPromises), Promise.all(rootPromises)]);
        if (!active) return;
        const rows: any[] = [];
        for (const snap of subSnaps) {
          if (!snap) continue;
          snap.docs.forEach((d: any) => {
            const data = d.data() || {};
            const notesStr = String(data.notes || '');
            const lockerM = notesStr.match(/Locker:\s*([^·]+)/i);
            const outM = notesStr.match(/Out:\s*(\d{2}:\d{2}(?::\d{2})?)/i);
            rows.push({
              id: d.id,
              clientId: client.id,
              date: data.checkedInAt || data.date || data.sessionDate || '',
              checkOutTime: data.checkOutTime || outM?.[1] || '',
              packageName: data.packageName || data.sessionTitle || data.sessionType || 'Gym Floor Access',
              branch: data.branch || data.branchName || 'Garden 8',
              recordedByName: data.recordedByName || data.checkedInBy || data.recordedBy || 'Front Desk',
              locker: data.locker || lockerM?.[1]?.trim() || '',
              status: data.status || 'Checked In',
            });
          });
        }
        for (const snap of rootSnaps) {
          if (!snap) continue;
          snap.docs.forEach((d: any) => {
            const data = d.data() || {};
            rows.push({
              id: d.id,
              clientId: client.id,
              date: data.date || data.checkedInAt || '',
              checkOutTime: data.checkOutTime || '',
              packageName: data.packageName || 'Gym Floor Access',
              branch: data.branch || 'Garden 8',
              recordedByName: data.recordedByName || data.recordedBy || 'Front Desk',
              locker: data.locker || '',
              status: data.status || 'Checked In',
            });
          });
        }
        setSubcolAttendances(rows);
      } catch {
        if (active) setSubcolAttendances([]);
      } finally {
        if (active) setLoadingArchivedAttendances(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [clientAliasIds, activeTab]);

  // Fetch freeze / membership status changes when Freezing tab is opened
  React.useEffect(() => {
    if (!client?.id || activeTab !== 'freezing') return;
    let active = true;
    Promise.all(
      clientAliasIds.slice(0, 6).map((id) =>
        getDocs(query(collection(db, 'membership_status_changes'), where('clientId', '==', id), limit(100))).catch(() => null)
      )
    ).then((snaps) => {
      if (!active) return;
      const list: any[] = [];
      for (const snap of snaps) {
        if (!snap) continue;
        snap.docs.forEach((d: any) => list.push({ id: d.id, ...d.data() }));
      }
      setMemberStatusChanges(list);
    });
    return () => {
      active = false;
    };
  }, [clientAliasIds, activeTab]);

  // Fetch transfer & upgrade logs when Transfers tab is opened (sorted in JS for D1 compatibility)
  React.useEffect(() => {
    if (!client?.id || activeTab !== 'transfers') return;
    let active = true;
    Promise.all([
      getDocs(query(collection(db, 'salesTransferLogs'), where('clientId', '==', client.id), limit(100))).catch(() => null),
      getDocs(query(collection(db, 'trainerTransferLogs'), where('clientId', '==', client.id), limit(100))).catch(() => null),
      getDocs(query(collection(db, 'upgrades'), where('clientId', '==', client.id), limit(100))).catch(() => null),
    ]).then(([stSnap, ttSnap, upgSnap]) => {
      if (!active) return;
      const sortDesc = (a: any, b: any) =>
        (toValidDate(b.createdAt || b.startDate)?.getTime() || 0) - (toValidDate(a.createdAt || a.startDate)?.getTime() || 0);
      setSalesTransfers(stSnap ? (stSnap.docs.map(d => ({ id: d.id, ...d.data() } as SalesTransferLog))).sort(sortDesc) : []);
      setTrainerTransfers(ttSnap ? (ttSnap.docs.map(d => ({ id: d.id, ...d.data() } as TrainerTransferLog))).sort(sortDesc) : []);
      setMemberUpgrades(upgSnap ? (upgSnap.docs.map(d => ({ id: d.id, ...d.data() }))).sort(sortDesc) : []);
    });
    return () => {
      active = false;
    };
  }, [client.id, activeTab]);

  // Fetch PT package records when Entitlements tab is opened
  React.useEffect(() => {
    if (!client?.id || activeTab !== 'entitlements') return;
    let active = true;
    getDocs(query(collection(db, 'ptPackageRecords'), where('clientId', '==', client.id), limit(50)))
      .then((snap) => {
        if (!active) return;
        setRemotePtRecords(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
      })
      .catch(() => {
        if (active) setRemotePtRecords([]);
      });
    return () => {
      active = false;
    };
  }, [client.id, activeTab]);

  const [remoteComments, setRemoteComments] = useState<any[]>([]);
  const [remoteInteractions, setRemoteInteractions] = useState<any[]>([]);
  const [remoteCallLogs, setRemoteCallLogs] = useState<any[]>([]);
  const [loadingTimeline, setLoadingTimeline] = useState(false);

  React.useEffect(() => {
    if (!client?.id) {
      setRemoteComments([]);
      setRemoteInteractions([]);
      setRemoteCallLogs([]);
      return;
    }
    let active = true;
    setLoadingTimeline(true);
    Promise.all(
      clientAliasIds.slice(0, 6).map((id) =>
        Promise.all([
          getDocs(collection(db, 'clients', id, 'comments')).catch(() => null),
          getDocs(collection(db, 'clients', id, 'interactions')).catch(() => null),
          getDocs(query(collection(db, 'callCenterLog'), where('clientDocId', '==', id), limit(200))).catch(() => null),
        ])
      )
    )
      .then((groups) => {
        if (!active) return;
        const cMap = new Map<string, any>();
        const iMap = new Map<string, any>();
        const ccMap = new Map<string, any>();
        for (const [cSnap, iSnap, ccSnap] of groups) {
          cSnap?.docs.forEach((d: any) => cMap.set(d.id, { ...d.data(), id: d.id }));
          iSnap?.docs.forEach((d: any) => iMap.set(d.id, { ...d.data(), id: d.id }));
          ccSnap?.docs.forEach((d: any) => ccMap.set(d.id, { ...d.data(), id: d.id }));
        }
        setRemoteComments(Array.from(cMap.values()));
        setRemoteInteractions(Array.from(iMap.values()));
        setRemoteCallLogs(Array.from(ccMap.values()));
      })
      .finally(() => {
        if (active) setLoadingTimeline(false);
      });
    return () => {
      active = false;
    };
  }, [clientAliasIds]);

  const mergedTimeline = React.useMemo(
    () =>
      mergeMemberTimelineEntries({
        inlineComments: client.comments,
        subComments: remoteComments,
        interactions: remoteInteractions,
        callCenterLogs: remoteCallLogs,
        legacyNotes: client.legacyNotes,
        lastCall: (client as any).lastCall,
      }),
    [client.comments, client.legacyNotes, (client as any).lastCall, remoteComments, remoteInteractions, remoteCallLogs]
  );

  // Get merged direct-D1 + realtime payments
  const clientPayments = React.useMemo(() => {
    const cMemberId = client.memberId ? String(client.memberId).replace(/^#/, '').trim() : '';
    const cRgId = (client as any).redgitsId ? String((client as any).redgitsId).trim() : '';
    const cNameLower = String(client.name || '').toLowerCase().trim();
    const byId = new Map<string, Payment>();
    for (const p of [...remoteClientPayments, ...payments]) {
      if (!p || (p as any).deleted_at) continue;
      const pClientId = String(p.clientId || '');
      const pRgId = String((p as any).redgitsId || '').trim();
      const pMemberId = String((p as any).memberId || '').replace(/^#/, '').trim();
      const pName = String((p as any).clientName || (p as any).client_name || '').toLowerCase().trim();
      const matches =
        (pClientId && clientAliasIds.includes(pClientId)) ||
        (cRgId && pRgId === cRgId) ||
        (cMemberId && pMemberId === cMemberId && (!pClientId || clientAliasIds.includes(pClientId)) && Boolean(cNameLower && pName === cNameLower));
      if (matches && !byId.has(p.id)) {
        byId.set(p.id, p);
      }
    }
    return Array.from(byId.values());
  }, [remoteClientPayments, payments, clientAliasIds, client.memberId, client.name, (client as any).redgitsId]);

  // Calculate unpaid
  const unpaidAmount = clientPayments.reduce((sum, p) => sum + Math.max(0, Number(p.amount ?? 0) - Number(p.amount_paid ?? 0)), 0);

  // Add comment handler
  const handleAddComment = async () => {
    if (!newComment.trim()) return;
    setIsSavingComment(true);
    try {
      const nextComment = {
        id: Math.random().toString(36).substring(7),
        text: newComment.trim(),
        date: new Date().toISOString(),
        author: currentUser?.name || 'System',
      };
      const comments = [...(client.comments || []), nextComment];
      await onUpdateClient(client.id, { comments });
      setRemoteComments((prev) => [nextComment, ...prev]);
      setNewComment('');
      toast.success('Comment added');
    } catch { toast.error('Failed to add comment'); }
    setIsSavingComment(false);
  };

  const isInzanTenant = getTenantId().toLowerCase().includes('inzan');

  const isClientSgfScoped = React.useMemo(
    () => isInzanTenant && shouldRestrictClientCoachToSgf(client, packages || []),
    [isInzanTenant, client, packages]
  );
  const isClientHybridSgfAndPt = React.useMemo(
    () =>
      isInzanTenant &&
      !isClientSgfScoped &&
      isSgfAcademyClient(client, packages || []),
    [isInzanTenant, isClientSgfScoped, client, packages]
  );
  const sgfInstructors = React.useMemo(
    () => (isInzanTenant ? buildSgfInstructorsList(coaches || [], users || [], currentUser) : []),
    [isInzanTenant, coaches, users, currentUser]
  );
  const regularAssignableCoaches = React.useMemo(() => {
    return filterAssignableCoachUsers(users, isInzanTenant);
  }, [users, isInzanTenant]);

  // Initialize edit form
  const assignableCoaches = React.useMemo(() => {
    if (isClientSgfScoped) {
      return sgfInstructors.map((inst) => ({
        id: inst.id,
        name: inst.name,
        email: inst.email || 'SGF Academy',
        role: 'coach' as const,
        coachId: inst.coachId,
      }));
    }
    if (isClientHybridSgfAndPt) {
      const merged = [
        ...sgfInstructors.map((inst) => ({
          id: inst.id,
          name: inst.name,
          email: 'SGF Academy',
          role: 'coach' as const,
          coachId: inst.coachId,
        })),
        ...regularAssignableCoaches,
      ];
      const seen = new Set<string>();
      return merged.filter((m) => {
        if (seen.has(m.id)) return false;
        seen.add(m.id);
        return true;
      });
    }
    return regularAssignableCoaches;
  }, [isClientSgfScoped, isClientHybridSgfAndPt, sgfInstructors, regularAssignableCoaches]);

  const [isQuickAssigningCoach, setIsQuickAssigningCoach] = useState(false);

  const handleQuickAssignCoach = async (coachUserId: string) => {
    setIsQuickAssigningCoach(true);
    try {
      if (!coachUserId || coachUserId === 'unassigned') {
        await onUpdateClient(client.id, {
          assignedCoachId: '',
          assignedCoachName: '',
          trainerName: '',
          coach: '',
        } as any);
        toast.success('Coach unassigned from member.');
        return;
      }

      const selectedUser = users.find(u => u.id === coachUserId);
      const selectedSgfInst = sgfInstructors.find(s => s.id === coachUserId);
      const candidateName = selectedSgfInst?.name || selectedUser?.name || '';
      const resolved = await resolveCoachAssignmentInfo(candidateName, coachUserId);
      const coachName =
        selectedSgfInst?.name ||
        resolved?.coachName ||
        selectedUser?.name ||
        selectedUser?.email ||
        'Coach';
      const effectiveCoachId = resolved?.coachUserId || selectedSgfInst?.id || coachUserId;
      const isAssigningSgfInstructor = Boolean(selectedSgfInst) || isClientSgfScoped;

      const updatedPackages = Array.isArray(client.packages)
        ? client.packages.map(p => {
            const pkgIsSgf = isSgfAcademyPackageName(
              p.packageName,
              (p as any).packageCategory || (p as any).category
            );
            const isPt =
              (p as any).type === 'Private' ||
              (p as any).hierarchy === 'Secondary' ||
              /pt|private|trainer/i.test(`${(p as any).category || ''} ${p.packageName || ''}`);
            const shouldStampPkg = isAssigningSgfInstructor ? pkgIsSgf : (isPt && !pkgIsSgf);
            if (shouldStampPkg && p.status === 'Active') {
              return {
                ...p,
                coachId: effectiveCoachId,
                coachName,
                trainerId: effectiveCoachId,
                trainerName: coachName,
              };
            }
            return p;
          })
        : client.packages;

      await onUpdateClient(client.id, {
        assignedCoachId: effectiveCoachId,
        assignedCoachDocId: resolved?.coachDocId || undefined,
        assignedCoachCustomId: resolved?.coachCustomId || selectedUser?.coachId || undefined,
        assignedCoachEmail: selectedUser?.email || undefined,
        assignedCoachName: coachName,
        trainerName: coachName,
        coach: coachName,
        staffAssignments: {
          ...(client.staffAssignments || {}),
          coach: {
            uid: effectiveCoachId,
            staffId: effectiveCoachId,
            docId: resolved?.coachDocId,
            customId: resolved?.coachCustomId || selectedUser?.coachId,
            name: coachName,
            staffName: coachName,
            email: selectedUser?.email,
          },
        },
        ...(updatedPackages ? { packages: updatedPackages as any } : {}),
      } as any);

      await notifyCoachClientAssigned({
        coachId: effectiveCoachId,
        coachUserId: effectiveCoachId,
        coachDocId: resolved?.coachDocId,
        coachCustomId: resolved?.coachCustomId || selectedUser?.coachId,
        coachName,
        clientId: client.id,
        clientName: client.name,
        memberId: client.memberId ? String(client.memberId) : undefined,
        packageName: (client as any).secondaryPackageType || client.packageType || 'Personal Training',
        branch: client.branch,
        assignedBy: currentUser?.name || currentUser?.email || 'Staff',
      });

      await addAuditLog(
        'UPDATE',
        'CLIENT',
        client.id,
        `Assigned member ${client.name} (#${client.memberId || client.id}) to Coach ${coachName}`,
        currentUser?.name
      );

      toast.success(`Assigned ${client.name} to Coach ${coachName}!`);
    } catch (err: any) {
      console.error('Error assigning coach:', err);
      toast.error(err?.message || 'Failed to assign coach.');
    } finally {
      setIsQuickAssigningCoach(false);
    }
  };

  const startEditing = () => {
    setFormData({
      name: client.name || '',
      phone: client.phone || '',
      backupPhone: client.backupPhone || '',
      jobTitle: client.jobTitle || '',
      dateOfBirth: client.dateOfBirth ? client.dateOfBirth.split('T')[0] : '',
      nationalId: client.nationalId || '',
      email: client.email || '',
      city: client.city || '',
      salesRep: client.salesRep || '',
      assignedTo: client.assignedTo || '',
      assignedCoachId: client.assignedCoachId || '',
      weight: client.weight || undefined,
      height: client.height || undefined,
      activityLevel: client.activityLevel || undefined,
      fitnessTarget: client.fitnessTarget || undefined,
      address: client.address || '',
      legacyMemberId: client.legacyMemberId || '',
      gender: client.gender || undefined,
      typeOfClient: client.typeOfClient || resolvedTypeOfClient,
      guestSerial: client.guestSerial || '',
      advertisingSource: client.advertisingSource || '',
      barcode: getSafeCleanMemberId(client.barcode) || '',
      nationality: client.nationality || '',
      emergencyContactName: client.emergencyContactName || '',
      civilStatus: client.civilStatus || '',
      cardId: client.cardId || '',
      civilianOrMilitary: client.civilianOrMilitary || 'None',
      medicalInfo: client.medicalInfo || '',
      preferredTime: client.preferredTime || undefined,
      colorLabel: client.colorLabel || '',
      photoURL: client.photoURL || ''
    });
    setIsEditing(true);
  };

  const handleSave = async () => {
    setIsSaving(true);
    try {
      const isRepLocked = Boolean(client.salesRep || client.assignedTo);
      const canReassign = canReassignMemberSalesRep(currentUser);
      const rawUpdates: any = { ...formData };
      if (isRepLocked && !canReassign) {
        // Enforce Sales Manager authority rule: preserve assigned sales rep unless Sales Manager
        rawUpdates.salesRep = client.salesRep || client.assignedTo || '';
      }
      if (rawUpdates.assignedCoachId !== undefined && rawUpdates.assignedCoachId !== client.assignedCoachId) {
        const selectedCoach = users.find(u => u.id === rawUpdates.assignedCoachId);
        const coachName = selectedCoach?.name || '';
        rawUpdates.assignedCoachName = coachName;
        rawUpdates.trainerName = coachName;
        rawUpdates.coach = coachName;
        if (coachName) {
          rawUpdates.staffAssignments = {
            ...(client.staffAssignments || {}),
            coach: {
              uid: rawUpdates.assignedCoachId,
              staffId: rawUpdates.assignedCoachId,
              name: coachName,
              staffName: coachName,
              email: selectedCoach?.email,
            },
          };
        }
      }
      const canUnlockCoreFields = isSalesManagerUser(currentUser) || isGeneralManagerOrCEO(currentUser);
      const updates = sanitizeMemberProfileUpdates(rawUpdates, client, currentUser, canUnlockCoreFields);
      await onUpdateClient(client.id, updates);
      setIsEditing(false);
    } catch (err: any) {
      alert(err?.message || 'Failed to update client profile');
    } finally {
      setIsSaving(false);
    }
  };

  const handleInputChange = (field: keyof Client, value: any) => {
    setFormData(prev => ({
      ...prev,
      [field]: value
    }));
  };

  const clientAttendances = React.useMemo(() => {
    const topLevel = attendances.filter(a => clientAliasIds.includes(String(a.clientId || '')));
    const seenDates = new Set<string>();
    const merged: any[] = [];
    for (const item of [...topLevel, ...subcolAttendances]) {
      const dateKey = (item.date || '').slice(0, 19);
      if (dateKey && seenDates.has(dateKey)) continue;
      if (dateKey) seenDates.add(dateKey);
      merged.push(item);
    }
    return merged.sort(
      (a, b) => (toValidDate(b.date)?.getTime() || 0) - (toValidDate(a.date)?.getTime() || 0)
    );
  }, [attendances, subcolAttendances, clientAliasIds]);

  // Helper for displaying fields
  const renderField = (
    label: string, 
    value: string | number | undefined | null, 
    fieldKey?: keyof Client, 
    type: 'text' | 'select' | 'number' | 'date' = 'text',
    options?: { value: string; label: string }[],
    disabled?: boolean
  ) => {
    const canUnlockCoreFields = isSalesManagerUser(currentUser) || isGeneralManagerOrCEO(currentUser);
    const isDisabled = disabled !== undefined ? disabled : (fieldKey ? isFieldLockedForUser(fieldKey, currentUser, client, canUnlockCoreFields) : false);
    if (isEditing && fieldKey) {
      if (type === 'select' && options) {
        return (
          <div className="flex flex-col space-y-1">
            <div className="flex items-center justify-between">
              <span className="text-[10px] text-muted-foreground font-semibold uppercase">{label}</span>
              {isDisabled && (
                <span className="text-[9px] text-amber-500 font-bold">🔒 Locked</span>
              )}
            </div>
            <select
              className="h-8 w-full rounded border border-input bg-background px-2 py-0 text-xs focus:outline-none focus:ring-1 focus:ring-primary text-foreground disabled:opacity-60 disabled:cursor-not-allowed"
              value={(formData[fieldKey] as string) || ''}
              onChange={e => handleInputChange(fieldKey, e.target.value)}
              disabled={isDisabled}
            >
              <option value="">Select...</option>
              {options.map(opt => (
                <option key={opt.value} value={opt.value}>{opt.label}</option>
              ))}
            </select>
          </div>
        );
      }
      return (
        <div className="flex flex-col space-y-1">
          <div className="flex items-center justify-between">
            <span className="text-[10px] text-muted-foreground font-semibold uppercase">{label}</span>
            {isDisabled && (
              <span className="text-[9px] text-amber-500 font-bold">🔒 Locked</span>
            )}
          </div>
          <Input
            type={type}
            disabled={isDisabled}
            className="h-8 text-xs bg-background text-foreground disabled:opacity-60 disabled:cursor-not-allowed"
            value={(formData[fieldKey] !== undefined ? formData[fieldKey] : '') as any}
            onChange={e => handleInputChange(fieldKey, type === 'number' ? parseFloat(e.target.value) || 0 : e.target.value)}
          />
        </div>
      );
    }

    const isPhoneField = fieldKey === 'phone' || fieldKey === 'backupPhone';
    return (
      <div className="text-left border-b border-border pb-1.5">
        <span className="text-[10px] text-muted-foreground font-medium block uppercase tracking-wider">{label}</span>
        {isPhoneField && value ? (
          <button
            type="button"
            onClick={() =>
              openClickToCallModal({
                clientId: client.id,
                memberId: client.memberId,
                name: client.name,
                phone: String(value),
                backupPhone: client.backupPhone,
                status: client.status,
                branch: client.branch,
                packageType: client.packageType,
                source: client.source,
              })
            }
            className="inline-flex items-center gap-1 text-xs font-bold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
            title="Click to Call"
          >
            <Phone className="h-3 w-3" />
            {value}
          </button>
        ) : (
          <span className="text-xs font-semibold text-foreground">{value || '—'}</span>
        )}
      </div>
    );
  };

  const getAge = (dob: string | undefined) => safeGetAge(dob);

  const handleUpgradeClick = (pkgName?: string) => {
    setUpgradeDialogClientId(client.id);
    setUpgradePkgName(pkgName || '');
    setUpgradeStartDate(format(new Date(), 'yyyy-MM-dd'));
  };

  const handleAddPackageClick = () => {
    if (setAddPackageDialogClientId) {
      setAddPackageDialogClientId(client.id);
    } else {
      handleUpgradeClick();
    }
  };

  return (
    <div className="flex flex-col w-full h-full min-h-0 overflow-hidden bg-background text-foreground">
      {/* Top Navigation Bar with Back Button */}
      <div className="bg-muted/30 px-3 sm:px-6 py-2 sm:py-2.5 flex items-center justify-between border-b border-border flex-shrink-0 gap-2 sm:gap-3">
        <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
          <Button
            variant="outline"
            size="sm"
            onClick={onClose}
            className="h-8 px-2.5 sm:px-3 text-xs font-bold gap-1.5 border-border bg-card hover:bg-muted shadow-sm shrink-0"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Back to Members</span>
            <span className="sm:hidden">Back</span>
          </Button>
          <div className="h-4 w-px bg-border hidden sm:block shrink-0" />
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar scroll-smooth flex-1 min-w-0 py-0.5">
            {[
              { id: 'member_data', label: 'Overview', fullLabel: 'Overview (Details & Actions)' },
              { id: 'package_data', label: 'Packages', fullLabel: 'Packages & Benefits' },
              { id: 'inbody', label: 'InBody', fullLabel: 'InBody / Visbody' },
              { id: 'invitations', label: 'Guests & Referrals', fullLabel: 'Guests, Referrals & Invites' },
              { id: 'financials', label: 'Financials', fullLabel: 'Financials' },
              { id: 'freezing', label: 'Freezing', fullLabel: 'Freezing' },
              { id: 'activities', label: 'Activities', fullLabel: 'Activities' },
              { id: 'files', label: 'Files', fullLabel: 'Files' },
              { id: 'comments', label: 'Comments', fullLabel: 'Comments Log' },
              { id: 'transfers', label: 'Transfers', fullLabel: 'Transfer History' },
              { id: 'entitlements', label: 'Entitlements', fullLabel: 'Entitlements' }
            ].map(tab => (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id as TabType)}
                className={`px-3 py-1 text-xs font-bold rounded-lg transition-all duration-150 whitespace-nowrap shrink-0 ${
                  activeTab === tab.id
                    ? 'bg-primary text-primary-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground hover:bg-muted/50'
                }`}
              >
                <span className="hidden md:inline">{tab.fullLabel}</span>
                <span className="md:hidden">{tab.label}</span>
              </button>
            ))}
          </div>
        </div>
        <button 
          onClick={onClose}
          className="text-muted-foreground hover:text-foreground font-black text-sm p-1 ml-1 sm:ml-2 shrink-0"
          title="Close"
        >
          ✕
        </button>
      </div>

      {/* Main Container */}
      <div className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8">
        {/* View Header with Action Buttons */}
        <div className="flex flex-col gap-4 mb-8 border-b border-border pb-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-left">
            <div className="flex items-center gap-3.5 min-w-0 flex-1">
              {(() => {
                const headerPhotoUrl = resolveMemberPhotoUrl(client.photoURL, (client as any).photoLocal);
                return headerPhotoUrl ? (
                  <div className="relative h-12 w-12 sm:h-14 sm:w-14 rounded-full bg-muted border-2 border-primary flex items-center justify-center text-muted-foreground shrink-0 overflow-hidden">
                    <UserIcon className="h-6 w-6 sm:h-7 sm:w-7" />
                    <img
                      src={headerPhotoUrl}
                      alt={client.name}
                      className="absolute inset-0 h-full w-full rounded-full object-cover"
                      onError={(e) => {
                        const el = e.currentTarget as HTMLImageElement;
                        const fallback = getMemberPhotoFallbackUrl(headerPhotoUrl, (client as any).photoLocal);
                        if (fallback && !el.dataset.triedFallback) {
                          el.dataset.triedFallback = '1';
                          el.src = fallback;
                          return;
                        }
                        el.style.display = 'none';
                      }}
                    />
                  </div>
                ) : (
                  <div className="h-12 w-12 sm:h-14 sm:w-14 rounded-full bg-muted border border-border flex items-center justify-center text-muted-foreground shrink-0">
                    <UserIcon className="h-6 w-6 sm:h-7 sm:w-7" />
                  </div>
                );
              })()}
              <div className="min-w-0 flex-1">
                <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground block">
                  {isLeadAccount ? 'Lead Profile' : 'Member Profile'}
                </span>
                <h2 className="text-xl sm:text-2xl font-extrabold text-foreground flex items-center gap-2 flex-wrap leading-tight break-words">
                  <span>{client.name || 'Unnamed Member'}</span>
                  {client.colorLabel && (
                    <span className="inline-block h-3 w-3 rounded-full shrink-0" style={{ backgroundColor: client.colorLabel }} />
                  )}
                </h2>
                <div className="flex items-center gap-1.5 flex-wrap text-xs text-muted-foreground mt-1">
                  <button
                    type="button"
                    onClick={() =>
                      openClickToCallModal({
                        clientId: client.id,
                        memberId: client.memberId,
                        name: client.name,
                        phone: client.phone,
                        backupPhone: client.backupPhone,
                        status: client.status,
                        branch: client.branch,
                        packageType: client.packageType,
                        source: client.source,
                      })
                    }
                    className="inline-flex items-center gap-1 font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                    title="Click to Call"
                  >
                    <Phone className="h-3 w-3" />
                    {client.phone}
                  </button>
                  <span>·</span>
                  <span>{client.branch || 'Main Branch'}</span>
                  <span>·</span>
                  {isLeadAccount ? (
                    <Badge className="bg-amber-500/10 text-amber-600 hover:bg-amber-500/10 border border-amber-500/30 uppercase text-[10px]">
                      Lead / Prospect
                    </Badge>
                  ) : (
                    <Badge className={client.status === 'Active' ? 'bg-emerald-500/10 text-emerald-500 hover:bg-emerald-500/10 border border-emerald-500/20 text-[10px]' : 'bg-rose-500/10 text-rose-500 hover:bg-rose-500/10 border border-rose-500/20 text-[10px]'}>
                      {client.status}
                    </Badge>
                  )}
                  {unpaidAmount > 0 && (
                    <Badge className="bg-red-500/10 text-red-500 hover:bg-red-500/10 border border-red-500/20 text-[10px]">
                      Unpaid: {unpaidAmount.toLocaleString()} LE
                    </Badge>
                  )}
                  <button
                    type="button"
                    onClick={() => setActiveTab('inbody')}
                    className="inline-flex items-center gap-1 rounded-full bg-cyan-500/10 hover:bg-cyan-500/20 text-cyan-700 dark:text-cyan-300 border border-cyan-500/30 px-2 py-0.5 text-[10px] font-bold transition-colors cursor-pointer"
                    title="Open InBody / Visbody-M60 Body Composition & 3D Reports"
                  >
                    <Scale className="h-2.5 w-2.5 shrink-0" />
                    {client.latestInBody ? (
                      <span>
                        InBody: {client.latestInBody.weight}kg
                        {client.latestInBody.bodyFat !== undefined ? ` · ${client.latestInBody.bodyFat}% BF` : ''}
                        {client.latestInBody.inbodyScore !== undefined ? ` · Score ${client.latestInBody.inbodyScore}` : ''}
                      </span>
                    ) : (
                      <span>InBody / Visbody</span>
                    )}
                  </button>
                  {referrerInfo.referrerLabel && (
                    referrerInfo.referrerClientId ? (
                      <button
                        type="button"
                        onClick={() => {
                          setAppActiveTab('clients');
                          setActiveClientId(referrerInfo.referrerClientId!);
                        }}
                        className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 px-2 py-0.5 text-[10px] font-bold transition-colors cursor-pointer"
                        title={`Open referrer profile: ${referrerInfo.referrerLabel}`}
                      >
                        <span>
                          Referred by: {referrerInfo.referrerLabel}
                          {referrerInfo.referrerMemberId ? ` (#${referrerInfo.referrerMemberId})` : ''}
                        </span>
                        <ExternalLink className="h-2.5 w-2.5 shrink-0" />
                      </button>
                    ) : (
                      <Badge className="bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 text-[10px] font-bold">
                        Referred by: {referrerInfo.referrerLabel}
                        {referrerInfo.referrerMemberId ? ` (#${referrerInfo.referrerMemberId})` : ''}
                      </Badge>
                    )
                  )}
                </div>
              </div>
            </div>

            {/* Member ID Display Card */}
            <div 
              onClick={() => {
                const idToCopy = preferredMemberCode || client.id;
                if (idToCopy) {
                  navigator.clipboard.writeText(idToCopy);
                  toast.success(`Member ID copied: ${idToCopy}`);
                }
              }}
              title="Click to copy Member ID"
              className="px-4 py-2 bg-muted/50 hover:bg-muted/80 transition-colors cursor-pointer border border-border rounded-xl flex sm:flex-col items-center sm:items-start justify-between sm:justify-center shrink-0 shadow-xs gap-1.5 w-full sm:w-auto"
            >
              <span className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest block">Member ID</span>
              <span className="text-base sm:text-xl font-black font-mono tracking-wider text-foreground">
                {preferredMemberCode ? `#${preferredMemberCode}` : `Lead #${client.leadId || client.redgitsId || client.id || '—'}`}
              </span>
            </div>
          </div>

          {/* Above-the-Fold 1-Tap Smart Locker Bar + Core Member Actions */}
          <div className="flex flex-wrap gap-2 items-center">
            {(() => {
              const topLocker = lockerStatus?.assignedLocker || null;
              const topPin = issuedPinOverride || lockerStatus?.pin || topLocker?.crmPin || null;
              const gNorm = String(client.gender || '').toLowerCase();
              const isFem = gNorm.startsWith('f') || gNorm === 'women';
              const lGroups = lockerStatus?.groups || [];
              const targetGrp = isFem
                ? lGroups.find((g) => /women|female|lad/i.test(`${g.name} ${g.slug || ''}`))
                : lGroups.find((g) => /men|male|gent/i.test(`${g.name} ${g.slug || ''}`) && !/women|female|lad/i.test(`${g.name} ${g.slug || ''}`));

              if (topLocker) {
                return (
                  <Button
                    type="button"
                    size="sm"
                    disabled={isOperatingLocker}
                    onClick={handleFrontDeskOpenLocker}
                    className="h-9 px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs gap-1.5 shadow-sm"
                  >
                    <Unlock className="h-3.5 w-3.5" />
                    Locker {topLocker.name}{topPin ? ` · PIN ${topPin}` : ''} (Tap to Open)
                  </Button>
                );
              }
              if (!isLeadAccount) {
                return (
                  <Button
                    type="button"
                    size="sm"
                    disabled={isOperatingLocker}
                    onClick={() => handleFrontDeskClaimLocker(targetGrp?.id, isFem ? 'Female' : 'Male')}
                    className="h-9 px-3.5 rounded-xl bg-teal-600 hover:bg-teal-500 text-white font-bold text-xs gap-1.5 shadow-sm"
                  >
                    <Lock className="h-3.5 w-3.5" />
                    {isOperatingLocker ? 'Assigning...' : `Assign ${isFem ? "Women's" : "Men's"} Locker`}
                  </Button>
                );
              }
              return null;
            })()}

            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setAppActiveTab('lockers')}
              className="h-9 px-3 rounded-xl font-bold text-xs gap-1.5 border-teal-500/40 text-teal-600 dark:text-teal-300 hover:bg-teal-500/10"
            >
              <Lock className="h-3.5 w-3.5" />
              Locker Map
            </Button>

            <Button
              variant="outline"
              size="sm"
              className="h-9 px-3.5 rounded-xl font-bold text-xs"
              onClick={() => {
                setActiveTab('package_data');
              }}
            >
              Packages
            </Button>

            <Button
              type="button"
              size="sm"
              onClick={() => {
                setActiveTab('invitations');
              }}
              className="h-10 px-4 rounded-xl bg-primary text-primary-foreground hover:bg-primary/90 font-bold text-xs sm:text-sm gap-2 shadow-sm"
            >
              <UserPlus className="h-4 w-4 shrink-0" />
              <span>Guests, Referrals &amp; Invites</span>
              <span className="hidden sm:inline font-mono text-[11px] opacity-85">
                [ {Number(client.guestInvitesRemaining ?? (client as any).invitationsRemaining ?? 0)} Passes · {allReferredByThisMember.length} Referrals ]
              </span>
            </Button>

            <Button
              variant="outline"
              size="sm"
              className="h-9 px-3.5 rounded-xl font-bold text-xs gap-1.5 border-emerald-500/40 text-emerald-600 dark:text-emerald-300 hover:bg-emerald-500/10"
              onClick={() => openWhatsAppChat({ phone: client.phone })}
            >
              WhatsApp
            </Button>

            <Button
              variant="outline"
              size="sm"
              className="h-9 px-3.5 rounded-xl font-bold text-xs gap-1.5"
              onClick={() =>
                openClickToCallModal({
                  clientId: client.id,
                  memberId: client.memberId,
                  name: client.name,
                  phone: client.phone,
                  backupPhone: client.backupPhone,
                  status: client.status,
                  branch: client.branch,
                  packageType: client.packageType,
                  source: client.source,
                })
              }
            >
              <Phone className="h-3.5 w-3.5" />
              Call
            </Button>

            {/* 1-Click Quick Assign Coach Selector */}
            <div className="flex items-center gap-1.5 bg-muted/50 border border-border rounded-xl px-3 h-9">
              <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground shrink-0">
                {isClientSgfScoped ? 'SGF Coach:' : 'Coach:'}
              </span>
              <select
                className="bg-transparent text-xs font-bold text-foreground focus:outline-none cursor-pointer disabled:opacity-50 max-w-[155px]"
                value={
                  client.assignedCoachId && assignableCoaches.some(u => u.id === client.assignedCoachId)
                    ? client.assignedCoachId
                    : assignableCoaches.find(u => u.name?.toLowerCase() === (client.assignedCoachName || (client as any).trainerName || '').toLowerCase())?.id || 'unassigned'
                }
                disabled={isQuickAssigningCoach}
                onChange={(e) => handleQuickAssignCoach(e.target.value)}
                title="1-Click Assign Member to Coach"
              >
                <option value="unassigned" className="bg-background text-foreground">Unassigned</option>
                {assignableCoaches.map(coach => (
                  <option key={coach.id} value={coach.id} className="bg-background text-foreground">
                    {coach.name} ({coach.email || coach.role})
                  </option>
                ))}
              </select>
            </div>

            <BlacklistQuickButton client={client} size="sm" className="h-9 px-3 rounded-xl" />

            <Button
              variant="outline"
              size="sm"
              onClick={isEditing ? () => setIsEditing(false) : startEditing}
              className={`h-9 px-3.5 rounded-xl font-bold text-xs ${
                isEditing
                  ? 'bg-rose-600 hover:bg-rose-700 border-rose-500 text-white'
                  : 'bg-background hover:bg-muted text-foreground'
              }`}
            >
              {isEditing ? (
                <>
                  <Lock className="h-3.5 w-3.5 mr-1" />
                  Cancel Edit
                </>
              ) : (
                <>
                  <Edit3 className="h-3.5 w-3.5 mr-1" />
                  Edit Details
                </>
              )}
            </Button>

            <Button
              variant="outline"
              size="sm"
              disabled={isResettingPortalPassword || isActivatingPortal}
              onClick={async () => {
                const effMemberId = preferredMemberCode || client.id;
                setIsResettingPortalPassword(true);
                try {
                  const { uid } = await resetClientPortalPassword(
                    client.id,
                    effMemberId,
                    client.name,
                    client.portalUserId,
                    client.phone
                  );
                  if (!client.portalUserId && uid) {
                    await onUpdateClient(client.id, { portalUserId: uid });
                  }
                  toast.success(`App Login password set to 12345678 for ${client.name} (Login ID: #${effMemberId})`);
                } catch (err: any) {
                  toast.error(err?.message || 'Failed to reset member password');
                } finally {
                  setIsResettingPortalPassword(false);
                }
              }}
              className="h-9 px-3 rounded-xl border-amber-500/40 text-amber-600 dark:text-amber-400 hover:bg-amber-500/10 font-bold text-xs gap-1.5"
              title="Enable / Reset member mobile app password to 12345678"
            >
              <Key className="h-3.5 w-3.5" />
              {isResettingPortalPassword ? 'Resetting...' : client.portalUserId ? 'Reset App Pass' : 'Activate App Login'}
            </Button>
          </div>
        </div>

        {/* Tab Contents */}
        {activeTab === 'member_data' && (
          <div className="space-y-8">
            <ClientTrainingContextPanel clientId={client.id} compact />
            <MemberCoachSessionsInline clientId={client.id} />
            {(() => {
              const inc = evaluateClientIncomplete(client);
              if (inc.complete) return null;
              return (
                <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300 flex flex-wrap items-center gap-2">
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  <span className="font-bold">{inc.label}:</span>
                  <span>{inc.missingFields.join(', ')}</span>
                </div>
              );
            })()}
            {/* Desktop Two-Column Airy Layout (Profile Identity + Details) */}
            <div className="grid grid-cols-1 md:grid-cols-4 gap-7 text-left">
              {/* Left Column: Consolidated Identity + App Quotas */}
              <div className="md:col-span-1 space-y-6">
                {/* Consolidated Profile + Member ID Card */}
                <div className="border border-border/70 rounded-2xl p-6 bg-card shadow-xs flex flex-col items-center justify-center text-center space-y-3">
                  <div className="relative group cursor-pointer">
                    {(() => {
                      const cardPhotoUrl = resolveMemberPhotoUrl(client.photoURL, (client as any).photoLocal);
                      return cardPhotoUrl ? (
                        <div className="relative h-28 w-28 rounded-full bg-muted border-2 border-primary flex items-center justify-center text-muted-foreground overflow-hidden">
                          <UserIcon className="h-12 w-12" />
                          <img
                            src={cardPhotoUrl}
                            alt={client.name}
                            className="absolute inset-0 h-full w-full rounded-full object-cover"
                            onError={(e) => {
                              const el = e.currentTarget as HTMLImageElement;
                              const fallback = getMemberPhotoFallbackUrl(cardPhotoUrl, (client as any).photoLocal);
                              if (fallback && !el.dataset.triedFallback) {
                                el.dataset.triedFallback = '1';
                                el.src = fallback;
                                return;
                              }
                              el.style.display = 'none';
                            }}
                          />
                        </div>
                      ) : (
                        <div className="h-28 w-28 rounded-full bg-muted border flex items-center justify-center text-muted-foreground">
                          <UserIcon className="h-12 w-12" />
                        </div>
                      );
                    })()}
                    
                    {/* Hover Overlay */}
                    <div 
                      onClick={() => fileInputRef.current?.click()}
                      className="absolute inset-0 bg-black/60 rounded-full opacity-0 group-hover:opacity-100 flex flex-col items-center justify-center transition-all duration-200 border border-primary/40"
                    >
                      {isUploadingPhoto ? (
                        <Loader2 className="h-6 w-6 text-white animate-spin" />
                      ) : (
                        <>
                          <Camera className="h-6 w-6 text-white mb-1" />
                          <span className="text-[9px] text-white/90 font-bold uppercase tracking-wider">Upload</span>
                        </>
                      )}
                    </div>
                  </div>

                  {photoUploadStatus && (
                    <span className="text-[10px] text-primary font-bold animate-pulse">{photoUploadStatus}</span>
                  )}

                  <input 
                    type="file" 
                    ref={fileInputRef} 
                    onChange={handlePhotoUpload} 
                    accept="image/*" 
                    className="hidden" 
                  />

                  <div className="space-y-1">
                    <h3 className="font-bold text-base text-foreground">{client.name}</h3>
                    <button
                      type="button"
                      onClick={() =>
                        openClickToCallModal({
                          clientId: client.id,
                          memberId: client.memberId,
                          name: client.name,
                          phone: client.phone,
                          backupPhone: client.backupPhone,
                          status: client.status,
                          branch: client.branch,
                          packageType: client.packageType,
                          source: client.source,
                        })
                      }
                      className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                      title="Click to Call"
                    >
                      <Phone className="h-3 w-3" />
                      {client.phone}
                    </button>
                  </div>

                  {(() => {
                    const resolvedAccountNumber = String((client as any).accountNumber || client.redgitsId || client.leadId || '').trim();
                    const cleanPreferred = String(preferredMemberCode || '').trim();
                    return (
                      <div className="pt-2 border-t border-border/60 w-full flex flex-col items-center gap-2">
                        <span className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest">
                          {cleanPreferred ? 'Membership ID' : 'Account #'}
                        </span>
                        <span className="text-2xl font-black font-mono text-rose-500 tracking-wider">
                          #{cleanPreferred || resolvedAccountNumber || '—'}
                        </span>
                        {resolvedAccountNumber && resolvedAccountNumber !== cleanPreferred && (
                          <span className="text-[11px] font-mono text-muted-foreground">
                            Account #{resolvedAccountNumber}
                          </span>
                        )}
                        <div className="flex flex-wrap items-center justify-center gap-1.5">
                          <Badge className="bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/15 border border-emerald-500/30">
                            {client.status}
                          </Badge>
                          {(() => {
                            const codeMeta = getInzanMemberCodeMeta(preferredMemberCode || client.barcode);
                            if (!codeMeta) return null;
                            return (
                              <Badge variant="outline" className={`text-[10px] font-bold px-2 py-0.5 ${codeMeta.badgeClass}`}>
                                {codeMeta.prefix} • {codeMeta.shortLabel}
                              </Badge>
                            );
                          })()}
                        </div>
                      </div>
                    );
                  })()}

                  {/* Collapsible Portal Access Controls */}
                  <div className="w-full pt-2 border-t border-border/50 text-left">
                    <button
                      type="button"
                      onClick={() => setShowPortalControls((prev) => !prev)}
                      className="w-full flex items-center justify-between text-[11px] font-semibold text-muted-foreground hover:text-foreground py-1 cursor-pointer"
                    >
                      <span>Portal: {client.portalUserId ? 'Active' : 'Not Activated'}</span>
                      <span className="text-primary font-bold">{showPortalControls ? 'Hide' : 'Manage'}</span>
                    </button>
                    {showPortalControls && (
                      <div className="mt-2 pt-2 border-t border-border/40 space-y-2">
                        <p className="text-[11px] font-mono text-muted-foreground">
                          Login ID: <strong className="text-foreground">#{preferredMemberCode || client.id}</strong> · Default Pass: <strong className="text-foreground">12345678</strong>
                        </p>
                        <div className="flex flex-col gap-1.5">
                          {!client.portalUserId && (
                            <Button
                              type="button"
                              size="sm"
                              disabled={isActivatingPortal || isResettingPortalPassword}
                              onClick={async () => {
                                const effMemberId = preferredMemberCode || client.id;
                                setIsActivatingPortal(true);
                                try {
                                  const { uid } = await createClientAccount(client.id, effMemberId, client.name, client.phone);
                                  await onUpdateClient(client.id, { portalUserId: uid });
                                  toast.success(`Member Portal enabled for ${client.name}! Login ID: #${effMemberId} | Default Password: 12345678`);
                                } catch (err: any) {
                                  toast.error(err?.message || 'Failed to enable member portal');
                                } finally {
                                  setIsActivatingPortal(false);
                                }
                              }}
                              className="w-full h-7 text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white gap-1.5"
                            >
                              <Unlock className="h-3.5 w-3.5" />
                              {isActivatingPortal ? 'Activating...' : 'Enable Portal Access'}
                            </Button>
                          )}
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={isResettingPortalPassword || isActivatingPortal}
                            onClick={async () => {
                              const effMemberId = preferredMemberCode || client.id;
                              setIsResettingPortalPassword(true);
                              try {
                                const { uid } = await resetClientPortalPassword(
                                  client.id,
                                  effMemberId,
                                  client.name,
                                  client.portalUserId,
                                  client.phone
                                );
                                if (!client.portalUserId && uid) {
                                  await onUpdateClient(client.id, { portalUserId: uid });
                                }
                                toast.success(`Portal password reset to 12345678 for ${client.name} (Login ID: #${effMemberId})`);
                              } catch (err: any) {
                                toast.error(err?.message || 'Failed to reset member password');
                              } finally {
                                setIsResettingPortalPassword(false);
                              }
                            }}
                            className="w-full h-7 text-xs font-bold border-indigo-500/40 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-500/10 gap-1.5"
                          >
                            <Key className="h-3.5 w-3.5" />
                            {isResettingPortalPassword ? 'Resetting...' : 'Reset Password (12345678)'}
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                {/* Mobile App Style Member Benefits & Progress Bars Widget */}
                {(() => {
                  const rawC = client as any;
                  const allPkgs = Array.isArray(client.packages) ? client.packages : [];
                  const sessionSummary = computeActiveSessionSummary(allPkgs, Date.now(), isSecondaryPackageItem);
                  const dedupedPkgs = sessionSummary.dedupedPackages;
                  const todayIso = new Date().toISOString().slice(0, 10);
                  const primaryPkg =
                    dedupedPkgs.find(p => !isSecondaryPackageItem(p) && p.status === 'Active' && !(p as any).isQueuedRenewal && (!p.startDate || String(p.startDate).slice(0, 10) <= todayIso)) ||
                    dedupedPkgs.find(p => !isSecondaryPackageItem(p) && (p.status === 'Active' || (p.status as any) === 'Frozen' || p.status === 'Hold')) ||
                    dedupedPkgs.find(p => !isSecondaryPackageItem(p)) ||
                    null;

                  const secondaryPkgs = dedupedPkgs.filter(p => isSecondaryPackageItem(p));
                  const activeSecondaryPkgs = sessionSummary.activeSecondaryPaidPkgs;
                  const activeSecondaryPkg = activeSecondaryPkgs[0] || secondaryPkgs.find(p => p.status === 'Active') || secondaryPkgs[0] || null;

                  const primaryExpiry = primaryPkg?.endDate || client.membershipExpiry || rawC.expiryDate;
                  const primaryStart = primaryPkg?.startDate || client.startDate || rawC.joinDate;
                  const daysLeft = getDaysRemainingToRenew(primaryExpiry, primaryStart, primaryPkg?.packageName);
                  const startObj = toValidDate(primaryStart);
                  const endObj = toValidDate(primaryExpiry);
                  const totalDaysSpan =
                    startObj && endObj && endObj.getTime() > startObj.getTime()
                      ? Math.max(1, Math.round((endObj.getTime() - startObj.getTime()) / 86400000))
                      : Math.max(30, daysLeft || 30);
                  const daysPct = Math.min(100, Math.max(0, Math.round((daysLeft / totalDaysSpan) * 100)));

                  const b = resolvePackageBenefits(primaryPkg || dedupedPkgs[0] || {});

                  const invTotal = Math.max(Number(rawC.invitationsTotal ?? b.invTotal ?? 0), Number(rawC.invitationsRemaining ?? 0));
                  const invUsed = Number(rawC.invitationsUsed ?? b.invUsed ?? 0);
                  const invRem = Number(rawC.invitationsRemaining ?? client.guestInvitesRemaining ?? Math.max(0, invTotal - invUsed));
                  const invPct = invTotal > 0 ? Math.min(100, Math.max(0, Math.round((invRem / invTotal) * 100))) : 0;

                  const freezeTotal = Math.max(Number(rawC.freezeAllowanceDays ?? b.freezeTotal ?? 0), Number(rawC.freezeDaysRemaining ?? 0));
                  const freezeUsed = Number(rawC.freezeDaysUsed ?? b.freezeUsed ?? 0);
                  const freezeRem = Number(rawC.freezeDaysRemaining ?? Math.max(0, freezeTotal - freezeUsed));
                  const freezePct = freezeTotal > 0 ? Math.min(100, Math.max(0, Math.round((freezeRem / freezeTotal) * 100))) : 0;

                  const freePtTotal = Math.max(Number(rawC.freePtSessionsTotal ?? b.freePtTotal ?? 0), Number(rawC.freePtSessionsRemaining ?? 0));
                  const freePtUsed = Number(rawC.freePtSessionsUsed ?? b.freePtUsed ?? 0);
                  const freePtRem = Number(rawC.freePtSessionsRemaining ?? Math.max(0, freePtTotal - freePtUsed));
                  const freePtPct = freePtTotal > 0 ? Math.min(100, Math.max(0, Math.round((freePtRem / freePtTotal) * 100))) : 0;

                  const hasSummedSecondary = activeSecondaryPkgs.length > 0 && sessionSummary.paidPtTotal > 0;
                  const paidPtTotal = hasSummedSecondary
                    ? sessionSummary.paidPtTotal
                    : Number(rawC.paidPtSessionsTotal || (activeSecondaryPkg as any)?.totalSessions || (activeSecondaryPkg as any)?.sessionsTotal || 0);
                  const paidPtRem = hasSummedSecondary
                    ? sessionSummary.paidPtRemaining
                    : Number(rawC.paidPtSessionsRemaining || activeSecondaryPkg?.sessionsRemaining || 0);
                  const paidPtPct = paidPtTotal > 0 ? Math.min(100, Math.max(0, Math.round((paidPtRem / paidPtTotal) * 100))) : 0;

                  return (
                    <div className="border border-emerald-500/30 rounded-xl p-3.5 bg-card dark:bg-zinc-950/90 text-foreground dark:text-white space-y-3 text-left shadow-md">
                      <div className="flex items-center justify-between border-b border-border dark:border-zinc-800 pb-2">
                        <span className="text-[10px] font-extrabold uppercase tracking-widest text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5">
                          <Sparkles className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                          Member App Benefits
                        </span>
                        <Badge className="bg-emerald-500/15 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 text-[9px] h-4 px-1.5 font-bold">
                          Phone View
                        </Badge>
                      </div>

                      {/* 1. Membership Days Progress Bar */}
                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="font-bold text-foreground dark:text-zinc-200 truncate max-w-[140px]">
                            {primaryPkg?.packageName || client.packageType || 'Membership'}
                          </span>
                          <span className="font-mono font-black text-emerald-600 dark:text-emerald-400">
                            {daysLeft}d left
                          </span>
                        </div>
                        <div className="h-2 w-full rounded-full bg-muted dark:bg-zinc-800 overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all duration-500 ${
                              daysLeft <= 7
                                ? 'bg-gradient-to-r from-rose-500 to-amber-500'
                                : 'bg-gradient-to-r from-emerald-500 to-teal-400'
                            }`}
                            style={{ width: `${daysPct}%` }}
                          />
                        </div>
                        <div className="flex justify-between text-[9px] text-muted-foreground dark:text-zinc-400 font-mono">
                          <span>{safeFormatDate(primaryStart, 'dd MMM yy', '—')}</span>
                          <span>Exp: {safeFormatDate(primaryExpiry, 'dd MMM yy', '—')}</span>
                        </div>
                      </div>

                      {/* 2. Guest Invitations Progress Bar */}
                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="text-muted-foreground dark:text-zinc-300 font-medium">Guest Invitations</span>
                          <span className="font-mono font-bold text-indigo-600 dark:text-indigo-400">
                            {invRem} / {invTotal} left
                          </span>
                        </div>
                        <div className="h-1.5 w-full rounded-full bg-muted dark:bg-zinc-800 overflow-hidden">
                          <div
                            className="h-full rounded-full bg-gradient-to-r from-indigo-500 to-sky-400 transition-all duration-500"
                            style={{ width: `${invPct}%` }}
                          />
                        </div>
                      </div>

                      {/* 3. Freeze Balance Progress Bar */}
                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="text-muted-foreground dark:text-zinc-300 font-medium">Freeze Allowance</span>
                          <span className="font-mono font-bold text-cyan-600 dark:text-cyan-400">
                            {freezeRem} / {freezeTotal}d left
                          </span>
                        </div>
                        <div className="h-1.5 w-full rounded-full bg-muted dark:bg-zinc-800 overflow-hidden">
                          <div
                            className="h-full rounded-full bg-gradient-to-r from-cyan-500 to-blue-400 transition-all duration-500"
                            style={{ width: `${freezePct}%` }}
                          />
                        </div>
                      </div>

                      {/* 4. Free PT Quota Progress Bar */}
                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="text-muted-foreground dark:text-zinc-300 font-medium">Free PT Quota</span>
                          <span className="font-mono font-bold text-amber-600 dark:text-amber-400">
                            {freePtRem} / {freePtTotal} ses
                          </span>
                        </div>
                        <div className="h-1.5 w-full rounded-full bg-muted dark:bg-zinc-800 overflow-hidden">
                          <div
                            className="h-full rounded-full bg-gradient-to-r from-amber-500 to-yellow-400 transition-all duration-500"
                            style={{ width: `${freePtPct}%` }}
                          />
                        </div>
                      </div>

                      {/* 5. Paid PT / Secondary Package Progress Bar (if active) */}
                      {(paidPtTotal > 0 || paidPtRem > 0 || activeSecondaryPkg) && (
                        <div className="space-y-1 pt-1 border-t border-border dark:border-zinc-800/80">
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="text-purple-700 dark:text-purple-300 font-semibold truncate max-w-[135px]">
                              {activeSecondaryPkg?.packageName || 'PT Sessions'}
                            </span>
                            <span className="font-mono font-bold text-purple-600 dark:text-purple-400">
                              {paidPtRem} / {paidPtTotal || paidPtRem} ses
                            </span>
                          </div>
                          <div className="h-1.5 w-full rounded-full bg-muted dark:bg-zinc-800 overflow-hidden">
                            <div
                              className="h-full rounded-full bg-gradient-to-r from-purple-500 to-pink-500 transition-all duration-500"
                              style={{ width: `${paidPtPct}%` }}
                            />
                          </div>
                        </div>
                      )}

                      <button
                        type="button"
                        onClick={() => setActiveTab('package_data')}
                        className="w-full pt-1 text-[10px] font-bold text-emerald-600 dark:text-emerald-400 hover:text-emerald-500 dark:hover:text-emerald-300 hover:underline text-center block cursor-pointer"
                      >
                        Manage Quotas &amp; Packages →
                      </button>
                    </div>
                  );
                })()}
              </div>

              {/* Right Column: Clean Airy User Details Grid */}
              <div className="md:col-span-3 border border-border/70 p-6 sm:p-8 rounded-2xl bg-card shadow-xs">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-6 border-b border-border pb-3">
                  <h3 className="text-xs font-bold uppercase tracking-widest text-primary">User Profile Details</h3>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => setShowAllProfileFields((prev) => !prev)}
                      className="text-[11px] font-bold text-primary hover:underline cursor-pointer"
                    >
                      {(isEditing || showAllProfileFields) ? 'Hide Secondary Fields' : 'Show More Fields (+16)'}
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-x-8 gap-y-5">
                  {renderField('Member Name', client.name, 'name', 'text', undefined, isFieldLockedForUser('name', currentUser, client, isSalesManagerUser(currentUser) || isGeneralManagerOrCEO(currentUser)))}
                  {renderField('Member ID / Code', preferredMemberCode || getSafeCleanMemberId(client.memberId) || '—', 'legacyNotes', 'text', undefined, isFieldLockedForUser('legacyNotes', currentUser, client, isGeneralManagerOrCEO(currentUser)))}
                  {renderField('Bar-code / RFID', getSafeCleanMemberId(client.barcode) || preferredMemberCode || '—', 'barcode', 'text', undefined, isFieldLockedForUser('barcode', currentUser, client))}
                  {renderField('Mobile', client.phone, 'phone', 'text', undefined, isFieldLockedForUser('phone', currentUser, client, isSalesManagerUser(currentUser) || isGeneralManagerOrCEO(currentUser)))}
                  {renderField('Gender', client.gender, 'gender', 'select', [
                    { value: 'Male', label: 'Male' },
                    { value: 'Female', label: 'Female' }
                  ], isFieldLockedForUser('gender', currentUser, client))}
                  {renderField('Birthday', (client.dateOfBirth ? safeFormatDate(client.dateOfBirth, 'yyyy-MM-dd', '') : '') + getAge(client.dateOfBirth), 'dateOfBirth', 'date', undefined, isFieldLockedForUser('dateOfBirth', currentUser, client))}
                  {renderField(
                    'Sales Man',
                    users.find(u => u.id === (formData.salesRep || client.salesRep))?.name || (client as any).salesName || 'unassigned',
                    'salesRep',
                    'select',
                    users.filter(u => ['crm_admin', 'super_admin', 'admin', 'manager', 'rep'].includes(u.role?.toLowerCase() || '')).map(u => ({ value: u.id, label: u.name })),
                    isFieldLockedForUser('salesRep', currentUser, client)
                  )}
                  {renderField(
                    'Trainer',
                    users.find(u => u.id === (formData.assignedCoachId || client.assignedCoachId))?.name ||
                      client.assignedCoachName ||
                      (client as any).trainerName ||
                      'unassigned',
                    'assignedCoachId',
                    'select',
                    assignableCoaches.map(u => ({ value: u.id, label: `${u.name}${u.email ? ` (${u.email})` : ''}` })),
                    isFieldLockedForUser('assignedCoachId', currentUser, client)
                  )}
                  {renderField('Status', client.status)}
                  {renderField('Type', resolvedTypeOfClient, 'typeOfClient', 'text', undefined, isFieldLockedForUser('typeOfClient', currentUser, client))}
                  {renderField('National ID', client.nationalId, 'nationalId', 'text', undefined, isFieldLockedForUser('nationalId', currentUser, client))}
                  {renderField('Email', client.email, 'email', 'text', undefined, isFieldLockedForUser('email', currentUser, client))}

                  {(isEditing || showAllProfileFields) && (
                    <>
                      {renderField('Backup Mobile', client.backupPhone, 'backupPhone', 'text', undefined, isFieldLockedForUser('backupPhone', currentUser, client))}
                      {renderField('Job', client.jobTitle, 'jobTitle', 'text', undefined, isFieldLockedForUser('jobTitle', currentUser, client))}
                      {renderField('Area', client.city, 'city', 'text', undefined, isFieldLockedForUser('city', currentUser, client))}
                      {renderField('Weight (kg)', client.weight, 'weight', 'number', undefined, isFieldLockedForUser('weight', currentUser, client))}
                      {renderField('Height (cm)', client.height, 'height', 'number', undefined, isFieldLockedForUser('height', currentUser, client))}
                      {renderField('Level', client.activityLevel, 'activityLevel', 'select', [
                        { value: 'Beginner', label: 'Beginner' },
                        { value: 'Intermediate', label: 'Intermediate' },
                        { value: 'Advanced', label: 'Advanced' }
                      ], isFieldLockedForUser('activityLevel', currentUser, client))}
                      {renderField('Goal', client.fitnessTarget, 'fitnessTarget', 'select', [
                        { value: 'Loss Weight', label: 'Loss Weight' },
                        { value: 'Build Muscle', label: 'Build Muscle' },
                        { value: 'Fitness', label: 'Fitness' },
                        { value: 'Rehab', label: 'Rehab' }
                      ], isFieldLockedForUser('fitnessTarget', currentUser, client))}
                      {renderField('Civil Status', client.civilStatus, 'civilStatus', 'text', undefined, isFieldLockedForUser('civilStatus', currentUser, client))}
                      {renderField('Address', client.address, 'address', 'text', undefined, isFieldLockedForUser('address', currentUser, client))}
                      {renderField('Member Code', client.legacyMemberId, 'legacyMemberId', 'text', undefined, isFieldLockedForUser('legacyMemberId', currentUser, client))}
                      {renderField('Emergency Contact', client.emergencyContactName, 'emergencyContactName', 'text', undefined, isFieldLockedForUser('emergencyContactName', currentUser, client))}
                      {renderField('Guest Serial', client.guestSerial, 'guestSerial', 'text', undefined, isFieldLockedForUser('guestSerial', currentUser, client))}
                      {renderField('Advertising Source', client.advertisingSource, 'advertisingSource', 'text', undefined, isFieldLockedForUser('advertisingSource', currentUser, client))}
                      {renderField('Nationality', client.nationality, 'nationality', 'text', undefined, isFieldLockedForUser('nationality', currentUser, client))}
                      {renderField('Civilian/Military', client.civilianOrMilitary, 'civilianOrMilitary', 'select', [
                        { value: 'None', label: 'None' },
                        { value: 'Civilian', label: 'Civilian' },
                        { value: 'Military', label: 'Military' }
                      ], isFieldLockedForUser('civilianOrMilitary', currentUser, client))}
                      {renderField('Card ID', client.cardId, 'cardId', 'text', undefined, isFieldLockedForUser('cardId', currentUser, client))}
                      {renderField('Medical Info', client.medicalInfo, 'medicalInfo', 'text', undefined, isFieldLockedForUser('medicalInfo', currentUser, client))}
                      {renderField('Preferred Time', client.preferredTime, 'preferredTime', 'select', [
                        { value: 'Morning', label: 'Morning' },
                        { value: 'Afternoon', label: 'Afternoon' },
                        { value: 'Evening', label: 'Evening' },
                        { value: 'Night', label: 'Night' }
                      ], isFieldLockedForUser('preferredTime', currentUser, client))}
                      {renderField('Color Label', client.colorLabel, 'colorLabel', 'select', [
                        { value: 'red', label: '🔴 Red' },
                        { value: 'green', label: '🟢 Green' },
                        { value: 'blue', label: '🔵 Blue' },
                        { value: 'purple', label: '🟣 Purple' },
                        { value: 'yellow', label: '🟡 Yellow' },
                        { value: 'orange', label: '🟠 Orange' },
                        { value: 'pink', label: '🩷 Pink' },
                        { value: 'brown', label: '🟤 Brown' }
                      ], isFieldLockedForUser('colorLabel', currentUser, client))}
                      {renderField('Created On', safeFormatDate(client.createdAt, 'yyyy-MM-dd HH:mm:ss'))}
                    </>
                  )}
                </div>
              </div>
            </div>

            {/* Family & Siblings (Shared Phone Map) */}
            <div className="rounded-2xl border border-border/70 bg-card p-5 space-y-4 shadow-xs text-left">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 pb-3">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-xs font-bold uppercase tracking-widest text-primary flex items-center gap-1.5">
                    <Users className="h-4 w-4 text-primary" />
                    Family &amp; Siblings (Shared Phone Map)
                  </h3>
                  <Badge variant="outline" className="text-[10px] font-bold">
                    {linkedFamilyClients.length} Linked
                  </Badge>
                  {unlinkedSharedPhoneClients.length > 0 && (
                    <Badge className="bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30 text-[10px] font-bold">
                      {unlinkedSharedPhoneClients.length} Same Phone Detected
                    </Badge>
                  )}
                </div>
                {unlinkedSharedPhoneClients.length > 0 && (
                  <Button
                    type="button"
                    size="sm"
                    disabled={familyActionBusy}
                    onClick={handleLinkAllSharedPhone}
                    className="h-8 text-xs font-bold bg-amber-600 hover:bg-amber-700 text-white rounded-xl"
                  >
                    <Users className="h-3.5 w-3.5 mr-1.5" />
                    Link All {unlinkedSharedPhoneClients.length} as Family
                  </Button>
                )}
              </div>

              {linkedFamilyClients.length > 0 ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                  {linkedFamilyClients.map((fam) => {
                    const famCode = getPreferredMemberCode(fam, true) || fam.memberId || fam.id;
                    return (
                      <div
                        key={fam.id}
                        className="rounded-xl border border-border bg-muted/25 p-3 flex flex-col justify-between gap-2"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="font-bold text-xs text-foreground truncate">{fam.name}</div>
                            <div className="text-[10px] text-muted-foreground truncate">
                              #{famCode} · {fam.packageType || fam.status || 'Member'}
                            </div>
                            <div className="text-[10px] text-muted-foreground font-mono">
                              {fam.phone || 'No phone'}
                            </div>
                          </div>
                          <Badge
                            variant="outline"
                            className={`text-[9px] shrink-0 ${
                              fam.status === 'Active'
                                ? 'border-emerald-500/40 text-emerald-500'
                                : 'border-rose-500/40 text-rose-500'
                            }`}
                          >
                            {fam.status}
                          </Badge>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-border/50">
                          <button
                            type="button"
                            onClick={() => setActiveClientId(fam.id)}
                            className="px-2 py-1 rounded-lg bg-primary/10 text-primary hover:bg-primary/20 text-[10px] font-bold cursor-pointer"
                          >
                            View Profile
                          </button>
                          {setRenewDialogClientId && setRenewPkgName && setRenewStartDate && (
                            <button
                              type="button"
                              onClick={() => {
                                setRenewPkgName(fam.packageType || '');
                                setRenewStartDate(format(new Date(), 'yyyy-MM-dd'));
                                setRenewDialogClientId(fam.id);
                              }}
                              className="px-2 py-1 rounded-lg bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/25 text-[10px] font-bold cursor-pointer"
                            >
                              Renew
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={familyActionBusy}
                            onClick={() => handleUnlinkFamilyMember(fam)}
                            title="Unlink from family map"
                            className="ml-auto p-1 rounded text-muted-foreground hover:text-destructive hover:bg-destructive/10 cursor-pointer"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                unlinkedSharedPhoneClients.length === 0 && (
                  <p className="text-xs text-muted-foreground">
                    No family/siblings linked yet. Search below to link relatives sharing a phone number or household.
                  </p>
                )
              )}

              {unlinkedSharedPhoneClients.length > 0 && (
                <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-3 space-y-2">
                  <p className="text-[11px] font-bold text-amber-700 dark:text-amber-300">
                    Registered on the same phone ({client.phone}) — not yet linked:
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {unlinkedSharedPhoneClients.map((sib) => {
                      const sibCode = getPreferredMemberCode(sib, true) || sib.memberId || sib.id;
                      return (
                        <div
                          key={sib.id}
                          className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs"
                        >
                          <span className="font-bold text-foreground">{sib.name}</span>
                          <span className="text-[10px] text-muted-foreground font-mono">#{sibCode}</span>
                          <span className="text-[10px] text-muted-foreground">
                            ({sib.packageType || sib.status || 'No pkg'})
                          </span>
                          <button
                            type="button"
                            onClick={() => setActiveClientId(sib.id)}
                            className="text-[10px] font-bold text-primary hover:underline cursor-pointer"
                          >
                            View
                          </button>
                          {setRenewDialogClientId && setRenewPkgName && setRenewStartDate && (
                            <button
                              type="button"
                              onClick={() => {
                                setRenewPkgName(sib.packageType || '');
                                setRenewStartDate(format(new Date(), 'yyyy-MM-dd'));
                                setRenewDialogClientId(sib.id);
                              }}
                              className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400 hover:underline cursor-pointer"
                            >
                              Renew
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={familyActionBusy}
                            onClick={() => handleLinkFamilyMember(sib)}
                            className="px-2 py-0.5 rounded bg-primary text-primary-foreground text-[10px] font-bold hover:opacity-90 cursor-pointer"
                          >
                            + Link Family
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="space-y-1.5">
                <Input
                  value={familySearchQuery}
                  onChange={(e) => setFamilySearchQuery(e.target.value)}
                  placeholder="🔍 Search any member by name, phone, or #ID to link as Family / Sibling..."
                  className="h-9 text-xs rounded-xl bg-background"
                />
                {manualFamilySearchResults.length > 0 && (
                  <div className="rounded-xl border border-border bg-background divide-y divide-border/50 max-h-48 overflow-y-auto">
                    {manualFamilySearchResults.map((cand) => {
                      const code = getPreferredMemberCode(cand, true) || cand.memberId || cand.id;
                      return (
                        <div
                          key={cand.id}
                          className="px-3 py-2 flex items-center justify-between gap-2 text-xs hover:bg-muted/40"
                        >
                          <div className="min-w-0">
                            <span className="font-bold text-foreground">{cand.name}</span>{' '}
                            <span className="text-[10px] text-muted-foreground font-mono">
                              #{code} · {cand.phone || 'No phone'}
                            </span>
                            {cand.packageType && (
                              <span className="text-[10px] text-muted-foreground ml-1">· {cand.packageType}</span>
                            )}
                          </div>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={familyActionBusy}
                            onClick={() => handleLinkFamilyMember(cand)}
                            className="h-7 px-2.5 text-[10px] font-bold shrink-0"
                          >
                            + Link
                          </Button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            {/* Calm 1-row Guest Invites & Referrals summary bar (full forms live cleanly in Packages & Invites tab) */}
            <div className="rounded-2xl border border-border/70 bg-card px-6 py-4 flex flex-wrap items-center justify-between gap-4 shadow-xs text-left">
              <div className="flex flex-wrap items-center gap-4 text-xs">
                <span className="font-bold text-foreground flex items-center gap-1.5">
                  <UserPlus className="h-4 w-4 text-primary" />
                  Guest Passes: <strong>{Number(client.guestInvitesRemaining ?? (client as any).invitationsRemaining ?? 0)} left</strong>
                </span>
                <span className="text-border">|</span>
                <span className="text-muted-foreground">
                  Referrals: <strong className="text-foreground">{allReferredByThisMember.length}</strong>
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setShowQuickInviteForm((prev) => !prev)}
                  disabled={Number(client.guestInvitesRemaining ?? (client as any).invitationsRemaining ?? 0) <= 0}
                  className="h-8 text-xs font-bold gap-1"
                >
                  <Plus className="h-3.5 w-3.5" />
                  {showQuickInviteForm ? 'Close Pass Form' : 'Issue Guest Pass'}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setActiveTab('invitations')}
                  className="h-8 text-xs font-semibold text-primary"
                >
                  Open Guests, Referrals &amp; Invites Tab →
                </Button>
              </div>
            </div>

            {showQuickInviteForm && (
              <div className="p-5 rounded-2xl border border-border/70 bg-card space-y-3 shadow-xs text-left">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <Input
                    placeholder="Guest Full Name *"
                    value={quickGuestName}
                    onChange={e => setQuickGuestName(e.target.value)}
                    className="h-9 text-xs bg-background"
                  />
                  <Input
                    placeholder="Guest Phone Number *"
                    value={quickGuestPhone}
                    onChange={e => setQuickGuestPhone(e.target.value)}
                    className="h-9 text-xs bg-background"
                  />
                </div>
                <div className="flex justify-end gap-2">
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setShowQuickInviteForm(false)}
                    className="h-8 text-xs"
                  >
                    Cancel
                  </Button>
                  <Button
                    size="sm"
                    disabled={isSubmittingQuickInvite}
                    onClick={handleSendQuickGuestInvite}
                    className="h-8 text-xs font-bold bg-primary text-primary-foreground"
                  >
                    {isSubmittingQuickInvite ? 'Issuing...' : 'Issue Guest Pass'}
                  </Button>
                </div>
              </div>
            )}

            {/* Smart Locker Hardware Control Card (Front Desk & Operations) */}
            {(() => {
              const assignedLocker = lockerStatus?.assignedLocker || null;
              const isOnline = assignedLocker ? isHardwareLockerOnline(assignedLocker) : false;
              const expiryTarget = lockerStatus?.expiresAt || lockerStatus?.occupant?.valid_until || null;
              const timeRem = formatLockerTimeRemaining(expiryTarget);
              const activePin = issuedPinOverride || lockerStatus?.pin || assignedLocker?.crmPin || null;
              const groups = lockerStatus?.groups || [];
              const menGroup = groups.find(g => /men|male|gent/i.test(`${g.name} ${g.slug || ''}`) && !/women|female|lad/i.test(`${g.name} ${g.slug || ''}`));
              const womenGroup = groups.find(g => /women|female|lad/i.test(`${g.name} ${g.slug || ''}`));
              const clientGenderNorm = String(client.gender || '').toLowerCase();
              const isFemaleClient = clientGenderNorm.startsWith('f') || clientGenderNorm === 'women';
              const isMaleClient = clientGenderNorm.startsWith('m') || clientGenderNorm === 'men';
              const assignedGroupLabel =
                assignedLocker?.group?.name ||
                (assignedLocker?.gender === 'women' ? 'Women' : assignedLocker?.gender === 'men' ? 'Men' : assignedLocker?.location || 'Locker Zone');

              return (
                <div className="p-6 rounded-2xl border border-border/70 bg-card space-y-4 shadow-xs text-left">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Lock className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                      <h4 className="text-xs font-bold uppercase tracking-wider text-amber-950 dark:text-amber-100">
                        Smart Locker Hardware Control
                      </h4>
                      {assignedLocker ? (
                        <Badge className="bg-emerald-600 text-white font-bold text-[10px]">
                          ASSIGNED: {assignedLocker.name}
                        </Badge>
                      ) : (
                        <Badge variant="outline" className="text-[10px] font-semibold border-amber-500/30 text-amber-700 dark:text-amber-300">
                          NO ACTIVE LOCKER
                        </Badge>
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      {lockerError && (
                        <span className="text-[11px] text-rose-500 font-medium">{lockerError}</span>
                      )}
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={isLoadingLocker || isOperatingLocker}
                        onClick={() => loadMemberLockerStatus(false)}
                        className="h-7 px-2.5 text-xs gap-1.5 border-amber-500/30 hover:bg-amber-500/10"
                      >
                        <RefreshCw className={`h-3 w-3 ${isLoadingLocker ? 'animate-spin' : ''}`} />
                        Refresh
                      </Button>
                    </div>
                  </div>

                  {isLoadingLocker && !lockerStatus ? (
                    <div className="flex items-center gap-2 py-3 text-xs text-muted-foreground">
                      <Loader2 className="h-4 w-4 animate-spin text-amber-500" />
                      <span>Checking live Smart Locker assignment for {client.name}...</span>
                    </div>
                  ) : assignedLocker ? (
                    <div className="space-y-3 pt-1">
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 p-3 rounded-lg border border-amber-500/20 bg-background/80">
                        <div>
                          <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground block">
                            Assigned Locker
                          </span>
                          <div className="flex items-center gap-2 mt-0.5">
                            <span className="text-2xl font-black tracking-tight text-foreground">
                              {assignedLocker.name}
                            </span>
                            <Badge
                              variant="outline"
                              className={`text-[10px] font-bold ${
                                isOnline
                                  ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/30'
                                  : 'bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/30'
                              }`}
                            >
                              {isOnline ? '● ONLINE' : '○ OFFLINE'}
                            </Badge>
                          </div>
                        </div>

                        <div>
                          <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground block">
                            Locker Zone / Group
                          </span>
                          <span className="text-sm font-bold text-foreground block mt-1">
                            {assignedGroupLabel}
                          </span>
                        </div>

                        <div>
                          <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground block">
                            Session Countdown
                          </span>
                          <span
                            className={`text-sm font-bold block mt-1 ${
                              timeRem?.expired
                                ? 'text-rose-600'
                                : timeRem?.approaching
                                ? 'text-amber-600'
                                : 'text-emerald-600 dark:text-emerald-400'
                            }`}
                          >
                            {timeRem ? timeRem.text : 'Active Session'}
                          </span>
                        </div>

                        <div>
                          <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground block">
                            Phone-Unlock PIN
                          </span>
                          <div className="flex items-center gap-1.5 mt-0.5">
                            <Key className="h-3.5 w-3.5 text-amber-500" />
                            <span className="text-base font-mono font-black tracking-widest text-amber-600 dark:text-amber-400">
                              {activePin || '••••••'}
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          size="sm"
                          disabled={isOperatingLocker}
                          onClick={handleFrontDeskOpenLocker}
                          className="h-8 text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white gap-1.5"
                        >
                          <Unlock className="h-3.5 w-3.5" />
                          Open Locker (Pulse Relay)
                        </Button>

                        <Button
                          size="sm"
                          variant="outline"
                          disabled={isOperatingLocker}
                          onClick={handleFrontDeskReissuePin}
                          className="h-8 text-xs font-bold border-amber-500/40 text-amber-700 dark:text-amber-300 hover:bg-amber-500/10 gap-1.5"
                        >
                          <Key className="h-3.5 w-3.5" />
                          Re-issue PIN
                        </Button>

                        <Button
                          size="sm"
                          variant="outline"
                          disabled={isOperatingLocker}
                          onClick={handleFrontDeskExtendLocker}
                          className="h-8 text-xs font-bold border-sky-500/40 text-sky-700 dark:text-sky-300 hover:bg-sky-500/10 gap-1.5"
                        >
                          <Clock className="h-3.5 w-3.5" />
                          Extend +3h
                        </Button>

                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => setAppActiveTab('lockers')}
                          className="h-8 text-xs font-bold gap-1.5"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                          Full Locker Map
                        </Button>

                        <Button
                          size="sm"
                          variant="outline"
                          disabled={isOperatingLocker}
                          onClick={handleFrontDeskReleaseLocker}
                          className="h-8 text-xs font-bold border-rose-500/40 text-rose-600 hover:bg-rose-500/10 gap-1.5 ml-auto"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          Release / Unassign
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
                      <div className="flex flex-wrap items-center gap-3 text-xs">
                        <div className="px-3 py-1.5 rounded-lg border border-sky-500/20 bg-sky-500/5 flex items-center gap-2">
                          <span className="font-bold text-sky-700 dark:text-sky-300">Men's Lockers:</span>
                          <span className="font-mono font-black text-foreground">
                            {menGroup ? `${menGroup.availableOnline} / ${menGroup.total} Online` : 'Ready'}
                          </span>
                        </div>
                        <div className="px-3 py-1.5 rounded-lg border border-pink-500/20 bg-pink-500/5 flex items-center gap-2">
                          <span className="font-bold text-pink-700 dark:text-pink-300">Women's Lockers:</span>
                          <span className="font-mono font-black text-foreground">
                            {womenGroup ? `${womenGroup.availableOnline} / ${womenGroup.total} Online` : 'Ready'}
                          </span>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          size="sm"
                          disabled={isOperatingLocker || (menGroup ? menGroup.availableOnline <= 0 : false)}
                          onClick={() => handleFrontDeskClaimLocker(menGroup?.id, 'Male')}
                          variant={isFemaleClient ? 'outline' : 'default'}
                          className={
                            isFemaleClient
                              ? 'h-8 text-xs font-bold border-sky-500/40 text-sky-700 dark:text-sky-300 hover:bg-sky-500/10 gap-1.5'
                              : 'h-8 text-xs font-bold bg-sky-600 hover:bg-sky-700 text-white gap-1.5'
                          }
                        >
                          <Lock className="h-3.5 w-3.5" />
                          Assign Men&apos;s Locker {isMaleClient ? '★' : ''}
                        </Button>

                        <Button
                          size="sm"
                          disabled={isOperatingLocker || (womenGroup ? womenGroup.availableOnline <= 0 : false)}
                          onClick={() => handleFrontDeskClaimLocker(womenGroup?.id, 'Female')}
                          variant={isMaleClient ? 'outline' : 'default'}
                          className={
                            isMaleClient
                              ? 'h-8 text-xs font-bold border-pink-500/40 text-pink-700 dark:text-pink-300 hover:bg-pink-500/10 gap-1.5'
                              : 'h-8 text-xs font-bold bg-pink-600 hover:bg-pink-700 text-white gap-1.5'
                          }
                        >
                          <Lock className="h-3.5 w-3.5" />
                          Assign Women&apos;s Locker {isFemaleClient ? '★' : ''}
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })()}

            {/* Member Feedback & Staff Notes Section (Editable by Any Staff Member) */}
            <div className="border border-border/70 p-6 rounded-2xl bg-card shadow-xs text-left space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="text-xs font-bold uppercase tracking-widest text-primary flex items-center gap-1.5">
                    <MessageSquare className="h-3.5 w-3.5" /> Member Feedback &amp; Front-Desk Notes
                  </h4>
                  <p className="text-[11px] text-muted-foreground">
                    Anyone on the team can update member feedback or add a quick feedback note below without unlocking core identity fields.
                  </p>
                </div>
                {(client as any).lastFeedbackBy && (
                  <span className="text-[10px] text-muted-foreground">
                    Last updated by <strong>{(client as any).lastFeedbackBy}</strong> on {safeFormatDate((client as any).lastFeedbackAt, 'dd MMM yyyy HH:mm')}
                  </span>
                )}
              </div>
              {(() => {
                const fCount = Array.isArray((client as any).freezeHistory)
                  ? (client as any).freezeHistory.length
                  : Array.isArray((client as any).freezeLogs)
                  ? (client as any).freezeLogs.length
                  : 0;
                const cCount = Math.max(mergedTimeline.length, Array.isArray(client.comments) ? client.comments.length : 0);
                const tCount =
                  (Array.isArray((client as any).packageTransferHistory) ? (client as any).packageTransferHistory.length : 0) +
                  (Array.isArray((client as any).salesTransferHistory) ? (client as any).salesTransferHistory.length : 0) +
                  (Array.isArray((client as any).trainerTransferHistory) ? (client as any).trainerTransferHistory.length : 0);
                if (fCount === 0 && cCount === 0 && tCount === 0) return null;
                return (
                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                      Synced History:
                    </span>
                    {fCount > 0 && (
                      <button
                        type="button"
                        onClick={() => setActiveTab('freezing')}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-bold bg-cyan-500/10 text-cyan-600 dark:text-cyan-400 border border-cyan-500/30 hover:bg-cyan-500/20 transition-colors cursor-pointer"
                      >
                        ❄️ {fCount} Freeze Record{fCount === 1 ? '' : 's'} → Freezing Tab
                      </button>
                    )}
                    {cCount > 0 && (
                      <button
                        type="button"
                        onClick={() => setActiveTab('comments')}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-bold bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-500/30 hover:bg-blue-500/20 transition-colors cursor-pointer"
                      >
                        📞 {cCount} Call Center / Note{cCount === 1 ? '' : 's'} → Comments Log
                      </button>
                    )}
                    {tCount > 0 && (
                      <button
                        type="button"
                        onClick={() => setActiveTab('transfers')}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-bold bg-purple-500/10 text-purple-600 dark:text-purple-400 border border-purple-500/30 hover:bg-purple-500/20 transition-colors cursor-pointer"
                      >
                        🔄 {tCount} Transfer{tCount === 1 ? '' : 's'} → Transfer History
                      </button>
                    )}
                  </div>
                );
              })()}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label className="text-[10px] font-bold uppercase text-muted-foreground">Pinned Profile Feedback / Note</Label>
                  <Textarea
                    value={quickFeedbackText}
                    onChange={e => setQuickFeedbackText(e.target.value)}
                    placeholder="Enter member feedback, preferences, or front-desk notes..."
                    className="text-xs min-h-[75px] bg-background"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-[10px] font-bold uppercase text-muted-foreground">Log New Feedback Entry to Timeline (Optional)</Label>
                  <Textarea
                    value={newFeedbackEntry}
                    onChange={e => setNewFeedbackEntry(e.target.value)}
                    placeholder="Add a timestamped feedback log (e.g. Member requested morning coach follow-up)..."
                    className="text-xs min-h-[75px] bg-background"
                  />
                </div>
              </div>
              <div className="flex justify-end">
                <Button
                  size="sm"
                  disabled={isSavingFeedback}
                  onClick={handleSaveMemberFeedback}
                  className="h-8 text-xs font-bold bg-primary text-primary-foreground"
                >
                  {isSavingFeedback ? 'Saving Feedback...' : 'Save Member Feedback'}
                </Button>
              </div>
            </div>

            {/* Save / Cancel buttons for Edit Mode */}
            {isEditing && (
              <div className="flex gap-3 justify-end pt-2">
                <Button
                  variant="outline"
                  onClick={() => setIsEditing(false)}
                >
                  Cancel
                </Button>
                <Button
                  onClick={handleSave}
                  disabled={isSaving}
                  className="bg-sky-600 hover:bg-sky-700 text-white font-bold"
                >
                  {isSaving ? 'Saving...' : 'Save User Details'}
                </Button>
              </div>
            )}
          </div>
        )}

        {activeTab === 'package_data' && (
          <div className="space-y-8 text-left">
        {/* Always-Visible Read-Only Primary & Secondary Package + Reconciled Quotas Banner */}
        {(() => {
          const rawC = client as any;
          const allPkgs = Array.isArray(client.packages) ? client.packages : [];
          const sessionSummary = computeActiveSessionSummary(allPkgs, Date.now(), isSecondaryPackageItem);
          const dedupedPkgs = sessionSummary.dedupedPackages;
          const todayIso = new Date().toISOString().slice(0, 10);
          const primaryPkg =
            dedupedPkgs.find(p => !isSecondaryPackageItem(p) && p.status === 'Active' && !(p as any).isQueuedRenewal && (!p.startDate || String(p.startDate).slice(0, 10) <= todayIso)) ||
            dedupedPkgs.find(p => !isSecondaryPackageItem(p) && (p.status === 'Active' || (p.status as any) === 'Frozen' || p.status === 'Hold')) ||
            dedupedPkgs.find(p => !isSecondaryPackageItem(p)) ||
            (client.packageType && !isSecondaryPackageItem({ packageName: client.packageType })
              ? {
                  packageName: rawC.primaryPackageName || client.packageType,
                  status: client.status,
                  startDate: client.startDate || (client as any).joinDate,
                  endDate: client.membershipExpiry || (client as any).expiryDate,
                  createdAt: client.createdAt,
                  createdBy: rawC.salesName || 'System',
                }
              : null);

          const secondaryPkgs = dedupedPkgs.filter(p => isSecondaryPackageItem(p));
          const activeSecondaryPkgs = sessionSummary.activeSecondaryPaidPkgs;
          const activeSecondaryPkg =
            activeSecondaryPkgs[0] ||
            secondaryPkgs.find(p => p.status === 'Active') ||
            secondaryPkgs[0] ||
            (rawC.secondaryPackageName
              ? {
                  packageName: rawC.secondaryPackageName,
                  status: 'Active',
                  sessionsRemaining: rawC.paidPtSessionsRemaining ?? 0,
                  totalSessions: rawC.paidPtSessionsTotal ?? 0,
                  createdAt: client.createdAt,
                  createdBy: rawC.salesName || 'System',
                }
              : null);

          const primaryExpiry = primaryPkg?.endDate || client.membershipExpiry || (client as any).expiryDate;
          const primaryStart = primaryPkg?.startDate || client.startDate || (client as any).joinDate;
          const daysToRenew = getDaysRemainingToRenew(primaryExpiry, primaryStart, primaryPkg?.packageName);
          const b = resolvePackageBenefits(primaryPkg || dedupedPkgs[0] || {});

          const hasSummedSecondary = activeSecondaryPkgs.length > 0 && sessionSummary.paidPtTotal > 0;
          const paidPtTotal = hasSummedSecondary
            ? sessionSummary.paidPtTotal
            : Number(rawC.paidPtSessionsTotal || (activeSecondaryPkg as any)?.totalSessions || (activeSecondaryPkg as any)?.sessionsTotal || 0);
          const paidPtRem = hasSummedSecondary
            ? sessionSummary.paidPtRemaining
            : Number(rawC.paidPtSessionsRemaining || activeSecondaryPkg?.sessionsRemaining || 0);
          const paidPtUsed = hasSummedSecondary
            ? sessionSummary.paidPtUsed
            : Number(rawC.paidPtSessionsUsed ?? Math.max(0, paidPtTotal - paidPtRem));

          const freePtTotal = Number(rawC.freePtSessionsTotal ?? b.freePtTotal ?? 0);
          const freePtUsed = Number(rawC.freePtSessionsUsed ?? b.freePtUsed ?? 0);
          const freePtRem = Number(rawC.freePtSessionsRemaining ?? Math.max(0, freePtTotal - freePtUsed));

          const invTotal = Number(rawC.invitationsTotal ?? b.invTotal ?? 0);
          const invUsed = Number(rawC.invitationsUsed ?? b.invUsed ?? 0);
          const invRem = Number(rawC.invitationsRemaining ?? Math.max(0, invTotal - invUsed));

          const freezeTotal = Number(rawC.freezeAllowanceDays ?? b.freezeTotal ?? 0);
          const freezeUsed = Number(rawC.freezeDaysUsed ?? b.freezeUsed ?? 0);
          const freezeRem = Number(rawC.freezeDaysRemaining ?? Math.max(0, freezeTotal - freezeUsed));

          return (
            <div className="mb-6 rounded-xl border border-border bg-muted/15 p-4 space-y-3 text-left shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 pb-2.5">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-extrabold uppercase tracking-wider text-primary">
                    Active Membership &amp; Secondary Package Summary
                  </span>
                  <Badge variant="outline" className="text-[10px] border-amber-500/40 text-amber-600 bg-amber-500/10 font-bold">
                    <Lock className="h-3 w-3 mr-1" /> Read-Only on Profile • Manage in Packages Tab
                  </Badge>
                </div>
                {activeTab !== 'package_data' && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setActiveTab('package_data')}
                    className="h-7 text-xs font-bold border-primary/40 text-primary hover:bg-primary/10"
                  >
                    Open Packages &amp; Invites Tab →
                  </Button>
                )}
              </div>

              {/* Primary + Secondary Package Cards */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {/* Primary Package */}
                <div className="p-3.5 rounded-xl border border-emerald-500/30 bg-emerald-500/5 flex flex-col justify-between gap-2">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <Badge className="bg-emerald-600 text-white text-[10px] font-bold uppercase mb-1">
                        Primary Package (Membership)
                      </Badge>
                      <h4 className="text-sm font-black text-foreground">
                        {primaryPkg?.packageName || rawC.primaryPackageName || client.packageType || 'No Primary Membership'}
                      </h4>
                    </div>
                    <div className="text-right shrink-0">
                      <span
                        className={`text-sm font-black px-2.5 py-1 rounded-lg border inline-block ${
                          daysToRenew <= 7 && client.status === 'Active'
                            ? 'bg-amber-500/15 text-amber-600 border-amber-500/40'
                            : client.status === 'Active'
                            ? 'bg-emerald-500/15 text-emerald-600 border-emerald-500/30'
                            : 'bg-rose-500/15 text-rose-600 border-rose-500/30'
                        }`}
                      >
                        {client.status === 'Active' || client.status === 'Hold'
                          ? `${daysToRenew} Days to Renew`
                          : '0 Days (Expired)'}
                      </span>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] pt-2 border-t border-emerald-500/20">
                    <div>
                      <span className="text-muted-foreground block text-[10px]">Start Date</span>
                      <span className="font-bold text-foreground">{safeFormatDate(primaryPkg?.startDate || client.startDate, 'dd MMM yyyy')}</span>
                    </div>
                    <div>
                      <span className="text-muted-foreground block text-[10px]">Renewal / Expiry</span>
                      <span className="font-bold text-foreground">{safeFormatDate(primaryExpiry, 'dd MMM yyyy')}</span>
                    </div>
                    <div>
                      <span className="text-muted-foreground block text-[10px]">Created By</span>
                      <span className="font-bold text-foreground">
                        {(primaryPkg as any)?.createdByName || (primaryPkg as any)?.createdBy || rawC.salesName || 'System'}
                      </span>
                    </div>
                    <div>
                      <span className="text-muted-foreground block text-[10px]">Created On</span>
                      <span className="font-bold text-foreground">
                        {safeFormatDate(primaryPkg?.createdAt || client.createdAt, 'dd MMM yyyy')}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Secondary Package (if any) */}
                <div className="p-3.5 rounded-xl border border-indigo-500/30 bg-indigo-500/5 flex flex-col justify-between gap-2">
                  {activeSecondaryPkg ? (
                    <>
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex flex-wrap items-center gap-1.5 mb-1">
                            <Badge className="bg-indigo-600 text-white text-[10px] font-bold uppercase">
                              Secondary Package (PT / Add-On)
                            </Badge>
                            {activeSecondaryPkgs.length > 1 && (
                              <Badge variant="outline" className="text-[10px] font-bold border-indigo-500/40 text-indigo-500 bg-indigo-500/10">
                                {activeSecondaryPkgs.length} Active Packs
                              </Badge>
                            )}
                          </div>
                          <h4 className="text-sm font-black text-foreground">
                            {activeSecondaryPkg.packageName}
                          </h4>
                        </div>
                        <div className="text-right shrink-0">
                          <span className="text-sm font-black px-2.5 py-1 rounded-lg border bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 border-indigo-500/30 inline-block">
                            {paidPtRem} / {paidPtTotal || activeSecondaryPkg.sessionsRemaining || 0} Sessions Left
                          </span>
                        </div>
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] pt-2 border-t border-indigo-500/20">
                        <div>
                          <span className="text-muted-foreground block text-[10px]">Coach / Trainer</span>
                          <span className="font-bold text-foreground">
                            {(activeSecondaryPkg as any)?.coachName || rawC.trainerName || users.find(u => u.id === client.assignedTo)?.name || 'Assigned Coach'}
                          </span>
                        </div>
                        <div>
                          <span className="text-muted-foreground block text-[10px]">Expiry Date</span>
                          <span className="font-bold text-foreground">
                            {safeFormatDate((activeSecondaryPkg as any)?.endDate, 'dd MMM yyyy')}
                          </span>
                        </div>
                        <div>
                          <span className="text-muted-foreground block text-[10px]">Created By</span>
                          <span className="font-bold text-foreground">
                            {(activeSecondaryPkg as any)?.createdByName || (activeSecondaryPkg as any)?.createdBy || rawC.salesName || 'System'}
                          </span>
                        </div>
                        <div>
                          <span className="text-muted-foreground block text-[10px]">Created On</span>
                          <span className="font-bold text-foreground">
                            {safeFormatDate((activeSecondaryPkg as any)?.createdAt || client.createdAt, 'dd MMM yyyy')}
                          </span>
                        </div>
                      </div>
                    </>
                  ) : (
                    <div className="flex flex-col items-start justify-between h-full gap-2">
                      <div>
                        <Badge variant="outline" className="text-[10px] font-bold uppercase border-indigo-500/30 text-indigo-500 mb-1">
                          Secondary Package (PT / Add-On)
                        </Badge>
                        <p className="text-xs font-semibold text-muted-foreground mt-1">
                          No active secondary package (Private Training / Group PT / Nutrition) on this profile.
                        </p>
                      </div>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={handleAddPackageClick}
                        className="h-7 text-xs font-bold border-indigo-500/40 text-indigo-600 hover:bg-indigo-500/10"
                      >
                        <Plus className="h-3 w-3 mr-1" /> Add Secondary Package
                      </Button>
                    </div>
                  )}
                </div>
              </div>

              {/* 5-Pill Reconciled Quotas Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 pt-1">
                <div className="p-2 rounded-lg border border-border bg-background/80">
                  <span className="text-[10px] font-bold uppercase text-muted-foreground block">Days to Renew</span>
                  <span className={`text-xs font-black ${daysToRenew <= 7 && client.status === 'Active' ? 'text-amber-500' : 'text-foreground'}`}>
                    {client.status === 'Active' || client.status === 'Hold' ? `${daysToRenew} Days Left` : '0 Days (Expired)'}
                  </span>
                </div>
                <div className="p-2 rounded-lg border border-border bg-background/80">
                  <span className="text-[10px] font-bold uppercase text-muted-foreground block">Paid PT Sessions</span>
                  <span className="text-xs font-black text-indigo-600 dark:text-indigo-400">
                    {paidPtRem} Left ({paidPtUsed}/{paidPtTotal} Used)
                  </span>
                </div>
                <div className="p-2 rounded-lg border border-border bg-background/80">
                  <span className="text-[10px] font-bold uppercase text-muted-foreground block">Free PT Quota</span>
                  <span className="text-xs font-black text-emerald-600 dark:text-emerald-400">
                    {freePtRem} Left ({freePtUsed}/{freePtTotal} Used)
                  </span>
                </div>
                <div className="p-2 rounded-lg border border-border bg-background/80">
                  <span className="text-[10px] font-bold uppercase text-muted-foreground block">Guest Invitations</span>
                  <span className="text-xs font-black text-sky-600 dark:text-sky-400">
                    {invRem} Left ({invUsed}/{invTotal} Used)
                  </span>
                </div>
                <div className="p-2 rounded-lg border border-border bg-background/80">
                  <span className="text-[10px] font-bold uppercase text-muted-foreground block">Freeze Balance</span>
                  <span className="text-xs font-black text-cyan-600 dark:text-cyan-400">
                    {freezeRem}d Left ({freezeUsed}/{freezeTotal}d Used)
                  </span>
                </div>
              </div>
            </div>
          );
        })()}


            <div className="flex flex-wrap justify-between items-center gap-2 border-b border-border pb-3">
              <div>
                <h3 className="text-sm font-bold uppercase text-primary">Packages &amp; Benefits Hub</h3>
                <p className="text-xs text-muted-foreground">
                  View Primary &amp; Secondary packages, who created them &amp; when, upgrade/renew, transfer, and edit within 24h.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <BlacklistQuickButton client={client} size="xs" className="h-8" />
                <Button
                  onClick={handleAddPackageClick}
                  className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs h-8 gap-1"
                >
                  <Plus className="h-3.5 w-3.5" /> Add New Package
                </Button>
              </div>
            </div>

            {/* Per-Package Multi-Package Cards (Primary & Secondary) */}
            {(() => {
              const sortedPackages = (client.packages && client.packages.length > 0)
                ? [...client.packages].sort((a, b) => {
                    const aExp = isPackageExpired(a) ? 1 : 0;
                    const bExp = isPackageExpired(b) ? 1 : 0;
                    if (aExp !== bExp) return aExp - bExp;
                    const aSec = isSecondaryPackageItem(a) ? 1 : 0;
                    const bSec = isSecondaryPackageItem(b) ? 1 : 0;
                    if (a.status === 'Active' && b.status !== 'Active') return -1;
                    if (a.status !== 'Active' && b.status === 'Active') return 1;
                    if (aSec !== bSec) return aSec - bSec;
                    return (toValidDate(b.startDate)?.getTime() || 0) - (toValidDate(a.startDate)?.getTime() || 0);
                  })
                : client.packageType
                  ? [{
                      id: `primary_${client.id}`,
                      packageId: '',
                      packageName: client.packageType,
                      startDate: (client as any).joinDate || client.startDate || '',
                      endDate: (client as any).expiryDate || client.membershipExpiry || '',
                      sessionsTotal: (client as any).totalSessions || 'unlimited',
                      sessionsRemaining: client.sessionsRemaining ?? 'unlimited',
                      status: (client.status === 'Active' ? 'Active' : 'Expired') as any,
                      createdAt: client.createdAt || '',
                      createdByName: (client as any).salesName || 'System',
                    }]
                  : [];
              const allPackages = deduplicateClientPackages(sortedPackages as any[]);

              if (allPackages.length === 0) {
                return (
                  <div className="bg-muted/5 p-8 rounded-xl border border-dashed border-border text-center text-muted-foreground text-xs flex flex-col items-center justify-center gap-2">
                    <AlertCircle className="h-6 w-6 text-rose-500" />
                    <span>No active or historical membership packages found on this profile.</span>
                    <Button
                      size="sm"
                      onClick={handleAddPackageClick}
                      className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs mt-2"
                    >
                      Purchase a Package
                    </Button>
                  </div>
                );
              }

              return (
                <div className="space-y-4">
                  {allPackages.map((pkg, idx) => {
                    const b = resolvePackageBenefits(pkg);
                    const editState = getSameDayEditState(pkg);
                    const isSecondary = isSecondaryPackageItem(pkg);
                    const todayDay = new Date().toLocaleDateString('en-CA');
                    const pkgStartDay = String(pkg.startDate || '').slice(0, 10);
                    const isFutureActiveRenewal =
                      !isSecondary &&
                      String(pkg.status || '').trim() === 'Active' &&
                      /^\d{4}-\d{2}-\d{2}$/.test(pkgStartDay) &&
                      pkgStartDay > todayDay;
                    const isQueued = (pkg as any).status === 'Queued' || Boolean((pkg as any).isQueuedRenewal) || isFutureActiveRenewal;
                    const isWrongEntry = isWrongEntryPackage(pkg);
                    const isFrozenPkg = !isWrongEntry && (pkg.status === 'Hold' || (pkg as any).status === 'Frozen' || Boolean((pkg as any).isOnHold));
                    const isExpired = !isWrongEntry && isPackageExpired(pkg);
                    const upgradeInfo = resolvePackageUpgradeNote(pkg, clientPayments);
                    const isUpgradedPkg = !isWrongEntry && upgradeInfo.isUpgraded && (isExpired || String(pkg.status || '').toLowerCase() === 'expired');
                    const isActive = !isWrongEntry && !isExpired && !isFrozenPkg && (pkg.status === 'Active' || isQueued);
                    const isEditingThisPkg = editingPkgId === pkg.id;
                    const isTransferringThisPkg = transferPkgId === pkg.id;
                    const pkgDaysLeft = getDaysRemainingToRenew(pkg.endDate, pkg.startDate, pkg.packageName);
                    const matchedPayment = clientPayments.find((pay: any) => {
                      const payPkgNorm = normalizeBasePackageName(pay?.packageType || pay?.packageName);
                      const curPkgNorm = normalizeBasePackageName(pkg.packageName || pkg.name);
                      return payPkgNorm && curPkgNorm && payPkgNorm === curPkgNorm;
                    }) as any;
                    const pkgSalesRepName =
                      (pkg as any).salesRepName ||
                      (pkg as any).salesName ||
                      users.find((u) => u.id === (pkg as any).salesRepId)?.name ||
                      users.find((u) => u.id === (client.assignedTo || client.salesRep))?.name ||
                      (client as any).salesName ||
                      matchedPayment?.salesName ||
                      users.find((u) => u.id === matchedPayment?.sales_rep_id)?.name ||
                      'Unassigned';
                    const filteredCatalogPackages = packages.filter(cp => {
                      if (!pkgSearchFilter.trim()) return true;
                      const q = pkgSearchFilter.trim().toLowerCase();
                      return (
                        (cp.name || '').toLowerCase().includes(q) ||
                        (cp.category || '').toLowerCase().includes(q) ||
                        String(cp.price || '').includes(q)
                      );
                    });

                    return (
                      <div
                        key={pkg.id || idx}
                        className={`p-6 rounded-xl border-l-4 border space-y-4 shadow-sm ${
                          isWrongEntry
                            ? 'bg-amber-500/[0.08] border-l-amber-500 border-amber-500/50 opacity-85'
                            : isUpgradedPkg
                              ? 'bg-violet-500/10 border-l-violet-500 border-violet-500/45'
                              : isExpired
                                ? 'bg-rose-500/10 border-l-rose-600 border-rose-500/45'
                                : isFrozenPkg
                                  ? 'bg-amber-500/10 border-l-amber-500 border-amber-500/40'
                                  : isActive
                                    ? isSecondary
                                      ? 'bg-indigo-500/5 border-l-indigo-500 border-border'
                                      : 'bg-muted/10 border-l-emerald-500 border-border'
                                    : 'bg-muted/5 border-l-zinc-500 border-border/70 opacity-90'
                        }`}
                      >
                        {/* Package Header + Primary/Secondary Badge + 24h Lock Status */}
                        <div className="flex flex-wrap justify-between items-start gap-3">
                          <div>
                            <div className="flex flex-wrap items-center gap-2">
                              {isWrongEntry && (
                                <Badge className="bg-amber-500 text-black font-black uppercase tracking-wider text-[10px] shadow-xs">
                                  <AlertOctagon className="h-3 w-3 mr-1" /> Wrong Entry
                                </Badge>
                              )}
                              <Badge className={`text-[10px] font-bold uppercase ${
                                isWrongEntry
                                  ? 'bg-zinc-600 text-white line-through'
                                  : isUpgradedPkg
                                    ? 'bg-violet-700/85 text-white'
                                    : isExpired
                                      ? 'bg-rose-700/85 text-white'
                                      : isSecondary
                                        ? 'bg-indigo-600 text-white'
                                        : 'bg-emerald-600 text-white'
                              }`}>
                                {isSecondary ? 'Secondary Package (PT / Add-On)' : 'Primary Package (Membership)'}
                              </Badge>
                              <span className={`text-[10px] font-bold px-2 py-0.5 rounded uppercase ${
                                isWrongEntry
                                  ? 'bg-rose-500/20 text-rose-500 border border-rose-500/40'
                                  : isUpgradedPkg
                                    ? 'bg-violet-600 text-white shadow-xs'
                                    : isExpired
                                      ? 'bg-rose-600 text-white shadow-xs'
                                      : isFrozenPkg
                                        ? 'text-amber-700 dark:text-amber-300 bg-amber-500/20 border border-amber-500/35'
                                        : isQueued
                                          ? 'text-sky-600 bg-sky-500/15 border border-sky-500/30'
                                          : isActive
                                            ? 'text-emerald-500 bg-emerald-500/10'
                                            : 'text-muted-foreground bg-muted'
                              }`}>
                                {isWrongEntry ? 'Excluded / Struck Through' : isUpgradedPkg ? 'Upgraded' : isExpired ? 'Expired' : isQueued ? 'Early Renewal / Queued' : pkg.status}
                              </span>
                              {Number((pkg as any).stackCount || 1) > 1 && (
                                <Badge variant="outline" className="text-[10px] bg-indigo-500/15 text-indigo-600 dark:text-indigo-300 border-indigo-500/40 font-extrabold">
                                  ×{Number((pkg as any).stackCount)} Stacked
                                </Badge>
                              )}
                              {editState.canSameDayEdit ? (
                                <Badge variant="outline" className="text-[10px] bg-emerald-500/10 text-emerald-600 border-emerald-500/30 font-bold">
                                  <Unlock className="h-3 w-3 mr-1" /> Editable (&lt;24h Window • {editState.hoursLeft}h left)
                                </Badge>
                              ) : (
                                <Badge variant="outline" className="text-[10px] bg-amber-500/10 text-amber-600 border-amber-500/30 font-bold">
                                  <Lock className="h-3 w-3 mr-1" />
                                  {editState.isFinanceConfirmed
                                    ? 'Locked (Confirmed by Accounting)'
                                    : 'Locked (>24h Creation Window Passed)'}
                                </Badge>
                              )}
                            </div>
                            <h4 className={`text-lg font-bold mt-2 ${
                              isWrongEntry
                                ? 'line-through decoration-2 decoration-rose-500 text-amber-700 dark:text-amber-300'
                                : isUpgradedPkg
                                ? 'text-violet-600 dark:text-violet-300'
                                : isExpired
                                ? 'text-rose-600 dark:text-rose-300'
                                : 'text-foreground'
                            }`}>
                              {pkg.packageName}
                            </h4>
                            {isWrongEntry && (
                              <p className="mt-1 text-[11px] font-semibold text-amber-700 dark:text-amber-300 bg-amber-500/15 border border-amber-500/35 rounded-md px-2.5 py-1 inline-block">
                                Marked Wrong Entry by {(pkg as any).wrongEntryBy || 'Staff'}
                                {(pkg as any).wrongEntryAt ? ` · ${formatCairoDateTime((pkg as any).wrongEntryAt)}` : ''}
                                {(pkg as any).wrongEntryReason ? ` — ${(pkg as any).wrongEntryReason}` : ''}
                              </p>
                            )}
                            {isUpgradedPkg && (
                              <div className="mt-1.5 inline-flex flex-wrap items-center gap-1.5 px-2.5 py-1 rounded-md bg-violet-500/15 border border-violet-500/35 text-[11px] font-bold text-violet-700 dark:text-violet-300">
                                <span>↗ {upgradeInfo.note || 'Upgraded'}</span>
                                {upgradeInfo.upgradedAt && (
                                  <span className="text-[10px] font-medium opacity-85">
                                    • {formatCairoDateTime(upgradeInfo.upgradedAt)}
                                  </span>
                                )}
                              </div>
                            )}
                            {!isUpgradedPkg && (pkg as any).upgradedFrom && (
                              <div className="mt-1.5 inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md bg-emerald-500/10 border border-emerald-500/30 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                                <span>↗ Upgraded from {(pkg as any).upgradedFrom}</span>
                              </div>
                            )}
                          </div>
                          <div className="text-right">
                            <span className={`text-xl sm:text-2xl font-black ${
                              isWrongEntry
                                ? 'line-through decoration-2 decoration-rose-500 text-amber-500'
                                : isUpgradedPkg
                                  ? 'text-violet-500'
                                  : isExpired
                                    ? 'text-rose-500'
                                    : isSecondary
                                      ? 'text-indigo-500'
                                      : isQueued
                                        ? 'text-sky-500'
                                        : isFrozenPkg
                                          ? 'text-amber-500'
                                          : 'text-emerald-500'
                            }`}>
                              {isWrongEntry
                                ? 'Wrong Entry'
                                : isUpgradedPkg
                                  ? 'Upgraded'
                                  : isExpired
                                    ? 'Expired'
                                    : isSecondary
                                      ? `${pkg.sessionsRemaining ?? 0} / ${(pkg as any).totalSessions ?? pkg.sessionsTotal ?? pkg.sessionsRemaining ?? 0} Sessions`
                                      : isQueued
                                        ? `${pkgDaysLeft} Days (Starts ${safeFormatDate(pkg.startDate, 'dd MMM yyyy')})`
                                        : isActive
                                          ? `${pkgDaysLeft} Days to Renew`
                                          : 'Expired'}
                            </span>
                          </div>
                        </div>

                        {/* Dates & Creation Audit Trail */}
                        <div className={`grid grid-cols-2 md:grid-cols-6 gap-4 pt-3 border-t border-border text-xs ${isWrongEntry ? 'line-through decoration-rose-500/70' : ''}`}>
                          <div>
                            <span className="text-muted-foreground block font-medium">Start Date:</span>
                            <span className="font-bold text-foreground">{safeFormatDate(pkg.startDate, 'dd MMM yyyy')}</span>
                          </div>
                          <div>
                            <span className="text-muted-foreground block font-medium">Expiry / Renewal Date:</span>
                            <span className={`font-bold ${isExpired ? 'text-rose-500' : 'text-foreground'}`}>{safeFormatDate(pkg.endDate, 'dd MMM yyyy')}</span>
                          </div>
                          <div>
                            <span className="text-muted-foreground block font-medium">Created On:</span>
                            <span className="font-bold text-foreground">{formatCairoDateTime(pkg.createdAt || client.createdAt)}</span>
                          </div>
                          <div>
                            <span className="text-muted-foreground block font-medium">Sales Rep:</span>
                            <span className="font-bold text-emerald-600 dark:text-emerald-400">
                              {pkgSalesRepName}
                            </span>
                          </div>
                          <div>
                            <span className="text-muted-foreground block font-medium">Created By:</span>
                            <span className="font-bold text-primary">
                              {(pkg as any).createdByName || (pkg as any).createdBy || pkgSalesRepName || 'System'}
                            </span>
                            {(pkg as any).lastModifiedBy && (
                              <span className="text-[10px] text-muted-foreground block">
                                Edited by {(pkg as any).lastModifiedBy} ({formatCairoDateTime((pkg as any).lastModifiedAt)})
                              </span>
                            )}
                          </div>
                          <div>
                            <span className="text-muted-foreground block font-medium">Accounting Lock:</span>
                            <span className={`font-bold uppercase ${editState.isFinanceConfirmed ? 'text-emerald-500' : 'text-amber-500'}`}>
                              {editState.isFinanceConfirmed ? 'Confirmed ✓' : 'Within 24h Rule'}
                            </span>
                          </div>
                        </div>

                        {/* Resolved Package Benefits Grid with Direct Deduction / Use Actions */}
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-3 border-t border-border">
                          <div className="p-2.5 rounded-lg border border-border bg-background/70 flex flex-col justify-between">
                            <div>
                              <span className="text-[10px] font-bold uppercase text-muted-foreground block">Freeze Allowance</span>
                              <span className="text-sm font-black text-foreground">
                                {b.freezeUsed} / {b.freezeTotal} Days
                              </span>
                              <span className="text-[10px] text-emerald-600 dark:text-emerald-400 block font-semibold">
                                {b.freezeRem} days remaining
                              </span>
                            </div>
                            <div className="pt-2 mt-1 border-t border-border/40">
                              {pkg.status === 'Hold' || (pkg as any).isOnHold ? (
                                <Button
                                  size="sm"
                                  onClick={() => handleUnfreezePackageDirect(pkg.id)}
                                  className="h-6 w-full text-[10px] font-bold bg-amber-600 hover:bg-amber-700 text-white"
                                >
                                  Unfreeze Now
                                </Button>
                              ) : (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  disabled={b.freezeRem <= 0}
                                  onClick={() => {
                                    setFreezePkgId(pkg.id);
                                    setActiveTab('freezing');
                                  }}
                                  className="h-6 w-full text-[10px] font-bold border-cyan-500/30 text-cyan-600 hover:bg-cyan-500/10"
                                >
                                  ❄️ Apply Freeze
                                </Button>
                              )}
                            </div>
                          </div>

                          <div className="p-2.5 rounded-lg border border-border bg-background/70 flex flex-col justify-between">
                            <div>
                              <span className="text-[10px] font-bold uppercase text-muted-foreground block">Guest Invitations</span>
                              <span className="text-sm font-black text-foreground">
                                {b.invUsed} / {b.invTotal} Passes
                              </span>
                              <span className="text-[10px] text-emerald-600 dark:text-emerald-400 block font-semibold">
                                {b.invRem} passes remaining
                              </span>
                            </div>
                            <div className="pt-2 mt-1 border-t border-border/40">
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={b.invRem <= 0}
                                onClick={() => {
                                  setActiveTab('invitations');
                                }}
                                className="h-6 w-full text-[10px] font-bold border-sky-500/30 text-sky-600 hover:bg-sky-500/10"
                              >
                                🎫 Issue Pass
                              </Button>
                            </div>
                          </div>

                          <div className="p-2.5 rounded-lg border border-border bg-background/70 flex flex-col justify-between">
                            <div>
                              <span className="text-[10px] font-bold uppercase text-muted-foreground block">Free PT Sessions</span>
                              <span className="text-sm font-black text-foreground">
                                {b.freePtUsed} / {b.freePtTotal} Sessions
                              </span>
                              <span className="text-[10px] text-emerald-600 dark:text-emerald-400 block font-semibold">
                                {b.freePtRem} free PT remaining
                              </span>
                            </div>
                            <div className="pt-2 mt-1 border-t border-border/40">
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={b.freePtRem <= 0}
                                onClick={() => setActiveTab('activities')}
                                className="h-6 w-full text-[10px] font-bold border-indigo-500/30 text-indigo-600 hover:bg-indigo-500/10"
                              >
                                🏋️ Book Free PT
                              </Button>
                            </div>
                          </div>

                          <div className="p-2.5 rounded-lg border border-border bg-background/70 flex flex-col justify-between">
                            <div>
                              <span className="text-[10px] font-bold uppercase text-muted-foreground block">Free Class Trials</span>
                              <span className="text-sm font-black text-foreground">
                                {b.classUsed} / {b.classTotal} Classes
                              </span>
                              <span className="text-[10px] text-emerald-600 dark:text-emerald-400 block font-semibold">
                                {b.classRem} classes remaining
                              </span>
                            </div>
                            <div className="pt-2 mt-1 border-t border-border/40">
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={b.classRem <= 0}
                                onClick={() => setActiveTab('activities')}
                                className="h-6 w-full text-[10px] font-bold border-purple-500/30 text-purple-600 hover:bg-purple-500/10"
                              >
                                📅 Book Class
                              </Button>
                            </div>
                          </div>
                        </div>

                        {/* Inline Same-Day (<24h) Editor Panel with Searchable Package Dropdown */}
                        {isEditingThisPkg && (
                          <div className="p-4 rounded-xl border border-primary/30 bg-primary/5 space-y-3">
                            <div className="flex items-center justify-between">
                              <span className="text-xs font-bold text-primary uppercase">
                                Same-Day Package Edit (&lt;24h Window • Logs Editor &amp; Timestamp)
                              </span>
                              <Button size="sm" variant="ghost" className="h-6 text-xs" onClick={() => { setEditingPkgId(null); setPkgSearchFilter(''); }}>Cancel</Button>
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
                              <div className="space-y-1">
                                <Label className="text-[10px] uppercase font-bold">Search &amp; Select Package</Label>
                                <Input
                                  placeholder="Type to search packages..."
                                  value={pkgSearchFilter}
                                  onChange={e => setPkgSearchFilter(e.target.value)}
                                  className="h-7 text-xs bg-background mb-1"
                                />
                                <select
                                  className="h-8 w-full rounded border border-input bg-background px-2 text-xs"
                                  value={editPkgForm.packageName}
                                  onChange={e => setEditPkgForm(prev => ({ ...prev, packageName: e.target.value }))}
                                >
                                  <option value={pkg.packageName}>{pkg.packageName} (Current)</option>
                                  {filteredCatalogPackages.map(cp => (
                                    <option key={cp.id} value={cp.name}>
                                      {cp.name}
                                    </option>
                                  ))}
                                </select>
                              </div>
                              <div>
                                <Label className="text-[10px] uppercase font-bold">Start Date</Label>
                                <Input
                                  type="date"
                                  className="h-8 text-xs bg-background mt-1"
                                  value={editPkgForm.startDate}
                                  onChange={e => setEditPkgForm(prev => ({ ...prev, startDate: e.target.value }))}
                                />
                              </div>
                              <div>
                                <Label className="text-[10px] uppercase font-bold">Expiry Date</Label>
                                <Input
                                  type="date"
                                  className="h-8 text-xs bg-background mt-1"
                                  value={editPkgForm.endDate}
                                  onChange={e => setEditPkgForm(prev => ({ ...prev, endDate: e.target.value }))}
                                />
                              </div>
                              <div>
                                <Label className="text-[10px] uppercase font-bold">Sessions Left</Label>
                                <Input
                                  className="h-8 text-xs bg-background mt-1"
                                  value={editPkgForm.sessionsRemaining}
                                  onChange={e => setEditPkgForm(prev => ({ ...prev, sessionsRemaining: e.target.value }))}
                                />
                              </div>
                            </div>
                            <div className="flex justify-end">
                              <Button
                                size="sm"
                                onClick={() => handleSaveSameDayPkgEdit(pkg.id)}
                                className="h-7 text-xs font-bold bg-primary text-primary-foreground"
                              >
                                Save &amp; Log 24h Edit
                              </Button>
                            </div>
                          </div>
                        )}

                        {/* Inline Transfer Package Panel */}
                        {isTransferringThisPkg && (
                          <div className="p-4 rounded-xl border border-indigo-500/30 bg-indigo-500/5 space-y-3">
                            <div className="flex items-center justify-between">
                              <span className="text-xs font-bold text-indigo-600 dark:text-indigo-400 uppercase">
                                Transfer &ldquo;{pkg.packageName}&rdquo; to Another Member
                              </span>
                              <Button size="sm" variant="ghost" className="h-6 text-xs" onClick={() => setTransferPkgId(null)}>Cancel</Button>
                            </div>
                            <div className="flex flex-col sm:flex-row gap-2">
                              <Input
                                placeholder="Enter target Member ID (e.g. 1652), Phone, or Exact Name..."
                                value={transferTargetQuery}
                                onChange={e => setTransferTargetQuery(e.target.value)}
                                className="h-8 text-xs bg-background flex-1"
                              />
                              <Button
                                size="sm"
                                disabled={isTransferringPkg}
                                onClick={() => handleExecutePackageTransfer(pkg.id)}
                                className="h-8 text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white"
                              >
                                {isTransferringPkg ? 'Transferring...' : 'Confirm Package Transfer'}
                              </Button>
                            </div>
                          </div>
                        )}

                        {/* Per-Package Actions Bar: Upgrade, Renew, Transfer, <24h Edit, Accounting Confirm */}
                        <div className="flex flex-wrap items-center gap-2 pt-4 border-t border-border">
                          <Button
                            size="sm"
                            onClick={() => handleUpgradeClick(pkg.packageName)}
                            className="bg-sky-600 hover:bg-sky-700 text-white font-bold text-xs h-7"
                          >
                            <TrendingUp className="h-3.5 w-3.5 mr-1" /> Upgrade
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              if (setRenewDialogClientId && setRenewPkgName && setRenewStartDate) {
                                setRenewDialogClientId(client.id);
                                setRenewPkgName(pkg.packageName);
                                setRenewStartDate(format(new Date(), 'yyyy-MM-dd'));
                              } else {
                                handleUpgradeClick(pkg.packageName);
                              }
                            }}
                            className="text-xs h-7 border-emerald-500/40 text-emerald-600 hover:bg-emerald-500/10 font-bold"
                          >
                            <RefreshCw className="h-3.5 w-3.5 mr-1" /> Renew
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setTransferPkgId(isTransferringThisPkg ? null : pkg.id);
                              setTransferTargetQuery('');
                            }}
                            className="text-xs h-7 border-indigo-500/40 text-indigo-600 hover:bg-indigo-500/10 font-bold"
                          >
                            <ArrowRightLeft className="h-3.5 w-3.5 mr-1" /> Transfer
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={!editState.canSameDayEdit}
                            onClick={() => {
                              setEditingPkgId(isEditingThisPkg ? null : pkg.id);
                              setPkgSearchFilter('');
                              setEditPkgForm({
                                packageName: pkg.packageName || '',
                                startDate: String(pkg.startDate || '').slice(0, 10),
                                endDate: String(pkg.endDate || '').slice(0, 10),
                                sessionsRemaining: String(pkg.sessionsRemaining ?? ''),
                              });
                            }}
                            className="text-xs h-7 font-bold"
                            title={editState.canSameDayEdit ? 'Edit package within 24h creation window' : 'Locked: Packages cannot be changed after 24 hours from creation'}
                          >
                            {editState.canSameDayEdit ? (
                              <><Edit3 className="h-3.5 w-3.5 mr-1 text-emerald-500" /> Edit Package (&lt;24h)</>
                            ) : (
                              <><Lock className="h-3.5 w-3.5 mr-1 text-amber-500" /> Locked (&gt;24h)</>
                            )}
                          </Button>
                          {(['admin', 'manager', 'super_admin', 'crm_admin'].includes(currentUser?.role || '')) && (
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => handleToggleFinanceConfirmPkg(pkg.id, !editState.isFinanceConfirmed)}
                              className="text-xs h-7 text-muted-foreground hover:text-foreground ml-auto"
                            >
                              <ShieldCheck className="h-3.5 w-3.5 mr-1 text-emerald-500" />
                              {editState.isFinanceConfirmed ? 'Unlock Accounting' : 'Confirm Accounting (Lock Edit)'}
                            </Button>
                          )}
                          {canAdjustDates && (
                            <Button
                              size="sm"
                              variant="ghost"
                              className="text-xs h-7 text-amber-600"
                              onClick={() => setAdjustPkgId(pkg.id)}
                            >
                              <CalendarClock className="h-3.5 w-3.5 mr-1" /> Admin Date Override
                            </Button>
                          )}
                          {!isWrongEntry ? (
                            <Button
                              size="sm"
                              variant="outline"
                              className="text-xs h-7 border-amber-500/45 text-amber-600 dark:text-amber-400 hover:bg-amber-500/15 font-bold"
                              onClick={() => {
                                setWrongEntryReason('Wrong entry');
                                setWrongEntryTarget({
                                  id: pkg.id,
                                  packageName: pkg.packageName || 'this package',
                                  startDate: pkg.startDate,
                                  isLegacyOnly: !client.packages || client.packages.length === 0,
                                });
                              }}
                              title="Keep visible with strike-through and exclude from active membership (never deletes)"
                            >
                              <AlertOctagon className="h-3.5 w-3.5 mr-1" /> Wrong Entry
                            </Button>
                          ) : canDeleteMemberPackage ? (
                            <Button
                              size="sm"
                              variant="outline"
                              className="text-xs h-7 border-emerald-500/45 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/15 font-bold"
                              onClick={async () => {
                                try {
                                  const existingPkgs = client.packages || [];
                                  const updated = existingPkgs.map((p) => {
                                    if (p.id !== pkg.id) return p;
                                    const restoredStatus = (p as any).previousStatus || 'Active';
                                    return {
                                      ...p,
                                      status: restoredStatus,
                                      isWrongEntry: false,
                                      subscriptionType: p.subscriptionType === 'wrongentry' ? 'new' : p.subscriptionType,
                                      wrongEntryAt: undefined,
                                      wrongEntryBy: undefined,
                                      wrongEntryReason: undefined,
                                    };
                                  });
                                  await onUpdateClient(client.id, buildPackageUpdates(updated as any) as Partial<Client>);
                                  await addAuditLog('UPDATE', 'PACKAGE_RECORD', client.id, `Restored Wrong Entry package "${pkg.packageName}" for ${client.name}`, currentUser?.name);
                                  toast.success('Package restored from Wrong Entry.');
                                } catch (err) {
                                  console.error('[InzanMemberShow] Failed to undo wrong entry:', err);
                                  toast.error('Failed to restore package.');
                                }
                              }}
                            >
                              <RotateCcw className="h-3.5 w-3.5 mr-1" /> Undo Wrong Entry
                            </Button>
                          ) : null}
                        </div>
                      </div>
                    );
                  })}
                </div>
              );
            })()}
          </div>
        )}

        {activeTab === 'invitations' && (
          <div className="space-y-6 text-left">
            <div className="flex flex-wrap justify-between items-center gap-3 border-b border-border pb-3">
              <div>
                <h3 className="text-sm font-bold uppercase text-primary">Guest Pass Invitations &amp; Member Referrals</h3>
                <p className="text-xs text-muted-foreground">
                  Manage package-quota Guest Passes, visitor check-ins, and unlimited friend/family Referrals in one dedicated tab.
                </p>
              </div>
              <Button
                type="button"
                onClick={() => setShowAddReferralForm(true)}
                className="h-10 px-4 rounded-xl bg-primary text-primary-foreground hover:bg-primary/90 font-bold text-xs sm:text-sm gap-1.5 shadow-sm"
              >
                <Plus className="h-4 w-4" /> Add Referral
              </Button>
            </div>

              {(() => {
                const primaryPkg = (client.packages || []).find(p => !isSecondaryPackageItem(p) && p.status === 'Active') || (client.packages || [])[0] || { packageName: client.packageType };
                const b = resolvePackageBenefits(primaryPkg);
                const memberReferrals: any[] = Array.isArray((client as any).referrals) ? (client as any).referrals : [];
                return (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-left">
                    {/* Card 1: Package Quota Guest Invitations */}
                    <div className="border border-border rounded-xl p-5 bg-muted/10 flex flex-col justify-between gap-3">
                      <div>
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-bold uppercase tracking-wider text-primary flex items-center gap-1.5">
                            <Gift className="h-4 w-4" /> Guest Pass Invitations (Package Quota)
                          </span>
                          <Badge variant="outline" className="font-mono text-xs font-bold bg-primary/10 text-primary border-primary/30">
                            {b.invUsed} / {b.invTotal} Used ({b.invRem} Left)
                          </Badge>
                        </div>
                        <p className="text-xs text-muted-foreground mt-1.5">
                          Consumes 1 pass from the member&apos;s Primary Package guest invitation allowance ({primaryPkg?.packageName || client.packageType || 'Active Package'}).
                        </p>
                      </div>
                      <div className="flex items-center justify-between pt-2 border-t border-border/60 text-xs">
                        <span className="text-muted-foreground">
                          Referred By:{' '}
                          {referrerInfo.referrerLabel ? (
                            referrerInfo.referrerClientId ? (
                              <button
                                type="button"
                                onClick={() => {
                                  setAppActiveTab('clients');
                                  setActiveClientId(referrerInfo.referrerClientId!);
                                }}
                                className="inline-flex items-center gap-1 font-bold text-primary hover:underline cursor-pointer"
                              >
                                <span>
                                  {referrerInfo.referrerLabel}
                                  {referrerInfo.referrerMemberId ? ` (#${referrerInfo.referrerMemberId})` : ''}
                                </span>
                                <ExternalLink className="h-3 w-3 shrink-0" />
                              </button>
                            ) : (
                              <strong className="text-foreground">{referrerInfo.referrerLabel}</strong>
                            )
                          ) : (
                            <strong className="text-foreground">Direct / Walk-in</strong>
                          )}
                        </span>
                        <span className="font-mono font-bold text-primary">
                          Remaining: {b.invRem} Pass(es)
                        </span>
                      </div>
                    </div>

                    {/* Card 2: Unlimited Member Referrals */}
                    <div className="border border-emerald-500/30 rounded-xl p-5 bg-emerald-500/5 flex flex-col justify-between gap-3">
                      <div>
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5">
                            <Sparkles className="h-4 w-4" /> Unlimited Member Referrals
                          </span>
                          <Badge className="bg-emerald-600 text-white text-xs font-bold">
                            ∞ Unlimited ({allReferredByThisMember.length} Referred)
                          </Badge>
                        </div>
                        <p className="text-xs text-muted-foreground mt-1.5">
                          Add unlimited friend/family referrals for Sales follow-up without consuming any package guest passes.
                        </p>
                      </div>

                      {showAddReferralForm ? (
                        <div className="space-y-2.5 pt-2 border-t border-emerald-500/20">
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            <Input
                              placeholder="Friend's Full Name *"
                              value={referralName}
                              onChange={e => setReferralName(e.target.value)}
                              className="h-8 text-xs bg-background"
                            />
                            <Input
                              placeholder="Phone Number *"
                              value={referralPhone}
                              onChange={e => setReferralPhone(e.target.value)}
                              className="h-8 text-xs bg-background"
                            />
                          </div>
                          <Input
                            placeholder="Notes (optional, e.g., interested in 3 Months + PT)"
                            value={referralNotes}
                            onChange={e => setReferralNotes(e.target.value)}
                            className="h-8 text-xs bg-background"
                          />
                          <div className="flex justify-end gap-2">
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => setShowAddReferralForm(false)}
                              className="h-7 text-xs"
                            >
                              Cancel
                            </Button>
                            <Button
                              size="sm"
                              disabled={isSubmittingReferral}
                              onClick={handleAddUnlimitedReferral}
                              className="h-7 text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white"
                            >
                              {isSubmittingReferral ? 'Saving...' : 'Save Referral Lead'}
                            </Button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-center justify-between pt-2 border-t border-emerald-500/20">
                          <div className="text-[11px] text-muted-foreground truncate max-w-[60%]">
                            {allReferredByThisMember.length > 0
                              ? `Latest: ${allReferredByThisMember[0]!.referredName} (${allReferredByThisMember[0]!.referredPhone || '—'})`
                              : 'No referrals submitted yet.'}
                          </div>
                          <Button
                            size="sm"
                            onClick={() => setShowAddReferralForm(true)}
                            className="h-8 text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white gap-1"
                          >
                            <Plus className="h-3.5 w-3.5" /> Add Referral
                          </Button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })()}

              {/* Member Referrals Table */}
              {allReferredByThisMember.length > 0 && (
                <div className="space-y-2.5 text-left">
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5">
                      <Sparkles className="h-3.5 w-3.5" />
                      Member Referrals Submitted ({allReferredByThisMember.length})
                    </h4>
                    <span className="text-[11px] text-muted-foreground">
                      Each referral automatically creates a deduplicated Lead profile in the Sales Leads pipeline
                    </span>
                  </div>
                  <div className="rounded-xl border border-emerald-500/25 bg-background overflow-hidden">
                    <Table>
                      <TableHeader className="bg-emerald-500/5 border-b border-border">
                        <TableRow>
                          <TableHead className="text-[10px] uppercase font-bold py-2.5 px-4 w-12">#</TableHead>
                          <TableHead className="text-[10px] uppercase font-bold py-2.5 px-4">Referred Friend Name</TableHead>
                          <TableHead className="text-[10px] uppercase font-bold py-2.5 px-4">Phone Number</TableHead>
                          <TableHead className="text-[10px] uppercase font-bold py-2.5 px-4">Notes</TableHead>
                          <TableHead className="text-[10px] uppercase font-bold py-2.5 px-4">Submitted By</TableHead>
                          <TableHead className="text-[10px] uppercase font-bold py-2.5 px-4">Date</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {allReferredByThisMember.map((rel, idx) => (
                          <TableRow key={rel.id || idx} className="border-b border-border/50 hover:bg-muted/30">
                            <TableCell className="py-2.5 px-4 text-xs font-mono text-muted-foreground">{idx + 1}</TableCell>
                            <TableCell className="py-2.5 px-4 text-xs font-bold text-foreground">
                              {rel.referredClientId ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setAppActiveTab('clients');
                                    setActiveClientId(rel.referredClientId!);
                                  }}
                                  className="inline-flex items-center gap-1.5 font-bold text-primary hover:underline cursor-pointer text-left"
                                  title={`Open ${rel.referredName}'s profile`}
                                >
                                  <span>{rel.referredName}</span>
                                  <ExternalLink className="h-3 w-3 shrink-0" />
                                </button>
                              ) : (
                                <span>{rel.referredName}</span>
                              )}
                              <Badge
                                className={`ml-2 text-[9px] border ${
                                  rel.isConverted
                                    ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                                    : 'bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/20'
                                }`}
                              >
                                {rel.isConverted
                                  ? `${rel.statusLabel}${rel.referredMemberId ? ` #${rel.referredMemberId}` : ''}`
                                  : 'Lead Profile'}
                              </Badge>
                            </TableCell>
                            <TableCell className="py-2.5 px-4 text-xs font-mono text-muted-foreground">{rel.referredPhone || '—'}</TableCell>
                            <TableCell className="py-2.5 px-4 text-xs text-muted-foreground">{rel.notes || '—'}</TableCell>
                            <TableCell className="py-2.5 px-4 text-xs text-muted-foreground">{rel.createdBy || 'Staff'}</TableCell>
                            <TableCell className="py-2.5 px-4 text-xs text-muted-foreground">{rel.createdAt ? safeFormatDate(rel.createdAt, 'dd MMM yyyy HH:mm') : '—'}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                </div>
              )}

              {/* Full Guest Invitations & Visitor Check-in Table */}
              <MemberGuestInvitationsTab client={client} />
          </div>
        )}

        {activeTab === 'financials' && (
          <div className="space-y-4 text-left">
            <div className="flex justify-between items-center border-b border-border pb-3">
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-bold uppercase text-primary">Financial Accounts / Payments</h3>
                {loadingClientPayments && (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />
                )}
                <Badge variant="secondary" className="border-none">
                  {clientPayments.length} entries
                </Badge>
              </div>
              <Button
                size="sm"
                onClick={handleAddPackageClick}
                className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs h-8"
              >
                <Plus className="h-3.5 w-3.5 mr-1" /> Record Payment / Package
              </Button>
            </div>

            {/* Totals strip: Paid / Paid This Year / Balance Due / Last Payment */}
            {(() => {
              const thisYear = new Date().getFullYear();
              let totalPaidAll = 0;
              let paidThisYear = 0;
              let balanceDueAll = 0;
              let lastPayDate = '';
              let lastPayTs = 0;
              for (const p of clientPayments) {
                if ((p as any).deleted_at) continue;
                const netDue = Number(p.amount ?? 0);
                const paidAmt = Number(p.amount_paid ?? p.amount ?? 0);
                const remBal = Math.max(0, Number((p as any).remainingBalance ?? Math.max(0, netDue - paidAmt)));
                totalPaidAll += paidAmt;
                balanceDueAll += remBal;
                const dt = toValidDate((p as any).created_at || (p as any).createdAt || (p as any).date);
                if (dt) {
                  if (dt.getFullYear() === thisYear) paidThisYear += paidAmt;
                  if (dt.getTime() > lastPayTs) {
                    lastPayTs = dt.getTime();
                    lastPayDate = safeFormatDate(dt, 'dd MMM yyyy');
                  }
                }
              }
              return (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  <div className="rounded-lg border border-border bg-muted/20 p-3">
                    <div className="text-[10px] font-bold uppercase text-muted-foreground">Total Paid</div>
                    <div className="text-lg font-black text-emerald-500 font-mono">{totalPaidAll.toLocaleString()} LE</div>
                  </div>
                  <div className="rounded-lg border border-border bg-muted/20 p-3">
                    <div className="text-[10px] font-bold uppercase text-muted-foreground">Paid in {thisYear}</div>
                    <div className="text-lg font-black text-foreground font-mono">{paidThisYear.toLocaleString()} LE</div>
                  </div>
                  <div className="rounded-lg border border-border bg-muted/20 p-3">
                    <div className="text-[10px] font-bold uppercase text-muted-foreground">Balance Due</div>
                    <div className={`text-lg font-black font-mono ${balanceDueAll > 0 ? 'text-rose-500' : 'text-muted-foreground'}`}>
                      {balanceDueAll.toLocaleString()} LE
                    </div>
                  </div>
                  <div className="rounded-lg border border-border bg-muted/20 p-3">
                    <div className="text-[10px] font-bold uppercase text-muted-foreground">Last Payment</div>
                    <div className="text-sm font-bold text-foreground mt-1">{lastPayDate || '—'}</div>
                  </div>
                </div>
              );
            })()}

            <div className="rounded-xl border border-border bg-background overflow-hidden overflow-x-auto shadow-sm">
              <Table className="min-w-[820px]">
                <TableHeader className="bg-muted/20 border-b border-border">
                  <TableRow>
                    <TableHead className="text-muted-foreground text-[10px] uppercase font-bold py-3 px-4">Date &amp; Time (Cairo)</TableHead>
                    <TableHead className="text-muted-foreground text-[10px] uppercase font-bold py-3 px-4">Package / Pay For</TableHead>
                    <TableHead className="text-muted-foreground text-[10px] uppercase font-bold py-3 px-4">Paid</TableHead>
                    <TableHead className="text-muted-foreground text-[10px] uppercase font-bold py-3 px-4">Balance</TableHead>
                    <TableHead className="text-muted-foreground text-[10px] uppercase font-bold py-3 px-4">Discount</TableHead>
                    <TableHead className="text-muted-foreground text-[10px] uppercase font-bold py-3 px-4">Method</TableHead>
                    <TableHead className="text-muted-foreground text-[10px] uppercase font-bold py-3 px-4">Receipt / SN</TableHead>
                    <TableHead className="text-muted-foreground text-[10px] uppercase font-bold py-3 px-4">Sales Rep</TableHead>
                    <TableHead className="text-muted-foreground text-[10px] uppercase font-bold py-3 px-4">Created By</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {clientPayments.length > 0 ? (
                    [...clientPayments]
                      .sort((a, b) => {
                        const bTs = (toValidDate((b as any).created_at || (b as any).createdAt || (b as any).date)?.getTime() || 0);
                        const aTs = (toValidDate((a as any).created_at || (a as any).createdAt || (a as any).date)?.getTime() || 0);
                        return bTs - aTs;
                      })
                      .map(p => {
                        const pAny = p as any;
                        const salesDisplay = pAny.salesName || users.find(u => u.id === p.sales_rep_id)?.name || (client as any).salesName || '—';
                        const netDue = Number(p.amount ?? 0);
                        const paidAmt = Number(p.amount_paid ?? p.amount ?? 0);
                        const origAmt = Number(pAny.originalAmount ?? netDue);
                        const remBal = Math.max(0, Number(pAny.remainingBalance ?? Math.max(0, netDue - paidAmt)));
                        const upgradeCreditAmt = pAny.isUpgradePayment
                          ? (Number(pAny.upgradeCredit || 0) || (Number(pAny.discountValue || 0) === 0 && origAmt > netDue ? Math.max(0, origAmt - netDue) : 0))
                          : 0;
                        const netBeforeDiscount = Math.max(0, origAmt - upgradeCreditAmt);
                        const discountAmt = pAny.isUpgradePayment && Number(pAny.discountValue || 0) === 0
                          ? 0
                          : Math.max(0, netBeforeDiscount > netDue ? netBeforeDiscount - netDue : 0);
                        const hasDiscount = discountAmt > 0 || (Number(pAny.discountValue || 0) > 0 && pAny.discountType && pAny.discountType !== 'none');
                        const displayTimestamp = p.created_at || pAny.createdAt || pAny.date;
                        return (
                          <TableRow key={p.id} className="hover:bg-muted/50 border-b border-border/50 transition-colors">
                            <TableCell className="py-3 px-4 text-xs text-muted-foreground font-mono whitespace-nowrap">
                              {formatCairoDateTime(displayTimestamp)}
                            </TableCell>
                            <TableCell className="py-3 px-4 text-xs font-semibold text-foreground">{pAny.packageName || p.packageType || 'Membership'}</TableCell>
                            <TableCell className="py-3 px-4 text-xs whitespace-nowrap">
                              <span className="font-bold text-emerald-500">{paidAmt.toLocaleString()} LE</span>
                            </TableCell>
                            <TableCell className="py-3 px-4 text-xs whitespace-nowrap">
                              {remBal > 0 ? (
                                <span className="font-bold text-rose-500">{remBal.toLocaleString()} LE</span>
                              ) : (
                                <span className="text-muted-foreground">0 LE</span>
                              )}
                            </TableCell>
                            <TableCell className="py-3 px-4 text-xs">
                              {upgradeCreditAmt > 0 || hasDiscount ? (
                                <div className="space-y-0.5">
                                  {upgradeCreditAmt > 0 && (
                                    <Badge className="bg-blue-500/15 text-blue-600 dark:text-blue-300 border border-blue-500/30 text-[10px] font-bold block w-fit">
                                      Upgrade Credit: -{upgradeCreditAmt.toLocaleString()} LE
                                    </Badge>
                                  )}
                                  {hasDiscount && (
                                    <Badge className="bg-amber-500/15 text-amber-600 dark:text-amber-300 border border-amber-500/30 text-[10px] font-bold block w-fit">
                                      {pAny.discountType === 'percentage' && pAny.discountValue
                                        ? `-${pAny.discountValue}% (${discountAmt.toLocaleString()} LE)`
                                        : `-${(discountAmt || Number(pAny.discountValue || 0)).toLocaleString()} LE`}
                                    </Badge>
                                  )}
                                  {origAmt > netDue && (
                                    <span className="block text-[10px] text-muted-foreground line-through">
                                      {origAmt.toLocaleString()} LE
                                    </span>
                                  )}
                                  {(pAny.discountReasonText || pAny.discountExplanation || pAny.discountReason) && (
                                    <span className="block text-[10px] text-muted-foreground truncate max-w-[160px]" title={pAny.discountReasonText || pAny.discountExplanation || pAny.discountReason}>
                                      {pAny.discountReasonText || pAny.discountExplanation || pAny.discountReason}
                                    </span>
                                  )}
                                </div>
                              ) : (
                                <span className="text-muted-foreground">—</span>
                              )}
                            </TableCell>
                            <TableCell className="py-3 px-4 text-xs text-muted-foreground">{p.method || pAny.paymentMethod || 'Cash'}</TableCell>
                            <TableCell className="py-3 px-4 text-xs font-mono text-muted-foreground">{pAny.serialNumber || pAny.codeNo || pAny.receiptSerial || '—'}</TableCell>
                            <TableCell className="py-3 px-4 text-xs text-muted-foreground">{salesDisplay}</TableCell>
                            <TableCell className="py-3 px-4 text-xs text-muted-foreground">{pAny.recordedByName || p.recordedBy || 'System'}</TableCell>
                          </TableRow>
                        );
                      })
                  ) : (
                    <TableRow>
                      <TableCell colSpan={8} className="py-6 text-center text-xs text-muted-foreground">
                        {loadingClientPayments ? 'Loading full payment history...' : 'No financial records found for this member.'}
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </div>
          </div>
        )}

        {activeTab === 'activities' && (
          <div className="space-y-4 text-left">
            <div className="flex flex-wrap justify-between items-center gap-2 border-b border-border pb-3">
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-bold uppercase text-primary">Activity & Check-in History</h3>
                {loadingArchivedAttendances && (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />
                )}
              </div>
              <div className="flex items-center gap-1.5">
                <Badge variant="secondary" className="border-none">
                  {clientAttendances.length} entries
                </Badge>
                {clientAttendances.some((a) => a.isArchived) && (
                  <Badge variant="outline" className="text-[10px] border-amber-500/30 text-amber-600 dark:text-amber-300">
                    {clientAttendances.filter((a) => a.isArchived).length} archived
                  </Badge>
                )}
              </div>
            </div>

            <div className="rounded-xl border border-border bg-background overflow-hidden overflow-x-auto shadow-sm">
              <Table className="min-w-[680px]">
                <TableHeader className="bg-muted/20 border-b border-border">
                  <TableRow>
                    <TableHead className="text-muted-foreground text-[10px] uppercase font-bold py-3 px-4">Check-In Date & Time</TableHead>
                    <TableHead className="text-muted-foreground text-[10px] uppercase font-bold py-3 px-4">Check-Out</TableHead>
                    <TableHead className="text-muted-foreground text-[10px] uppercase font-bold py-3 px-4">Package / Activity</TableHead>
                    <TableHead className="text-muted-foreground text-[10px] uppercase font-bold py-3 px-4">Locker</TableHead>
                    <TableHead className="text-muted-foreground text-[10px] uppercase font-bold py-3 px-4">Checked In By</TableHead>
                    <TableHead className="text-muted-foreground text-[10px] uppercase font-bold py-3 px-4 text-center">Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {clientAttendances.length > 0 ? (
                    clientAttendances
                      .slice(0, activitiesVisibleLimit)
                      .map(a => (
                        <TableRow key={a.id} className="hover:bg-muted/50 border-b border-border/50 transition-colors">
                          <TableCell className="py-3 px-4 text-xs text-muted-foreground font-mono">{safeFormatDate(a.date, 'dd MMM yyyy HH:mm:ss')}</TableCell>
                          <TableCell className="py-3 px-4 text-xs text-muted-foreground font-mono">{a.checkOutTime || '—'}</TableCell>
                          <TableCell className="py-3 px-4 text-xs font-semibold text-foreground">{a.packageName || 'Attendance Check-in'}</TableCell>
                          <TableCell className="py-3 px-4 text-xs text-muted-foreground">{a.locker && !String(a.locker).endsWith(' 0') ? a.locker : '—'}</TableCell>
                          <TableCell className="py-3 px-4 text-xs text-muted-foreground">{a.recordedByName || 'Front Desk'}</TableCell>
                          <TableCell className="py-3 px-4 text-center">
                            <div className="inline-flex items-center gap-1">
                              <Badge className="bg-emerald-500/10 text-emerald-500 border border-emerald-500/20 text-[10px]">
                                {a.status || 'Checked In'}
                              </Badge>
                              {a.isArchived && (
                                <Badge variant="outline" className="text-[9px] px-1.5 border-amber-500/30 text-amber-600 dark:text-amber-300">
                                  Archive
                                </Badge>
                              )}
                            </div>
                          </TableCell>
                        </TableRow>
                      ))
                  ) : (
                    <TableRow>
                      <TableCell colSpan={6} className="py-6 text-center text-xs text-muted-foreground">
                        {loadingArchivedAttendances ? 'Loading archived check-ins...' : 'No activity records found.'}
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </div>

            {clientAttendances.length > activitiesVisibleLimit && (
              <div className="flex justify-center pt-1">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setActivitiesVisibleLimit((prev) => prev + 50)}
                  className="text-xs font-semibold"
                >
                  Show more ({clientAttendances.length - activitiesVisibleLimit} remaining)
                </Button>
              </div>
            )}
          </div>
        )}

        {activeTab === 'freezing' && (() => {
          const freezablePkgs = (client.packages || [])
            .filter(p => p.status === 'Active' && !isPackageExpired(p) && (!isFitnessManagerUser(currentUser) || isGeneralManagerOrCEO(currentUser) || isSecondaryPackageItem(p)));
          const selectedFreezePkg = freezablePkgs.find(p => p.id === freezePkgId) || freezablePkgs[0] || null;
          const selectedBenefits = selectedFreezePkg ? resolvePackageBenefits(selectedFreezePkg) : { freezeRem: Number((client as any).freezeDaysRemaining ?? (client as any).freezeAllowanceDays ?? 0), freezeUsed: 0, freezeTotal: 0 };
          const totalFreezeRemDisplay = freezePkgId
            ? selectedBenefits.freezeRem
            : freezablePkgs.length > 0
              ? freezablePkgs.reduce((sum, pk) => sum + resolvePackageBenefits(pk).freezeRem, 0)
              : Number((client as any).freezeDaysRemaining ?? (client as any).freezeAllowanceDays ?? 0);
          const requestedFreezeDays = freezeStartDate && freezeEndDate
            ? Math.round((new Date(freezeEndDate).getTime() - new Date(freezeStartDate).getTime()) / 86400000)
            : 0;
          const normalFreezeCheck = freezePkgId
            ? validateNormalFreezeRequest(selectedBenefits.freezeRem, requestedFreezeDays > 0 ? requestedFreezeDays : 1, freezeType)
            : { allowed: true };

          return (
          <div className="space-y-6 text-left">
            <div className="flex items-center justify-between border-b border-border pb-3">
              <div>
                <h3 className="text-sm font-bold uppercase text-primary">Package Freezing Management</h3>
                <p className="text-xs text-muted-foreground">
                  Apply freeze to pause an active package and extend its expiration date, or unfreeze a package currently on hold.
                </p>
              </div>
              <Badge className={`${totalFreezeRemDisplay <= 0 ? 'bg-rose-600' : 'bg-cyan-600'} text-white font-bold text-xs`}>
                {totalFreezeRemDisplay} Freeze Days Balance
              </Badge>
            </div>

            {/* Active Packages Freeze Controls */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* Card 1: Apply Freeze Form */}
              <div className="p-4 rounded-xl border border-cyan-500/30 bg-cyan-500/5 space-y-3">
                <h4 className="text-xs font-bold uppercase tracking-wider text-cyan-950 dark:text-cyan-100 flex items-center gap-1.5">
                  <Clock className="h-4 w-4 text-cyan-600" /> Apply Package Freeze
                </h4>

                <div className="space-y-2">
                  <div>
                    <Label className="text-[10px] font-bold uppercase text-muted-foreground">Freeze Type</Label>
                    <div className="grid grid-cols-3 gap-1.5 mt-1">
                      {(['Normal', 'Back', 'Medical'] as const)
                        .filter(ft => ft === 'Normal' || isSalesManagerUser(currentUser) || isGeneralManagerOrCEO(currentUser) || isFitnessManagerUser(currentUser))
                        .map(ft => (
                          <button
                            key={ft}
                            type="button"
                            onClick={() => setFreezeType(ft)}
                            className={`h-8 rounded border text-[11px] font-bold transition-colors ${
                              freezeType === ft
                                ? 'bg-cyan-600 text-white border-cyan-600'
                                : 'bg-background text-muted-foreground border-input hover:text-foreground'
                            }`}
                          >
                            {ft === 'Normal' ? '❄️ Normal' : ft === 'Back' ? '⏪ Back Freeze' : '🏥 Medical'}
                          </button>
                        ))}
                    </div>
                    {freezeType === 'Back' && (
                      <p className="text-[10px] text-amber-600 dark:text-amber-400 mt-1">
                        Retroactive (Back) Freeze: compensates past missed days and extends package expiry.
                      </p>
                    )}
                    {freezeType === 'Medical' && (
                      <p className="text-[10px] text-emerald-600 dark:text-emerald-400 mt-1">
                        Medical Freeze: extends package expiry without deducting from normal freeze balance.
                      </p>
                    )}
                  </div>

                  <div>
                    <Label className="text-[10px] font-bold uppercase text-muted-foreground">Select Package to Freeze</Label>
                    <select
                      value={freezePkgId}
                      onChange={e => setFreezePkgId(e.target.value)}
                      className="h-8 w-full rounded border border-input bg-background px-2 text-xs mt-1"
                    >
                      <option value="">-- Choose Active Package --</option>
                      {freezablePkgs.map(p => {
                        const pb = resolvePackageBenefits(p);
                        return (
                          <option key={p.id} value={p.id}>
                            {p.packageName} ({pb.freezeRem}d freeze left · Expires: {safeFormatDate(p.endDate, 'dd MMM yyyy')})
                          </option>
                        );
                      })}
                    </select>
                  </div>

                  {freezePkgId && freezeType === 'Normal' && !normalFreezeCheck.allowed && (
                    <div className="p-2.5 rounded-lg border border-rose-500/50 bg-rose-500/10 text-rose-600 dark:text-rose-300 text-xs font-semibold flex items-start gap-2">
                      <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                      <span>{normalFreezeCheck.error}</span>
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <Label className="text-[10px] font-bold uppercase text-muted-foreground">Freeze Start Date</Label>
                      <Input
                        type="date"
                        value={freezeStartDate}
                        onChange={e => setFreezeStartDate(e.target.value)}
                        className="h-8 text-xs bg-background mt-1"
                      />
                    </div>
                    <div>
                      <Label className="text-[10px] font-bold uppercase text-muted-foreground">Freeze End Date</Label>
                      <Input
                        type="date"
                        value={freezeEndDate}
                        onChange={e => setFreezeEndDate(e.target.value)}
                        className="h-8 text-xs bg-background mt-1"
                      />
                    </div>
                  </div>

                  <div>
                    <Label className="text-[10px] font-bold uppercase text-muted-foreground">Reason / Note (Optional)</Label>
                    <Input
                      placeholder="e.g. Travel, medical, exams..."
                      value={freezeReason}
                      onChange={e => setFreezeReason(e.target.value)}
                      className="h-8 text-xs bg-background mt-1"
                    />
                  </div>

                  {(() => {
                    const selPkg = freezablePkgs.find(p => p.id === freezePkgId);
                    const curEnd = selPkg?.endDate ? toValidDate(selPkg.endDate) : null;
                    const newEnd = curEnd && requestedFreezeDays > 0
                      ? new Date(curEnd.getTime() + requestedFreezeDays * 86_400_000)
                      : null;
                    const disabledReason = !freezePkgId
                      ? 'Select a package to freeze.'
                      : !normalFreezeCheck.allowed
                      ? (normalFreezeCheck.error || 'No freeze days left on this package — ask a manager.')
                      : !freezeEndDate || requestedFreezeDays <= 0
                      ? 'Pick a valid freeze start and end date.'
                      : '';
                    return (
                      <div className="space-y-2 pt-1">
                        {newEnd && normalFreezeCheck.allowed && (
                          <div className="p-2 rounded-lg border border-cyan-500/40 bg-cyan-500/10 text-xs font-semibold text-cyan-300">
                            New expiry preview: {safeFormatDate(newEnd, 'dd MMM yyyy')} (+{requestedFreezeDays} {requestedFreezeDays === 1 ? 'day' : 'days'})
                          </div>
                        )}
                        <Button
                          size="sm"
                          disabled={isApplyingFreeze || !freezePkgId || !freezeEndDate || requestedFreezeDays <= 0 || !normalFreezeCheck.allowed}
                          onClick={() => handleApplyPackageFreeze()}
                          className="w-full h-9 text-xs font-bold bg-cyan-600 hover:bg-cyan-700 text-white"
                        >
                          {isApplyingFreeze ? 'Applying Freeze...' : 'Confirm Package Freeze'}
                        </Button>
                        {disabledReason && (
                          <p className="text-[11px] text-amber-400 font-medium">{disabledReason}</p>
                        )}
                      </div>
                    );
                  })()}
                </div>
              </div>

              {/* Card 2: Packages Currently on Hold */}
              <div className="p-4 rounded-xl border border-border bg-muted/10 space-y-3">
                <h4 className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                  <AlertCircle className="h-4 w-4 text-amber-500" /> Packages Currently on Hold
                </h4>

                {(() => {
                  const onHoldPkgs = (client.packages || []).filter(p => p.status === 'Hold' || (p as any).isOnHold);
                  if (onHoldPkgs.length === 0) {
                    return (
                      <div className="p-6 text-center text-xs text-muted-foreground border border-dashed rounded-lg">
                        No packages currently on hold for this member.
                      </div>
                    );
                  }

                  return (
                    <div className="space-y-2">
                      {onHoldPkgs.map(hp => (
                        <div key={hp.id} className="p-3 rounded-lg border border-amber-500/30 bg-amber-500/10 flex items-center justify-between">
                          <div>
                            <span className="font-bold text-xs text-foreground block">{hp.packageName}</span>
                            <span className="text-[10px] text-amber-700 dark:text-amber-400 block">
                              Frozen on {safeFormatDate((hp as any).holdDate || (hp as any).updatedAt, 'dd MMM yyyy')}
                            </span>
                            {(hp as any).holdReason && (
                              <span className="text-[10px] text-muted-foreground block italic">
                                &ldquo;{(hp as any).holdReason}&rdquo;
                              </span>
                            )}
                          </div>
                          <Button
                            size="sm"
                            onClick={() => handleUnfreezePackageDirect(hp.id)}
                            className="h-7 text-xs font-bold bg-amber-600 hover:bg-amber-700 text-white"
                          >
                            Unfreeze
                          </Button>
                        </div>
                      ))}
                    </div>
                  );
                })()}
              </div>
            </div>

            {/* Historical Freezing Logs */}
            <div className="space-y-2">
              <h4 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Historical Freezing Activity</h4>
              {(() => {
                const rawLogs: any[] = [
                  ...(Array.isArray((client as any).freezeLogs) ? (client as any).freezeLogs : []),
                  ...(Array.isArray((client as any).freezeHistory) ? (client as any).freezeHistory : []),
                  ...((client.packages || []).flatMap((p: any) => (Array.isArray(p.freezeHistory) ? p.freezeHistory : []))),
                  ...memberStatusChanges
                    .filter((sc: any) => /freez|hold/i.test(`${sc.reason || ''} ${sc.newStatus || ''} ${sc.previousStatus || ''}`))
                    .map((sc: any) => ({
                      packageName: sc.packageName || 'Membership',
                      startDate: sc.startDate || sc.changedAt || '',
                      endDate: sc.endDate || sc.expiryDate || '',
                      days: sc.days || 0,
                      reason: sc.reason || `${sc.previousStatus || ''} → ${sc.newStatus || ''}`,
                      appliedBy: sc.changedByName || sc.changedBy || 'System',
                      createdAt: sc.changedAt || '',
                    })),
                ];
                const seenFreezeKeys = new Set<string>();
                const logs = rawLogs.filter(l => {
                  const k = `${l.startDate || ''}_${l.endDate || ''}_${l.days || ''}`;
                  if (seenFreezeKeys.has(k)) return false;
                  seenFreezeKeys.add(k);
                  return true;
                });
                if (logs.length === 0) {
                  return (
                    <div className="bg-muted/5 p-6 rounded-xl border border-dashed border-border text-center text-muted-foreground text-xs">
                      No past freezing logs recorded for this member.
                    </div>
                  );
                }

                return (
                  <div className="rounded-xl border border-border overflow-hidden bg-background">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-border text-muted-foreground text-[10px] uppercase bg-muted/40 font-bold">
                          <th className="p-2.5">Package</th>
                          <th className="p-2.5">Freeze Window</th>
                          <th className="p-2.5">Days</th>
                          <th className="p-2.5">Reason / Type</th>
                          <th className="p-2.5">Staff</th>
                          <th className="p-2.5">Date Logged</th>
                        </tr>
                      </thead>
                      <tbody>
                        {logs.map((log, idx) => (
                          <tr key={idx} className="border-b border-border/40 last:border-0 hover:bg-muted/10">
                            <td className="p-2.5 font-bold text-foreground">{log.packageName || 'Membership'}</td>
                            <td className="p-2.5 font-mono text-[11px]">
                              {safeFormatDate(log.startDate, 'dd MMM yyyy')} → {safeFormatDate(log.endDate, 'dd MMM yyyy')}
                            </td>
                            <td className="p-2.5 font-bold text-cyan-600">{log.days}d</td>
                            <td className="p-2.5 text-muted-foreground">{log.reason || log.freezeType || 'Normal Freezing'}</td>
                            <td className="p-2.5 text-muted-foreground">{log.appliedBy || log.createdBy || 'Staff'}</td>
                            <td className="p-2.5 text-muted-foreground text-[10px]">{safeFormatDate(log.appliedAt || log.createdAt, 'dd MMM yyyy HH:mm')}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                );
              })()}
            </div>
          </div>
          );
        })()}

        {activeTab === 'files' && (
          <div className="space-y-4 text-left">
            <h3 className="text-sm font-bold uppercase text-primary border-b border-border pb-3">Uploaded Documents</h3>
            <MemberDocumentUploader client={client} onUpdateClient={onUpdateClient} />
          </div>
        )}

        {activeTab === 'others' && (
          <div className="space-y-4 text-left">
            <h3 className="text-sm font-bold uppercase text-primary border-b border-border pb-3">Other Information</h3>
            <div className="bg-muted/5 p-6 rounded-xl border border-border space-y-3 text-xs">
              <div className="flex justify-between border-b border-border pb-2">
                <span className="text-muted-foreground">Barcode/Card ID:</span>
                <span className="font-bold text-foreground">{getSafeCleanMemberId(client.barcode) || preferredMemberCode || getSafeCleanMemberId(client.cardId) || '—'}</span>
              </div>
              <div className="flex justify-between border-b border-border pb-2">
                <span className="text-muted-foreground">Emergency Contact:</span>
                <span className="font-bold text-foreground">{client.emergencyContactName || '—'}</span>
              </div>
              <div className="flex justify-between items-center border-b border-border pb-2 gap-2">
                <span className="text-muted-foreground">Advertising Source:</span>
                <SourceWithReferrerLink client={client} allClients={ctxAllClients} sourceOverride={client.advertisingSource || undefined} />
              </div>
              <div className="flex justify-between items-center gap-2">
                <span className="text-muted-foreground">Lead Source:</span>
                <SourceWithReferrerLink client={client} allClients={ctxAllClients} sourceOverride={client.source || undefined} />
              </div>
            </div>
          </div>
        )}

        {activeTab === 'comments' && (
          <div className="space-y-4 text-left">
            <h3 className="text-sm font-bold uppercase text-primary border-b border-border pb-3">Comments & Notes Timeline</h3>
            <div className="flex gap-2">
              <Textarea
                value={newComment}
                onChange={e => setNewComment(e.target.value)}
                placeholder="Add a comment..."
                className="text-xs min-h-[60px]"
              />
              <Button
                onClick={handleAddComment}
                disabled={isSavingComment || !newComment.trim()}
                className="bg-primary text-primary-foreground font-bold text-xs h-auto"
              >
                {isSavingComment ? '...' : 'Add'}
              </Button>
            </div>
            <div className="space-y-2 max-h-[450px] overflow-y-auto">
              {loadingTimeline && mergedTimeline.length === 0 ? (
                <div className="bg-muted/10 p-6 rounded-xl border border-dashed border-border text-center text-muted-foreground text-xs flex items-center justify-center gap-2">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading full Call Center &amp; notes history...
                </div>
              ) : mergedTimeline.length === 0 ? (
                <div className="bg-muted/5 p-8 rounded-xl border border-dashed border-border text-center text-muted-foreground text-xs">
                  No comments recorded.
                </div>
              ) : (
                mergedTimeline.map((c, i) => (
                  <div key={c.id || i} className="bg-muted/10 border border-border rounded-lg p-3">
                    <div className="flex flex-wrap justify-between items-center gap-1.5 mb-1.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-xs font-bold text-foreground">#{mergedTimeline.length - i} — {c.author || 'Staff'}</span>
                        {c.source === 'call_center' && (
                          <Badge variant="outline" className="text-[10px] px-1.5 py-0 border-blue-500/40 bg-blue-500/10 text-blue-500">
                            Call Center
                          </Badge>
                        )}
                        {c.callType && (
                          <Badge variant="outline" className="text-[10px] px-1.5 py-0 border-emerald-500/40 bg-emerald-500/10 text-emerald-500">
                            {c.callType}
                          </Badge>
                        )}
                        {c.status && c.status !== c.callType && (
                          <Badge variant="outline" className="text-[10px] px-1.5 py-0 border-amber-500/40 bg-amber-500/10 text-amber-500">
                            {c.status}
                          </Badge>
                        )}
                      </div>
                      <span className="text-[10px] text-muted-foreground font-mono">
                        {c.date ? safeFormatDate(c.date, 'dd MMM yyyy HH:mm', c.date) : ''}
                      </span>
                    </div>
                    <p className="text-xs text-foreground/90 whitespace-pre-wrap leading-relaxed">{c.text}</p>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {activeTab === 'transfers' && (
          <div className="space-y-6 text-left">
            {(() => {
              const rawClient = client as any;
              const mergedSalesTransfers: any[] = [
                ...salesTransfers,
                ...(Array.isArray(rawClient.salesTransferHistory) ? rawClient.salesTransferHistory : []),
                ...(Array.isArray(rawClient.salesTransfers) ? rawClient.salesTransfers : []),
              ];
              const seenSt = new Set<string>();
              const uniqueSalesTransfers = mergedSalesTransfers.filter(t => {
                const k = `${t.fromSalesName || ''}_${t.toSalesName || ''}_${t.createdAt || ''}`;
                if (seenSt.has(k)) return false;
                seenSt.add(k);
                return true;
              });

              const mergedTrainerTransfers: any[] = [
                ...trainerTransfers,
                ...(Array.isArray(rawClient.trainerTransferHistory) ? rawClient.trainerTransferHistory : []),
                ...(Array.isArray(rawClient.trainerTransfers) ? rawClient.trainerTransfers : []),
              ];
              const seenTt = new Set<string>();
              const uniqueTrainerTransfers = mergedTrainerTransfers.filter(t => {
                const k = `${t.fromTrainerName || ''}_${t.toTrainerName || ''}_${t.createdAt || ''}`;
                if (seenTt.has(k)) return false;
                seenTt.add(k);
                return true;
              });

              // Parse package transfers from packageTransferHistory and legacyNotes if present
              const pkgTransfers: Array<{ text: string; date: string; by: string }> = [];
              const seenPt = new Set<string>();
              if (Array.isArray(rawClient.packageTransferHistory)) {
                for (const pt of rawClient.packageTransferHistory) {
                  const text = String(pt.text || pt.details || '').trim();
                  if (!text || seenPt.has(text)) continue;
                  seenPt.add(text);
                  pkgTransfers.push({
                    text,
                    date: String(pt.date || pt.createdAt || ''),
                    by: String(pt.by || pt.createdByName || pt.createdBy || 'Staff'),
                  });
                }
              }
              const legacyLines = String(client.legacyNotes || '').split('\n').map(l => l.trim()).filter(Boolean);
              for (const line of legacyLines) {
                if (/package transfer/i.test(line) && !seenPt.has(line)) {
                  seenPt.add(line);
                  const dtM = line.match(/on\s+(\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2})/i);
                  const byM = line.match(/By\s+(.+)$/i);
                  pkgTransfers.push({
                    text: line,
                    date: dtM ? dtM[1]! : '',
                    by: byM ? byM[1]!.trim() : 'Staff',
                  });
                }
              }

              return (
                <>
                  <div>
                    <h3 className="text-sm font-bold uppercase text-primary border-b border-border pb-3 mb-3">Sales Rep Transfer History</h3>
                    <div className="rounded-xl border border-border bg-background overflow-hidden">
                      <Table>
                        <TableHeader className="bg-muted/20 border-b border-border">
                          <TableRow>
                            <TableHead className="text-muted-foreground text-[10px] uppercase font-bold py-3 px-4">#</TableHead>
                            <TableHead className="text-muted-foreground text-[10px] uppercase font-bold py-3 px-4">From Sales</TableHead>
                            <TableHead className="text-muted-foreground text-[10px] uppercase font-bold py-3 px-4">To Sales</TableHead>
                            <TableHead className="text-muted-foreground text-[10px] uppercase font-bold py-3 px-4">Created By</TableHead>
                            <TableHead className="text-muted-foreground text-[10px] uppercase font-bold py-3 px-4">Created On</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {uniqueSalesTransfers.length > 0 ? uniqueSalesTransfers.map((t, i) => (
                            <TableRow key={t.id || i} className="hover:bg-muted/50 border-b border-border/50">
                              <TableCell className="py-3 px-4 text-xs">{i + 1}</TableCell>
                              <TableCell className="py-3 px-4 text-xs">{t.fromSalesName}</TableCell>
                              <TableCell className="py-3 px-4 text-xs font-bold text-foreground">{t.toSalesName}</TableCell>
                              <TableCell className="py-3 px-4 text-xs text-muted-foreground">{t.createdByName || t.createdBy || 'Admin'}</TableCell>
                              <TableCell className="py-3 px-4 text-xs text-muted-foreground font-mono">{safeFormatDate(t.createdAt, 'yyyy-MM-dd HH:mm', t.createdAt)}</TableCell>
                            </TableRow>
                          )) : (
                            <TableRow><TableCell colSpan={5} className="py-6 text-center text-xs text-muted-foreground">No sales transfer records.</TableCell></TableRow>
                          )}
                        </TableBody>
                      </Table>
                    </div>
                  </div>

                  {pkgTransfers.length > 0 && (
                    <div>
                      <h3 className="text-sm font-bold uppercase text-primary border-b border-border pb-3 mb-3">Package Transfer Logs</h3>
                      <div className="rounded-xl border border-border bg-background overflow-hidden">
                        <Table>
                          <TableHeader className="bg-muted/20 border-b border-border">
                            <TableRow>
                              <TableHead className="text-muted-foreground text-[10px] uppercase font-bold py-3 px-4">#</TableHead>
                              <TableHead className="text-muted-foreground text-[10px] uppercase font-bold py-3 px-4">Transfer Details</TableHead>
                              <TableHead className="text-muted-foreground text-[10px] uppercase font-bold py-3 px-4">Created By</TableHead>
                              <TableHead className="text-muted-foreground text-[10px] uppercase font-bold py-3 px-4">Created On</TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {pkgTransfers.map((pt, idx) => (
                              <TableRow key={idx} className="hover:bg-muted/50 border-b border-border/50">
                                <TableCell className="py-3 px-4 text-xs">{idx + 1}</TableCell>
                                <TableCell className="py-3 px-4 text-xs font-semibold text-foreground">{pt.text}</TableCell>
                                <TableCell className="py-3 px-4 text-xs text-muted-foreground">{pt.by}</TableCell>
                                <TableCell className="py-3 px-4 text-xs text-muted-foreground font-mono">{pt.date || '—'}</TableCell>
                              </TableRow>
                            ))}
                          </TableBody>
                        </Table>
                      </div>
                    </div>
                  )}

                  {memberUpgrades.length > 0 && (
                    <div>
                      <h3 className="text-sm font-bold uppercase text-primary border-b border-border pb-3 mb-3">Package Upgrades & Renewals</h3>
                      <div className="rounded-xl border border-border bg-background overflow-hidden">
                        <Table>
                          <TableHeader className="bg-muted/20 border-b border-border">
                            <TableRow>
                              <TableHead className="text-muted-foreground text-[10px] uppercase font-bold py-3 px-4">#</TableHead>
                              <TableHead className="text-muted-foreground text-[10px] uppercase font-bold py-3 px-4">Upgraded / New Package</TableHead>
                              <TableHead className="text-muted-foreground text-[10px] uppercase font-bold py-3 px-4">Start → End</TableHead>
                              <TableHead className="text-muted-foreground text-[10px] uppercase font-bold py-3 px-4">Sales Rep</TableHead>
                              <TableHead className="text-muted-foreground text-[10px] uppercase font-bold py-3 px-4">Notes</TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {memberUpgrades.map((u, idx) => (
                              <TableRow key={u.id || idx} className="hover:bg-muted/50 border-b border-border/50">
                                <TableCell className="py-3 px-4 text-xs">{idx + 1}</TableCell>
                                <TableCell className="py-3 px-4 text-xs font-bold text-foreground">{u.newPackageName || u.packageName || 'Upgrade'}</TableCell>
                                <TableCell className="py-3 px-4 text-xs font-mono text-muted-foreground">{u.startDate || '—'} → {u.endDate || '—'}</TableCell>
                                <TableCell className="py-3 px-4 text-xs text-muted-foreground">{u.salesName || 'Staff'}</TableCell>
                                <TableCell className="py-3 px-4 text-xs text-muted-foreground">{u.notes || '—'}</TableCell>
                              </TableRow>
                            ))}
                          </TableBody>
                        </Table>
                      </div>
                    </div>
                  )}

                  <div>
                    <h3 className="text-sm font-bold uppercase text-primary border-b border-border pb-3 mb-3">Trainer Transfer History</h3>
                    <div className="rounded-xl border border-border bg-background overflow-hidden">
                      <Table>
                        <TableHeader className="bg-muted/20 border-b border-border">
                          <TableRow>
                            <TableHead className="text-muted-foreground text-[10px] uppercase font-bold py-3 px-4">#</TableHead>
                            <TableHead className="text-muted-foreground text-[10px] uppercase font-bold py-3 px-4">From Trainer</TableHead>
                            <TableHead className="text-muted-foreground text-[10px] uppercase font-bold py-3 px-4">To Trainer</TableHead>
                            <TableHead className="text-muted-foreground text-[10px] uppercase font-bold py-3 px-4">Created By</TableHead>
                            <TableHead className="text-muted-foreground text-[10px] uppercase font-bold py-3 px-4">Created On</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {uniqueTrainerTransfers.length > 0 ? uniqueTrainerTransfers.map((t, i) => (
                            <TableRow key={t.id || i} className="hover:bg-muted/50 border-b border-border/50">
                              <TableCell className="py-3 px-4 text-xs">{i + 1}</TableCell>
                              <TableCell className="py-3 px-4 text-xs">{t.fromTrainerName}</TableCell>
                              <TableCell className="py-3 px-4 text-xs font-bold text-foreground">{t.toTrainerName}</TableCell>
                              <TableCell className="py-3 px-4 text-xs text-muted-foreground">{t.createdByName || t.createdBy || 'Admin'}</TableCell>
                              <TableCell className="py-3 px-4 text-xs text-muted-foreground font-mono">{safeFormatDate(t.createdAt, 'yyyy-MM-dd HH:mm', t.createdAt)}</TableCell>
                            </TableRow>
                          )) : (
                            <TableRow><TableCell colSpan={5} className="py-6 text-center text-xs text-muted-foreground">No trainer transfer records.</TableCell></TableRow>
                          )}
                        </TableBody>
                      </Table>
                    </div>
                  </div>
                </>
              );
            })()}
          </div>
        )}

        {activeTab === 'inbody' && (
          <div className="space-y-4 text-left">
            <MemberInBodyPanel
              client={client}
              currentUser={currentUser}
              allowSync
              allowEdit
              allowUnlink
              onOpenNutrition={() => setAppActiveTab('nutrition')}
            />
          </div>
        )}

        {activeTab === 'entitlements' && (
          <div className="space-y-6 text-left">
            <h3 className="text-sm font-bold uppercase text-primary border-b border-border pb-3 mb-3">Booking Entitlements</h3>
            {(() => {
              const ptHistory: any[] = Array.isArray((client as any).ptSessionsHistory) ? (client as any).ptSessionsHistory : [];
              const activePkgs = (client.packages || []).filter((p: any) => p && String(p.status || '').toLowerCase() !== 'expired');
              const freePtTot = activePkgs.reduce((s, p: any) => s + Number(p.freePtSessions || 0), 0) || Number((client as any).freePtSessionsTotal || 0);
              const invTot = activePkgs.reduce((s, p: any) => s + Number(p.guestInvitations || p.invitationsTotal || 0), 0) || Number((client as any).guestInvitations || 0);
              const frzTot = activePkgs.reduce((s, p: any) => s + Number(p.freezeAllowanceDays || p.freezeLimitDays || 0), 0);
              const clsTot = activePkgs.reduce((s, p: any) => s + Number(p.freeClassTrials || 0), 0);
              return (
                <>
                  {(freePtTot > 0 || invTot > 0 || frzTot > 0 || clsTot > 0) && (
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                      <div className="p-3 rounded-xl border border-border bg-muted/15">
                        <span className="text-[10px] font-bold uppercase text-muted-foreground block">Free PT Sessions</span>
                        <span className="text-base font-extrabold text-primary">{freePtTot}</span>
                      </div>
                      <div className="p-3 rounded-xl border border-border bg-muted/15">
                        <span className="text-[10px] font-bold uppercase text-muted-foreground block">Guest Invitations</span>
                        <span className="text-base font-extrabold text-primary">{invTot}</span>
                      </div>
                      <div className="p-3 rounded-xl border border-border bg-muted/15">
                        <span className="text-[10px] font-bold uppercase text-muted-foreground block">Freeze Allowance</span>
                        <span className="text-base font-extrabold text-primary">{frzTot}d</span>
                      </div>
                      <div className="p-3 rounded-xl border border-border bg-muted/15">
                        <span className="text-[10px] font-bold uppercase text-muted-foreground block">Free Class Trials</span>
                        <span className="text-base font-extrabold text-primary">{clsTot}</span>
                      </div>
                    </div>
                  )}

                  {(ptHistory.length > 0 || remotePtRecords.length > 0) && (
                    <div className="rounded-xl border border-border bg-background overflow-hidden overflow-x-auto">
                      <Table>
                        <TableHeader className="bg-muted/20 border-b border-border">
                          <TableRow>
                            <TableHead className="text-muted-foreground text-[10px] uppercase font-bold py-2.5 px-4">PT Code</TableHead>
                            <TableHead className="text-muted-foreground text-[10px] uppercase font-bold py-2.5 px-4">Package</TableHead>
                            <TableHead className="text-muted-foreground text-[10px] uppercase font-bold py-2.5 px-4">Type</TableHead>
                            <TableHead className="text-muted-foreground text-[10px] uppercase font-bold py-2.5 px-4">Coach</TableHead>
                            <TableHead className="text-muted-foreground text-[10px] uppercase font-bold py-2.5 px-4">Expires</TableHead>
                            <TableHead className="text-muted-foreground text-[10px] uppercase font-bold py-2.5 px-4">Status</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {ptHistory.map((pt, i) => (
                            <TableRow key={`pt-${pt.ptCode || i}`} className="hover:bg-muted/50 border-b border-border/50">
                              <TableCell className="py-2.5 px-4 text-xs font-mono font-bold text-primary">#{pt.ptCode || '—'}</TableCell>
                              <TableCell className="py-2.5 px-4 text-xs font-semibold">{pt.pkgName || 'PT Session'}</TableCell>
                              <TableCell className="py-2.5 px-4 text-xs text-muted-foreground">{pt.type || 'Free'}</TableCell>
                              <TableCell className="py-2.5 px-4 text-xs text-foreground">{pt.staffName || 'Unassigned'}</TableCell>
                              <TableCell className="py-2.5 px-4 text-xs font-mono text-muted-foreground">{pt.endDate || '—'}</TableCell>
                              <TableCell className="py-2.5 px-4 text-xs">
                                <Badge variant="outline" className="text-[10px] capitalize">{pt.status || 'pending'}</Badge>
                              </TableCell>
                            </TableRow>
                          ))}
                          {remotePtRecords.map((rec, i) => (
                            <TableRow key={`rec-${rec.id || i}`} className="hover:bg-muted/50 border-b border-border/50">
                              <TableCell className="py-2.5 px-4 text-xs font-mono font-bold text-primary">#{rec.id?.slice(-6)}</TableCell>
                              <TableCell className="py-2.5 px-4 text-xs font-semibold">{rec.packageName || 'PT Package'}</TableCell>
                              <TableCell className="py-2.5 px-4 text-xs text-muted-foreground">{rec.remainingSessions ?? rec.sessionsRemaining ?? 0} sessions left</TableCell>
                              <TableCell className="py-2.5 px-4 text-xs text-foreground">{rec.coachName || '—'}</TableCell>
                              <TableCell className="py-2.5 px-4 text-xs font-mono text-muted-foreground">{rec.endDate || '—'}</TableCell>
                              <TableCell className="py-2.5 px-4 text-xs">
                                <Badge variant="outline" className="text-[10px]">{rec.status || 'Active'}</Badge>
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                  )}
                </>
              );
            })()}
            <EntitlementManager memberId={client.id} />
          </div>
        )}
      </div>

      <AdjustPackageDatesDialog
        pkg={adjustPkg}
        onOpenChange={(open) => { if (!open) setAdjustPkgId(null); }}
        onConfirm={async (startIso, endIso, reason) => {
          if (!adjustPkg) return;
          const updated = (client.packages || []).map(p => p.id === adjustPkg.id ? { ...p, startDate: startIso, endDate: endIso } : p);
          await onUpdateClient(client.id, buildPackageUpdates(updated) as Partial<Client>);
          await addAuditLog('ADJUSTMENT', 'PACKAGE_RECORD', client.id,
            `Adjusted "${adjustPkg.packageName}" dates from ${adjustPkg.startDate || '—'} → ${adjustPkg.endDate || '—'} to ${startIso} → ${endIso}`,
            currentUser?.name, { reason });
          toast.success('Package dates updated.');
        }}
      />

      <ConfirmDialog
        isOpen={!!wrongEntryTarget}
        onOpenChange={(open) => { if (!open) setWrongEntryTarget(null); }}
        title="Mark Package as Wrong Entry"
        description={`"${wrongEntryTarget?.packageName || 'this package'}" will NOT be deleted. It stays visible on ${client.name}'s profile with a strike-through line and a highlighted WRONG ENTRY badge, and is excluded from active membership and expiry calculations.`}
        variant="default"
        confirmText="Mark as Wrong Entry"
        onConfirm={async () => {
          if (!wrongEntryTarget) return;
          const nowIso = new Date().toISOString();
          const actorName = currentUser?.name || currentUser?.email || 'Staff';
          const reason = wrongEntryReason.trim() || 'Wrong entry';
          try {
            if (wrongEntryTarget.isLegacyOnly) {
              const legacyWrongPkg = {
                id: wrongEntryTarget.id || `wrong_${Date.now()}`,
                packageName: wrongEntryTarget.packageName,
                startDate: wrongEntryTarget.startDate || (client as any).joinDate || client.startDate || '',
                endDate: (client as any).expiryDate || client.membershipExpiry || '',
                status: 'Wrong Entry' as const,
                isWrongEntry: true,
                subscriptionType: 'wrongentry' as const,
                previousStatus: client.status || 'Active',
                wrongEntryAt: nowIso,
                wrongEntryBy: actorName,
                wrongEntryReason: reason,
              };
              await onUpdateClient(client.id, buildPackageUpdates([legacyWrongPkg as any]) as Partial<Client>);
            } else {
              const existingPkgs = client.packages || [];
              const hasIdMatch = Boolean(wrongEntryTarget.id && existingPkgs.some(p => p.id === wrongEntryTarget.id));
              let updatedFallback = false;
              const updated = existingPkgs.map((p) => {
                const isMatch = hasIdMatch
                  ? p.id === wrongEntryTarget.id
                  : !updatedFallback &&
                    p.packageName === wrongEntryTarget.packageName &&
                    String(p.startDate || '') === String(wrongEntryTarget.startDate || '');
                if (!isMatch) return p;
                updatedFallback = true;
                return {
                  ...p,
                  previousStatus: p.status,
                  status: 'Wrong Entry' as const,
                  isWrongEntry: true,
                  subscriptionType: 'wrongentry' as const,
                  wrongEntryAt: nowIso,
                  wrongEntryBy: actorName,
                  wrongEntryReason: reason,
                };
              });
              await onUpdateClient(client.id, buildPackageUpdates(updated as any) as Partial<Client>);
            }
            await addAuditLog('UPDATE', 'PACKAGE_RECORD', client.id, `Marked package "${wrongEntryTarget.packageName}" as Wrong Entry on ${client.name} (${reason})`, actorName);
            toast.success('Package marked as Wrong Entry (kept visible with strike-through).');
          } catch (err) {
            console.error('[InzanMemberShow] Failed to mark package as wrong entry:', err);
            toast.error('Failed to mark package as Wrong Entry.');
          } finally {
            setWrongEntryTarget(null);
          }
        }}
      />
    </div>
  );
}
