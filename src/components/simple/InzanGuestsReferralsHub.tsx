import React, { useEffect, useMemo, useState } from 'react';
import {
  addDoc,
  collection,
  doc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  setDoc,
  where,
} from 'firebase/firestore';
import { db } from '../../firebase';
import { useAppContext } from '../../context';
import type { Client } from '../../types';
import {
  activatePendingGuestInvite,
  createGuestInvitationWithProfile,
  createMemberReferralWithProfile,
  normalizeNationalId,
} from '../../services/guestReferralService';
import { MemberReferralsDirectory } from '../MemberReferralsDirectory';
import { buildReferralRelationships } from '../../utils/referralLinkHelpers';
import { getEgyptPhoneVariants, normalizeEgyptPhone } from '../../utils/phoneUtils';
import { safeFormatDate } from '../../utils/dateUtils';
import { openWhatsAppChat } from '../../utils/whatsappTemplates';
import { BlacklistQuickButton } from '../BlacklistActionTools';
import { SourceWithReferrerLink } from '../SourceWithReferrerLink';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { toast } from 'sonner';
import {
  CheckCircle2,
  Copy,
  ExternalLink,
  GitBranch,
  MessageCircle,
  Search,
  Sparkles,
  Ticket,
  UserCheck,
  UserPlus,
  Users,
} from 'lucide-react';

interface InzanGuestsReferralsHubProps {
  onSelectClientProfile: (clientId: string) => void;
}

interface NormalizedHubInvite {
  id: string;
  hostClientId: string;
  hostMemberId: string;
  hostName: string;
  guestName: string;
  guestPhone: string;
  guestNationalId: string;
  guestClientId: string;
  inviteCode: string;
  status: 'Pending' | 'Attended' | 'Expired';
  createdAt: string;
  attendedAt?: string;
  branch: string;
}

function getMemberInvitesRemaining(c: Client): number {
  const raw = c as any;
  if (typeof c.guestInvitesRemaining === 'number') return Math.max(0, c.guestInvitesRemaining);
  if (typeof raw.invitationsRemaining === 'number') return Math.max(0, raw.invitationsRemaining);
  const total = Number(raw.invitationsTotal ?? raw.guestInvitations ?? 3);
  const used = Number(raw.invitationsUsed ?? 0);
  return Math.max(0, total - used);
}

