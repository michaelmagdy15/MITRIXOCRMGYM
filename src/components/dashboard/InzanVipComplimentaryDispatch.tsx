import React, { useEffect, useMemo, useState } from 'react';
import { addDoc, collection, doc, limit, onSnapshot, orderBy, query, updateDoc } from 'firebase/firestore';
import { db } from '../../firebase';
import { useAppContext } from '../../context';
import { addClient as addClientDoc } from '../../services/clientService';
import { addAuditLog } from '../../services/auditService';
import { isGeneralManagerOrCEO, isFrontDeskUser } from '../../utils/permissions';
import { isPlatformDeveloper, isValidEgyptianMobile } from '../../utils/inzanOrg';
import { buildWhatsAppPaymentReceiptUrl, openWhatsAppUrl } from '../../utils/whatsappTemplates';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { CheckCircle2, Crown, Download, FileCheck2, Loader2, PhoneCall, Send, UserCheck } from 'lucide-react';
import { toast } from 'sonner';

export type VipGrantTier =
  | 'Annual Premium (100% Complimentary)'
  | 'Family Package (Annual Premium Comp + Family Discount)';

export interface VipDispatchRecord {
  id: string;
  guestName: string;
  guestPhone: string;
  tier: VipGrantTier;
  requireGmWelcomeCall: boolean;
  executiveNote: string;
  status: 'awaiting_gm' | 'awaiting_front_desk' | 'completed_pdf_sent';
  dispatchedById: string;
  dispatchedByName: string;
  gmHandledByName?: string;
  gmWelcomeCallLoggedAt?: string;
  assignedFrontDeskName?: string;
  createdClientId?: string;
  pdfSentConfirmedByName?: string;
  pdfSentAt?: string;
  createdAt: string;
}

async function downloadInzanVipWelcomePdf(item: VipDispatchRecord, memberId?: string, startIso?: string, expiryIso?: string) {
  try {
    const { jsPDF } = await import('jspdf');
    const docPdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    const issueDate = startIso || new Date().toISOString().slice(0, 10);
    const expDate = expiryIso || new Date(Date.now() + 365 * 86400000).toISOString().slice(0, 10);

    // Monochrome Brandbook Header Banner (#000000)
    docPdf.setFillColor(0, 0, 0);
    docPdf.rect(0, 0, 210, 46, 'F');
    docPdf.setTextColor(255, 255, 255);
    docPdf.setFont('helvetica', 'normal');
    docPdf.setFontSize(18);
    docPdf.text('INZAN   |   ATHLETICS', 20, 22);
    docPdf.setFontSize(8.5);
    docPdf.setTextColor(180, 180, 188);
    docPdf.text('[ VIP MEMBERSHIP CONFIRMATION & WELCOME PASS ]', 20, 32);

    // Body Details
    docPdf.setTextColor(0, 0, 0);
    docPdf.setFontSize(14);
    docPdf.text(item.guestName.toUpperCase(), 20, 66);
    docPdf.setDrawColor(43, 43, 43);
    docPdf.setLineWidth(0.3);
    docPdf.line(20, 71, 190, 71);

    docPdf.setFontSize(10);
    const rows: [string, string][] = [
      ['MOBILE', item.guestPhone],
      ['MEMBERSHIP TIER', item.tier],
      ['MEMBER RECORD ID', memberId || item.createdClientId || 'ACTIVE CRM PROFILE'],
      ['VALID FROM', issueDate],
      ['VALID UNTIL', expDate],
      ['AUTHORIZED BY', item.dispatchedByName || 'Executive'],
      ['GM WELCOME CLEARANCE', item.gmHandledByName || 'General Manager'],
      ['ISSUED BY FRONT DESK', item.pdfSentConfirmedByName || item.assignedFrontDeskName || 'Front Desk'],
    ];

    let y = 84;
    for (const [label, val] of rows) {
      docPdf.setTextColor(100, 100, 110);
      docPdf.setFontSize(8.5);
      docPdf.text(`[ ${label} ]`, 20, y);
      docPdf.setTextColor(0, 0, 0);
      docPdf.setFontSize(10.5);
      docPdf.text(String(val || '—'), 82, y);
      docPdf.setDrawColor(225, 225, 230);
      docPdf.line(20, y + 4, 190, y + 4);
      y += 12;
    }

    docPdf.setTextColor(60, 60, 66);
    docPdf.setFontSize(9.5);
    docPdf.text('Present this pass or your mobile number at INZAN Athletics Reception to complete orientation.', 20, y + 10);

    // Quiet Brandbook Footer
    docPdf.setDrawColor(43, 43, 43);
    docPdf.line(20, 272, 190, 272);
    docPdf.setTextColor(120, 120, 128);
    docPdf.setFontSize(8.5);
    docPdf.text('WHAT WE DO IS FITNESS, BUT WE ARE NOT DEFINING IT. TO EACH THEIR OWN.', 20, 280);

    const safeName = (item.guestName || 'VIP').replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '');
    docPdf.save(`INZAN_VIP_Pass_${safeName}.pdf`);
  } catch (err) {
    console.warn('[VIP PDF] Generation skipped:', err);
  }
}

