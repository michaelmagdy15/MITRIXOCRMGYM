import React, { useEffect, useMemo, useState } from 'react';
import { addDoc, collection } from 'firebase/firestore';
import {
  BellRing,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Footprints,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { toast } from 'sonner';
import { db, getTenantId } from '../../firebase';
import type { Client, Package, User } from '../../types';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { INZAN_CLOSING_CHECKLIST } from '../../utils/salesManualEngine';
import {
  DEFAULT_SALES_POLICY_SETTINGS,
  matchPackagesAndTourRoute,
  SalesPolicySettings,
} from '../../utils/salesPolicyEngine';

interface FacilityTourModeModalProps {
  lead: Client | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  packages: Package[];
  policy?: SalesPolicySettings;
  currentUser: User | null;
  updateClient: (clientId: string, data: Record<string, any>) => Promise<any>;
  onConvertLead: (lead: Client) => void;
}

export const FacilityTourModeModal: React.FC<FacilityTourModeModalProps> = ({
  lead,
  open,
  onOpenChange,
  packages,
  policy = DEFAULT_SALES_POLICY_SETTINGS,
  currentUser,
  updateClient,
  onConvertLead,
}) => {
  const [act, setAct] = useState<1 | 2 | 3>(1);
  const [selectedDisciplines, setSelectedDisciplines] = useState<string[]>([]);
  const [selectedZones, setSelectedZones] = useState<string[]>([]);
  const [tourStopsChecked, setTourStopsChecked] = useState<string[]>([]);
  const [beforeChecks, setBeforeChecks] = useState<string[]>([]);
  const [afterChecks, setAfterChecks] = useState<string[]>([]);
  const [paymentMethod, setPaymentMethod] = useState<string>(policy.paymentMethods[0] || 'Cash');
  const [assessmentDate, setAssessmentDate] = useState<string>('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!lead || !open) return;
    setAct(1);
    setSelectedDisciplines(lead.selectedDisciplines || []);
    setSelectedZones(lead.selectedZones || []);
    setTourStopsChecked(lead.tourRouteChecks || []);
    setBeforeChecks(lead.beforeCloseChecks || []);
    setAfterChecks(lead.afterCloseChecks || []);
    setPaymentMethod(policy.paymentMethods[0] || 'Cash');
    const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    setAssessmentDate(lead.assessmentBookedAt?.slice(0, 10) || tomorrow);
  }, [lead?.id, open, policy.paymentMethods]);

  const draftLead = useMemo(
    () =>
      lead
        ? ({
            ...lead,
            selectedDisciplines,
            selectedZones,
          } as Client)
        : null,
    [lead, selectedDisciplines, selectedZones]
  );

  const { recommendedPackages, suggestedTourStops } = useMemo(
    () =>
      draftLead
        ? matchPackagesAndTourRoute(draftLead, packages, policy)
        : { recommendedPackages: [], suggestedTourStops: [] },
    [draftLead, packages, policy]
  );

  const toggleItem = (
    list: string[],
    setList: React.Dispatch<React.SetStateAction<string[]>>,
    val: string
  ) => {
    setList((prev) => (prev.includes(val) ? prev.filter((x) => x !== val) : [...prev, val]));
  };

  const allBeforeComplete = beforeChecks.length >= INZAN_CLOSING_CHECKLIST.beforeClose.length;

  const handleCompleteCloseAndHandoff = async () => {
    if (!lead) return;
    setSaving(true);
    try {
      const now = new Date();
      const nowIso = now.toISOString();
      const thirtyDaysIso = new Date(now.getTime() + 30 * 86_400_000).toISOString().slice(0, 10);

      const updates: Record<string, any> = {
        selectedDisciplines,
        selectedZones,
        tourRouteChecks: tourStopsChecked,
        beforeCloseChecks: beforeChecks,
        afterCloseChecks: afterChecks,
        tourCompletedAt: nowIso,
        assessmentBookedAt: assessmentDate || nowIso.slice(0, 10),
        firstMonthCheckInDate: thirtyDaysIso,
        stage: 'Trial',
        lastContactDate: nowIso,
        lastCalledAt: nowIso,
      };
      await updateClient(lead.id, updates);

      // Live Front Desk Face-to-Face Handoff Ping
      await addDoc(collection(db, 'notifications'), {
        recipientId: 'front_desk',
        recipientType: 'staff',
        title: `Front Desk Handoff: ${lead.name || 'New Athlete'}`,
        message: `${currentUser?.name || 'Sales Consultant'} completed 3-Act Tour (${paymentMethod}). Intro at reception + First Assessment: ${assessmentDate || 'TBD'} · 30d Check-in queued ${thirtyDaysIso}.`,
        type: 'front_desk_handoff',
        read: false,
        tenantId: getTenantId(),
        clientId: lead.id,
        createdAt: nowIso,
      });

      toast.success(
        `Tour & Handoff saved! Front Desk pinged, Assessment (${assessmentDate || 'scheduled'}) & Day-30 Check-In (${thirtyDaysIso}) queued.`
      );
      onOpenChange(false);
      onConvertLead({ ...lead, ...updates } as Client);
    } catch (err: any) {
      toast.error(err?.message || 'Failed to finalize tour & handoff');
    } finally {
      setSaving(false);
    }
  };

  if (!lead) return null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-5xl w-[97vw] max-h-[94vh] overflow-y-auto draggable-scrollbar p-4 sm:p-6">
        <DialogHeader className="pb-3 border-b border-border/70">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <DialogTitle className="text-lg font-black flex items-center gap-2">
              <Footprints className="h-5 w-5 text-purple-400" />
              3-Act Facility Tour Mode · {lead.name || 'Prospect'}
            </DialogTitle>
            <div className="inline-flex rounded-xl border bg-muted/50 p-1 gap-1">
              {[
                { id: 1 as const, label: 'Act I · Discovery' },
                { id: 2 as const, label: 'Act II · Zone Showcase' },
                { id: 3 as const, label: 'Act III · Solution & Close' },
              ].map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setAct(t.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition-all ${
                    act === t.id
                      ? 'bg-purple-600 text-white shadow-xs'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>
        </DialogHeader>

        {act === 1 && (
          <div className="space-y-4 pt-3">
            <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-3.5 text-xs">
              <strong>Act I Rule (Off-Floor Discovery):</strong> Audit fitness goals, injuries, past habits, and discipline needs in a quiet area before showing any equipment or quoting pricing.
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="rounded-xl border border-border bg-muted/20 p-4 space-y-2.5">
                <div className="text-xs font-black uppercase tracking-wider text-emerald-400">
                  4 Connected Disciplines
                </div>
                <div className="flex flex-wrap gap-2">
                  {policy.disciplines.map((d) => {
                    const active = selectedDisciplines.includes(d);
                    return (
                      <button
                        key={d}
                        type="button"
                        onClick={() => toggleItem(selectedDisciplines, setSelectedDisciplines, d)}
                        className={`px-3.5 py-2.5 rounded-xl border text-xs font-bold cursor-pointer ${
                          active
                            ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-300'
                            : 'bg-background border-border text-muted-foreground'
                        }`}
                      >
                        {active ? '✓ ' : ''}
                        {d}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="rounded-xl border border-border bg-muted/20 p-4 space-y-2.5">
                <div className="text-xs font-black uppercase tracking-wider text-sky-400">
                  11 Training Zones Interest
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {policy.trainingZones.map((z) => {
                    const active = selectedZones.includes(z);
                    return (
                      <button
                        key={z}
                        type="button"
                        onClick={() => toggleItem(selectedZones, setSelectedZones, z)}
                        className={`px-3 py-2 rounded-lg border text-xs font-semibold cursor-pointer ${
                          active
                            ? 'bg-sky-500/20 border-sky-500/50 text-sky-300'
                            : 'bg-background border-border text-muted-foreground'
                        }`}
                      >
                        {active ? '✓ ' : ''}
                        {z}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        )}

        {act === 2 && (
          <div className="space-y-4 pt-3">
            <div className="rounded-xl border border-sky-500/35 bg-sky-500/10 p-3.5 text-xs">
              <strong>Act II Floor Route:</strong> Walk the 6 INZAN performance stops in sequence. Stops highlighted in blue directly match the zones selected during Act I Discovery.
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {suggestedTourStops.map((stop) => {
                const checked = tourStopsChecked.includes(stop.id);
                return (
                  <button
                    key={stop.id}
                    type="button"
                    onClick={() => toggleItem(tourStopsChecked, setTourStopsChecked, stop.id)}
                    className={`rounded-2xl border p-4 text-left space-y-2 cursor-pointer transition-all ${
                      checked
                        ? 'border-emerald-500/60 bg-emerald-500/15'
                        : stop.highlighted
                        ? 'border-sky-500/60 bg-sky-500/10'
                        : 'border-border bg-muted/20'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-black text-foreground">{stop.label}</span>
                      {checked && <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />}
                    </div>
                    <p className="text-[11px] text-muted-foreground">{stop.detail}</p>
                    {stop.highlighted && (
                      <Badge className="bg-sky-500/20 text-sky-300 border-sky-500/40 text-[10px]">
                        <Sparkles className="h-2.5 w-2.5 mr-1" />
                        Matched: {stop.matchedZones.join(', ')}
                      </Badge>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {act === 3 && (
          <div className="space-y-4 pt-3">
            {/* Recommended Packages + Payment / Assessment Terms */}
            <div className="rounded-xl border border-border bg-muted/20 p-3.5 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-black uppercase text-emerald-400">Matched Rate Options:</span>
                {recommendedPackages.map((p) => (
                  <Badge key={p.id} className="bg-emerald-500/15 text-emerald-300 border-emerald-500/40 font-bold">
                    {p.name} · {Number(p.price || 0).toLocaleString()} LE
                  </Badge>
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={paymentMethod}
                  onChange={(e) => setPaymentMethod(e.target.value)}
                  className="h-8 rounded-md border border-input bg-background px-2 text-xs font-semibold"
                >
                  {policy.paymentMethods.map((m) => (
                    <option key={m} value={m}>
                      Pay: {m}
                    </option>
                  ))}
                </select>
                <div className="flex items-center gap-1.5 text-xs">
                  <span className="text-muted-foreground font-semibold">1st Assessment:</span>
                  <Input
                    type="date"
                    value={assessmentDate}
                    onChange={(e) => setAssessmentDate(e.target.value)}
                    className="h-8 w-36 text-xs"
                  />
                </div>
              </div>
            </div>

            <div className="text-[11px] rounded-lg border border-border/70 bg-background/60 px-3 py-2 text-muted-foreground">
              <strong>Policy Alignment:</strong> {policy.cancellationPolicyText}
            </div>

            {/* Split Before-Close & After-Close Checklists */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="rounded-xl border border-amber-500/35 bg-amber-500/5 p-4 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-black uppercase tracking-wider text-amber-400 flex items-center gap-1.5">
                    <ShieldCheck className="h-4 w-4" />
                    Before-Closing Checklist ({beforeChecks.length}/{INZAN_CLOSING_CHECKLIST.beforeClose.length})
                  </span>
                </div>
                <div className="space-y-1.5">
                  {INZAN_CLOSING_CHECKLIST.beforeClose.map((item) => {
                    const checked = beforeChecks.includes(item);
                    return (
                      <button
                        key={item}
                        type="button"
                        onClick={() => toggleItem(beforeChecks, setBeforeChecks, item)}
                        className={`w-full rounded-lg border px-3 py-2 text-left text-xs font-medium flex items-center gap-2 cursor-pointer ${
                          checked
                            ? 'border-emerald-500/50 bg-emerald-500/15 text-foreground'
                            : 'border-border bg-background text-muted-foreground'
                        }`}
                      >
                        <input type="checkbox" readOnly checked={checked} className="accent-emerald-500" />
                        <span>{item}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/5 p-4 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-black uppercase tracking-wider text-emerald-400 flex items-center gap-1.5">
                    <ClipboardCheck className="h-4 w-4" />
                    After-Closing Handoff ({afterChecks.length}/{INZAN_CLOSING_CHECKLIST.afterClose.length})
                  </span>
                </div>
                <div className="space-y-1.5">
                  {INZAN_CLOSING_CHECKLIST.afterClose.map((item) => {
                    const checked = afterChecks.includes(item);
                    return (
                      <button
                        key={item}
                        type="button"
                        onClick={() => toggleItem(afterChecks, setAfterChecks, item)}
                        className={`w-full rounded-lg border px-3 py-2 text-left text-xs font-medium flex items-center gap-2 cursor-pointer ${
                          checked
                            ? 'border-emerald-500/50 bg-emerald-500/15 text-foreground'
                            : 'border-border bg-background text-muted-foreground'
                        }`}
                      >
                        <input type="checkbox" readOnly checked={checked} className="accent-emerald-500" />
                        <span>{item}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Tablet Navigation Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-border/70">
          <Button
            type="button"
            variant="outline"
            disabled={act === 1}
            onClick={() => setAct((prev) => (prev === 3 ? 2 : 1))}
            className="gap-1.5"
          >
            <ChevronLeft className="h-4 w-4" /> Previous Act
          </Button>
          {act < 3 ? (
            <Button
              type="button"
              onClick={() => setAct((prev) => (prev === 1 ? 2 : 3))}
              className="bg-purple-600 hover:bg-purple-700 text-white font-bold gap-1.5"
            >
              Continue to Act {act === 1 ? 'II' : 'III'} <ChevronRight className="h-4 w-4" />
            </Button>
          ) : (
            <Button
              type="button"
              disabled={!allBeforeComplete || saving}
              onClick={() => void handleCompleteCloseAndHandoff()}
              className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold gap-1.5"
            >
              <BellRing className="h-4 w-4" />
              {saving
                ? 'Triggering Handoff...'
                : allBeforeComplete
                ? 'Close Deal & Ping Front Desk Handoff'
                : `Check All ${INZAN_CLOSING_CHECKLIST.beforeClose.length} Before-Close Items First`}
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
};
