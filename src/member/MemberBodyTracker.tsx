import React, { useState, useEffect, useMemo } from 'react';
import { Client } from '../types';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import {
  Scale,
  Plus,
  Ruler,
  Percent,
  Calendar,
  Target,
  ArrowDown,
  ArrowUp,
  Minus,
  Sparkles,
  MessageCircle,
  Trophy,
  Flame,
  AlertTriangle,
  FileText,
  Box,
  Loader2,
  Activity,
} from 'lucide-react';
import { db, getTenantId } from '../firebase';
import { collection, query, where, getDocs } from 'firebase/firestore';
import { format, parseISO } from 'date-fns';
import {
  InBodyScanRecord,
  parseInBodyTextReport,
  computeInBodyTransformation,
  buildWhatsAppInBodyReportUrl,
} from '../utils/inbodyParser';
import {
  fetchVisbodyScanLinks,
  saveManualInBodyScan,
} from '../services/visbodyService';
import {
  buildLifeChangerRoadmap,
  parseVisbodyPayload,
  type LifeChangerGoal,
} from '../utils/visbodyLifeChanger';
import { openWhatsAppUrl } from '../utils/whatsappTemplates';

export default function MemberBodyTracker({
  client,
  clubName = 'STRIKE',
  onBookInBody,
}: {
  client: Client | null;
  clubName?: string;
  onBookInBody?: () => void;
}) {
  const isInzan = getTenantId() === 'inzanathletics' || clubName.toLowerCase().includes('inzan');
  const [records, setRecords] = useState<InBodyScanRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [ocrPasteText, setOcrPasteText] = useState('');
  const [lifeChangerGoal, setLifeChangerGoal] = useState<LifeChangerGoal>('recomp');
  const [loadingVisbodyLink, setLoadingVisbodyLink] = useState<string | null>(null);
  const [form, setForm] = useState({
    weight: '',
    bodyFat: '',
    muscleMass: '',
    bodyFatMass: '',
    bmi: '',
    visceralFatLevel: '',
    bmr: '',
    inbodyScore: '',
    waist: '',
    chest: '',
    arms: '',
    notes: '',
  });

  useEffect(() => {
    if (!client?.id) {
      setLoading(false);
      return;
    }
    loadRecords();
  }, [client?.id]);

  const loadRecords = async () => {
    if (!client?.id) return;
    try {
      const snap = await getDocs(
        query(collection(db, 'bodyRecords'), where('memberId', '==', client.id))
      );
      const data = snap.docs
        .map((d) => ({ id: d.id, ...d.data() } as InBodyScanRecord))
        .filter((r) => r.linkStatus !== 'unmatched')
        .sort((a, b) => (b.date || '').localeCompare(a.date || ''));
      setRecords(data);
    } catch (err) {
      console.error('Failed to load body records:', err);
    } finally {
      setLoading(false);
    }
  };

  const handleParseInBodyText = (raw: string) => {
    setOcrPasteText(raw);
    const parsed = isInzan ? parseVisbodyPayload(raw) : parseInBodyTextReport(raw);
    setForm((prev) => ({
      ...prev,
      weight: parsed.weight !== undefined ? String(parsed.weight) : prev.weight,
      muscleMass: parsed.muscleMass !== undefined ? String(parsed.muscleMass) : prev.muscleMass,
      bodyFat: parsed.bodyFat !== undefined ? String(parsed.bodyFat) : prev.bodyFat,
      bodyFatMass: parsed.bodyFatMass !== undefined ? String(parsed.bodyFatMass) : prev.bodyFatMass,
      bmi: parsed.bmi !== undefined ? String(parsed.bmi) : prev.bmi,
      visceralFatLevel:
        parsed.visceralFatLevel !== undefined ? String(parsed.visceralFatLevel) : prev.visceralFatLevel,
      bmr: parsed.bmr !== undefined ? String(parsed.bmr) : prev.bmr,
      inbodyScore: parsed.inbodyScore !== undefined ? String(parsed.inbodyScore) : prev.inbodyScore,
    }));
  };

  const handleSave = async () => {
    if (!client?.id || !form.weight) return;
    setIsSaving(true);
    try {
      await saveManualInBodyScan(
        client.id,
        {
          date: new Date().toISOString(),
          weight: Number(form.weight),
          bodyFat: form.bodyFat ? Number(form.bodyFat) : undefined,
          muscleMass: form.muscleMass ? Number(form.muscleMass) : undefined,
          bodyFatMass: form.bodyFatMass ? Number(form.bodyFatMass) : undefined,
          bmi: form.bmi ? Number(form.bmi) : undefined,
          visceralFatLevel: form.visceralFatLevel ? Number(form.visceralFatLevel) : undefined,
          bmr: form.bmr ? Number(form.bmr) : undefined,
          inbodyScore: form.inbodyScore ? Number(form.inbodyScore) : undefined,
          waist: form.waist ? Number(form.waist) : undefined,
          chest: form.chest ? Number(form.chest) : undefined,
          arms: form.arms ? Number(form.arms) : undefined,
          notes: form.notes || undefined,
          source: 'manual',
        },
        client.name
      );
      setForm({
        weight: '',
        bodyFat: '',
        muscleMass: '',
        bodyFatMass: '',
        bmi: '',
        visceralFatLevel: '',
        bmr: '',
        inbodyScore: '',
        waist: '',
        chest: '',
        arms: '',
        notes: '',
      });
      setOcrPasteText('');
      setShowForm(false);
      await loadRecords();
    } catch (err) {
      console.error('Failed to save record:', err);
    } finally {
      setIsSaving(false);
    }
  };

  const transformation = useMemo(() => computeInBodyTransformation(records), [records]);
  const lifeChangerRoadmap = useMemo(() => {
    if (!isInzan || !transformation.latest) return null;
    return buildLifeChangerRoadmap(transformation.latest, lifeChangerGoal);
  }, [isInzan, transformation.latest, lifeChangerGoal]);
  const whatsappReportUrl = useMemo(() => {
    if (!client) return null;
    return buildWhatsAppInBodyReportUrl({
      clientName: client.name,
      clientPhone: client.phone,
      summary: transformation,
      clubName,
    });
  }, [client, transformation, clubName]);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary" />
      </div>
    );
  }

  const latest = transformation.latest;
  const { weightDelta: weightChange, bodyFatDelta: fatChange, muscleDelta: muscleChange, scoreDelta } =
    transformation.vsPrevious;

  return (
    <div className="space-y-4 animate-in fade-in slide-in-from-bottom-4 duration-300">
      {/* ─── Hero Stats ─── */}
      <div className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-cyan-500/15 via-cyan-500/5 to-transparent border border-cyan-500/25 p-4 sm:p-5">
        <div className="absolute top-0 right-0 w-36 h-36 bg-cyan-500/5 rounded-full -translate-y-10 translate-x-10 pointer-events-none" />

        <div className="relative z-10 space-y-4">
          {/* Header */}
          <div className="flex items-start gap-3">
            <div className="p-2.5 bg-cyan-500/15 rounded-xl border border-cyan-500/20 shrink-0">
              <Scale className="h-5 w-5 text-cyan-400" />
            </div>
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-xs font-extrabold uppercase tracking-wider text-cyan-600 dark:text-cyan-400 leading-snug">
                  {isInzan ? 'Visbody / InBody Composition' : 'InBody 270/570 Composition'}
                </h3>
                {latest && (
                  <Badge
                    variant="outline"
                    className="text-[10px] font-mono border-cyan-500/35 bg-cyan-500/10 text-cyan-600 dark:text-cyan-300 whitespace-nowrap"
                  >
                    {latest.source === 'visbody' ? 'Visbody-M60' : 'Scan'}
                    {latest.date
                      ? (() => {
                          try {
                            return ` · ${format(parseISO(latest.date), 'dd MMM yyyy')}`;
                          } catch {
                            return '';
                          }
                        })()
                      : ''}
                  </Badge>
                )}
              </div>
              <p className="text-xs text-muted-foreground leading-snug">
                {transformation.coachingHeadline}
              </p>
            </div>
          </div>

          {/* Balanced 2x2 KPI Grid (fits cleanly inside mobile & desktop Member Portal column) */}
          {latest ? (
            <div className="grid grid-cols-2 gap-2.5">
              <div className="min-w-0 p-3.5 bg-card/80 rounded-xl border border-border/80 flex flex-col items-center justify-center text-center">
                <div className="flex items-baseline justify-center gap-1 whitespace-nowrap">
                  <span className="text-2xl font-black tabular-nums tracking-tight text-foreground">
                    {latest.weight}
                  </span>
                  <span className="text-xs font-semibold text-muted-foreground">kg</span>
                </div>
                <p className="text-[10px] text-muted-foreground font-bold uppercase tracking-wider mt-1">
                  Weight
                </p>
                {weightChange !== 0 && (
                  <Badge
                    className={`mt-1.5 text-[9px] font-bold ${
                      weightChange < 0
                        ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/25'
                        : 'bg-secondary text-muted-foreground border-border'
                    }`}
                  >
                    {weightChange > 0 ? <ArrowUp className="h-2.5 w-2.5 mr-0.5" /> : <ArrowDown className="h-2.5 w-2.5 mr-0.5" />}
                    {Math.abs(weightChange).toFixed(1)} kg
                  </Badge>
                )}
              </div>

              <div className="min-w-0 p-3.5 bg-card/80 rounded-xl border border-border/80 flex flex-col items-center justify-center text-center">
                <div className="flex items-baseline justify-center gap-1 whitespace-nowrap">
                  <span className="text-2xl font-black tabular-nums tracking-tight text-foreground">
                    {latest.muscleMass || '—'}
                  </span>
                  <span className="text-xs font-semibold text-muted-foreground">kg</span>
                </div>
                <p className="text-[10px] text-muted-foreground font-bold uppercase tracking-wider mt-1">
                  Muscle (SMM)
                </p>
                {muscleChange !== 0 && (
                  <Badge
                    className={`mt-1.5 text-[9px] font-bold ${
                      muscleChange > 0
                        ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/25'
                        : 'bg-secondary text-muted-foreground border-border'
                    }`}
                  >
                    {muscleChange > 0 ? '+' : ''}
                    {muscleChange.toFixed(1)} kg
                  </Badge>
                )}
              </div>

              <div className="min-w-0 p-3.5 bg-card/80 rounded-xl border border-border/80 flex flex-col items-center justify-center text-center">
                <div className="flex items-baseline justify-center gap-1 whitespace-nowrap">
                  <span className="text-2xl font-black tabular-nums tracking-tight text-foreground">
                    {latest.bodyFat || '—'}
                  </span>
                  <span className="text-xs font-semibold text-muted-foreground">%</span>
                </div>
                <p className="text-[10px] text-muted-foreground font-bold uppercase tracking-wider mt-1">
                  Body Fat (PBF)
                </p>
                {fatChange !== 0 && (
                  <Badge
                    className={`mt-1.5 text-[9px] font-bold ${
                      fatChange < 0
                        ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/25'
                        : 'bg-secondary text-muted-foreground border-border'
                    }`}
                  >
                    {fatChange > 0 ? '+' : ''}
                    {fatChange.toFixed(1)}%
                  </Badge>
                )}
              </div>

              <div className="min-w-0 p-3.5 bg-card/80 rounded-xl border border-cyan-500/30 flex flex-col items-center justify-center text-center">
                <div className="flex items-baseline justify-center gap-0.5 whitespace-nowrap">
                  <span className="text-2xl font-black tabular-nums tracking-tight text-cyan-600 dark:text-cyan-400">
                    {latest.inbodyScore || '—'}
                  </span>
                  <span className="text-xs font-semibold text-muted-foreground">/100</span>
                </div>
                <p className="text-[10px] text-muted-foreground font-bold uppercase tracking-wider mt-1">
                  Body Score
                </p>
                {scoreDelta !== 0 && (
                  <Badge className="mt-1.5 text-[9px] font-bold bg-cyan-500/15 text-cyan-400 border-cyan-500/30">
                    {scoreDelta > 0 ? '+' : ''}
                    {scoreDelta} pts
                  </Badge>
                )}
              </div>
            </div>
          ) : (
            <p className="text-xs text-muted-foreground text-center py-4 italic">
              No InBody composition records yet. Tap &ldquo;Log Scan&rdquo; to start tracking!
            </p>
          )}

          {/* Clean Action Bar */}
          <div className="flex flex-wrap items-center gap-2">
            {isInzan && latest?.visbodyNumericId && (
              <>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={loadingVisbodyLink === 'hero-pdf'}
                  onClick={async () => {
                    setLoadingVisbodyLink('hero-pdf');
                    try {
                      const links = await fetchVisbodyScanLinks(latest.visbodyNumericId!).catch(() => null);
                      if (links?.pdfUrl) window.open(links.pdfUrl, '_blank', 'noopener,noreferrer');
                    } finally {
                      setLoadingVisbodyLink(null);
                    }
                  }}
                  className="min-h-[38px] px-3 text-xs font-bold border-cyan-500/40 bg-cyan-500/10 text-cyan-600 dark:text-cyan-300 hover:bg-cyan-500/20 whitespace-nowrap"
                >
                  {loadingVisbodyLink === 'hero-pdf' ? (
                    <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
                  ) : (
                    <FileText className="h-3.5 w-3.5 mr-1.5" />
                  )}
                  PDF Report
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={loadingVisbodyLink === 'hero-3d'}
                  onClick={async () => {
                    setLoadingVisbodyLink('hero-3d');
                    try {
                      const links = await fetchVisbodyScanLinks(latest.visbodyNumericId!).catch(() => null);
                      if (links?.htmlUrl) window.open(links.htmlUrl, '_blank', 'noopener,noreferrer');
                    } finally {
                      setLoadingVisbodyLink(null);
                    }
                  }}
                  className="min-h-[38px] px-3 text-xs font-bold border-purple-500/40 bg-purple-500/10 text-purple-600 dark:text-purple-300 hover:bg-purple-500/20 whitespace-nowrap"
                >
                  {loadingVisbodyLink === 'hero-3d' ? (
                    <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
                  ) : (
                    <Box className="h-3.5 w-3.5 mr-1.5" />
                  )}
                  3D Body View
                </Button>
              </>
            )}
            {whatsappReportUrl && (
              <a
                href={whatsappReportUrl}
                target="whatsapp_crm"
                onClick={(e) => {
                  e.preventDefault();
                  openWhatsAppUrl(whatsappReportUrl);
                }}
                className="inline-flex items-center justify-center gap-1.5 min-h-[38px] px-3 rounded-lg text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-white shadow-xs transition-colors whitespace-nowrap"
                title="Send InBody Transformation Report via WhatsApp"
              >
                <MessageCircle className="h-3.5 w-3.5 shrink-0" />
                WhatsApp Report
              </a>
            )}
            {onBookInBody && (
              <Button
                type="button"
                size="sm"
                onClick={onBookInBody}
                className="min-h-[38px] px-3 text-xs font-bold bg-cyan-500 hover:bg-cyan-400 text-zinc-950 whitespace-nowrap"
              >
                <Calendar className="h-3.5 w-3.5 mr-1.5" />
                Book InBody
              </Button>
            )}
            <Button
              size="sm"
              className="min-h-[38px] px-3 text-xs font-bold whitespace-nowrap ml-auto"
              onClick={() => setShowForm(!showForm)}
            >
              {showForm ? <Minus className="h-3.5 w-3.5 mr-1" /> : <Plus className="h-3.5 w-3.5 mr-1" />}
              {showForm ? 'Cancel' : 'Log Scan'}
            </Button>
          </div>

          {transformation.coachingAlerts.map((alertText, i) => (
            <div
              key={i}
              className="flex items-center gap-2 rounded-xl bg-amber-500/10 border border-amber-500/25 px-3 py-2 text-xs text-amber-700 dark:text-amber-300 font-medium"
            >
              <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-500" />
              <span>{alertText}</span>
            </div>
          ))}
        </div>
      </div>

      {/* ─── Log Form ─── */}
      {showForm && (
        <Card className="border-cyan-500/25 bg-cyan-500/5">
          <CardContent className="p-4 space-y-3">
            {/* Smart InBody Text / OCR Parser */}
            <div className="rounded-xl border border-cyan-500/30 bg-background/80 p-3 space-y-1.5">
              <Label className="text-[10px] font-extrabold uppercase tracking-wider text-cyan-600 dark:text-cyan-400 flex items-center gap-1.5">
                <Sparkles className="h-3.5 w-3.5" />
                {isInzan
                  ? 'Smart Visbody JSON / InBody Sheet Auto-Fill (Optional)'
                  : 'Smart InBody Sheet Text / OCR Auto-Fill (Optional)'}
              </Label>
              <Input
                value={ocrPasteText}
                onChange={(e) => handleParseInBodyText(e.target.value)}
                placeholder={
                  isInzan
                    ? 'Paste Visbody JSON or text report e.g. {"weight":78.4,"pbf":14.8,"smm":36.2} or Weight: 78.4 kg...'
                    : 'Paste InBody summary text e.g. Weight: 78.4 kg SMM: 36.2 PBF: 14.8% Score: 84 BMR: 1850 Visceral Fat: 5'
                }
                className="h-8 text-xs bg-background"
              />
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="space-y-1">
                <Label className="text-[10px] font-bold">Weight (kg) *</Label>
                <Input
                  type="number"
                  step="0.1"
                  value={form.weight}
                  onChange={(e) => setForm((f) => ({ ...f, weight: e.target.value }))}
                  placeholder="75.5"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-[10px] font-bold">Muscle Mass SMM (kg)</Label>
                <Input
                  type="number"
                  step="0.1"
                  value={form.muscleMass}
                  onChange={(e) => setForm((f) => ({ ...f, muscleMass: e.target.value }))}
                  placeholder="34.2"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-[10px] font-bold">Body Fat PBF (%)</Label>
                <Input
                  type="number"
                  step="0.1"
                  value={form.bodyFat}
                  onChange={(e) => setForm((f) => ({ ...f, bodyFat: e.target.value }))}
                  placeholder="16.5"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-[10px] font-bold">InBody Score (0–100)</Label>
                <Input
                  type="number"
                  value={form.inbodyScore}
                  onChange={(e) => setForm((f) => ({ ...f, inbodyScore: e.target.value }))}
                  placeholder="82"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-[10px] font-bold">Body Fat Mass (kg)</Label>
                <Input
                  type="number"
                  step="0.1"
                  value={form.bodyFatMass}
                  onChange={(e) => setForm((f) => ({ ...f, bodyFatMass: e.target.value }))}
                  placeholder="12.4"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-[10px] font-bold">Visceral Fat (1–20)</Label>
                <Input
                  type="number"
                  value={form.visceralFatLevel}
                  onChange={(e) => setForm((f) => ({ ...f, visceralFatLevel: e.target.value }))}
                  placeholder="6"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-[10px] font-bold">BMR (kcal/day)</Label>
                <Input
                  type="number"
                  value={form.bmr}
                  onChange={(e) => setForm((f) => ({ ...f, bmr: e.target.value }))}
                  placeholder="1820"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-[10px] font-bold">BMI</Label>
                <Input
                  type="number"
                  step="0.1"
                  value={form.bmi}
                  onChange={(e) => setForm((f) => ({ ...f, bmi: e.target.value }))}
                  placeholder="24.2"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-[10px] font-bold">Waist (cm)</Label>
                <Input
                  type="number"
                  step="0.5"
                  value={form.waist}
                  onChange={(e) => setForm((f) => ({ ...f, waist: e.target.value }))}
                  placeholder="80"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-[10px] font-bold">Chest (cm)</Label>
                <Input
                  type="number"
                  step="0.5"
                  value={form.chest}
                  onChange={(e) => setForm((f) => ({ ...f, chest: e.target.value }))}
                  placeholder="102"
                />
              </div>
              <div className="space-y-1 sm:col-span-2">
                <Label className="text-[10px] font-bold">Coach / Nutritionist Notes</Label>
                <Input
                  value={form.notes}
                  onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
                  placeholder="e.g. Fasted morning InBody 270 scan"
                />
              </div>
            </div>
            <Button className="w-full font-bold" onClick={handleSave} disabled={isSaving || !form.weight}>
              {isSaving ? 'Saving Scan...' : 'Save InBody Scan Record'}
            </Button>
          </CardContent>
        </Card>
      )}

      {/* ─── Secondary Metrics Row ─── */}
      {latest &&
        (latest.visceralFatLevel || latest.bmr || latest.bmi || latest.waist || latest.chest) && (
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
            {latest.visceralFatLevel && (
              <div className="p-3 rounded-xl bg-card/60 border border-border/70 flex flex-col items-center justify-center text-center min-w-0">
                <Trophy className="h-4 w-4 text-amber-500 mb-1" />
                <p className="text-lg font-black tabular-nums leading-none">{latest.visceralFatLevel}</p>
                <p className="text-[10px] text-muted-foreground font-semibold mt-1">Visceral Fat</p>
              </div>
            )}
            {latest.bmr && (
              <div className="p-3 rounded-xl bg-card/60 border border-border/70 flex flex-col items-center justify-center text-center min-w-0">
                <Flame className="h-4 w-4 text-orange-500 mb-1" />
                <p className="text-lg font-black tabular-nums leading-none">
                  {latest.bmr}
                  <span className="text-[10px] font-medium text-muted-foreground ml-0.5">kcal</span>
                </p>
                <p className="text-[10px] text-muted-foreground font-semibold mt-1">BMR</p>
              </div>
            )}
            {latest.bmi && (
              <div className="p-3 rounded-xl bg-card/60 border border-border/70 flex flex-col items-center justify-center text-center min-w-0">
                <Percent className="h-4 w-4 text-cyan-500 mb-1" />
                <p className="text-lg font-black tabular-nums leading-none">{latest.bmi}</p>
                <p className="text-[10px] text-muted-foreground font-semibold mt-1">BMI</p>
              </div>
            )}
            {latest.waist && (
              <div className="p-3 rounded-xl bg-card/60 border border-border/70 flex flex-col items-center justify-center text-center min-w-0">
                <Ruler className="h-4 w-4 text-muted-foreground mb-1" />
                <p className="text-lg font-black tabular-nums leading-none">
                  {latest.waist}
                  <span className="text-[10px] font-medium text-muted-foreground ml-0.5">cm</span>
                </p>
                <p className="text-[10px] text-muted-foreground font-semibold mt-1">Waist</p>
              </div>
            )}
            {latest.chest && (
              <div className="p-3 rounded-xl bg-card/60 border border-border/70 flex flex-col items-center justify-center text-center min-w-0">
                <Target className="h-4 w-4 text-muted-foreground mb-1" />
                <p className="text-lg font-black tabular-nums leading-none">
                  {latest.chest}
                  <span className="text-[10px] font-medium text-muted-foreground ml-0.5">cm</span>
                </p>
                <p className="text-[10px] text-muted-foreground font-semibold mt-1">Chest</p>
              </div>
            )}
            {latest.postureScore && (
              <div className="p-3 rounded-xl bg-card/60 border border-purple-500/25 flex flex-col items-center justify-center text-center min-w-0">
                <Activity className="h-4 w-4 text-purple-400 mb-1" />
                <p className="text-lg font-black tabular-nums leading-none text-purple-400">
                  {latest.postureScore}
                  <span className="text-[10px] font-medium text-muted-foreground">/100</span>
                </p>
                <p className="text-[10px] text-muted-foreground font-semibold mt-1">Posture</p>
              </div>
            )}
          </div>
        )}

      {/* ─── "The Life Changer" — Visual Physique Roadmap (INZAN ONLY) ─── */}
      {isInzan && (
        <Card className="rounded-2xl border-emerald-500/30 bg-gradient-to-br from-card via-card to-emerald-500/5">
          <CardContent className="p-4 sm:p-5 space-y-4">
            <div className="space-y-3">
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <Sparkles className="h-4 w-4 text-emerald-500 shrink-0" />
                  <h3 className="text-sm font-black tracking-tight leading-snug">
                    &ldquo;The Life Changer&rdquo; — Physique Roadmap
                  </h3>
                  <Badge
                    variant="outline"
                    className="text-[10px] border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-300 whitespace-nowrap"
                  >
                    {records.some((r) => r.source === 'visbody') ? 'Visbody-M60 Live' : 'Visbody Sync Active'}
                  </Badge>
                </div>
                <p className="text-xs text-muted-foreground leading-snug">
                  Personalized 16-week physique roadmap powered by your live Visbody-M60 &amp; InBody scans.
                </p>
              </div>

              {/* Dedicated full-width goal switcher — zero wrapping */}
              <div className="grid grid-cols-3 gap-1 bg-muted/60 p-1 rounded-xl border border-border/70">
                {(
                  [
                    { id: 'lean_cut', label: 'Lean Cut' },
                    { id: 'recomp', label: 'Recomp' },
                    { id: 'lean_bulk', label: 'Lean Bulk' },
                  ] as const
                ).map((g) => (
                  <button
                    key={g.id}
                    type="button"
                    onClick={() => setLifeChangerGoal(g.id)}
                    className={`min-h-[38px] px-2 rounded-lg text-xs font-bold whitespace-nowrap transition-all ${
                      lifeChangerGoal === g.id
                        ? 'bg-background text-foreground shadow-sm border border-border/60'
                        : 'text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    {g.label}
                  </button>
                ))}
              </div>
            </div>

            {lifeChangerRoadmap ? (
              <>
                {/* Stacked horizontal target summary rows — zero line wrapping */}
                <div className="grid grid-cols-1 gap-2">
                  <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl border border-border/80 bg-background/80">
                    <span className="text-[11px] uppercase tracking-wider font-bold text-muted-foreground">
                      Weight Path
                    </span>
                    <span className="flex items-center gap-2 whitespace-nowrap tabular-nums">
                      <span className="font-black text-sm text-foreground">
                        {lifeChangerRoadmap.currentWeightKg} → {lifeChangerRoadmap.targetWeightKg} kg
                      </span>
                      <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-muted text-muted-foreground">
                        {(lifeChangerRoadmap.targetWeightKg - lifeChangerRoadmap.currentWeightKg) > 0 ? '+' : ''}
                        {(lifeChangerRoadmap.targetWeightKg - lifeChangerRoadmap.currentWeightKg).toFixed(1)} kg
                      </span>
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl border border-emerald-500/25 bg-background/80">
                    <span className="text-[11px] uppercase tracking-wider font-bold text-muted-foreground">
                      Body Fat % Path
                    </span>
                    <span className="flex items-center gap-2 whitespace-nowrap tabular-nums">
                      <span className="font-black text-sm text-emerald-500">
                        {lifeChangerRoadmap.currentBodyFatPct}% → {lifeChangerRoadmap.targetBodyFatPct}%
                      </span>
                      <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-400">
                        {(lifeChangerRoadmap.targetBodyFatPct - lifeChangerRoadmap.currentBodyFatPct) > 0 ? '+' : ''}
                        {(lifeChangerRoadmap.targetBodyFatPct - lifeChangerRoadmap.currentBodyFatPct).toFixed(1)}%
                      </span>
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl border border-cyan-500/25 bg-background/80">
                    <span className="text-[11px] uppercase tracking-wider font-bold text-muted-foreground">
                      Muscle (SMM) Path
                    </span>
                    <span className="flex items-center gap-2 whitespace-nowrap tabular-nums">
                      <span className="font-black text-sm text-cyan-500">
                        {lifeChangerRoadmap.currentMuscleKg} → {lifeChangerRoadmap.targetMuscleKg} kg
                      </span>
                      <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-400">
                        {(lifeChangerRoadmap.targetMuscleKg - lifeChangerRoadmap.currentMuscleKg) > 0 ? '+' : ''}
                        {(lifeChangerRoadmap.targetMuscleKg - lifeChangerRoadmap.currentMuscleKg).toFixed(1)} kg
                      </span>
                    </span>
                  </div>
                </div>

                {/* Spacious 2x2 phase timeline cards */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {lifeChangerRoadmap.milestones.map((m) => (
                    <div
                      key={m.week}
                      className="p-3 rounded-xl border border-border/80 bg-background/60 flex flex-col gap-1.5 min-w-0"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <Badge variant="secondary" className="text-[10px] font-mono whitespace-nowrap">
                          Week {m.week}
                        </Badge>
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-400 border border-emerald-500/25 whitespace-nowrap">
                          {m.projectedBodyFatPct}% BF
                        </span>
                      </div>
                      <div className="text-xs font-extrabold text-foreground leading-snug">
                        {m.label}
                      </div>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-mono text-foreground/85">
                        <span>{m.projectedWeightKg} kg</span>
                        <span className="text-muted-foreground">·</span>
                        <span className="text-cyan-400">{m.projectedMuscleKg} kg SMM</span>
                      </div>
                      <p className="text-[11px] text-muted-foreground leading-relaxed">{m.focus}</p>
                    </div>
                  ))}
                </div>
              </>
            ) : (
              <div className="p-4 rounded-xl border bg-background/60 text-xs text-muted-foreground">
                Log your first Visbody or InBody scan above to generate your personalized 4-phase &ldquo;Life Changer&rdquo; transformation roadmap.
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* ─── History ─── */}
      {records.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-xs font-extrabold uppercase tracking-widest text-muted-foreground flex items-center gap-2">
            <Calendar className="h-3.5 w-3.5" /> InBody Scan History ({records.length})
          </h3>

          <div className="space-y-2 max-h-72 overflow-y-auto pr-0.5">
            {records.map((r, idx) => {
              const prev = records[idx + 1];
              const wDiff = prev ? r.weight - prev.weight : 0;
              return (
                <div
                  key={r.id}
                  className="p-3 rounded-xl bg-card/60 border border-border/70 text-xs flex flex-col gap-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <p className="font-black font-mono text-sm tabular-nums">{r.weight} kg</p>
                      {r.source === 'visbody' && (
                        <Badge variant="outline" className="text-[9px] h-5 px-1.5 border-cyan-500/40 bg-cyan-500/10 text-cyan-600 dark:text-cyan-300">
                          Visbody-M60
                        </Badge>
                      )}
                      {r.inbodyScore && (
                        <Badge variant="outline" className="text-[9px] h-5 px-1.5 border-cyan-500/40 text-cyan-600 dark:text-cyan-300">
                          Score {r.inbodyScore}/100
                        </Badge>
                      )}
                      {r.postureScore && (
                        <Badge variant="outline" className="text-[9px] h-5 px-1.5 border-purple-500/40 text-purple-600 dark:text-purple-300">
                          Posture {r.postureScore}/100
                        </Badge>
                      )}
                    </div>
                    {wDiff !== 0 && (
                      <Badge
                        className={`text-[9px] font-bold ${
                          wDiff < 0
                            ? 'bg-emerald-500/10 text-emerald-400'
                            : 'bg-secondary text-muted-foreground'
                        }`}
                      >
                        {wDiff > 0 ? '+' : ''}
                        {wDiff.toFixed(1)} kg
                      </Badge>
                    )}
                  </div>

                  <p className="text-[11px] text-muted-foreground">
                    {(() => {
                      try {
                        return format(parseISO(r.date), 'dd MMM yyyy');
                      } catch {
                        return '';
                      }
                    })()}
                    {r.muscleMass ? ` · ${r.muscleMass} kg SMM` : ''}
                    {r.bodyFat ? ` · ${r.bodyFat}% PBF` : ''}
                    {r.visceralFatLevel ? ` · VF ${r.visceralFatLevel}` : ''}
                    {r.bmr ? ` · ${r.bmr} kcal` : ''}
                  </p>

                  {r.visbodyNumericId && isInzan && (
                    <div className="flex flex-wrap items-center gap-2 pt-0.5">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={loadingVisbodyLink === `pdf-${r.id}`}
                        className="min-h-[34px] px-3 text-[11px] font-bold border-cyan-500/35 text-cyan-600 dark:text-cyan-300 hover:bg-cyan-500/10"
                        onClick={async () => {
                          setLoadingVisbodyLink(`pdf-${r.id}`);
                          try {
                            const links = await fetchVisbodyScanLinks(r.visbodyNumericId!).catch(() => null);
                            if (links?.pdfUrl) window.open(links.pdfUrl, '_blank', 'noopener,noreferrer');
                          } finally {
                            setLoadingVisbodyLink(null);
                          }
                        }}
                      >
                        {loadingVisbodyLink === `pdf-${r.id}` ? (
                          <Loader2 className="h-3 w-3 mr-1 animate-spin" />
                        ) : (
                          <FileText className="h-3 w-3 mr-1" />
                        )}
                        PDF Report
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={loadingVisbodyLink === `3d-${r.id}`}
                        className="min-h-[34px] px-3 text-[11px] font-bold border-purple-500/35 text-purple-600 dark:text-purple-300 hover:bg-purple-500/10"
                        onClick={async () => {
                          setLoadingVisbodyLink(`3d-${r.id}`);
                          try {
                            const links = await fetchVisbodyScanLinks(r.visbodyNumericId!).catch(() => null);
                            if (links?.htmlUrl) window.open(links.htmlUrl, '_blank', 'noopener,noreferrer');
                          } finally {
                            setLoadingVisbodyLink(null);
                          }
                        }}
                      >
                        {loadingVisbodyLink === `3d-${r.id}` ? (
                          <Loader2 className="h-3 w-3 mr-1 animate-spin" />
                        ) : (
                          <Box className="h-3 w-3 mr-1" />
                        )}
                        3D Model
                      </Button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
