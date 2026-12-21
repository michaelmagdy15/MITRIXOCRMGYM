import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { format, parseISO } from 'date-fns';
import {
  ResponsiveContainer,
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from 'recharts';
import {
  Scale,
  RefreshCw,
  Plus,
  Minus,
  Sparkles,
  MessageCircle,
  FileText,
  Box,
  AlertTriangle,
  ArrowUp,
  ArrowDown,
  Activity,
  Flame,
  HeartPulse,
  Ruler,
  Unlink,
  ExternalLink,
  Apple,
  CheckCircle2,
  Calendar,
} from 'lucide-react';
import { toast } from 'sonner';
import type { Client, User } from '../types';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  buildWhatsAppInBodyReportUrl,
  computeInBodyTransformation,
  type InBodyScanRecord,
} from '../utils/inbodyParser';
import {
  buildLifeChangerRoadmap,
  parseVisbodyPayload,
  type LifeChangerGoal,
} from '../utils/visbodyLifeChanger';
import { openWhatsAppUrl } from '../utils/whatsappTemplates';
import {
  fetchMemberBodyRecords,
  fetchVisbodyScanLinks,
  saveManualInBodyScan,
  triggerVisbodySync,
  unlinkVisbodyScan,
} from '../services/visbodyService';

export interface MemberInBodyPanelProps {
  client: Client;
  currentUser?: User | null;
  compact?: boolean;
  allowSync?: boolean;
  allowEdit?: boolean;
  allowUnlink?: boolean;
  onOpenMemberProfile?: (clientId: string) => void;
  onOpenNutrition?: (client: Client) => void;
  onClientUpdated?: () => void;
}

type ChartMetricKey = 'weight' | 'muscleMass' | 'bodyFat' | 'inbodyScore' | 'postureScore';

const CHART_SERIES_META: Record<ChartMetricKey, { label: string; color: string; unit: string }> = {
  weight: { label: 'Weight', color: '#38bdf8', unit: 'kg' },
  muscleMass: { label: 'Muscle (SMM)', color: '#10b981', unit: 'kg' },
  bodyFat: { label: 'Body Fat %', color: '#f43f5e', unit: '%' },
  inbodyScore: { label: 'Body Score', color: '#06b6d4', unit: '/100' },
  postureScore: { label: 'Posture', color: '#a855f7', unit: '/100' },
};

function fmtDateShort(iso?: string): string {
  if (!iso) return '—';
  try {
    return format(parseISO(iso), 'dd MMM yyyy');
  } catch {
    return iso.slice(0, 10);
  }
}

function sourceBadge(src?: string) {
  if (src === 'visbody') {
    return (
      <Badge variant="outline" className="text-[10px] border-cyan-500/40 bg-cyan-500/10 text-cyan-600 dark:text-cyan-300 font-bold">
        Visbody-M60
      </Badge>
    );
  }
  if (src === 'nutrition') {
    return (
      <Badge variant="outline" className="text-[10px] border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-300 font-bold">
        Nutrition Check-in
      </Badge>
    );
  }
  if (src === 'coach') {
    return (
      <Badge variant="outline" className="text-[10px] border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-300 font-bold">
        Coach Log
      </Badge>
    );
  }
  return (
    <Badge variant="outline" className="text-[10px] border-border bg-muted text-muted-foreground font-bold">
      Manual
    </Badge>
  );
}

