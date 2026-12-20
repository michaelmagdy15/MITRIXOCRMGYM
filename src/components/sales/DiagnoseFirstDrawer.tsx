import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  ClipboardCheck,
  Lock,
  MessageSquare,
  ShieldAlert,
  Sparkles,
  Unlock,
} from 'lucide-react';
import { toast } from 'sonner';
import type { Client, InteractionOutcome, Package, User } from '../../types';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { OBJECTION_SCRIPTS } from '../../utils/salesIntelligence';
import {
  DEFAULT_SALES_POLICY_SETTINGS,
  interpolateChannelScript,
  isLeadGoalAuditReady,
  matchPackagesAndTourRoute,
  SalesPolicySettings,
} from '../../utils/salesPolicyEngine';
import { FiveTouchCadenceNodes } from './FiveTouchCadenceNodes';

interface DiagnoseFirstDrawerProps {
  lead: Client | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  packages: Package[];
  policy?: SalesPolicySettings;
  currentUser: User | null;
  updateClient: (clientId: string, data: Record<string, any>) => Promise<any>;
  addInteraction: (clientId: string, interaction: any) => Promise<void>;
  addComment: (clientId: string, text: string) => Promise<void>;
  onLaunchTourMode: (lead: Client) => void;
}

const FRICTION_INJURY_TAGS = [
  'Shoulder / Knee Rehab',
  'Lower Back Care',
  'Busy Executive',
  'Tried & Gave Up Before',
  'Fat Loss & Conditioning',
  'Athletic Performance',
  'Beginner Friendly',
];

const CTA_TYPES = [
  { id: 'tour_booked', label: 'Facility Tour Booked', stage: 'Trial', outcome: 'Trial Booked' as InteractionOutcome },
  { id: 'followup_scheduled', label: 'Callback / Follow-Up Scheduled', stage: 'Follow Up', outcome: 'Follow-Up Required' as InteractionOutcome },
  { id: 'meeting_requested', label: 'Manager / Corporate Meeting', stage: 'Proposal', outcome: 'Interested' as InteractionOutcome },
  { id: 'closed_won', label: 'Ready to Sign / Closed Won', stage: 'Trial', outcome: 'Qualified' as InteractionOutcome },
  { id: 'disqualified', label: 'No Answer / Out of Selection', stage: 'No Answer', outcome: 'No Answer' as InteractionOutcome },
] as const;