export function InzanGuestsReferralsHub({ onSelectClientProfile }: InzanGuestsReferralsHubProps) {
  const { clients, allClients, currentUser, updateClient } = useAppContext();

  const pool = useMemo(() => {
    const base = allClients.length > 0 ? allClients : clients;
    return base.filter(
      (c) => !(c as any).isDeleted && String(c.status || '').toLowerCase().trim() !== 'merged'
    );
  }, [allClients, clients]);

  const activeHosts = useMemo(() => {
    return pool.filter((c) => {
      const s = String(c.status || '').toLowerCase().trim();
      return s && s !== 'lead';
    });
  }, [pool]);

  // ── UI Tab & Filter State ──
  const [hubTab, setHubTab] = useState<'invites' | 'referrals' | 'walkins'>('invites');
  const [invitesSearch, setInvitesSearch] = useState('');
  const [invitesStatusFilter, setInvitesStatusFilter] = useState<'all' | 'Pending' | 'Attended'>('all');
  const [walkinsSearch, setWalkinsSearch] = useState('');

  // ── Live `guestInvites` feed ──
  const [invites, setInvites] = useState<NormalizedHubInvite[]>([]);
  const [loadingInvites, setLoadingInvites] = useState(true);
  const [activatingId, setActivatingId] = useState<string | null>(null);

  // ── Modal 1: Issue / Check-In Guest Invite Pass ──
  const [inviteModalOpen, setInviteModalOpen] = useState(false);
  const [hostSearch, setHostSearch] = useState('');
  const [selectedHost, setSelectedHost] = useState<Client | null>(null);
  const [inviteGuestName, setInviteGuestName] = useState('');
  const [inviteGuestPhone, setInviteGuestPhone] = useState('');
  const [inviteGuestNatId, setInviteGuestNatId] = useState('');
  const [inviteStatus, setInviteStatus] = useState<'Attended' | 'Pending'>('Attended');
  const [isSavingInvite, setIsSavingInvite] = useState(false);
  const [createdPassResult, setCreatedPassResult] = useState<{
    inviteCode: string;
    guestName: string;
    guestPhone: string;
    hostName: string;
    status: string;
  } | null>(null);

  // ── Modal 2: Walk-In Guest Pass / Tour ──
  const [walkInModalOpen, setWalkInModalOpen] = useState(false);
  const [walkInName, setWalkInName] = useState('');
  const [walkInPhone, setWalkInPhone] = useState('');
  const [walkInNatId, setWalkInNatId] = useState('');
  const [walkInMode, setWalkInMode] = useState<'trial' | 'tour'>('trial');
  const [walkInNotes, setWalkInNotes] = useState('');
  const [isSavingWalkIn, setIsSavingWalkIn] = useState(false);

  // ── Modal 3: Log Member Referral ──
  const [referralModalOpen, setReferralModalOpen] = useState(false);
  const [refHostSearch, setRefHostSearch] = useState('');
  const [selectedRefHost, setSelectedRefHost] = useState<Client | null>(null);
  const [refFriendName, setRefFriendName] = useState('');
  const [refFriendPhone, setRefFriendPhone] = useState('');
  const [refFriendNotes, setRefFriendNotes] = useState('');
  const [isSavingReferral, setIsSavingReferral] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const mapDocs = (docsList: any[]): NormalizedHubInvite[] =>
      docsList
        .map((d) => {
          const raw = typeof d.data === 'function' ? d.data() : d;
          const rawStatus = String(raw.status || '').trim().toLowerCase();
          const attendedAt = raw.attendedAt || raw.attendanceDate || raw.visitDate || undefined;
          let status: 'Pending' | 'Attended' | 'Expired' = 'Pending';
          if (
            rawStatus === 'attended' ||
            rawStatus === 'visited' ||
            rawStatus === 'checked in' ||
            rawStatus === 'checked_in' ||
            rawStatus === 'completed' ||
            Boolean(attendedAt && rawStatus !== 'pending' && rawStatus !== 'expired')
          ) {
            status = 'Attended';
          } else if (rawStatus === 'expired' || rawStatus === 'cancelled') {
            status = 'Expired';
          }
          return {
            id: d.id,
            hostClientId: raw.hostClientId || raw.hostId || '',
            hostMemberId: raw.hostMemberId || raw.invitedByMemberId || '',
            hostName: raw.hostName || raw.invitedByName || 'Member',
            guestName: raw.guestName || raw.visitorName || raw.name || 'Guest Visitor',
            guestPhone: raw.guestPhone || raw.visitorPhone || raw.phone || '—',
            guestNationalId: raw.guestNationalId || raw.nationalId || '',
            guestClientId: raw.guestClientId || '',
            inviteCode: raw.inviteCode || raw.code || raw.guestSerial || `INV-${String(d.id).slice(0, 6).toUpperCase()}`,
            status,
            createdAt: raw.createdAt || raw.created_at || attendedAt || '',
            attendedAt,
            branch: raw.branch || 'Garden 8',
          };
        })
        .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));

    const q = query(collection(db, 'guestInvites'), orderBy('createdAt', 'desc'), limit(250));
    const unsub = onSnapshot(
      q,
      (snap) => {
        if (cancelled) return;
        setInvites(mapDocs(snap.docs));
        setLoadingInvites(false);
      },
      async () => {
        try {
          const fallbackSnap = await getDocs(collection(db, 'guestInvites'));
          if (!cancelled) setInvites(mapDocs(fallbackSnap.docs));
        } catch {
          if (!cancelled) setInvites([]);
        } finally {
          if (!cancelled) setLoadingInvites(false);
        }
      }
    );

    return () => {
      cancelled = true;
      unsub();
    };
  }, []);

  // ── KPIs & Filtered Lists ──
  const pendingInvitesCount = useMemo(() => invites.filter((i) => i.status === 'Pending').length, [invites]);
  const attendedInvitesCount = useMemo(() => invites.filter((i) => i.status === 'Attended').length, [invites]);

  const referralRelationships = useMemo(() => buildReferralRelationships(pool), [pool]);
  const convertedReferralsCount = useMemo(
    () => referralRelationships.filter((r) => r.isConverted).length,
    [referralRelationships]
  );

  const walkInGuestLeads = useMemo(() => {
    return pool
      .filter((c) => {
        if (String(c.status || '').toLowerCase().trim() !== 'lead') return false;
        const src = String(c.source || '').toLowerCase();
        const adv = String((c as any).advertisingSource || '').toLowerCase();
        const typ = String((c as any).typeOfClient || '').toLowerCase();
        return (
          src.includes('walk') ||
          src.includes('guest') ||
          adv.includes('walk') ||
          adv.includes('guest') ||
          typ.includes('walk') ||
          typ.includes('guest') ||
          Boolean((c as any).invitedAsGuest)
        );
      })
      .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  }, [pool]);

  const filteredInvites = useMemo(() => {
    const q = invitesSearch.trim().toLowerCase();
    return invites.filter((inv) => {
      if (invitesStatusFilter !== 'all' && inv.status !== invitesStatusFilter) return false;
      if (!q) return true;
      return `${inv.guestName} ${inv.guestPhone} ${inv.inviteCode} ${inv.hostName} ${inv.hostMemberId} ${inv.guestNationalId}`
        .toLowerCase()
        .includes(q);
    });
  }, [invites, invitesStatusFilter, invitesSearch]);

  const filteredWalkIns = useMemo(() => {
    const q = walkinsSearch.trim().toLowerCase();
    if (!q) return walkInGuestLeads;
    return walkInGuestLeads.filter((l) =>
      `${l.name} ${l.phone} ${(l as any).leadId || ''} ${(l as any).advertisingSource || ''} ${l.stage || ''}`
        .toLowerCase()
        .includes(q)
    );
  }, [walkInGuestLeads, walkinsSearch]);

  const hostSearchResults = useMemo(() => {
    const q = hostSearch.trim().toLowerCase();
    const list = q
      ? activeHosts.filter((c) =>
          `${c.name} ${c.memberId || ''} ${c.phone || ''} ${c.legacyMemberId || ''}`.toLowerCase().includes(q)
        )
      : activeHosts;
    return list.slice(0, 12);
  }, [activeHosts, hostSearch]);

  const refHostSearchResults = useMemo(() => {
    const q = refHostSearch.trim().toLowerCase();
    const list = q
      ? activeHosts.filter((c) =>
          `${c.name} ${c.memberId || ''} ${c.phone || ''} ${c.legacyMemberId || ''}`.toLowerCase().includes(q)
        )
      : activeHosts;
    return list.slice(0, 12);
  }, [activeHosts, refHostSearch]);

  // ── Handlers ──
  const handleConfirmPendingInvite = async (inv: NormalizedHubInvite) => {
    setActivatingId(inv.id);
    try {
      await activatePendingGuestInvite({
        inviteId: inv.id,
        sourceCollection: 'guestInvites',
        inviteData: {
          inviteCode: inv.inviteCode,
          guestName: inv.guestName,
          guestPhone: inv.guestPhone,
          guestNationalId: inv.guestNationalId,
          guestClientId: inv.guestClientId,
          hostClientId: inv.hostClientId,
          hostMemberId: inv.hostMemberId,
          hostName: inv.hostName,
          branch: inv.branch || 'Garden 8',
        },
        confirmedBy: currentUser?.name || 'Reception',
      });
      toast.success(`Checked in ${inv.guestName} (${inv.inviteCode}) and logged attendance!`);
    } catch (err: any) {
      toast.error(err?.message || 'Could not confirm guest invitation.');
    } finally {
      setActivatingId(null);
    }
  };

  const handleSubmitGuestInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedHost) {
      toast.error('Please pick a Host Member first.');
      return;
    }
    if (!inviteGuestName.trim() || !inviteGuestPhone.trim()) {
      toast.error('Please enter the guest’s full name and phone number.');
      return;
    }
    setIsSavingInvite(true);
    try {
      const result = await createGuestInvitationWithProfile({
        hostClient: selectedHost,
        guestName: inviteGuestName.trim(),
        guestPhone: inviteGuestPhone.trim(),
        guestNationalId: inviteGuestNatId.trim(),
        status: inviteStatus,
        createdBy: currentUser?.name || 'Reception',
        branch: selectedHost.branch || selectedHost.homeBranch || 'Garden 8',
        resolvedRemainingOverride: getMemberInvitesRemaining(selectedHost),
      });
      setCreatedPassResult({
        inviteCode: result.inviteCode,
        guestName: inviteGuestName.trim(),
        guestPhone: inviteGuestPhone.trim(),
        hostName: selectedHost.name,
        status: inviteStatus,
      });
      toast.success(
        inviteStatus === 'Attended'
          ? `Guest ${inviteGuestName.trim()} checked in (${result.inviteCode})!`
          : `Guest Pass ${result.inviteCode} issued for ${inviteGuestName.trim()}!`
      );
      setInviteGuestName('');
      setInviteGuestPhone('');
      setInviteGuestNatId('');
    } catch (err: any) {
      toast.error(err?.message || 'Could not create guest pass.');
    } finally {
      setIsSavingInvite(false);
    }
  };

  const handleSubmitWalkIn = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = walkInName.trim();
    const trimmedPhone = walkInPhone.trim();
    if (trimmedName.length < 2 || trimmedPhone.replace(/\D/g, '').length < 8) {
      toast.error('Please enter a valid Visitor Name and Phone Number.');
      return;
    }
    setIsSavingWalkIn(true);
    try {
      const variants = getEgyptPhoneVariants(trimmedPhone).slice(0, 10);
      const cleanNat = normalizeNationalId(walkInNatId);
      let existingDocId = '';
      let existingData: any = null;

      if (variants.length > 0) {
        const [byP, byN] = await Promise.all([
          getDocs(query(collection(db, 'clients'), where('phone', 'in', variants))).catch(() => null),
          getDocs(query(collection(db, 'clients'), where('normalized_phone', 'in', variants))).catch(() => null),
        ]);
        const hit = byP?.docs.find((d) => !d.data()?.isDeleted) || byN?.docs.find((d) => !d.data()?.isDeleted);
        if (hit) {
          existingDocId = hit.id;
          existingData = hit.data();
        }
      }

      if (existingData && String(existingData.status || '').toLowerCase() !== 'lead') {
        toast.error(
          `"${existingData.name}" is already registered (${existingData.status}). Open their existing profile instead.`
        );
        setWalkInModalOpen(false);
        onSelectClientProfile(existingDocId);
        return;
      }

      const nowIso = new Date().toISOString();
      const normPhone = normalizeEgyptPhone(trimmedPhone);
      const leadRef = existingDocId ? doc(db, 'clients', existingDocId) : doc(collection(db, 'clients'));
      const walkInCode = existingData?.leadId || `WLK-${Date.now().toString().slice(-6)}`;
      const branch = 'Garden 8';

      await setDoc(
        leadRef,
        {
          id: leadRef.id,
          leadId: walkInCode,
          name: trimmedName,
          phone: trimmedPhone,
          normalized_phone: normPhone,
          ...(cleanNat ? { nationalId: cleanNat } : {}),
          status: 'Lead',
          stage: walkInMode === 'trial' ? 'Trial' : 'New',
          source: 'Walk-In',
          advertisingSource: 'Walk-In Guest',
          typeOfClient: walkInMode === 'trial' ? 'Walk-In Trial' : 'Walk-In Tour',
          interest: 'Interested',
          branch,
          notes: walkInNotes.trim() || `Walk-In ${walkInMode === 'trial' ? 'Trial' : 'Tour'} logged by ${currentUser?.name || 'Reception'}`,
          frontDeskNote: walkInNotes.trim() || `Walk-In logged at Front Desk (${walkInCode})`,
          createdAt: existingData?.createdAt || nowIso,
          updatedAt: nowIso,
        },
        { merge: true }
      );

      if (walkInMode === 'trial') {
        const sessionDate = new Date(nowIso).toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' });
        await addDoc(collection(db, 'attendance'), {
          clientId: leadRef.id,
          clientName: trimmedName,
          branch,
          date: nowIso,
          sessionDate,
          recordedBy: currentUser?.name || 'Reception',
          packageName: 'Walk-In Trial',
          isGuestPass: true,
        });
      }

      toast.success(
        walkInMode === 'trial'
          ? `Walk-In Trial logged & checked in for ${trimmedName} (${walkInCode})!`
          : `Walk-In Inquiry saved for ${trimmedName} (${walkInCode})!`
      );
      setWalkInName('');
      setWalkInPhone('');
      setWalkInNatId('');
      setWalkInNotes('');
      setWalkInModalOpen(false);
      setHubTab('walkins');
    } catch (err: any) {
      toast.error(err?.message || 'Could not register walk-in guest.');
    } finally {
      setIsSavingWalkIn(false);
    }
  };

  const handleSubmitMemberReferral = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedRefHost) {
      toast.error('Please pick the Referring Member first.');
      return;
    }
    if (!refFriendName.trim() || !refFriendPhone.trim()) {
      toast.error('Please enter Friend Name and Phone Number.');
      return;
    }
    setIsSavingReferral(true);
    try {
      const { referralEntry } = await createMemberReferralWithProfile({
        hostClient: selectedRefHost,
        referralName: refFriendName.trim(),
        referralPhone: refFriendPhone.trim(),
        referralNotes: refFriendNotes.trim(),
        createdBy: currentUser?.name || 'Staff',
      });
      const existingRefs = Array.isArray((selectedRefHost as any).referrals)
        ? (selectedRefHost as any).referrals
        : [];
      await updateClient(selectedRefHost.id, {
        referrals: [referralEntry, ...existingRefs],
      } as any);
      toast.success(`Referral "${referralEntry.name}" saved & Lead created under ${selectedRefHost.name}!`);
      setRefFriendName('');
      setRefFriendPhone('');
      setRefFriendNotes('');
      setReferralModalOpen(false);
      setHubTab('referrals');
    } catch (err: any) {
      toast.error(err?.message || 'Could not save referral.');
    } finally {
      setIsSavingReferral(false);
    }
  };

  return (
    <div className="space-y-6 pb-8">
      {/* Header */}
      <div className="flex flex-col gap-2">
        <p className="inzan-eyebrow text-muted-foreground">
          [ INZAN ATHLETICS · HOSPITALITY &amp; ACQUISITION ]
        </p>
        <h1 className="inzan-display text-xl sm:text-2xl">
          GUESTS, REFERRALS &amp; INVITES
        </h1>
        <p className="text-xs sm:text-sm text-muted-foreground">
          1-tap front desk hub to issue or redeem Guest Passes, check in Walk-In Guests, and log Member Referrals.
        </p>
      </div>

      {/* Big 3 Calculator Action Buttons */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <button
          type="button"
          onClick={() => {
            setCreatedPassResult(null);
            setInviteModalOpen(true);
          }}
          className="min-h-[76px] p-4 rounded-2xl border-2 border-foreground bg-foreground text-background hover:opacity-90 active:scale-[0.99] transition-all text-left flex items-center justify-between gap-3 cursor-pointer shadow-xs"
        >
          <div className="min-w-0">
            <p className="font-bold text-sm sm:text-base leading-tight">+ Guest Invite / Pass</p>
            <p className="text-xs opacity-75 mt-1 truncate">Issue pass code or check in invited guest</p>
          </div>
          <div className="h-11 w-11 rounded-xl bg-background/15 flex items-center justify-center shrink-0">
            <Ticket className="h-5 w-5" />
          </div>
        </button>

        <button
          type="button"
          onClick={() => setWalkInModalOpen(true)}
          className="min-h-[76px] p-4 rounded-2xl border border-border bg-card hover:bg-muted/70 hover:border-foreground/50 active:scale-[0.99] transition-all text-left flex items-center justify-between gap-3 cursor-pointer shadow-xs"
        >
          <div className="min-w-0">
            <p className="font-bold text-sm sm:text-base text-foreground leading-tight">+ Walk-In Guest</p>
            <p className="text-xs text-muted-foreground mt-1 truncate">Register day pass, trial, or club tour</p>
          </div>
          <div className="h-11 w-11 rounded-xl bg-muted text-foreground flex items-center justify-center shrink-0">
            <UserPlus className="h-5 w-5" />
          </div>
        </button>

        <button
          type="button"
          onClick={() => setReferralModalOpen(true)}
          className="min-h-[76px] p-4 rounded-2xl border border-border bg-card hover:bg-muted/70 hover:border-foreground/50 active:scale-[0.99] transition-all text-left flex items-center justify-between gap-3 cursor-pointer shadow-xs"
        >
          <div className="min-w-0">
            <p className="font-bold text-sm sm:text-base text-foreground leading-tight">+ Log Member Referral</p>
            <p className="text-xs text-muted-foreground mt-1 truncate">Link friend lead to referring member</p>
          </div>
          <div className="h-11 w-11 rounded-xl bg-muted text-foreground flex items-center justify-center shrink-0">
            <GitBranch className="h-5 w-5" />
          </div>
        </button>
      </div>

      {/* 4 Monochrome KPI Summary Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Card className="border-border bg-card">
          <CardContent className="p-4 flex items-center justify-between gap-3">
            <div>
              <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                [ PENDING PASSES ]
              </p>
              <p className="text-2xl font-extrabold text-foreground mt-1">{pendingInvitesCount}</p>
            </div>
            <div className="h-10 w-10 rounded-xl bg-muted text-foreground flex items-center justify-center shrink-0">
              <Ticket className="h-5 w-5" />
            </div>
          </CardContent>
        </Card>

        <Card className="border-border bg-card">
          <CardContent className="p-4 flex items-center justify-between gap-3">
            <div>
              <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                [ CHECKED-IN GUESTS ]
              </p>
              <p className="text-2xl font-extrabold text-foreground mt-1">{attendedInvitesCount}</p>
            </div>
            <div className="h-10 w-10 rounded-xl bg-muted text-foreground flex items-center justify-center shrink-0">
              <UserCheck className="h-5 w-5" />
            </div>
          </CardContent>
        </Card>

        <Card className="border-border bg-card">
          <CardContent className="p-4 flex items-center justify-between gap-3">
            <div>
              <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                [ MEMBER REFERRALS ]
              </p>
              <p className="text-2xl font-extrabold text-foreground mt-1">
                {referralRelationships.length}{' '}
                <span className="text-xs font-semibold text-muted-foreground">
                  [ {convertedReferralsCount} joined ]
                </span>
              </p>
            </div>
            <div className="h-10 w-10 rounded-xl bg-muted text-foreground flex items-center justify-center shrink-0">
              <Sparkles className="h-5 w-5" />
            </div>
          </CardContent>
        </Card>

        <Card className="border-border bg-card">
          <CardContent className="p-4 flex items-center justify-between gap-3">
            <div>
              <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                [ WALK-IN LEADS ]
              </p>
              <p className="text-2xl font-extrabold text-foreground mt-1">{walkInGuestLeads.length}</p>
            </div>
            <div className="h-10 w-10 rounded-xl bg-muted text-foreground flex items-center justify-center shrink-0">
              <Users className="h-5 w-5" />
            </div>
          </CardContent>
        </Card>
      </div>

      {/* 3 Big Mode Switcher Buttons */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 p-1.5 rounded-2xl border bg-muted/40">
        {(
          [
            { id: 'invites', label: `Guest Invites & Passes [ ${invites.length} ]`, icon: Ticket },
            { id: 'referrals', label: `Member Referrals [ ${referralRelationships.length} ]`, icon: GitBranch },
            { id: 'walkins', label: `Walk-In Guests [ ${walkInGuestLeads.length} ]`, icon: Users },
          ] as const
        ).map((t) => {
          const Icon = t.icon;
          const active = hubTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setHubTab(t.id)}
              className={`min-h-[48px] px-4 py-2.5 rounded-xl text-xs sm:text-sm font-bold flex items-center justify-center gap-2 transition-all cursor-pointer ${
                active
                  ? 'bg-primary text-primary-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground hover:bg-muted/70'
              }`}
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span className="truncate">{t.label}</span>
            </button>
          );
        })}
      </div>

      {/* Tab 1: Guest Invites & Passes */}
      {hubTab === 'invites' && (
        <Card className="border-border bg-card">
          <CardContent className="p-4 sm:p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="relative flex-1 max-w-md">
                <Search className="h-4 w-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
                <Input
                  value={invitesSearch}
                  onChange={(e) => setInvitesSearch(e.target.value)}
                  placeholder="Search pass code INV-..., guest name, phone, or host member..."
                  className="pl-9 h-10 bg-background text-sm"
                />
              </div>

              <div className="inline-flex items-center rounded-xl border bg-muted/40 p-1 self-start sm:self-auto">
                {(
                  [
                    { id: 'all', label: 'All' },
                    { id: 'Pending', label: 'Pending Check-In' },
                    { id: 'Attended', label: 'Checked In' },
                  ] as const
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setInvitesStatusFilter(f.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                      invitesStatusFilter === f.id
                        ? 'bg-primary text-primary-foreground shadow-xs'
                        : 'text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            {loadingInvites ? (
              <div className="py-12 text-center text-xs text-muted-foreground">
                Loading guest passes...
              </div>
            ) : filteredInvites.length === 0 ? (
              <div className="py-12 text-center text-xs text-muted-foreground">
                No guest passes matching your search.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {filteredInvites.slice(0, 80).map((inv) => (
                  <div
                    key={inv.id}
                    className="p-4 rounded-2xl border border-border bg-background/60 flex flex-col justify-between gap-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-bold text-sm text-foreground truncate">{inv.guestName}</span>
                          <Badge variant="outline" className="font-mono text-[10px] font-bold uppercase">
                            [ {inv.status === 'Attended' ? 'CHECKED IN' : inv.status.toUpperCase()} ]
                          </Badge>
                        </div>
                        <p className="text-xs text-muted-foreground mt-1">
                          Phone: <span className="font-mono text-foreground">{inv.guestPhone}</span>
                          {inv.guestNationalId ? ` · ID: ${inv.guestNationalId}` : ''}
                        </p>
                        <p className="text-xs text-muted-foreground mt-0.5">
                          Invited By:{' '}
                          <button
                            type="button"
                            onClick={() => inv.hostClientId && onSelectClientProfile(inv.hostClientId)}
                            className="font-bold text-foreground hover:underline cursor-pointer"
                          >
                            {inv.hostName}
                            {inv.hostMemberId ? ` #${inv.hostMemberId}` : ''}
                          </button>
                        </p>
                      </div>

                      <Badge variant="secondary" className="font-mono text-xs shrink-0">
                        {inv.inviteCode}
                      </Badge>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-border/60">
                      <span className="text-[11px] text-muted-foreground">
                        {inv.createdAt ? safeFormatDate(inv.createdAt, 'dd MMM yyyy · HH:mm', '') : '—'}
                      </span>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {inv.status === 'Pending' && (
                          <Button
                            type="button"
                            size="sm"
                            disabled={activatingId === inv.id}
                            onClick={() => handleConfirmPendingInvite(inv)}
                            className="h-9 px-3 rounded-xl font-bold text-xs gap-1"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            {activatingId === inv.id ? 'Checking In...' : 'Confirm & Check-In'}
                          </Button>
                        )}
                        {inv.guestPhone && inv.guestPhone !== '—' && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              openWhatsAppChat({
                                phone: inv.guestPhone,
                                text: `Welcome to INZAN Athletics, ${inv.guestName}! Your Guest Pass Code is ${inv.inviteCode} (Invited by ${inv.hostName}). Present this code at Reception.`,
                              })
                            }
                            className="h-9 px-2.5 rounded-xl text-xs font-bold gap-1"
                          >
                            <MessageCircle className="h-3.5 w-3.5" /> WhatsApp
                          </Button>
                        )}
                        {inv.guestClientId && (
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            onClick={() => onSelectClientProfile(inv.guestClientId)}
                            className="h-9 px-2.5 rounded-xl text-xs font-bold gap-1"
                          >
                            Profile <ExternalLink className="h-3 w-3" />
                          </Button>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* Tab 2: Club-Wide Member Referrals Directory */}
      {hubTab === 'referrals' && (
        <MemberReferralsDirectory
          clients={pool}
          onOpenProfile={onSelectClientProfile}
        />
      )}

      {/* Tab 3: Walk-In Guests & QR Leads */}
      {hubTab === 'walkins' && (
        <Card className="border-border bg-card">
          <CardContent className="p-4 sm:p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="relative flex-1 max-w-md">
                <Search className="h-4 w-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
                <Input
                  value={walkinsSearch}
                  onChange={(e) => setWalkinsSearch(e.target.value)}
                  placeholder="Search walk-in guest by name, phone, or lead ID..."
                  className="pl-9 h-10 bg-background text-sm"
                />
              </div>
              <Button
                type="button"
                onClick={() => setWalkInModalOpen(true)}
                className="h-10 rounded-xl font-bold gap-1.5"
              >
                <UserPlus className="h-4 w-4" /> + Register Walk-In Guest
              </Button>
            </div>

            {filteredWalkIns.length === 0 ? (
              <div className="py-12 text-center text-xs text-muted-foreground">
                No walk-in guests found matching your filter.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {filteredWalkIns.slice(0, 80).map((lead) => (
                  <div
                    key={lead.id}
                    className="p-4 rounded-2xl border border-border bg-background/60 flex flex-col justify-between gap-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-bold text-sm text-foreground truncate">{lead.name}</span>
                          <Badge variant="outline" className="text-[10px] font-bold uppercase">
                            [ {lead.stage || 'New'} ]
                          </Badge>
                        </div>
                        <p className="text-xs text-muted-foreground mt-1">
                          Phone: <span className="font-mono text-foreground">{lead.phone || '—'}</span>
                        </p>
                        <div className="text-[11px] text-muted-foreground mt-0.5 flex items-center flex-wrap gap-1.5">
                          <span>Source:</span>
                          <SourceWithReferrerLink
                            client={lead}
                            sourceOverride={(lead as any).advertisingSource || lead.source || 'Walk-In'}
                            compact
                          />
                        </div>
                      </div>
                      <Badge variant="secondary" className="font-mono text-[10px] shrink-0">
                        {(lead as any).leadId || 'LEAD'}
                      </Badge>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-border/60">
                      <span className="text-[11px] text-muted-foreground">
                        {lead.createdAt ? safeFormatDate(lead.createdAt, 'dd MMM yyyy', '') : '—'}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <BlacklistQuickButton client={lead} compact />
                        {lead.phone && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => openWhatsAppChat({ phone: lead.phone })}
                            className="h-9 px-2.5 rounded-xl text-xs font-bold gap-1"
                          >
                            <MessageCircle className="h-3.5 w-3.5" /> WhatsApp
                          </Button>
                        )}
                        <Button
                          type="button"
                          size="sm"
                          onClick={() => onSelectClientProfile(lead.id)}
                          className="h-9 px-3 rounded-xl text-xs font-bold gap-1"
                        >
                          Open Lead / Convert <ExternalLink className="h-3 w-3" />
                        </Button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* Modal 1: Issue / Check-In Guest Pass */}
      <Dialog open={inviteModalOpen} onOpenChange={setInviteModalOpen}>
        <DialogContent className="w-[95vw] sm:max-w-lg max-h-[90vh] overflow-y-auto rounded-2xl p-6">
          <DialogHeader>
            <DialogTitle className="inzan-display text-base">GUEST INVITE / PASS</DialogTitle>
            <DialogDescription className="text-xs">
              Pick an active Host Member and enter the Guest details to admit them or generate a pass code.
            </DialogDescription>
          </DialogHeader>

          {createdPassResult ? (
            <div className="space-y-4 py-2">
              <div className="p-4 rounded-xl border border-border bg-muted/40 text-center space-y-2">
                <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                  [ GUEST PASS ISSUED · {createdPassResult.status.toUpperCase()} ]
                </p>
                <p className="text-2xl font-mono font-black tracking-widest text-foreground">
                  {createdPassResult.inviteCode}
                </p>
                <p className="text-xs text-muted-foreground">
                  Guest: <strong>{createdPassResult.guestName}</strong> · Host: <strong>{createdPassResult.hostName}</strong>
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <Button
                  type="button"
                  variant="outline"
                  className="h-11 rounded-xl font-bold gap-1.5"
                  onClick={() => {
                    navigator.clipboard.writeText(createdPassResult.inviteCode);
                    toast.success(`Copied ${createdPassResult.inviteCode}`);
                  }}
                >
                  <Copy className="h-4 w-4" /> Copy Code
                </Button>
                <Button
                  type="button"
                  className="h-11 rounded-xl font-bold gap-1.5"
                  onClick={() =>
                    openWhatsAppChat({
                      phone: createdPassResult.guestPhone,
                      text: `Welcome to INZAN Athletics, ${createdPassResult.guestName}! Your Guest Pass Code is ${createdPassResult.inviteCode} (Host: ${createdPassResult.hostName}). Present this code at Reception.`,
                    })
                  }
                >
                  <MessageCircle className="h-4 w-4" /> Send WhatsApp Pass
                </Button>
              </div>
              <DialogFooter>
                <Button type="button" variant="ghost" onClick={() => setCreatedPassResult(null)}>
                  Issue Another Pass
                </Button>
                <Button type="button" onClick={() => setInviteModalOpen(false)}>
                  Done
                </Button>
              </DialogFooter>
            </div>
          ) : (
            <form onSubmit={handleSubmitGuestInvite} className="space-y-4">
              <div className="space-y-2">
                <Label>1. Host Member</Label>
                {selectedHost ? (
                  <div className="p-3 rounded-xl border border-border bg-muted/40 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-bold text-sm text-foreground truncate">{selectedHost.name}</p>
                      <p className="text-xs text-muted-foreground font-mono">
                        #{selectedHost.memberId || selectedHost.id} · [ {getMemberInvitesRemaining(selectedHost)} PASSES LEFT ]
                      </p>
                    </div>
                    <Button type="button" size="sm" variant="outline" onClick={() => setSelectedHost(null)}>
                      Change
                    </Button>
                  </div>
                ) : (
                  <div className="space-y-2">
                    <Input
                      value={hostSearch}
                      onChange={(e) => setHostSearch(e.target.value)}
                      placeholder="Search active host member by name, ID, or phone..."
                      className="h-10"
                    />
                    <div className="max-h-36 overflow-y-auto border rounded-xl divide-y divide-border">
                      {hostSearchResults.map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => setSelectedHost(m)}
                          className="w-full px-3 py-2 text-left text-xs hover:bg-muted/60 flex items-center justify-between gap-2 cursor-pointer"
                        >
                          <span className="font-bold truncate">{m.name}</span>
                          <span className="font-mono text-muted-foreground shrink-0">
                            #{m.memberId || m.id.slice(0, 6)} · {getMemberInvitesRemaining(m)} left
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label htmlFor="hubGuestName">Guest Full Name *</Label>
                  <Input
                    id="hubGuestName"
                    value={inviteGuestName}
                    onChange={(e) => setInviteGuestName(e.target.value)}
                    placeholder="e.g. Omar Hassan"
                    className="h-10"
                    required
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="hubGuestPhone">Guest Phone *</Label>
                  <Input
                    id="hubGuestPhone"
                    value={inviteGuestPhone}
                    onChange={(e) => setInviteGuestPhone(e.target.value)}
                    placeholder="e.g. 01012345678"
                    className="h-10"
                    required
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="hubGuestNat">National ID / Passport [ Optional ]</Label>
                <Input
                  id="hubGuestNat"
                  value={inviteGuestNatId}
                  onChange={(e) => setInviteGuestNatId(e.target.value)}
                  placeholder="Optional National ID"
                  className="h-10"
                />
              </div>

              <div className="space-y-1.5">
                <Label>Admission Mode</Label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setInviteStatus('Attended')}
                    className={`h-11 rounded-xl border text-xs font-bold cursor-pointer ${
                      inviteStatus === 'Attended'
                        ? 'bg-primary text-primary-foreground border-primary'
                        : 'bg-background text-muted-foreground border-border'
                    }`}
                  >
                    Check-In Guest Now
                  </button>
                  <button
                    type="button"
                    onClick={() => setInviteStatus('Pending')}
                    className={`h-11 rounded-xl border text-xs font-bold cursor-pointer ${
                      inviteStatus === 'Pending'
                        ? 'bg-primary text-primary-foreground border-primary'
                        : 'bg-background text-muted-foreground border-border'
                    }`}
                  >
                    Issue Pending Pass
                  </button>
                </div>
              </div>

              <DialogFooter className="gap-2 pt-2">
                <Button type="button" variant="outline" onClick={() => setInviteModalOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={isSavingInvite} className="font-bold">
                  {isSavingInvite ? 'Saving...' : 'Save Guest Invite'}
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>

      {/* Modal 2: Walk-In Guest */}
      <Dialog open={walkInModalOpen} onOpenChange={setWalkInModalOpen}>
        <DialogContent className="w-[95vw] sm:max-w-lg max-h-[90vh] overflow-y-auto rounded-2xl p-6">
          <DialogHeader>
            <DialogTitle className="inzan-display text-base">REGISTER WALK-IN GUEST</DialogTitle>
            <DialogDescription className="text-xs">
              Create a deduplicated Walk-In Lead profile and optionally log their immediate trial check-in.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSubmitWalkIn} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="walkInName">Visitor Full Name *</Label>
                <Input
                  id="walkInName"
                  value={walkInName}
                  onChange={(e) => setWalkInName(e.target.value)}
                  placeholder="Visitor Full Name"
                  className="h-10"
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="walkInPhone">Mobile Number *</Label>
                <Input
                  id="walkInPhone"
                  value={walkInPhone}
                  onChange={(e) => setWalkInPhone(e.target.value)}
                  placeholder="01012345678"
                  className="h-10"
                  required
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="walkInNat">National ID [ Optional ]</Label>
              <Input
                id="walkInNat"
                value={walkInNatId}
                onChange={(e) => setWalkInNatId(e.target.value)}
                placeholder="Optional National ID"
                className="h-10"
              />
            </div>
            <div className="space-y-1.5">
              <Label>Visit Type</Label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setWalkInMode('trial')}
                  className={`h-11 rounded-xl border text-xs font-bold cursor-pointer ${
                    walkInMode === 'trial'
                      ? 'bg-primary text-primary-foreground border-primary'
                      : 'bg-background text-muted-foreground border-border'
                  }`}
                >
                  Walk-In Trial Visit
                </button>
                <button
                  type="button"
                  onClick={() => setWalkInMode('tour')}
                  className={`h-11 rounded-xl border text-xs font-bold cursor-pointer ${
                    walkInMode === 'tour'
                      ? 'bg-primary text-primary-foreground border-primary'
                      : 'bg-background text-muted-foreground border-border'
                  }`}
                >
                  Club Tour / Inquiry
                </button>
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="walkInNotes">Notes [ Optional ]</Label>
              <Input
                id="walkInNotes"
                value={walkInNotes}
                onChange={(e) => setWalkInNotes(e.target.value)}
                placeholder="Interest, preferred classes, or sales note"
                className="h-10"
              />
            </div>
            <DialogFooter className="gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setWalkInModalOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={isSavingWalkIn} className="font-bold">
                {isSavingWalkIn ? 'Saving...' : 'Save Walk-In Guest'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Modal 3: Log Member Referral */}
      <Dialog open={referralModalOpen} onOpenChange={setReferralModalOpen}>
        <DialogContent className="w-[95vw] sm:max-w-lg max-h-[90vh] overflow-y-auto rounded-2xl p-6">
          <DialogHeader>
            <DialogTitle className="inzan-display text-base">LOG MEMBER REFERRAL</DialogTitle>
            <DialogDescription className="text-xs">
              Link a referred friend directly to an active member without consuming any package guest passes.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSubmitMemberReferral} className="space-y-4">
            <div className="space-y-2">
              <Label>1. Referring Member</Label>
              {selectedRefHost ? (
                <div className="p-3 rounded-xl border border-border bg-muted/40 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-bold text-sm text-foreground truncate">{selectedRefHost.name}</p>
                    <p className="text-xs text-muted-foreground font-mono">
                      #{selectedRefHost.memberId || selectedRefHost.id}
                    </p>
                  </div>
                  <Button type="button" size="sm" variant="outline" onClick={() => setSelectedRefHost(null)}>
                    Change
                  </Button>
                </div>
              ) : (
                <div className="space-y-2">
                  <Input
                    value={refHostSearch}
                    onChange={(e) => setRefHostSearch(e.target.value)}
                    placeholder="Search referring member by name, ID, or phone..."
                    className="h-10"
                  />
                  <div className="max-h-36 overflow-y-auto border rounded-xl divide-y divide-border">
                    {refHostSearchResults.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setSelectedRefHost(m)}
                        className="w-full px-3 py-2 text-left text-xs hover:bg-muted/60 flex items-center justify-between gap-2 cursor-pointer"
                      >
                        <span className="font-bold truncate">{m.name}</span>
                        <span className="font-mono text-muted-foreground shrink-0">
                          #{m.memberId || m.id.slice(0, 6)}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="refFriendName">Friend Full Name *</Label>
                <Input
                  id="refFriendName"
                  value={refFriendName}
                  onChange={(e) => setRefFriendName(e.target.value)}
                  placeholder="Friend Name"
                  className="h-10"
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="refFriendPhone">Friend Phone *</Label>
                <Input
                  id="refFriendPhone"
                  value={refFriendPhone}
                  onChange={(e) => setRefFriendPhone(e.target.value)}
                  placeholder="01012345678"
                  className="h-10"
                  required
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="refFriendNotes">Notes [ Optional ]</Label>
              <Input
                id="refFriendNotes"
                value={refFriendNotes}
                onChange={(e) => setRefFriendNotes(e.target.value)}
                placeholder="Package interest or follow-up note"
                className="h-10"
              />
            </div>
            <DialogFooter className="gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setReferralModalOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={isSavingReferral} className="font-bold">
                {isSavingReferral ? 'Saving...' : 'Save Referral Lead'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default InzanGuestsReferralsHub;