export default function MemberInBodyPanel({
  client,
  currentUser,
  compact = false,
  allowSync = true,
  allowEdit = true,
  allowUnlink = true,
  onOpenMemberProfile,
  onOpenNutrition,
  onClientUpdated,
}: MemberInBodyPanelProps) {
  const [records, setRecords] = useState<InBodyScanRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [openingLinkKey, setOpeningLinkKey] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [ocrText, setOcrText] = useState('');
  const [activeMetric, setActiveMetric] = useState<ChartMetricKey>('weight');
  const [compareA, setCompareA] = useState<string>('');
  const [compareB, setCompareB] = useState<string>('');
  const [lifeGoal, setLifeGoal] = useState<LifeChangerGoal>('recomp');

  const [form, setForm] = useState({
    date: format(new Date(), 'yyyy-MM-dd'),
    weight: '',
    muscleMass: '',
    bodyFat: '',
    bodyFatMass: '',
    bmi: '',
    visceralFatLevel: '',
    bmr: '',
    inbodyScore: '',
    postureScore: '',
    waist: '',
    chest: '',
    hips: '',
    notes: '',
  });

  const loadRecords = useCallback(async () => {
    if (!client?.id) {
      setRecords([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const data = await fetchMemberBodyRecords(client.id);
      setRecords(data);
      if (data.length >= 1) setCompareA((prev) => (prev && data.some((r) => r.id === prev) ? prev : data[0]!.id));
      if (data.length >= 2) setCompareB((prev) => (prev && data.some((r) => r.id === prev) ? prev : data[1]!.id));
    } catch (err) {
      console.error('Failed to load InBody records:', err);
      toast.error('Could not load InBody / Visbody scans.');
    } finally {
      setLoading(false);
    }
  }, [client?.id]);

  useEffect(() => {
    loadRecords();
  }, [loadRecords]);

  const transformation = useMemo(() => computeInBodyTransformation(records), [records]);
  const latest = transformation.latest;
  const roadmap = useMemo(
    () => (latest ? buildLifeChangerRoadmap(latest, lifeGoal) : null),
    [latest, lifeGoal]
  );

  const chartData = useMemo(
    () =>
      [...records]
        .reverse()
        .map((r) => ({
          label: fmtDateShort(r.date).replace(/\s\d{4}$/, ''),
          fullDate: fmtDateShort(r.date),
          weight: r.weight,
          muscleMass: r.muscleMass,
          bodyFat: r.bodyFat,
          inbodyScore: r.inbodyScore,
          postureScore: r.postureScore,
        })),
    [records]
  );

  const whatsappUrl = useMemo(
    () =>
      buildWhatsAppInBodyReportUrl({
        clientName: client.name,
        clientPhone: client.phone,
        summary: transformation,
        clubName: 'INZAN Athletics',
      }),
    [client.name, client.phone, transformation]
  );

  const scanA = useMemo(() => records.find((r) => r.id === compareA) || records[0] || null, [records, compareA]);
  const scanB = useMemo(() => records.find((r) => r.id === compareB) || records[1] || null, [records, compareB]);

  const handleSyncNow = async () => {
    setSyncing(true);
    try {
      const res = await triggerVisbodySync({
        onProgress: (msg) => toast.loading(msg, { id: 'visbody-sync-panel' }),
      });
      toast.success(
        `Visbody synced! ${res.newlySynced} new · ${res.linkedCount} linked · ${res.unmatchedCount} unmatched.`,
        { id: 'visbody-sync-panel' }
      );
      await loadRecords();
      onClientUpdated?.();
    } catch (err: any) {
      toast.error(err?.message || 'Visbody sync failed', { id: 'visbody-sync-panel' });
    } finally {
      setSyncing(false);
    }
  };

  const handleOpenVisbodyLink = async (numericId: number, type: 'pdf' | 'html') => {
    const key = `${numericId}_${type}`;
    setOpeningLinkKey(key);
    try {
      const res = await fetchVisbodyScanLinks(numericId);
      const url = type === 'pdf' ? res.pdfUrl : res.htmlUrl;
      if (!url) {
        toast.error(`No ${type === 'pdf' ? 'PDF report' : '3D interactive link'} available for this scan.`);
        return;
      }
      window.open(url, '_blank', 'noopener,noreferrer');
    } catch (err: any) {
      toast.error(err?.message || 'Failed to open Visbody report link');
    } finally {
      setOpeningLinkKey(null);
    }
  };

  const handleUnlink = async (recId: string) => {
    try {
      await unlinkVisbodyScan(recId);
      toast.success('Scan moved back to Unmatched Visbody queue.');
      await loadRecords();
      onClientUpdated?.();
    } catch (err: any) {
      toast.error(err?.message || 'Failed to unlink scan');
    }
  };

  const handleParsePaste = (raw: string) => {
    setOcrText(raw);
    const parsed = parseVisbodyPayload(raw);
    setForm((prev) => ({
      ...prev,
      weight: parsed.weight !== undefined ? String(parsed.weight) : prev.weight,
      muscleMass: parsed.muscleMass !== undefined ? String(parsed.muscleMass) : prev.muscleMass,
      bodyFat: parsed.bodyFat !== undefined ? String(parsed.bodyFat) : prev.bodyFat,
      bodyFatMass: parsed.bodyFatMass !== undefined ? String(parsed.bodyFatMass) : prev.bodyFatMass,
      bmi: parsed.bmi !== undefined ? String(parsed.bmi) : prev.bmi,
      visceralFatLevel: parsed.visceralFatLevel !== undefined ? String(parsed.visceralFatLevel) : prev.visceralFatLevel,
      bmr: parsed.bmr !== undefined ? String(parsed.bmr) : prev.bmr,
      inbodyScore: parsed.inbodyScore !== undefined ? String(parsed.inbodyScore) : prev.inbodyScore,
    }));
  };

  const handleSaveScan = async () => {
    if (!form.weight) {
      toast.error('Weight (kg) is required.');
      return;
    }
    setSaving(true);
    try {
      await saveManualInBodyScan(
        client.id,
        {
          date: form.date ? new Date(`${form.date}T10:00:00`).toISOString() : new Date().toISOString(),
          weight: Number(form.weight),
          muscleMass: form.muscleMass ? Number(form.muscleMass) : undefined,
          bodyFat: form.bodyFat ? Number(form.bodyFat) : undefined,
          bodyFatMass: form.bodyFatMass ? Number(form.bodyFatMass) : undefined,
          bmi: form.bmi ? Number(form.bmi) : undefined,
          visceralFatLevel: form.visceralFatLevel ? Number(form.visceralFatLevel) : undefined,
          bmr: form.bmr ? Number(form.bmr) : undefined,
          inbodyScore: form.inbodyScore ? Number(form.inbodyScore) : undefined,
          postureScore: form.postureScore ? Number(form.postureScore) : undefined,
          waist: form.waist ? Number(form.waist) : undefined,
          chest: form.chest ? Number(form.chest) : undefined,
          hips: form.hips ? Number(form.hips) : undefined,
          notes: form.notes.trim() || undefined,
          source: 'manual',
        },
        currentUser?.name || currentUser?.email || 'CRM Staff'
      );
      toast.success('InBody scan saved and synced across Member Profile, Coach & Nutrition.');
      setShowForm(false);
      setOcrText('');
      setForm({
        date: format(new Date(), 'yyyy-MM-dd'),
        weight: '',
        muscleMass: '',
        bodyFat: '',
        bodyFatMass: '',
        bmi: '',
        visceralFatLevel: '',
        bmr: '',
        inbodyScore: '',
        postureScore: '',
        waist: '',
        chest: '',
        hips: '',
        notes: '',
      });
      await loadRecords();
      onClientUpdated?.();
    } catch (err: any) {
      toast.error(err?.message || 'Failed to save scan.');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12 text-muted-foreground gap-2 text-sm">
        <RefreshCw className="h-4 w-4 animate-spin text-cyan-500" />
        Loading Visbody-M60 &amp; InBody scans...
      </div>
    );
  }

  const segM = latest?.segmentalMuscle;
  const segF = latest?.segmentalFat;
  const hasSegmental = Boolean(segM || segF);
  const hasGirths = Boolean(
    latest?.neck || latest?.chest || latest?.waist || latest?.hips || latest?.leftArm || latest?.rightArm || latest?.leftThigh || latest?.leftCalf
  );

  const renderDelta = (val: number, suffix: string, invertGood = false) => {
    if (!val) return null;
    const isGood = invertGood ? val < 0 : val > 0;
    return (
      <span
        className={`inline-flex items-center gap-0.5 text-[10px] font-bold px-1.5 py-0.5 rounded-full ${
          isGood
            ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
            : 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
        }`}
      >
        {val > 0 ? <ArrowUp className="h-2.5 w-2.5" /> : <ArrowDown className="h-2.5 w-2.5" />}
        {val > 0 ? '+' : ''}
        {val}
        {suffix}
      </span>
    );
  };

  const renderBalanceBar = (label: string, left?: number, right?: number, unit = 'kg') => {
    if (left === undefined && right === undefined) return null;
    const lVal = left || 0;
    const rVal = right || 0;
    const diff = Math.abs(lVal - rVal);
    const total = Math.max(0.1, lVal + rVal);
    const leftPct = Math.round((lVal / total) * 100);
    const skewed = diff >= 0.4;
    return (
      <div className="space-y-1">
        <div className="flex items-center justify-between text-[11px]">
          <span className="font-mono font-bold text-foreground">L {lVal.toFixed(2)}{unit}</span>
          <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1">
            {label}
            {skewed && (
              <span className="text-amber-500" title={`Difference: ${diff.toFixed(2)}${unit}`}>
                (Δ{diff.toFixed(2)})
              </span>
            )}
          </span>
          <span className="font-mono font-bold text-foreground">R {rVal.toFixed(2)}{unit}</span>
        </div>
        <div className="h-2 rounded-full bg-muted overflow-hidden flex">
          <div className="bg-cyan-500 h-full transition-all" style={{ width: `${leftPct}%` }} />
          <div className="bg-emerald-500 h-full transition-all" style={{ width: `${100 - leftPct}%` }} />
        </div>
      </div>
    );
  };

  return (
    <div className={compact ? 'space-y-3.5' : 'space-y-5'}>
      {/* ─── Header & Quick Action Bar ─── */}
      <div className="rounded-2xl border border-cyan-500/25 bg-gradient-to-br from-cyan-500/10 via-card to-card p-4 sm:p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2 flex-wrap">
              <div className="h-9 w-9 rounded-xl bg-cyan-500/15 border border-cyan-500/30 flex items-center justify-center shrink-0">
                <Scale className="h-4.5 w-4.5 text-cyan-500" />
              </div>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="text-sm sm:text-base font-black tracking-tight text-foreground">
                    Visbody-M60 &amp; InBody Hub
                  </h3>
                  {client.visbodyUserId ? (
                    <Badge variant="outline" className="text-[10px] border-cyan-500/40 bg-cyan-500/10 text-cyan-600 dark:text-cyan-300 font-bold gap-1">
                      <CheckCircle2 className="h-3 w-3" />
                      Visbody Linked #{client.visbodyUserId}
                    </Badge>
                  ) : (
                    <Badge variant="outline" className="text-[10px] border-border text-muted-foreground font-semibold">
                      Not linked to Visbody ID yet
                    </Badge>
                  )}
                </div>
                <p className="text-xs text-muted-foreground">{transformation.coachingHeadline}</p>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onOpenNutrition && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 text-xs font-bold gap-1.5 border-emerald-500/40 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/10"
                onClick={() => onOpenNutrition(client)}
              >
                <Apple className="h-3.5 w-3.5" /> Nutrition
              </Button>
            )}
            {onOpenMemberProfile && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 text-xs font-bold gap-1.5"
                onClick={() => onOpenMemberProfile(client.id)}
              >
                <ExternalLink className="h-3.5 w-3.5" /> Profile
              </Button>
            )}
            {whatsappUrl && (
              <button
                type="button"
                onClick={() => openWhatsAppUrl(whatsappUrl)}
                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs transition-colors cursor-pointer"
              >
                <MessageCircle className="h-3.5 w-3.5" />
                WhatsApp Report
              </button>
            )}
            {allowSync && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={syncing}
                onClick={handleSyncNow}
                className="h-8 text-xs font-bold gap-1.5 border-cyan-500/40 text-cyan-600 dark:text-cyan-300 hover:bg-cyan-500/10"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
                {syncing ? 'Syncing...' : 'Sync Visbody'}
              </Button>
            )}
            {allowEdit && (
              <Button
                type="button"
                size="sm"
                onClick={() => setShowForm((v) => !v)}
                className="h-8 text-xs font-bold gap-1.5"
              >
                {showForm ? <Minus className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
                {showForm ? 'Cancel' : 'Log Scan'}
              </Button>
            )}
          </div>
        </div>

        {/* Visceral Fat / Coaching Alerts */}
        {transformation.coachingAlerts.map((msg, i) => (
          <div
            key={i}
            className="flex items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300 font-medium"
          >
            <AlertTriangle className="h-4 w-4 text-amber-500 shrink-0" />
            <span>{msg}</span>
          </div>
        ))}

        {/* Hero KPI Grid */}
        {latest ? (
          <div className="space-y-3">
            <div className={`grid grid-cols-2 ${compact ? 'sm:grid-cols-3' : 'sm:grid-cols-5'} gap-2.5`}>
              <div className="p-3 rounded-xl bg-background/80 border border-border space-y-1">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Weight</span>
                  {latest.statusBadges?.weight && (
                    <Badge variant="outline" className="text-[9px] px-1.5 py-0">{latest.statusBadges.weight}</Badge>
                  )}
                </div>
                <div className="text-xl font-black font-mono text-foreground">
                  {latest.weight}<span className="text-xs font-semibold text-muted-foreground ml-0.5">kg</span>
                </div>
                <div className="flex items-center gap-1.5 flex-wrap">
                  {renderDelta(transformation.vsPrevious.weightDelta, 'kg', true)}
                  {latest.idealWeight && (
                    <span className="text-[10px] text-muted-foreground">Ideal {latest.idealWeight}kg</span>
                  )}
                </div>
              </div>

              <div className="p-3 rounded-xl bg-background/80 border border-border space-y-1">
                <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Muscle (SMM)</span>
                <div className="text-xl font-black font-mono text-emerald-600 dark:text-emerald-400">
                  {latest.muscleMass ?? '—'}<span className="text-xs font-semibold text-muted-foreground ml-0.5">kg</span>
                </div>
                <div>{renderDelta(transformation.vsPrevious.muscleDelta, 'kg', false)}</div>
              </div>

              <div className="p-3 rounded-xl bg-background/80 border border-border space-y-1">
                <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Body Fat %</span>
                <div className="text-xl font-black font-mono text-rose-600 dark:text-rose-400">
                  {latest.bodyFat ?? '—'}<span className="text-xs font-semibold text-muted-foreground ml-0.5">%</span>
                </div>
                <div>{renderDelta(transformation.vsPrevious.bodyFatDelta, '%', true)}</div>
              </div>

              <div className="p-3 rounded-xl bg-background/80 border border-border space-y-1">
                <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Body Score</span>
                <div className="text-xl font-black font-mono text-cyan-600 dark:text-cyan-400">
                  {latest.inbodyScore ?? '—'}<span className="text-xs font-semibold text-muted-foreground ml-0.5">/100</span>
                </div>
                <div>{renderDelta(transformation.vsPrevious.scoreDelta, ' pts', false)}</div>
              </div>

              <div className="p-3 rounded-xl bg-background/80 border border-border space-y-1">
                <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">3D Posture</span>
                <div className="text-xl font-black font-mono text-purple-600 dark:text-purple-400">
                  {latest.postureScore ?? '—'}<span className="text-xs font-semibold text-muted-foreground ml-0.5">/100</span>
                </div>
                <span className="text-[10px] text-muted-foreground">
                  {fmtDateShort(latest.date)}
                </span>
              </div>
            </div>

            {/* Secondary Metrics + Official PDF / 3D Report Buttons */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="flex flex-wrap gap-2 text-[11px]">
                {latest.visceralFatLevel !== undefined && (
                  <span className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 font-bold ${
                    latest.visceralFatLevel >= 10
                      ? 'border-amber-500/40 bg-amber-500/15 text-amber-600 dark:text-amber-300'
                      : 'border-border bg-background/70 text-foreground'
                  }`}>
                    <Flame className="h-3 w-3 text-amber-500" /> Visceral Fat: {latest.visceralFatLevel}
                  </span>
                )}
                {latest.bmr !== undefined && (
                  <span className="inline-flex items-center gap-1 rounded-lg border border-border bg-background/70 px-2.5 py-1 font-bold">
                    <HeartPulse className="h-3 w-3 text-rose-500" /> BMR: {latest.bmr} kcal
                  </span>
                )}
                {latest.bmi !== undefined && (
                  <span className="inline-flex items-center gap-1 rounded-lg border border-border bg-background/70 px-2.5 py-1 font-bold">
                    BMI: {latest.bmi}
                  </span>
                )}
                {latest.metabolicAge !== undefined && (
                  <span className="inline-flex items-center gap-1 rounded-lg border border-border bg-background/70 px-2.5 py-1 font-bold">
                    Metabolic Age: {latest.metabolicAge}y
                  </span>
                )}
                {latest.waistHipRatio !== undefined && (
                  <span className="inline-flex items-center gap-1 rounded-lg border border-border bg-background/70 px-2.5 py-1 font-bold">
                    WHR: {latest.waistHipRatio}
                  </span>
                )}
                {latest.totalBodyWater !== undefined && (
                  <span className="inline-flex items-center gap-1 rounded-lg border border-border bg-background/70 px-2.5 py-1 font-bold">
                    TBW: {latest.totalBodyWater}L
                  </span>
                )}
                {latest.ecwRatio !== undefined && (
                  <span className="inline-flex items-center gap-1 rounded-lg border border-border bg-background/70 px-2.5 py-1 font-bold">
                    ECW Ratio: {latest.ecwRatio}
                  </span>
                )}
              </div>

              {latest.visbodyNumericId && (
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={openingLinkKey === `${latest.visbodyNumericId}_pdf`}
                    onClick={() => handleOpenVisbodyLink(latest.visbodyNumericId!, 'pdf')}
                    className="h-7 text-[11px] font-bold gap-1 border-cyan-500/40 text-cyan-600 dark:text-cyan-300"
                  >
                    <FileText className="h-3 w-3" />
                    {openingLinkKey === `${latest.visbodyNumericId}_pdf` ? 'Opening...' : 'Official PDF'}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={openingLinkKey === `${latest.visbodyNumericId}_html`}
                    onClick={() => handleOpenVisbodyLink(latest.visbodyNumericId!, 'html')}
                    className="h-7 text-[11px] font-bold gap-1 border-purple-500/40 text-purple-600 dark:text-purple-300"
                  >
                    <Box className="h-3 w-3" />
                    {openingLinkKey === `${latest.visbodyNumericId}_html` ? 'Opening...' : '3D Report'}
                  </Button>
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="rounded-xl border border-dashed border-border bg-background/40 p-6 text-center space-y-2">
            <Scale className="h-8 w-8 mx-auto text-muted-foreground opacity-40" />
            <p className="text-sm font-bold text-foreground">No InBody or Visbody scans linked yet</p>
            <p className="text-xs text-muted-foreground">
              Click <strong>Sync Visbody</strong> to pull scans from Visbody-M60, link an unmatched scan in Nutrition &rarr; Visbody Sync, or log one manually.
            </p>
          </div>
        )}
      </div>

      {/* ─── Manual / Smart OCR / JSON Import Form ─── */}
      {showForm && (
        <Card className="border-cyan-500/30 bg-cyan-500/5">
          <CardContent className="p-4 space-y-3">
            <div className="rounded-xl border border-cyan-500/30 bg-background p-3 space-y-1.5">
              <Label className="text-[10px] font-extrabold uppercase tracking-wider text-cyan-600 dark:text-cyan-400 flex items-center gap-1.5">
                <Sparkles className="h-3.5 w-3.5" />
                Smart Auto-Fill: Paste Visbody JSON or InBody Text / OCR
              </Label>
              <Input
                value={ocrText}
                onChange={(e) => handleParsePaste(e.target.value)}
                placeholder='{"weight":82.2,"pbf":22.4,"smm":36.2,"bmr":1748,"score":79} or Weight: 82.2 kg SMM: 36.2 PBF: 22.4%'
                className="h-8 text-xs"
              />
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <div>
                <Label className="text-[10px] font-bold">Scan Date</Label>
                <Input type="date" value={form.date} onChange={(e) => setForm((f) => ({ ...f, date: e.target.value }))} className="h-8 text-xs" />
              </div>
              <div>
                <Label className="text-[10px] font-bold">Weight (kg) *</Label>
                <Input type="number" step="0.1" value={form.weight} onChange={(e) => setForm((f) => ({ ...f, weight: e.target.value }))} className="h-8 text-xs" />
              </div>
              <div>
                <Label className="text-[10px] font-bold">Muscle SMM (kg)</Label>
                <Input type="number" step="0.1" value={form.muscleMass} onChange={(e) => setForm((f) => ({ ...f, muscleMass: e.target.value }))} className="h-8 text-xs" />
              </div>
              <div>
                <Label className="text-[10px] font-bold">Body Fat %</Label>
                <Input type="number" step="0.1" value={form.bodyFat} onChange={(e) => setForm((f) => ({ ...f, bodyFat: e.target.value }))} className="h-8 text-xs" />
              </div>
              <div>
                <Label className="text-[10px] font-bold">Body Score</Label>
                <Input type="number" value={form.inbodyScore} onChange={(e) => setForm((f) => ({ ...f, inbodyScore: e.target.value }))} className="h-8 text-xs" />
              </div>
              <div>
                <Label className="text-[10px] font-bold">Posture Score</Label>
                <Input type="number" value={form.postureScore} onChange={(e) => setForm((f) => ({ ...f, postureScore: e.target.value }))} className="h-8 text-xs" />
              </div>
              <div>
                <Label className="text-[10px] font-bold">Visceral Fat</Label>
                <Input type="number" step="0.5" value={form.visceralFatLevel} onChange={(e) => setForm((f) => ({ ...f, visceralFatLevel: e.target.value }))} className="h-8 text-xs" />
              </div>
              <div>
                <Label className="text-[10px] font-bold">BMR (kcal)</Label>
                <Input type="number" value={form.bmr} onChange={(e) => setForm((f) => ({ ...f, bmr: e.target.value }))} className="h-8 text-xs" />
              </div>
              <div>
                <Label className="text-[10px] font-bold">BMI</Label>
                <Input type="number" step="0.1" value={form.bmi} onChange={(e) => setForm((f) => ({ ...f, bmi: e.target.value }))} className="h-8 text-xs" />
              </div>
              <div>
                <Label className="text-[10px] font-bold">Waist (cm)</Label>
                <Input type="number" step="0.1" value={form.waist} onChange={(e) => setForm((f) => ({ ...f, waist: e.target.value }))} className="h-8 text-xs" />
              </div>
              <div>
                <Label className="text-[10px] font-bold">Chest (cm)</Label>
                <Input type="number" step="0.1" value={form.chest} onChange={(e) => setForm((f) => ({ ...f, chest: e.target.value }))} className="h-8 text-xs" />
              </div>
              <div>
                <Label className="text-[10px] font-bold">Hips (cm)</Label>
                <Input type="number" step="0.1" value={form.hips} onChange={(e) => setForm((f) => ({ ...f, hips: e.target.value }))} className="h-8 text-xs" />
              </div>
            </div>
            <div>
              <Label className="text-[10px] font-bold">Notes</Label>
              <Input value={form.notes} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))} placeholder="e.g. Fasted morning scan before block 2" className="h-8 text-xs" />
            </div>
            <Button type="button" onClick={handleSaveScan} disabled={saving || !form.weight} className="w-full font-bold">
              {saving ? 'Saving & Syncing...' : 'Save Scan & Sync Across CRM'}
            </Button>
          </CardContent>
        </Card>
      )}

      {/* ─── Progression Chart + Segmental Symmetry ─── */}
      {records.length >= 2 && (
        <Card className="border-border bg-card">
          <CardContent className="p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-xs font-extrabold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                <Activity className="h-3.5 w-3.5 text-cyan-500" />
                Progression Trend ({records.length} scans)
              </h4>
              <div className="flex flex-wrap gap-1">
                {(Object.keys(CHART_SERIES_META) as ChartMetricKey[]).map((key) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setActiveMetric(key)}
                    className={`px-2 py-0.5 rounded-lg text-[10px] font-bold transition-colors border ${
                      activeMetric === key
                        ? 'bg-primary text-primary-foreground border-primary'
                        : 'bg-muted/50 text-muted-foreground border-transparent hover:text-foreground'
                    }`}
                  >
                    {CHART_SERIES_META[key].label}
                  </button>
                ))}
              </div>
            </div>
            <div className="h-52 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={chartData}>
                  <CartesianGrid strokeDasharray="3 3" opacity={0.15} />
                  <XAxis dataKey="label" fontSize={10} stroke="#888888" />
                  <YAxis fontSize={10} stroke="#888888" domain={['auto', 'auto']} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: 'var(--card)',
                      borderColor: 'var(--border)',
                      borderRadius: '10px',
                      fontSize: '12px',
                    }}
                  />
                  <Line
                    type="monotone"
                    dataKey={activeMetric}
                    name={`${CHART_SERIES_META[activeMetric].label} (${CHART_SERIES_META[activeMetric].unit})`}
                    stroke={CHART_SERIES_META[activeMetric].color}
                    strokeWidth={2.5}
                    dot={{ r: 4 }}
                    connectNulls
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </CardContent>
        </Card>
      )}

      {/* ─── Segmental Muscle/Fat Balance & 3D Circumferences ─── */}
      {latest && (hasSegmental || hasGirths) && (
        <div className={`grid grid-cols-1 ${compact ? '' : 'md:grid-cols-2'} gap-3`}>
          {hasSegmental && (
            <Card className="border-border bg-card">
              <CardContent className="p-4 space-y-3">
                <h4 className="text-xs font-extrabold uppercase tracking-wider text-muted-foreground">
                  5-Zone Segmental Balance (Left vs Right)
                </h4>
                {segM && (
                  <div className="space-y-2.5">
                    <div className="text-[10px] font-bold text-emerald-500 uppercase">Skeletal Muscle Mass (kg)</div>
                    {renderBalanceBar('Arms Muscle', segM.leftArm, segM.rightArm, 'kg')}
                    {renderBalanceBar('Legs Muscle', segM.leftLeg, segM.rightLeg, 'kg')}
                    {segM.trunk !== undefined && (
                      <div className="flex justify-between text-xs px-2 py-1 rounded-lg bg-muted/50">
                        <span className="text-muted-foreground font-semibold">Trunk Muscle</span>
                        <span className="font-mono font-bold">{segM.trunk.toFixed(2)} kg</span>
                      </div>
                    )}
                  </div>
                )}
                {segF && (
                  <div className="space-y-2.5 pt-2 border-t border-border">
                    <div className="text-[10px] font-bold text-rose-500 uppercase">Segmental Fat Mass (kg)</div>
                    {renderBalanceBar('Arms Fat', segF.leftArm, segF.rightArm, 'kg')}
                    {renderBalanceBar('Legs Fat', segF.leftLeg, segF.rightLeg, 'kg')}
                    {segF.trunk !== undefined && (
                      <div className="flex justify-between text-xs px-2 py-1 rounded-lg bg-muted/50">
                        <span className="text-muted-foreground font-semibold">Trunk Fat</span>
                        <span className="font-mono font-bold">{segF.trunk.toFixed(2)} kg</span>
                      </div>
                    )}
                  </div>
                )}
              </CardContent>
            </Card>
          )}

          {hasGirths && (
            <Card className="border-border bg-card">
              <CardContent className="p-4 space-y-3">
                <h4 className="text-xs font-extrabold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                  <Ruler className="h-3.5 w-3.5 text-cyan-500" />
                  3D Body Circumferences (cm)
                </h4>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {[
                    ['Neck', latest.neck],
                    ['Chest', latest.chest],
                    ['Waist', latest.waist],
                    ['Hips', latest.hips],
                    ['Left Arm', latest.leftArm],
                    ['Right Arm', latest.rightArm],
                    ['Left Thigh', latest.leftThigh],
                    ['Right Thigh', latest.rightThigh],
                    ['Left Calf', latest.leftCalf],
                    ['Right Calf', latest.rightCalf],
                  ]
                    .filter(([, val]) => typeof val === 'number' && val > 0)
                    .map(([label, val]) => (
                      <div key={String(label)} className="rounded-lg border border-border bg-muted/30 p-2 text-center">
                        <div className="text-[10px] text-muted-foreground font-semibold">{label}</div>
                        <div className="text-sm font-black font-mono text-foreground">{val} cm</div>
                      </div>
                    ))}
                </div>
              </CardContent>
            </Card>
          )}
        </div>
      )}

      {/* ─── Side-by-Side Comparison ─── */}
      {records.length >= 2 && scanA && scanB && (
        <Card className="border-border bg-card">
          <CardContent className="p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-xs font-extrabold uppercase tracking-wider text-muted-foreground">
                Side-by-Side Scan Comparison
              </h4>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <select
                  value={scanA.id}
                  onChange={(e) => setCompareA(e.target.value)}
                  className="h-7 rounded-md border border-border bg-background px-2 text-xs font-semibold"
                >
                  {records.map((r) => (
                    <option key={r.id} value={r.id}>
                      A: {fmtDateShort(r.date)} ({r.weight}kg)
                    </option>
                  ))}
                </select>
                <span className="text-muted-foreground font-bold">vs</span>
                <select
                  value={scanB.id}
                  onChange={(e) => setCompareB(e.target.value)}
                  className="h-7 rounded-md border border-border bg-background px-2 text-xs font-semibold"
                >
                  {records.map((r) => (
                    <option key={r.id} value={r.id}>
                      B: {fmtDateShort(r.date)} ({r.weight}kg)
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-border text-muted-foreground">
                    <th className="py-1.5 text-left font-bold">Metric</th>
                    <th className="py-1.5 text-right font-bold">Scan A ({fmtDateShort(scanA.date)})</th>
                    <th className="py-1.5 text-right font-bold">Scan B ({fmtDateShort(scanB.date)})</th>
                    <th className="py-1.5 text-right font-bold">Delta (A - B)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/50">
                  {[
                    { label: 'Weight (kg)', a: scanA.weight, b: scanB.weight, unit: 'kg', inv: true },
                    { label: 'Muscle Mass (kg)', a: scanA.muscleMass, b: scanB.muscleMass, unit: 'kg', inv: false },
                    { label: 'Body Fat (%)', a: scanA.bodyFat, b: scanB.bodyFat, unit: '%', inv: true },
                    { label: 'Visceral Fat', a: scanA.visceralFatLevel, b: scanB.visceralFatLevel, unit: '', inv: true },
                    { label: 'BMR (kcal)', a: scanA.bmr, b: scanB.bmr, unit: ' kcal', inv: false },
                    { label: 'Body Score', a: scanA.inbodyScore, b: scanB.inbodyScore, unit: ' pts', inv: false },
                    { label: 'Posture Score', a: scanA.postureScore, b: scanB.postureScore, unit: ' pts', inv: false },
                    { label: 'Waist (cm)', a: scanA.waist, b: scanB.waist, unit: ' cm', inv: true },
                  ]
                    .filter((row) => row.a !== undefined || row.b !== undefined)
                    .map((row) => {
                      const delta =
                        typeof row.a === 'number' && typeof row.b === 'number'
                          ? Math.round((row.a - row.b) * 10) / 10
                          : 0;
                      return (
                        <tr key={row.label}>
                          <td className="py-1.5 font-semibold text-foreground">{row.label}</td>
                          <td className="py-1.5 text-right font-mono">{row.a ?? '—'}</td>
                          <td className="py-1.5 text-right font-mono text-muted-foreground">{row.b ?? '—'}</td>
                          <td className="py-1.5 text-right">{delta ? renderDelta(delta, row.unit, row.inv) : <span className="text-muted-foreground">—</span>}</td>
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}

      {/* ─── Life Changer Roadmap (Full view) ─── */}
      {!compact && roadmap && (
        <Card className="border-emerald-500/30 bg-gradient-to-br from-card via-card to-emerald-500/5">
          <CardContent className="p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-emerald-500" />
                <h4 className="text-xs sm:text-sm font-black">Transformation Roadmap — {roadmap.goalLabel}</h4>
              </div>
              <div className="flex items-center gap-1 bg-muted/60 p-1 rounded-xl border border-border">
                {([
                  { id: 'lean_cut', label: 'Lean Cut' },
                  { id: 'recomp', label: 'Recomp' },
                  { id: 'lean_bulk', label: 'Lean Bulk' },
                ] as const).map((g) => (
                  <button
                    key={g.id}
                    type="button"
                    onClick={() => setLifeGoal(g.id)}
                    className={`px-2 py-0.5 rounded-lg text-[10px] font-bold transition-colors ${
                      lifeGoal === g.id ? 'bg-background text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    {g.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
              {roadmap.milestones.map((m) => (
                <div key={m.week} className="rounded-xl border border-border bg-background/70 p-2.5 text-xs space-y-1">
                  <div className="flex items-center justify-between">
                    <Badge variant="secondary" className="text-[10px] font-mono">Wk {m.week}</Badge>
                    <span className="text-[10px] font-bold text-emerald-500">{m.projectedBodyFatPct}% BF</span>
                  </div>
                  <div className="font-bold text-foreground">{m.label}</div>
                  <div className="text-[11px] text-muted-foreground">{m.projectedWeightKg}kg · {m.projectedMuscleKg}kg SMM</div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {/* ─── Scan History Timeline ─── */}
      {records.length > 0 && (
        <div className="space-y-2">
          <h4 className="text-xs font-extrabold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
            <Calendar className="h-3.5 w-3.5" />
            All Scans ({records.length})
          </h4>
          <div className="space-y-1.5 max-h-72 overflow-y-auto pr-1">
            {records.map((r) => (
              <div
                key={r.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card p-2.5 text-xs"
              >
                <div className="space-y-0.5 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-mono font-black text-foreground">{r.weight} kg</span>
                    {sourceBadge(r.source)}
                    {r.inbodyScore !== undefined && (
                      <Badge variant="outline" className="text-[9px] h-4 px-1.5 border-cyan-500/40 text-cyan-600 dark:text-cyan-300">
                        Score {r.inbodyScore}
                      </Badge>
                    )}
                    {r.postureScore !== undefined && (
                      <Badge variant="outline" className="text-[9px] h-4 px-1.5 border-purple-500/40 text-purple-600 dark:text-purple-300">
                        Posture {r.postureScore}
                      </Badge>
                    )}
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    {fmtDateShort(r.date)}
                    {r.muscleMass !== undefined ? ` · ${r.muscleMass}kg SMM` : ''}
                    {r.bodyFat !== undefined ? ` · ${r.bodyFat}% PBF` : ''}
                    {r.visceralFatLevel !== undefined ? ` · VF ${r.visceralFatLevel}` : ''}
                    {r.bmr !== undefined ? ` · ${r.bmr} kcal` : ''}
                    {r.notes ? ` · ${r.notes}` : ''}
                  </p>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {r.visbodyNumericId && (
                    <>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-7 px-2 text-[10px] font-bold text-cyan-600 dark:text-cyan-300"
                        onClick={() => handleOpenVisbodyLink(r.visbodyNumericId!, 'pdf')}
                      >
                        <FileText className="h-3 w-3 mr-1" /> PDF
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-7 px-2 text-[10px] font-bold text-purple-600 dark:text-purple-300"
                        onClick={() => handleOpenVisbodyLink(r.visbodyNumericId!, 'html')}
                      >
                        <Box className="h-3 w-3 mr-1" /> 3D
                      </Button>
                    </>
                  )}
                  {allowUnlink && r.source === 'visbody' && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-7 px-2 text-[10px] font-bold text-muted-foreground hover:text-rose-500"
                      title="Unlink mis-matched Visbody scan"
                      onClick={() => handleUnlink(r.id)}
                    >
                      <Unlink className="h-3 w-3" />
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