export function InzanVipComplimentaryDispatch({
  onSelectClient,
}: {
  onSelectClient?: (clientId: string) => void;
}) {
  const { currentUser, users, clients, branding } = useAppContext();

  const roleLower = String(currentUser?.role || '').toLowerCase();
  const titleLower = String(currentUser?.jobTitle || '').toLowerCase();
  const isDev = isPlatformDeveloper(currentUser);
  const isExecutiveDispatchOwner =
    isDev ||
    titleLower.includes('ceo') ||
    titleLower.includes('chairman') ||
    titleLower.includes('executive assistant') ||
    roleLower === 'crm_admin' ||
    roleLower === 'admin';
  const isGmUser = isExecutiveDispatchOwner || isGeneralManagerOrCEO(currentUser);
  const isFrontDesk =
    isFrontDeskUser(currentUser) ||
    String(currentUser?.department || '').toLowerCase() === 'experience' ||
    String(currentUser?.name || '').toLowerCase().includes('semary');

  const canSeeCard = isExecutiveDispatchOwner || isGmUser || isFrontDesk;

  const [dispatches, setDispatches] = useState<VipDispatchRecord[]>([]);
  const [modalOpen, setModalOpen] = useState(false);
  const [guestName, setGuestName] = useState('');
  const [guestPhone, setGuestPhone] = useState('');
  const [tier, setTier] = useState<VipGrantTier>('Annual Premium (100% Complimentary)');
  const [requireGmCall, setRequireGmCall] = useState(true);
  const [executiveNote, setExecutiveNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [selectedFrontDesk, setSelectedFrontDesk] = useState<string>('');

  const frontDeskStaff = useMemo(
    () =>
      users
        .filter(
          (u) =>
            u.role !== 'client' &&
            u.status !== 'nonworking' &&
            (String(u.department || '').toLowerCase() === 'experience' ||
              String(u.jobTitle || '').toLowerCase().includes('front desk') ||
              String(u.name || '').toLowerCase().includes('semary'))
        )
        .sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''))),
    [users]
  );

  useEffect(() => {
    if (!selectedFrontDesk && frontDeskStaff.length > 0) {
      const semary = frontDeskStaff.find((u) => String(u.name || '').toLowerCase().includes('semary'));
      setSelectedFrontDesk(semary?.name || frontDeskStaff[0]!.name || 'Front Desk (Semary)');
    }
  }, [frontDeskStaff, selectedFrontDesk]);

  useEffect(() => {
    if (!canSeeCard) return;
    const q = query(collection(db, 'vipComplimentaryDispatches'), orderBy('createdAt', 'desc'), limit(25));
    const unsub = onSnapshot(
      q,
      (snap) => {
        setDispatches(snap.docs.map((d) => ({ id: d.id, ...(d.data() as any) } as VipDispatchRecord)));
      },
      () => {}
    );
    return () => unsub();
  }, [canSeeCard]);

  if (!canSeeCard) return null;

  const activeItems = dispatches.filter((d) => d.status !== 'completed_pdf_sent');
  const recentCompleted = dispatches.filter((d) => d.status === 'completed_pdf_sent').slice(0, 3);

  const handleDispatchVip = async () => {
    if (!guestName.trim() || !guestPhone.trim()) {
      toast.error('Enter the VIP / friend name and mobile number.');
      return;
    }
    if (!isValidEgyptianMobile(guestPhone) && guestPhone.replace(/\D/g, '').length < 10) {
      toast.error('Please enter a valid mobile number (e.g. 010xxxxxxxx).');
      return;
    }
    setSubmitting(true);
    try {
      const nowIso = new Date().toISOString();
      const payload: Omit<VipDispatchRecord, 'id'> = {
        guestName: guestName.trim(),
        guestPhone: guestPhone.trim(),
        tier,
        requireGmWelcomeCall: requireGmCall,
        executiveNote: executiveNote.trim() || 'Executive VIP Grant — activate & send PDF welcome pack.',
        status: 'awaiting_gm',
        dispatchedById: currentUser?.id || 'exec',
        dispatchedByName: currentUser?.name || 'CEO / Executive',
        createdAt: nowIso,
      };
      const ref = await addDoc(collection(db, 'vipComplimentaryDispatches'), payload);
      await addDoc(collection(db, 'notifications'), {
        title: `VIP Complimentary Grant: ${payload.guestName}`,
        message: `${payload.dispatchedByName} dispatched ${payload.tier}${payload.requireGmWelcomeCall ? ' (GM Personal Welcome Call)' : ''}.`,
        type: 'vip_dispatch',
        targetRole: 'General Manager',
        read: false,
        createdAt: nowIso,
      }).catch(() => {});
      await addAuditLog('CREATE', 'CLIENT', ref.id, `Dispatched VIP ${payload.tier} for ${payload.guestName}`, currentUser?.name);
      toast.success(`VIP Dispatch sent to GM for ${payload.guestName}!`);
      setGuestName('');
      setGuestPhone('');
      setExecutiveNote('');
      setModalOpen(false);
    } catch (err: any) {
      toast.error(err?.message || 'Failed to dispatch VIP grant.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleGmForwardToFrontDesk = async (item: VipDispatchRecord) => {
    setBusyId(item.id);
    try {
      const nowIso = new Date().toISOString();
      const targetDesk = selectedFrontDesk || 'Front Desk (Semary)';
      await updateDoc(doc(db, 'vipComplimentaryDispatches', item.id), {
        status: 'awaiting_front_desk',
        gmHandledByName: currentUser?.name || 'General Manager',
        gmWelcomeCallLoggedAt: nowIso,
        assignedFrontDeskName: targetDesk,
      });
      await addDoc(collection(db, 'notifications'), {
        title: `Create VIP Profile & Send PDF: ${item.guestName}`,
        message: `GM cleared VIP grant (${item.tier}) -> Assigned to ${targetDesk}.`,
        type: 'vip_dispatch',
        targetRole: 'Front Desk',
        read: false,
        createdAt: nowIso,
      }).catch(() => {});
      toast.success(`Welcome call logged — routed to ${targetDesk} for profile creation & PDF.`);
    } catch (err: any) {
      toast.error(err?.message || 'Could not forward dispatch.');
    } finally {
      setBusyId(null);
    }
  };

  const handleFrontDeskActivateAndConfirmPdf = async (item: VipDispatchRecord) => {
    setBusyId(item.id);
    try {
      const nowIso = new Date().toISOString();
      const todayIso = nowIso.slice(0, 10);
      const nextYearIso = new Date(Date.now() + 365 * 86400000).toISOString().slice(0, 10);
      const cleanDigits = item.guestPhone.replace(/\D/g, '').slice(-10);
      const existing = clients.find((c) => {
        const p = String(c.phone || '').replace(/\D/g, '').slice(-10);
        return cleanDigits.length >= 8 && p === cleanDigits;
      });

      let targetClientId = existing?.id;
      if (existing) {
        await updateDoc(doc(db, 'clients', existing.id), {
          status: 'Active',
          packageType: item.tier,
          membershipExpiry: nextYearIso,
          notes: `${(existing as any).notes || ''}\n[VIP Grant by ${item.dispatchedByName} · GM: ${item.gmHandledByName || 'Cleared'}]`.trim(),
          updatedAt: nowIso,
        });
      } else {
        targetClientId = await addClientDoc({
          id: '',
          name: item.guestName,
          phone: item.guestPhone,
          status: 'Active',
          startDate: todayIso,
          membershipExpiry: nextYearIso,
          packageType: item.tier,
          totalPaid: 0,
          paid: true,
          branch: currentUser?.branch || 'New Cairo',
          notes: `[VIP Grant by ${item.dispatchedByName}] ${item.executiveNote}`,
          packages: [
            {
              packageName: item.tier,
              type: 'Gym',
              category: 'Memberships',
              status: 'Active',
              startDate: todayIso,
              expiryDate: nextYearIso,
              price: 0,
              amountPaid: 0,
            } as any,
          ],
          createdAt: nowIso,
        } as any);
      }

      // Generate & download real Brandbook monochrome VIP Confirmation PDF
      void downloadInzanVipWelcomePdf(
        {
          ...item,
          pdfSentConfirmedByName: currentUser?.name || 'Front Desk',
        },
        targetClientId,
        todayIso,
        nextYearIso
      );

      // Also open WhatsApp welcome + digital pass confirmation cleanly for immediate messaging
      try {
        const waUrl = buildWhatsAppPaymentReceiptUrl({
          clubName: branding?.companyName || 'INZAN Athletics',
          client: { id: targetClientId || 'vip', name: item.guestName, phone: item.guestPhone } as any,
          payment: {
            id: item.id,
            clientId: targetClientId || 'vip',
            client_name: item.guestName,
            amount: 0,
            amount_paid: 0,
            method: 'Complimentary VIP',
            packageType: item.tier,
            date: todayIso,
            created_at: nowIso,
          } as any,
        });
        if (waUrl) openWhatsAppUrl(waUrl);
      } catch {}

      await updateDoc(doc(db, 'vipComplimentaryDispatches', item.id), {
        status: 'completed_pdf_sent',
        createdClientId: targetClientId || '',
        pdfSentConfirmedByName: currentUser?.name || 'Front Desk',
        pdfSentAt: nowIso,
      });
      await addDoc(collection(db, 'notifications'), {
        title: `VIP Ready & PDF Sent: ${item.guestName}`,
        message: `${currentUser?.name || 'Front Desk'} activated ${item.tier} and confirmed Welcome PDF sent to client.`,
        type: 'vip_dispatch',
        recipientUid: item.dispatchedById,
        read: false,
        createdAt: nowIso,
      }).catch(() => {});

      toast.success(`VIP Profile Active & Welcome PDF confirmed sent for ${item.guestName}!`);
    } catch (err: any) {
      toast.error(err?.message || 'Failed to activate VIP profile.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <>
      <Card className="border-border bg-card">
        <CardHeader className="pb-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <p className="inzan-eyebrow text-muted-foreground">[ EXECUTIVE 3-SECOND DELEGATION · VIP GRANTS ]</p>
              <CardTitle className="text-base font-bold flex items-center gap-2 mt-1">
                <Crown className="h-4 w-4 text-foreground" />
                VIP / Complimentary Membership Dispatch
                <Badge variant="outline" className="text-[10px] font-mono">
                  [{activeItems.length} IN FLIGHT]
                </Badge>
              </CardTitle>
              <CardDescription className="text-xs">
                Executive dispatches VIP friend -&gt; GM logs welcome call -&gt; Front Desk (Semary) activates profile &amp; generates official Welcome PDF.
              </CardDescription>
            </div>
            {isExecutiveDispatchOwner && (
              <Button
                type="button"
                size="sm"
                onClick={() => setModalOpen(true)}
                className="h-9 rounded-xl font-bold gap-1.5 shrink-0"
              >
                <Send className="h-3.5 w-3.5" /> + Dispatch VIP Grant [3s]
              </Button>
            )}
          </div>
        </CardHeader>
        <CardContent className="space-y-2.5">
          {activeItems.length === 0 && recentCompleted.length === 0 ? (
            <p className="text-xs text-muted-foreground py-3 text-center">
              Zero active VIP complimentary dispatches. Tap &ldquo;Dispatch VIP Grant&rdquo; whenever gifting an Annual Premium or Family pass.
            </p>
          ) : (
            <div className="space-y-2">
              {activeItems.map((item) => (
                <div
                  key={item.id}
                  className="rounded-xl border border-border bg-background/70 p-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-bold text-sm text-foreground">{item.guestName}</span>
                      <span className="text-xs font-mono text-muted-foreground">{item.guestPhone}</span>
                      <Badge variant="secondary" className="text-[10px]">{item.tier}</Badge>
                      {item.requireGmWelcomeCall && (
                        <Badge variant="outline" className="text-[10px] border-amber-500/40 text-amber-500 gap-1">
                          <PhoneCall className="h-2.5 w-2.5" /> GM Welcome Call
                        </Badge>
                      )}
                    </div>
                    <p className="text-[11px] text-muted-foreground">
                      From <strong>{item.dispatchedByName}</strong> · &ldquo;{item.executiveNote}&rdquo;
                      {item.status === 'awaiting_front_desk' && (
                        <> · GM Cleared by <strong>{item.gmHandledByName}</strong> -&gt; Assigned to <strong>{item.assignedFrontDeskName}</strong></>
                      )}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {item.status === 'awaiting_gm' && isGmUser && (
                      <>
                        <Select value={selectedFrontDesk} onValueChange={setSelectedFrontDesk}>
                          <SelectTrigger className="h-8 w-44 text-xs">
                            <SelectValue placeholder="Assign Front Desk" />
                          </SelectTrigger>
                          <SelectContent>
                            {frontDeskStaff.length > 0 ? (
                              frontDeskStaff.map((u) => (
                                <SelectItem key={u.id} value={u.name || 'Front Desk'}>
                                  {u.name}
                                </SelectItem>
                              ))
                            ) : (
                              <SelectItem value="Front Desk (Semary)">Front Desk (Semary)</SelectItem>
                            )}
                          </SelectContent>
                        </Select>
                        <Button
                          size="sm"
                          disabled={busyId === item.id}
                          onClick={() => handleGmForwardToFrontDesk(item)}
                          className="h-8 text-xs font-bold gap-1.5"
                        >
                          {busyId === item.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <PhoneCall className="h-3.5 w-3.5" />}
                          Log Call &amp; Send to Desk →
                        </Button>
                      </>
                    )}

                    {item.status === 'awaiting_front_desk' && (isFrontDesk || isGmUser) && (
                      <Button
                        size="sm"
                        disabled={busyId === item.id}
                        onClick={() => handleFrontDeskActivateAndConfirmPdf(item)}
                        className="h-9 text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white gap-1.5"
                      >
                        {busyId === item.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileCheck2 className="h-3.5 w-3.5" />}
                        Activate Profile &amp; Confirm PDF Sent
                      </Button>
                    )}

                    {item.status === 'awaiting_gm' && !isGmUser && (
                      <Badge variant="outline" className="text-[10px] text-amber-500">Awaiting GM Call</Badge>
                    )}
                  </div>
                </div>
              ))}

              {recentCompleted.map((item) => (
                <div
                  key={item.id}
                  className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <CheckCircle2 className="h-4 w-4 text-emerald-500 shrink-0" />
                    <span className="font-bold text-foreground truncate">{item.guestName}</span>
                    <Badge variant="outline" className="text-[10px] border-emerald-500/40 text-emerald-500">
                      DONE · PDF SENT
                    </Badge>
                    <span className="text-[11px] text-muted-foreground hidden sm:inline">
                      by {item.pdfSentConfirmedByName || 'Front Desk'}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 text-[11px] gap-1"
                      onClick={() => {
                        void downloadInzanVipWelcomePdf(item, item.createdClientId);
                      }}
                    >
                      <Download className="h-3 w-3" /> PDF
                    </Button>
                    {item.createdClientId && onSelectClient && (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-7 text-[11px] gap-1"
                        onClick={() => onSelectClient(item.createdClientId!)}
                      >
                        <UserCheck className="h-3 w-3" /> Open Profile
                      </Button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* 3-Second VIP Dispatch Dialog */}
      <Dialog open={modalOpen} onOpenChange={setModalOpen}>
        <DialogContent className="sm:max-w-md border-border bg-card">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Crown className="h-4 w-4 text-amber-500" />
              3-Second VIP Complimentary Dispatch
            </DialogTitle>
            <DialogDescription className="text-xs">
              Send straight to Khaled (GM) &amp; Front Desk — you never have to fill the full registration form.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <div className="space-y-1">
              <Label className="text-xs font-semibold">VIP / Friend Full Name *</Label>
              <Input value={guestName} onChange={(e) => setGuestName(e.target.value)} placeholder="e.g. Tarek El-Masry" />
            </div>
            <div className="space-y-1">
              <Label className="text-xs font-semibold">Mobile Phone *</Label>
              <Input type="tel" value={guestPhone} onChange={(e) => setGuestPhone(e.target.value)} placeholder="010xxxxxxxx" />
            </div>
            <div className="space-y-1">
              <Label className="text-xs font-semibold">VIP Grant Tier</Label>
              <Select value={tier} onValueChange={(v) => setTier(v as VipGrantTier)}>
                <SelectTrigger className="h-9 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="Annual Premium (100% Complimentary)">Annual Premium (100% Complimentary)</SelectItem>
                  <SelectItem value="Family Package (Annual Premium Comp + Family Discount)">
                    Family Package (Annual Premium Comp + Family Discount)
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="flex items-center justify-between rounded-xl border p-3 bg-muted/25">
              <div>
                <p className="text-xs font-bold">GM Personal Welcome Call</p>
                <p className="text-[11px] text-muted-foreground">Khaled calls the VIP first before routing to Semary.</p>
              </div>
              <Switch checked={requireGmCall} onCheckedChange={setRequireGmCall} />
            </div>
            <div className="space-y-1">
              <Label className="text-xs font-semibold">Quick Instruction / Note</Label>
              <Textarea
                rows={2}
                value={executiveNote}
                onChange={(e) => setExecutiveNote(e.target.value)}
                placeholder="e.g. Close friend — confirm welcome PDF & family rate..."
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setModalOpen(false)}>Cancel</Button>
            <Button onClick={handleDispatchVip} disabled={submitting} className="bg-amber-500 hover:bg-amber-600 text-black font-bold gap-1.5">
              {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
              Dispatch to GM →
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

export default InzanVipComplimentaryDispatch;
