import React, { useEffect, useMemo, useState } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import {
  CheckCircle2,
  Copy,
  KeyRound,
  Lock,
  Mail,
  Search,
  ShieldCheck,
  Smartphone,
  UserCheck,
  AlertCircle,
} from 'lucide-react';
import { sendPasswordResetEmail } from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { auth, db } from '../firebase';
import { useAppContext } from '../context';
import { Client } from '../types';
import { addAuditLog } from '../services/auditService';
import { toast } from 'sonner';

interface PendingLockerRow {
  id: string;
  clientId?: string;
  clientName?: string;
  lockerNumber?: string | number;
  status?: string;
  requestedAt?: string;
}

const TESTERS_DOC_REF = () => doc(db, 'settings', 'androidClosedTestTesters');

export default function SemaryL1SupportConsole() {
  const { allClients, clients, currentUser, updateClient } = useAppContext();
  const clientPool = allClients.length > 0 ? allClients : clients;

  // Section A — Member Diagnostics & Safe L1 Fixes
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedClientId, setSelectedClientId] = useState<string>('');
  const [emailEdit, setEmailEdit] = useState('');
  const [sendingReset, setSendingReset] = useState(false);
  const [savingEmail, setSavingEmail] = useState(false);

  // Section B — Pending Account & Locker Approvals
  const [pendingLockers, setPendingLockers] = useState<PendingLockerRow[]>([]);
  const [loadingApprovals, setLoadingApprovals] = useState(false);

  // Section C — Google Play 20-Tester Gmail Tracker (Khaled)
  const [testerEmails, setTesterEmails] = useState<string[]>([]);
  const [testerPasteInput, setTesterPasteInput] = useState('');
  const [savingTesters, setSavingTesters] = useState(false);

  const matchingClients = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return clientPool.slice(0, 8);
    return clientPool
      .filter((c) => {
        const name = String(c.name || '').toLowerCase();
        const mid = String(c.memberId || '').toLowerCase();
        const phone = String(c.phone || '').toLowerCase();
        const email = String(c.email || '').toLowerCase();
        return (
          name.includes(q) ||
          mid.includes(q) ||
          phone.includes(q) ||
          email.includes(q) ||
          c.id.toLowerCase().includes(q)
        );
      })
      .slice(0, 8);
  }, [clientPool, searchTerm]);

  const selectedClient: Client | null = useMemo(
    () => clientPool.find((c) => c.id === selectedClientId) || matchingClients[0] || null,
    [clientPool, selectedClientId, matchingClients]
  );

  useEffect(() => {
    if (selectedClient) {
      setEmailEdit(selectedClient.email || '');
    }
  }, [selectedClient?.id, selectedClient?.email]);

  const loadPendingLockers = async () => {
    setLoadingApprovals(true);
    try {
      const snap = await getDocs(
        query(collection(db, 'lockerAssignments'), where('status', '==', 'pending'))
      );
      setPendingLockers(
        snap.docs.map((d) => ({ id: d.id, ...(d.data() as Record<string, any>) }))
      );
    } catch {
      setPendingLockers([]);
    } finally {
      setLoadingApprovals(false);
    }
  };

  const loadAndroidTesters = async () => {
    try {
      const snap = await getDoc(TESTERS_DOC_REF());
      if (snap.exists()) {
        const list = snap.data()?.emails;
        if (Array.isArray(list)) {
          setTesterEmails(list.map((e) => String(e).trim()).filter(Boolean));
        }
      }
    } catch {
      // ignore read permission / offline issues cleanly
    }
  };

  useEffect(() => {
    loadPendingLockers();
    loadAndroidTesters();
  }, []);

  const pendingAccounts = useMemo(
    () =>
      clientPool.filter(
        (c) =>
          String(c.status || '').toLowerCase() === 'pending' ||
          (c as any).pendingApproval === true
      ),
    [clientPool]
  );

  const handleSendPasswordReset = async (member: Client) => {
    const targetEmail = (emailEdit || member.email || '').trim();
    if (!targetEmail || !targetEmail.includes('@')) {
      toast.error('Please enter or verify a valid member email first.');
      return;
    }
    setSendingReset(true);
    try {
      await sendPasswordResetEmail(auth, targetEmail);
      await addAuditLog(
        'UPDATE',
        'CLIENT',
        member.id,
        `L1 Support sent password reset email to ${targetEmail}`,
        currentUser?.name
      );
      toast.success(`Password reset link sent to ${targetEmail}`);
    } catch (err: any) {
      toast.error(err?.message || 'Unable to send password reset email.');
    } finally {
      setSendingReset(false);
    }
  };

  const handleSaveEmailFix = async (member: Client) => {
    const cleanEmail = emailEdit.trim();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      toast.error('Enter a valid email address before saving.');
      return;
    }
    setSavingEmail(true);
    try {
      await updateClient(member.id, { email: cleanEmail });
      await addAuditLog(
        'UPDATE',
        'CLIENT',
        member.id,
        `L1 Support updated portal contact email to ${cleanEmail}`,
        currentUser?.name
      );
      toast.success(`Updated portal email for ${member.name}`);
    } catch (err: any) {
      toast.error(err?.message || 'Could not update member email.');
    } finally {
      setSavingEmail(false);
    }
  };

  const handleCopyEscalationTicket = (member: Client) => {
    const activePkgs = (member.packages || []).filter(
      (p) => String(p.status || '').toLowerCase() === 'active'
    );
    const primaryPkg = activePkgs[0];
    const summary = [
      '=== INZAN L2 SUPPORT ESCALATION ===',
      `Member Name: ${member.name || 'N/A'}`,
      `Member ID: #${member.memberId || 'N/A'} (Doc: ${member.id})`,
      `Portal UID: ${member.portalUserId || 'NOT LINKED'}`,
      `Email: ${member.email || 'None'} | Phone: ${member.phone || 'None'}`,
      `Status: ${member.status || 'Unknown'}`,
      `Active Plan: ${primaryPkg ? `${primaryPkg.packageName} (Expires ${primaryPkg.endDate || 'N/A'})` : 'None Active'}`,
      `Escalated By: ${currentUser?.name || currentUser?.email || 'On-Site Support'}`,
      `Reported Issue: [Describe screen / error seen on member phone]`,
    ].join('\n');

    navigator.clipboard?.writeText(summary).catch(() => {});
    toast.success('Copied structured L2 escalation ticket for Michael');
  };

  const handleApprovePendingAccount = async (member: Client) => {
    try {
      await updateDoc(doc(db, 'clients', member.id), {
        status: 'Active',
        pendingApproval: false,
        updatedAt: new Date().toISOString(),
      });
      await addAuditLog(
        'UPDATE',
        'CLIENT',
        member.id,
        `L1 Support approved pending member account (${member.name})`,
        currentUser?.name
      );
      toast.success(`Approved ${member.name} to Active status`);
    } catch (err: any) {
      toast.error(err?.message || 'Failed to approve member account.');
    }
  };

  const handleApproveLocker = async (locker: PendingLockerRow) => {
    try {
      await updateDoc(doc(db, 'lockerAssignments', locker.id), {
        status: 'active',
        approvedAt: new Date().toISOString(),
        approvedBy: currentUser?.name || currentUser?.email || 'L1 Support',
      });
      await addAuditLog(
        'UPDATE',
        'SYSTEM',
        locker.id,
        `L1 Support approved locker #${locker.lockerNumber || locker.id} for ${locker.clientName || locker.clientId || 'member'}`,
        currentUser?.name
      );
      toast.success(`Locker #${locker.lockerNumber || locker.id} approved`);
      await loadPendingLockers();
    } catch (err: any) {
      toast.error(err?.message || 'Failed to approve locker assignment.');
    }
  };

  const handleAddTesters = async () => {
    const rawTokens = testerPasteInput
      .split(/[\s,;]+/)
      .map((s) => s.trim().toLowerCase())
      .filter((s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s));

    if (rawTokens.length === 0) {
      toast.error('Paste one or more valid Gmail/email addresses first.');
      return;
    }

    const merged = Array.from(new Set([...testerEmails, ...rawTokens]));
    setSavingTesters(true);
    try {
      await setDoc(
        TESTERS_DOC_REF(),
        {
          emails: merged,
          updatedAt: new Date().toISOString(),
          updatedBy: currentUser?.name || currentUser?.email || 'Support',
        },
        { merge: true }
      );
      setTesterEmails(merged);
      setTesterPasteInput('');
      toast.success(`Saved ${merged.length} tester email(s) (${Math.min(merged.length, 20)}/20 target)`);
    } catch (err: any) {
      toast.error(err?.message || 'Could not save tester list.');
    } finally {
      setSavingTesters(false);
    }
  };

  const handleCopyPlayConsoleList = () => {
    if (testerEmails.length === 0) {
      toast.info('No tester emails added yet.');
      return;
    }
    navigator.clipboard?.writeText(testerEmails.join(', ')).catch(() => {});
    toast.success(`Copied ${testerEmails.length} email(s) for Google Play Console`);
  };

  const testerPct = Math.min(100, Math.round((testerEmails.length / 20) * 100));

  return (
    <div className="space-y-6">
      {/* Safety Guardrail Banner */}
      <div className="p-3.5 rounded-xl border border-emerald-500/35 bg-emerald-500/10 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
        <div className="flex items-start gap-2.5">
          <ShieldCheck className="h-4 w-4 text-emerald-500 shrink-0 mt-0.5" />
          <div>
            <p className="font-extrabold text-foreground">
              Semary Level-1 Guarded Support Console (Zero-Risk Mode)
            </p>
            <p className="text-muted-foreground">
              Safe on-site actions only: password resets, email link fixes, entitlement checks, and pending approvals. Billing overrides, member deletion, and schema controls are locked out.
            </p>
          </div>
        </div>
        <Badge variant="outline" className="border-emerald-500/40 text-emerald-600 dark:text-emerald-300 shrink-0">
          L1 Safe Scope
        </Badge>
      </div>

      {/* SECTION A: Instant Member Diagnostics & Safe Fixes */}
      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-bold flex items-center gap-2">
            <Search className="h-4 w-4 text-primary" /> A. Instant Member Lookup &amp; Safe Account Fixes
          </CardTitle>
          <CardDescription className="text-[11px]">
            Search by Member ID, name, phone, or email to verify portal sign-in status and dispatch password resets.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid lg:grid-cols-12 gap-4">
            <div className="lg:col-span-5 space-y-2">
              <Label className="text-xs">Find Member</Label>
              <Input
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Type #ID, name, phone, or email..."
                className="h-9 text-xs"
              />
              <div className="space-y-1.5 max-h-64 overflow-y-auto pr-1">
                {matchingClients.map((c) => {
                  const active = selectedClient?.id === c.id;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => setSelectedClientId(c.id)}
                      className={`w-full text-left p-2.5 rounded-xl border text-xs transition-colors flex items-center justify-between gap-2 ${
                        active ? 'border-primary bg-primary/10' : 'bg-background hover:bg-muted/50'
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="font-bold truncate">
                          {c.name || 'Member'} {c.memberId ? `(#${c.memberId})` : ''}
                        </p>
                        <p className="text-[11px] text-muted-foreground truncate">
                          {c.phone || 'No phone'} • {c.email || 'No email'}
                        </p>
                      </div>
                      <Badge variant="outline" className="text-[10px] shrink-0">
                        {c.status || 'Active'}
                      </Badge>
                    </button>
                  );
                })}
                {matchingClients.length === 0 && (
                  <div className="p-4 text-center text-xs text-muted-foreground border rounded-xl">
                    No members match "{searchTerm}".
                  </div>
                )}
              </div>
            </div>

            <div className="lg:col-span-7">
              {selectedClient ? (
                <div className="rounded-2xl border p-4 space-y-4 bg-muted/15">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <h3 className="text-base font-black">
                        {selectedClient.name}{' '}
                        {selectedClient.memberId && (
                          <span className="text-primary">#{selectedClient.memberId}</span>
                        )}
                      </h3>
                      <p className="text-xs text-muted-foreground">
                        Phone: {selectedClient.phone || '—'} · Branch: {selectedClient.branch || 'Inzan'}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <Badge variant={selectedClient.portalUserId ? 'default' : 'outline'}>
                        {selectedClient.portalUserId ? 'Portal Linked' : 'Not Linked Yet'}
                      </Badge>
                      <Badge variant="outline">{selectedClient.status || 'Active'}</Badge>
                    </div>
                  </div>

                  {/* Read-only Wallet & Active Packages */}
                  <div className="grid sm:grid-cols-2 gap-2.5 text-xs">
                    <div className="p-2.5 rounded-xl border bg-background">
                      <div className="text-[10px] uppercase text-muted-foreground font-bold">
                        Wallet &amp; Points (Read-Only)
                      </div>
                      <div className="font-bold mt-1">
                        {Number(selectedClient.points || 0).toLocaleString()} PTS ·{' '}
                        {Number(selectedClient.walletBalance || 0).toLocaleString()} EGP Cash
                      </div>
                    </div>
                    <div className="p-2.5 rounded-xl border bg-background">
                      <div className="text-[10px] uppercase text-muted-foreground font-bold">
                        Active Entitlements
                      </div>
                      <div className="font-semibold mt-1 truncate">
                        {(selectedClient.packages || []).filter(
                          (p) => String(p.status || '').toLowerCase() === 'active'
                        ).length > 0
                          ? (selectedClient.packages || [])
                              .filter((p) => String(p.status || '').toLowerCase() === 'active')
                              .map(
                                (p) =>
                                  `${p.packageName}${
                                    p.sessionsRemaining !== undefined ? ` (${p.sessionsRemaining} left)` : ''
                                  }`
                              )
                              .join(', ')
                          : 'No active package on profile'}
                      </div>
                    </div>
                  </div>

                  {/* Portal Email Verification / Fix */}
                  <div className="space-y-1.5">
                    <Label className="text-xs flex items-center gap-1.5">
                      <Mail className="h-3.5 w-3.5 text-primary" /> Verify / Fix Member Login Email
                    </Label>
                    <div className="flex gap-2">
                      <Input
                        value={emailEdit}
                        onChange={(e) => setEmailEdit(e.target.value)}
                        placeholder="member@example.com"
                        className="h-9 text-xs"
                      />
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={savingEmail || emailEdit.trim() === (selectedClient.email || '').trim()}
                        onClick={() => handleSaveEmailFix(selectedClient)}
                        className="h-9 text-xs font-bold shrink-0"
                      >
                        {savingEmail ? 'Saving...' : 'Save Email'}
                      </Button>
                    </div>
                  </div>

                  {/* Safe L1 Actions */}
                  <div className="flex flex-wrap gap-2 pt-1">
                    <Button
                      type="button"
                      size="sm"
                      disabled={sendingReset}
                      onClick={() => handleSendPasswordReset(selectedClient)}
                      className="h-9 text-xs font-bold gap-1.5"
                    >
                      <KeyRound className="h-3.5 w-3.5" />
                      {sendingReset ? 'Sending...' : 'Send Password Reset Email'}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => handleCopyEscalationTicket(selectedClient)}
                      className="h-9 text-xs font-bold gap-1.5"
                    >
                      <Copy className="h-3.5 w-3.5" /> Copy L2 Ticket for Michael
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="p-8 text-center text-xs text-muted-foreground border rounded-2xl">
                  Select a member to inspect entitlements and perform safe L1 troubleshooting.
                </div>
              )}
            </div>
          </div>
        </CardContent>
      </Card>

      {/* SECTION B: Pending Locker & Signup Approvals */}
      <div className="grid lg:grid-cols-2 gap-6">
        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-bold flex items-center gap-2">
              <UserCheck className="h-4 w-4 text-emerald-500" /> B. Pending Signups &amp; Locker Approvals
            </CardTitle>
            <CardDescription className="text-[11px]">
              One-click approve new signups or pending locker requests (approve-only, zero destructive actions).
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <div className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                Pending Member Accounts ({pendingAccounts.length})
              </div>
              {pendingAccounts.length === 0 ? (
                <div className="p-3 rounded-xl border bg-muted/20 text-xs text-muted-foreground flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 text-emerald-500 shrink-0" />
                  No pending member accounts awaiting approval.
                </div>
              ) : (
                pendingAccounts.slice(0, 6).map((m) => (
                  <div
                    key={m.id}
                    className="p-2.5 rounded-xl border flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-bold truncate">{m.name}</p>
                      <p className="text-[11px] text-muted-foreground truncate">
                        {m.phone || m.email || 'Pending member'}
                      </p>
                    </div>
                    <Button
                      size="sm"
                      onClick={() => handleApprovePendingAccount(m)}
                      className="h-8 text-xs font-bold shrink-0"
                    >
                      Approve Account
                    </Button>
                  </div>
                ))
              )}
            </div>

            <div className="space-y-2">
              <div className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground flex items-center justify-between">
                <span>Pending Locker Requests ({pendingLockers.length})</span>
                {loadingApprovals && <span className="text-[10px]">Refreshing...</span>}
              </div>
              {pendingLockers.length === 0 ? (
                <div className="p-3 rounded-xl border bg-muted/20 text-xs text-muted-foreground flex items-center gap-2">
                  <Lock className="h-4 w-4 text-muted-foreground shrink-0" />
                  No pending locker assignment requests.
                </div>
              ) : (
                pendingLockers.map((l) => (
                  <div
                    key={l.id}
                    className="p-2.5 rounded-xl border flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-bold truncate">
                        Locker #{l.lockerNumber || l.id} — {l.clientName || l.clientId || 'Member'}
                      </p>
                      <p className="text-[11px] text-muted-foreground">Status: {l.status}</p>
                    </div>
                    <Button
                      size="sm"
                      onClick={() => handleApproveLocker(l)}
                      className="h-8 text-xs font-bold shrink-0"
                    >
                      Approve Locker
                    </Button>
                  </div>
                ))
              )}
            </div>
          </CardContent>
        </Card>

        {/* SECTION C: Google Play 20-Tester Gmail Tracker (Khaled) */}
        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-bold flex items-center gap-2">
              <Smartphone className="h-4 w-4 text-primary" /> C. Google Play 20-Tester Gmail Tracker (Khaled)
            </CardTitle>
            <CardDescription className="text-[11px]">
              Collect 20 Android tester Gmail addresses required for Google Play Closed Testing release.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs font-bold">
                <span>{testerEmails.length} / 20 Testers Ready</span>
                <span className="text-muted-foreground">{testerPct}%</span>
              </div>
              <div className="h-2.5 rounded-full bg-muted overflow-hidden">
                <div
                  className="h-full bg-emerald-500 transition-all duration-300"
                  style={{ width: `${testerPct}%` }}
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs">Paste Tester Gmail Addresses (comma or line separated)</Label>
              <textarea
                value={testerPasteInput}
                onChange={(e) => setTesterPasteInput(e.target.value)}
                rows={3}
                placeholder="ahmed@gmail.com, sara@gmail.com..."
                className="w-full rounded-xl border bg-background p-2.5 text-xs focus:outline-none focus:ring-2 focus:ring-primary/40"
              />
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  size="sm"
                  disabled={savingTesters}
                  onClick={handleAddTesters}
                  className="h-8 text-xs font-bold"
                >
                  {savingTesters ? 'Saving...' : 'Add Tester Emails'}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={handleCopyPlayConsoleList}
                  className="h-8 text-xs font-bold gap-1.5"
                >
                  <Copy className="h-3.5 w-3.5" /> Copy Play Console Email List
                </Button>
              </div>
            </div>

            {testerEmails.length > 0 ? (
              <div className="flex flex-wrap gap-1.5 max-h-32 overflow-y-auto pt-1">
                {testerEmails.map((email) => (
                  <Badge key={email} variant="secondary" className="text-[11px] font-medium">
                    {email}
                  </Badge>
                ))}
              </div>
            ) : (
              <div className="p-2.5 rounded-xl border border-amber-500/30 bg-amber-500/5 text-[11px] text-amber-700 dark:text-amber-300 flex items-center gap-2">
                <AlertCircle className="h-4 w-4 shrink-0" />
                Waiting on Khaled's 20 Android tester Gmail addresses.
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