export const DiagnoseFirstDrawer: React.FC<DiagnoseFirstDrawerProps> = ({
  lead,
  open,
  onOpenChange,
  packages,
  policy = DEFAULT_SALES_POLICY_SETTINGS,
  currentUser,
  updateClient,
  addInteraction,
  addComment,
  onLaunchTourMode,
}) => {
  const [selectedDisciplines, setSelectedDisciplines] = useState<string[]>([]);
  const [selectedZones, setSelectedZones] = useState<string[]>([]);
  const [injuryTags, setInjuryTags] = useState<string[]>([]);
  const [schedulePreference, setSchedulePreference] = useState<string>('Evening');
  const [fitnessGoal, setFitnessGoal] = useState<string>('');
  const [preferredPkgOption, setPreferredPkgOption] = useState<string>('');
  const [leadSource, setLeadSource] = useState<string>('');
  const [nextFollowUpDate, setNextFollowUpDate] = useState<string>('');

  const [scriptLang, setScriptLang] = useState<'en' | 'ar'>('en');
  const [selectedObjections, setSelectedObjections] = useState<string[]>([]);
  const [activeObjectionId, setActiveObjectionId] = useState<string | null>(null);
  const [ctaType, setCtaType] = useState<string>('');
  const [ctaSlot, setCtaSlot] = useState<'Morning' | 'Afternoon' | 'Evening'>('Afternoon');
  const [notes, setNotes] = useState<string>('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!lead || !open) return;
    setSelectedDisciplines(lead.selectedDisciplines || []);
    setSelectedZones(lead.selectedZones || []);
    setInjuryTags(lead.injuryTags || []);
    setSchedulePreference(lead.schedulePreference || lead.preferredTime || 'Evening');
    const anyLead = lead as any;
    setFitnessGoal(lead.fitnessGoal || lead.primaryGoal || lead.interest || '');
    setPreferredPkgOption(
      (lead.packageType && lead.packageType !== 'None' ? lead.packageType : '') ||
        anyLead.askFor ||
        lead.interest ||
        ''
    );
    setLeadSource(lead.source || lead.comeFromType || lead.advertisingSource || '');
    setNextFollowUpDate(
      String(anyLead.nextFollowUpDate || lead.nextReminderDate || '').slice(0, 10)
    );
    setSelectedObjections(lead.objectionsRaised || []);
    setActiveObjectionId(null);
    setCtaType('');
    setNotes('');
  }, [lead?.id, open]);

  const liveDraftLead: Partial<Client> = useMemo(
    () =>
      ({
        ...(lead || {}),
        fitnessGoal,
        interest: fitnessGoal || lead?.interest,
        packageType: preferredPkgOption || lead?.packageType,
        askFor: preferredPkgOption || (lead as any)?.askFor,
        source: leadSource || lead?.source,
        nextReminderDate: nextFollowUpDate,
        nextFollowUpDate,
        selectedDisciplines,
        selectedZones,
        injuryTags,
        schedulePreference,
      } as Partial<Client>),
    [
      lead,
      fitnessGoal,
      preferredPkgOption,
      leadSource,
      nextFollowUpDate,
      selectedDisciplines,
      selectedZones,
      injuryTags,
      schedulePreference,
    ]
  );

  const auditStatus = useMemo(() => isLeadGoalAuditReady(liveDraftLead), [liveDraftLead]);
  const { recommendedPackages, suggestedTourStops } = useMemo(
    () => matchPackagesAndTourRoute(liveDraftLead, packages, policy),
    [liveDraftLead, packages, policy]
  );
  const scriptInfo = useMemo(
    () => interpolateChannelScript(liveDraftLead, policy, scriptLang),
    [liveDraftLead, policy, scriptLang]
  );

  const activeBattlecard = useMemo(
    () => OBJECTION_SCRIPTS.find((o) => o.id === activeObjectionId) || null,
    [activeObjectionId]
  );

  const toggleArr = (arr: string[], setArr: React.Dispatch<React.SetStateAction<string[]>>, val: string) => {
    setArr((prev) => (prev.includes(val) ? prev.filter((x) => x !== val) : [...prev, val]));
  };

  const toggleObjection = (id: string) => {
    setActiveObjectionId((prev) => (prev === id ? null : id));
    setSelectedObjections((prev) => (prev.includes(id) ? prev : [...prev, id]));
  };

  const canSaveLog = Boolean(
    ctaType && (ctaType === 'closed_won' || nextFollowUpDate.trim().length >= 8)
  );

  const handleSaveCopilotLog = async () => {
    if (!lead || !canSaveLog) return;
    setSaving(true);
    try {
      const nowIso = new Date().toISOString();
      const chosenCta = CTA_TYPES.find((c) => c.id === ctaType) || CTA_TYPES[1];
      const summaryNote =
        notes.trim() ||
        `[${chosenCta.label}${nextFollowUpDate ? ` · ${nextFollowUpDate} (${ctaSlot})` : ''}] ${
          selectedObjections.length > 0 ? `Objections: ${selectedObjections.join(', ')}` : 'Goal audit logged'
        }`;

      const mergedObjections = Array.from(
        new Set([...(lead.objectionsRaised || []), ...selectedObjections])
      );

      await addInteraction(lead.id, {
        type: 'Call',
        outcome: chosenCta.outcome,
        notes: summaryNote,
        date: nowIso,
        nextFollowUp: nextFollowUpDate || undefined,
        objectionsRaised: selectedObjections,
        ctaLockedType: ctaType,
        ctaScheduledAt: nextFollowUpDate ? `${nextFollowUpDate} (${ctaSlot})` : nowIso,
        channel: scriptInfo.channelKey,
      });

      await addComment(lead.id, summaryNote);

      const updates: Record<string, any> = {
        stage: chosenCta.stage,
        outOfSelection: ctaType === 'disqualified',
        fitnessGoal: fitnessGoal.trim(),
        primaryGoal: fitnessGoal.trim(),
        interest: fitnessGoal.trim() || lead.interest || preferredPkgOption.trim(),
        packageType: preferredPkgOption.trim() || lead.packageType || '',
        askFor: preferredPkgOption.trim() || (lead as any).askFor || '',
        source: leadSource.trim() || lead.source || 'Walk-in',
        selectedDisciplines,
        selectedZones,
        injuryTags,
        schedulePreference,
        objectionsRaised: mergedObjections,
        ctaLockedType: ctaType,
        ctaScheduledAt: nextFollowUpDate ? `${nextFollowUpDate} (${ctaSlot})` : nowIso,
        nextFollowUpDate: nextFollowUpDate || (lead as any).nextFollowUpDate || '',
        nextReminderDate: nextFollowUpDate || lead.nextReminderDate || '',
        lastContactDate: nowIso,
        lastCalledAt: nowIso,
        lastCallDate: nowIso,
        lastCallText: summaryNote,
        lastNote: summaryNote,
        claimedBy: null,
        claimExpiresAt: null,
        assignedTo: lead.assignedTo || currentUser?.id || '',
        salesName: lead.salesName || currentUser?.name || '',
        salesRep: lead.salesRep || currentUser?.name || '',
      };

      if (auditStatus.ready) {
        updates.goalAuditCompletedAt = lead.goalAuditCompletedAt || nowIso;
      }

      await updateClient(lead.id, updates);
      toast.success(`Copilot log saved & 60d clock reset for ${lead.name}`);
      onOpenChange(false);
    } catch (err: any) {
      toast.error(err?.message || 'Failed to save copilot log');
    } finally {
      setSaving(false);
    }
  };

  if (!lead) return null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-6xl w-[96vw] max-h-[92vh] overflow-y-auto draggable-scrollbar p-4 sm:p-6">
        <DialogHeader className="pb-2 border-b border-border/70">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <DialogTitle className="text-lg font-black flex items-center gap-2 flex-wrap">
                <Sparkles className="h-5 w-5 text-amber-400" />
                <span>Diagnose-First Copilot · {lead.name || 'Prospect'}</span>
                <Badge variant="outline" className="font-mono text-[11px]">
                  {lead.phone || 'No Phone'}
                </Badge>
              </DialogTitle>
              <div className="mt-1.5">
                <FiveTouchCadenceNodes lead={lead} policy={policy} />
              </div>
            </div>
            <Button
              type="button"
              size="sm"
              onClick={() => {
                onOpenChange(false);
                onLaunchTourMode({
                  ...lead,
                  ...liveDraftLead,
                } as Client);
              }}
              className="bg-purple-600 hover:bg-purple-700 text-white font-bold gap-1.5"
            >
              <ClipboardCheck className="h-4 w-4" />
              Open Tablet 3-Act Tour Mode
            </Button>
          </div>
        </DialogHeader>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 pt-3">
          {/* LEFT: Diagnose-First Tap-Grid & Progressive Price Lock */}
          <div className="lg:col-span-6 space-y-4">
            {/* 4 Disciplines */}
            <div className="rounded-xl border border-border bg-muted/20 p-3.5 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-extrabold uppercase tracking-wider text-amber-400">
                  1. 4 Connected Disciplines
                </span>
                <Badge variant="outline" className="text-[10px]">
                  {selectedDisciplines.length} selected
                </Badge>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {policy.disciplines.map((d) => {
                  const active = selectedDisciplines.includes(d);
                  return (
                    <button
                      key={d}
                      type="button"
                      onClick={() => toggleArr(selectedDisciplines, setSelectedDisciplines, d)}
                      className={`px-3 py-1.5 rounded-lg border text-xs font-bold cursor-pointer transition-all ${
                        active
                          ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-300 shadow-xs'
                          : 'bg-background border-border text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      {active ? '✓ ' : ''}
                      {d}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 11 Training Zones */}
            <div className="rounded-xl border border-border bg-muted/20 p-3.5 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-extrabold uppercase tracking-wider text-sky-400">
                  2. 11 Training Zones Tap-Grid
                </span>
                <Badge variant="outline" className="text-[10px]">
                  {selectedZones.length} selected
                </Badge>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {policy.trainingZones.map((z) => {
                  const active = selectedZones.includes(z);
                  return (
                    <button
                      key={z}
                      type="button"
                      onClick={() => toggleArr(selectedZones, setSelectedZones, z)}
                      className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold cursor-pointer transition-all ${
                        active
                          ? 'bg-sky-500/20 border-sky-500/50 text-sky-300'
                          : 'bg-background border-border text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      {active ? '✓ ' : ''}
                      {z}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Injury / Friction & Schedule Tags + 5 Mandatory Fields */}
            <div className="rounded-xl border border-border bg-muted/20 p-3.5 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-extrabold uppercase tracking-wider text-foreground">
                  3. Injury, Friction &amp; 5 Mandatory CRM Fields
                </span>
                <Badge
                  className={
                    auditStatus.ready
                      ? 'bg-emerald-500/20 text-emerald-400 border-emerald-500/40'
                      : 'bg-amber-500/20 text-amber-400 border-amber-500/40'
                  }
                >
                  CRM {auditStatus.mandatoryCrm.filledCount}/5
                </Badge>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {FRICTION_INJURY_TAGS.map((tag) => {
                  const active = injuryTags.includes(tag);
                  return (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => toggleArr(injuryTags, setInjuryTags, tag)}
                      className={`px-2 py-1 rounded-md border text-[10px] font-semibold cursor-pointer ${
                        active
                          ? 'bg-amber-500/20 border-amber-500/45 text-amber-300'
                          : 'bg-background border-border text-muted-foreground'
                      }`}
                    >
                      {tag}
                    </button>
                  );
                })}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="text-[10px] font-bold uppercase text-muted-foreground">
                    Primary Fitness Goal *
                  </label>
                  <Input
                    value={fitnessGoal}
                    onChange={(e) => setFitnessGoal(e.target.value)}
                    placeholder="e.g. Rebuild shoulder & strength"
                    className="h-8 text-xs mt-0.5"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-bold uppercase text-muted-foreground">
                    Preferred Training Option *
                  </label>
                  <Input
                    value={preferredPkgOption}
                    onChange={(e) => setPreferredPkgOption(e.target.value)}
                    placeholder="e.g. 3 Months + PT / Boxing"
                    className="h-8 text-xs mt-0.5"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-bold uppercase text-muted-foreground">
                    Lead Source *
                  </label>
                  <Input
                    value={leadSource}
                    onChange={(e) => setLeadSource(e.target.value)}
                    placeholder="Walk-in / Instagram / Referral"
                    className="h-8 text-xs mt-0.5"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-bold uppercase text-muted-foreground">
                    Assigned Next Follow-Up *
                  </label>
                  <Input
                    type="date"
                    value={nextFollowUpDate}
                    onChange={(e) => setNextFollowUpDate(e.target.value)}
                    className="h-8 text-xs mt-0.5"
                  />
                </div>
              </div>
            </div>

            {/* PROGRESSIVE PRICE GATE (BLURRED UNTIL GOAL AUDIT COMPLETE) */}
            <div className="relative rounded-xl border border-emerald-500/35 bg-muted/25 p-4 overflow-hidden">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-black uppercase tracking-wider flex items-center gap-1.5 text-emerald-400">
                  {auditStatus.ready ? <Unlock className="h-4 w-4" /> : <Lock className="h-4 w-4 text-amber-400" />}
                  Recommended Packages &amp; Custom Tour Route
                </span>
                <Badge variant="outline" className="text-[10px]">
                  Top 1–2 Options Only
                </Badge>
              </div>

              <div
                className={`space-y-3 transition-all duration-300 ${
                  auditStatus.ready ? '' : 'blur-md opacity-45 pointer-events-none select-none'
                }`}
              >
                {recommendedPackages.length > 0 ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {recommendedPackages.map((pkg) => (
                      <div
                        key={pkg.id}
                        className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-2.5 space-y-1"
                      >
                        <div className="text-xs font-black text-foreground">{pkg.name}</div>
                        <div className="text-sm font-black text-emerald-400 tabular-nums">
                          {Number(pkg.price || 0).toLocaleString()} LE
                        </div>
                        <div className="text-[10px] text-muted-foreground">
                          {pkg.expiryDays || 30}d · {pkg.category || pkg.type || 'Membership'}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="text-xs text-muted-foreground">
                    Configure packages in Packages Catalog to auto-recommend exact pricing here.
                  </div>
                )}

                <div className="space-y-1">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                    Matched Act II Tour Stops
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {suggestedTourStops.map((stop) => (
                      <Badge
                        key={stop.id}
                        variant="outline"
                        className={`text-[10px] ${
                          stop.highlighted
                            ? 'border-sky-500/50 bg-sky-500/15 text-sky-300 font-bold'
                            : 'text-muted-foreground'
                        }`}
                      >
                        {stop.label}
                      </Badge>
                    ))}
                  </div>
                </div>
              </div>

              {!auditStatus.ready && (
                <div className="absolute inset-0 bg-background/60 backdrop-blur-[2px] flex flex-col items-center justify-center p-4 text-center">
                  <Lock className="h-6 w-6 text-amber-400 mb-1.5" />
                  <div className="text-xs font-black text-foreground">
                    Pricing Locked — Diagnose Goals First
                  </div>
                  <p className="text-[11px] text-muted-foreground max-w-sm mt-1">
                    Complete Physical Goal Audit &amp; 5 Mandatory Fields to unlock matched packages:
                  </p>
                  <div className="flex flex-wrap justify-center gap-1 mt-2">
                    {auditStatus.missingReasons.map((r) => (
                      <Badge key={r} variant="outline" className="text-[10px] border-amber-500/45 text-amber-400">
                        {r}
                      </Badge>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* RIGHT: Contextual Script HUD + 6 Objection Battlecards + 100% CTA Save-Gate */}
          <div className="lg:col-span-6 space-y-4">
            {/* Contextual Script */}
            <div className="rounded-xl border border-border bg-muted/20 p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-black uppercase tracking-wider text-purple-400">
                  {scriptInfo.title}
                </span>
                <div className="inline-flex rounded-md border overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setScriptLang('en')}
                    className={`px-2 py-0.5 text-[10px] font-bold cursor-pointer ${
                      scriptLang === 'en' ? 'bg-foreground text-background' : 'text-muted-foreground'
                    }`}
                  >
                    EN
                  </button>
                  <button
                    type="button"
                    onClick={() => setScriptLang('ar')}
                    className={`px-2 py-0.5 text-[10px] font-bold cursor-pointer ${
                      scriptLang === 'ar' ? 'bg-foreground text-background' : 'text-muted-foreground'
                    }`}
                  >
                    AR
                  </button>
                </div>
              </div>

              {scriptInfo.requiresManagerEscalation && (
                <div className="rounded-lg border border-amber-500/50 bg-amber-500/15 px-3 py-1.5 text-[11px] font-bold text-amber-300 flex items-center gap-2">
                  <ShieldAlert className="h-4 w-4 shrink-0" />
                  Corporate / B2B Inquiry — Auto-route proposal to Sales Manager ({policy.corporateTiers[0]})
                </div>
              )}

              <p
                dir={scriptLang === 'ar' ? 'rtl' : 'ltr'}
                className="text-xs leading-relaxed bg-background/80 rounded-lg border border-border/70 p-3 text-foreground font-medium"
              >
                {scriptInfo.scriptText}
              </p>
            </div>

            {/* 6 One-Tap Objection Battlecards */}
            <div className="rounded-xl border border-border bg-muted/20 p-3.5 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-black uppercase tracking-wider text-rose-400">
                  1-Tap Objection Battlecards (Logs Analytics Automatically)
                </span>
                <Badge variant="outline" className="text-[10px]">
                  {selectedObjections.length} raised
                </Badge>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                {OBJECTION_SCRIPTS.map((obj) => {
                  const chosen = selectedObjections.includes(obj.id);
                  const openCard = activeObjectionId === obj.id;
                  return (
                    <button
                      key={obj.id}
                      type="button"
                      onClick={() => toggleObjection(obj.id)}
                      className={`px-2.5 py-2 rounded-lg border text-[11px] font-bold text-left cursor-pointer transition-all ${
                        openCard
                          ? 'bg-rose-500/20 border-rose-500/60 text-rose-300'
                          : chosen
                          ? 'bg-amber-500/15 border-amber-500/45 text-amber-300'
                          : 'bg-background border-border text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      {scriptLang === 'ar' ? obj.titleAr : obj.titleEn.split(' (')[0]}
                    </button>
                  );
                })}
              </div>

              {activeBattlecard && (
                <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 space-y-1.5 text-xs">
                  <div className="font-bold text-rose-300 flex items-center gap-1.5">
                    <AlertTriangle className="h-3.5 w-3.5" />
                    Re-Anchor Cue (Never bash competitors or apologize for rates)
                  </div>
                  <p dir={scriptLang === 'ar' ? 'rtl' : 'ltr'} className="text-foreground leading-relaxed">
                    {scriptLang === 'ar' ? activeBattlecard.rebuttalAr : activeBattlecard.rebuttalEn}
                  </p>
                </div>
              )}
            </div>

            {/* 100% CTA Enforcer & Interaction Save Gate */}
            <div className="rounded-xl border border-border bg-muted/20 p-3.5 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-black uppercase tracking-wider text-emerald-400 flex items-center gap-1.5">
                  <CalendarClock className="h-4 w-4" />
                  100% Next-Step CTA Save-Gate
                </span>
                <span className="text-[10px] text-amber-400 font-semibold">
                  Every log resets 60d ownership clock
                </span>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {CTA_TYPES.map((c) => {
                  const active = ctaType === c.id;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => setCtaType(c.id)}
                      className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-bold cursor-pointer ${
                        active
                          ? 'bg-emerald-600 text-white border-emerald-500'
                          : 'bg-background border-border text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      {c.label}
                    </button>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {(['Morning', 'Afternoon', 'Evening'] as const).map((slot) => (
                  <button
                    key={slot}
                    type="button"
                    onClick={() => setCtaSlot(slot)}
                    className={`px-2.5 py-1 rounded-md border text-[11px] font-semibold cursor-pointer ${
                      ctaSlot === slot
                        ? 'bg-amber-500/20 border-amber-500/50 text-amber-300'
                        : 'bg-background border-border text-muted-foreground'
                    }`}
                  >
                    {slot}
                  </button>
                ))}
              </div>

              <div>
                <label className="text-[10px] font-bold uppercase text-muted-foreground">
                  Interaction Note / Summary
                </label>
                <Input
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Call outcome summary, objections handled, promised next step..."
                  className="h-9 text-xs mt-1"
                />
              </div>

              <div className="flex items-center justify-between gap-2 pt-1">
                {!canSaveLog ? (
                  <span className="text-[11px] text-amber-400 font-semibold">
                    Select a Next-Step CTA &amp; Follow-Up Date to enable Save.
                  </span>
                ) : (
                  <span className="text-[11px] text-emerald-400 font-semibold inline-flex items-center gap-1">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    CTA Locked · Ready to save &amp; reset 60d clock
                  </span>
                )}
                <Button
                  type="button"
                  disabled={!canSaveLog || saving}
                  onClick={() => void handleSaveCopilotLog()}
                  className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold gap-1.5"
                >
                  <MessageSquare className="h-4 w-4" />
                  {saving ? 'Saving...' : 'Save Log & Lock Ownership'}
                </Button>
              </div>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
};
