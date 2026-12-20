import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Phone,
  MessageCircle,
  Sparkles,
  SkipForward,
  Mic,
  MicOff,
  Flame,
  Clock,
  ShieldQuestion,
  CheckCircle2,
  Ban,
  X,
  Copy,
  RefreshCw,
  ChevronLeft,
  RotateCcw,
  PhoneOff,
  Users,
} from 'lucide-react';
import { differenceInDays } from 'date-fns';
import { toast } from 'sonner';
import type { Client, InteractionOutcome } from '../../types';
import { openClickToCallModal } from '../../services/clickToCallService';
import { safeFormatDate, toValidDate } from '../../utils/dateUtils';
import {
  buildSmartSalesWhatsAppUrl,
  OBJECTION_SCRIPTS,
  scoreLeadCloseProbability,
  SmartSalesTemplateId,
} from '../../utils/salesIntelligence';
import {
  evaluateFollowUpTouch,
  evaluateLeadFollowUpExpiry,
  evaluateLeadResponseSla,
  evaluateMandatoryCrmFields,
  INZAN_SALES_BENCHMARKS,
} from '../../utils/salesManualEngine';
import { getLatestLeadNote, isCalledToday } from '../../utils/salesPipelineBuckets';
import { cairoDayKey } from '../../utils/noteMeta';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

export type DialerQueueSource =
  | 'current'
  | 'fresh'
  | 'all_leads'
  | 'follow_ups'
  | 'expired'
  | 'expiring'
  | 'mixed_blitz';

const QUEUE_SOURCE_META: Array<{
  id: DialerQueueSource;
  label: string;
  accent?: string;
}> = [
  { id: 'current', label: 'Current Slot' },
  { id: 'fresh', label: 'New Guests' },
  { id: 'all_leads', label: 'All Leads' },
  { id: 'follow_ups', label: 'Follow-Ups / NA' },
  { id: 'expired', label: 'Expired Members', accent: 'orange' },
  { id: 'expiring', label: 'Expiring ≤14d', accent: 'sky' },
  { id: 'mixed_blitz', label: 'Mixed Blitz', accent: 'emerald' },
];

export interface QuickOutcomeConfig {
  stage: Client['stage'];
  outcome: InteractionOutcome;
  defaultNote: string;
  followUpDays?: number;
  category?: Client['category'];
  interest?: Client['interest'];
  outOfSelection?: boolean;
  objectionsRaised?: string[];
}

interface PowerDialerModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  queue: Client[];
  queues?: Partial<Record<DialerQueueSource, Client[]>>;
  initialSource?: DialerQueueSource;
  onSyncLiveRedgits?: () => Promise<void>;
  syncingRedgits?: boolean;
  repName: string;
  onLogOutcome: (
    lead: Client,
    config: QuickOutcomeConfig,
    noteText?: string,
    followUpDate?: string
  ) => Promise<void>;
  onLogWhatsApp: (lead: Client, templateLabel: string) => Promise<void>;
  onConvertLead: (lead: Client) => void;
}

function formatTimer(seconds: number): string {
  const m = String(Math.floor(seconds / 60)).padStart(2, '0');
  const s = String(seconds % 60).padStart(2, '0');
  return `${m}:${s}`;
}

export const PowerDialerModal: React.FC<PowerDialerModalProps> = ({
  open,
  onOpenChange,
  queue,
  queues,
  initialSource,
  onSyncLiveRedgits,
  syncingRedgits = false,
  repName,
  onLogOutcome,
  onLogWhatsApp,
  onConvertLead,
}) => {
  const [activeSource, setActiveSource] = useState<DialerQueueSource>(initialSource || 'current');
  const [hideCalledToday, setHideCalledToday] = useState(true);
  const [hasPhoneOnly, setHasPhoneOnly] = useState(true);
  const [index, setIndex] = useState(0);
  const [note, setNote] = useState('');
  const [followUpDate, setFollowUpDate] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Live Call Timer & Session Streak
  const [callActive, setCallActive] = useState(false);
  const [callSeconds, setCallSeconds] = useState(0);
  const [sessionCalls, setSessionCalls] = useState(0);
  const [totalSessionSeconds, setTotalSessionSeconds] = useState(0);

  // Bilingual Objection Crusher + Speech-to-Text
  const [lang, setLang] = useState<'ar' | 'en'>('ar');
  const [showObjections, setShowObjections] = useState(true);
  const [expandedObjId, setExpandedObjId] = useState<string>('price');
  const [dialedObjections, setDialedObjections] = useState<string[]>([]);
  const [listening, setListening] = useState(false);
  const recognitionRef = useRef<any>(null);

  useEffect(() => {
    if (!open) {
      setCallActive(false);
      setCallSeconds(0);
      setListening(false);
      if (recognitionRef.current) {
        try {
          recognitionRef.current.stop();
        } catch {
          // ignore
        }
      }
      return;
    }
    if (initialSource) {
      setActiveSource(initialSource);
    } else if ((queue || []).length > 0) {
      setActiveSource('current');
    } else if ((queues?.expired || []).length > 0) {
      setActiveSource('expired');
    } else {
      setActiveSource('mixed_blitz');
    }
    setIndex(0);
    setNote('');
    setFollowUpDate('');
    setDialedObjections([]);
  }, [open, initialSource]);

  useEffect(() => {
    if (!callActive) return;
    const timer = window.setInterval(() => {
      setCallSeconds((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [callActive]);

  const filterQueueItems = useMemo(
    () => (list: Client[]) =>
      (list || []).filter((item) => {
        if (!item || item.isDeleted) return false;
        if (hideCalledToday && isCalledToday(item)) return false;
        if (hasPhoneOnly) {
          const digits = String(item.phone || '').replace(/\D/g, '');
          if (digits.length < 7) return false;
        }
        return true;
      }),
    [hideCalledToday, hasPhoneOnly]
  );

  const resolvedQueues = useMemo<Record<DialerQueueSource, Client[]>>(() => {
    const baseCurrent = queue || [];
    return {
      current: filterQueueItems(queues?.current ?? baseCurrent),
      fresh: filterQueueItems(queues?.fresh ?? []),
      all_leads: filterQueueItems(queues?.all_leads ?? []),
      follow_ups: filterQueueItems(queues?.follow_ups ?? []),
      expired: filterQueueItems(queues?.expired ?? []),
      expiring: filterQueueItems(queues?.expiring ?? []),
      mixed_blitz: filterQueueItems(queues?.mixed_blitz ?? baseCurrent),
    };
  }, [queue, queues, filterQueueItems]);

  const safeQueue = resolvedQueues[activeSource] || resolvedQueues.current || [];
  const clampedIndex = safeQueue.length > 0 ? Math.min(index, safeQueue.length - 1) : 0;
  const currentLead = safeQueue[clampedIndex] || null;
  const upNextQueue = safeQueue.slice(clampedIndex + 1, clampedIndex + 7);
  const currentStatusLower = String(currentLead?.status || '').trim().toLowerCase();
  const isCurrentExpired = currentStatusLower === 'expired';
  const isCurrentExpiring =
    !isCurrentExpired && currentStatusLower !== 'lead' && Boolean(currentLead?.membershipExpiry);
  const currentExpiryDeltaDays = useMemo(() => {
    if (!currentLead?.membershipExpiry) return null;
    const expDate = toValidDate(currentLead.membershipExpiry);
    if (!expDate) return null;
    return differenceInDays(expDate, new Date());
  }, [currentLead?.membershipExpiry]);

  const scoreInfo = useMemo(
    () => (currentLead ? scoreLeadCloseProbability(currentLead) : null),
    [currentLead]
  );
  const touchInfo = useMemo(
    () => (currentLead ? evaluateFollowUpTouch(currentLead) : null),
    [currentLead]
  );
  const slaInfo = useMemo(
    () => (currentLead ? evaluateLeadResponseSla(currentLead) : null),
    [currentLead]
  );
  const crmAudit = useMemo(
    () => (currentLead ? evaluateMandatoryCrmFields(currentLead) : null),
    [currentLead]
  );
  const followUpExpiry = useMemo(
    () => (currentLead ? evaluateLeadFollowUpExpiry(currentLead) : null),
    [currentLead]
  );
  const latestNote = useMemo(
    () => (currentLead ? getLatestLeadNote(currentLead) : null),
    [currentLead]
  );

  const advanceNext = () => {
    setCallActive(false);
    setCallSeconds(0);
    setNote('');
    setFollowUpDate('');
    setDialedObjections([]);
    if (safeQueue.length <= 1) {
      toast.info('Queue cleared for this filter!');
      return;
    }
    setIndex((prev) => (prev + 1 >= safeQueue.length ? 0 : prev + 1));
  };

  const advancePrev = () => {
    setCallActive(false);
    setCallSeconds(0);
    setNote('');
    setFollowUpDate('');
    setDialedObjections([]);
    if (safeQueue.length <= 1) return;
    setIndex((prev) => (prev - 1 < 0 ? safeQueue.length - 1 : prev - 1));
  };

  const handleDialCurrent = () => {
    if (!currentLead) return;
    setCallActive(true);
    setCallSeconds(0);
    openClickToCallModal({
      clientId: currentLead.id,
      memberId: currentLead.memberId,
      name: currentLead.name || 'Lead',
      phone: currentLead.phone || '',
      branch: currentLead.branch,
      source: currentLead.source,
      status: currentLead.status,
    });
  };

  const handleSendSmartWhatsApp = async (tplId: SmartSalesTemplateId) => {
    if (!currentLead) return;
    const url = buildSmartSalesWhatsAppUrl(currentLead, tplId, lang, repName);
    if (!url) {
      toast.error('Lead has no valid phone number.');
      return;
    }
    window.open(url, '_blank', 'noopener,noreferrer');
    await onLogWhatsApp(currentLead, `${tplId} (${lang.toUpperCase()})`);
  };

  const handleCompleteOutcome = async (cfg: QuickOutcomeConfig) => {
    if (!currentLead || submitting) return;
    setSubmitting(true);
    try {
      await onLogOutcome(
        currentLead,
        {
          ...cfg,
          objectionsRaised: dialedObjections.length > 0 ? dialedObjections : undefined,
        },
        note.trim(),
        followUpDate.trim()
      );
      setSessionCalls((c) => c + 1);
      setTotalSessionSeconds((s) => s + callSeconds);
      advanceNext();
    } finally {
      setSubmitting(false);
    }
  };

  const toggleVoiceDictation = () => {
    const SpeechRec =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRec) {
      toast.error('Voice dictation is supported in Chrome / Edge desktop & Android.');
      return;
    }

    if (listening && recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        // ignore
      }
      setListening(false);
      return;
    }

    try {
      const rec = new SpeechRec();
      rec.lang = lang === 'ar' ? 'ar-EG' : 'en-US';
      rec.continuous = false;
      rec.interimResults = false;
      rec.onresult = (ev: any) => {
        const transcript = String(ev?.results?.[0]?.[0]?.transcript || '').trim();
        if (transcript) {
          setNote((prev) => (prev ? `${prev} ${transcript}` : transcript));
        }
      };
      rec.onerror = () => setListening(false);
      rec.onend = () => setListening(false);
      recognitionRef.current = rec;
      setListening(true);
      rec.start();
    } catch {
      setListening(false);
      toast.error('Could not start microphone dictation.');
    }
  };

  // Keyboard shortcuts while Dialer Cockpit is open
  useEffect(() => {
    if (!open || !currentLead) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = String((e.target as HTMLElement | null)?.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select') return;

      const key = e.key.toLowerCase();
      if (key === 'c') {
        e.preventDefault();
        handleDialCurrent();
      } else if (key === 'w') {
        e.preventDefault();
        void handleSendSmartWhatsApp('missed_call');
      } else if (key === 'n' || e.key === 'ArrowRight') {
        e.preventDefault();
        advanceNext();
      } else if (key === 'p' || e.key === 'ArrowLeft') {
        e.preventDefault();
        advancePrev();
      } else if (key === '1') {
        e.preventDefault();
        void handleCompleteOutcome({
          stage: 'Follow Up',
          outcome: 'Interested',
          defaultNote: 'Answered — Follow Up scheduled',
          followUpDays: 1,
        });
      } else if (key === '2') {
        e.preventDefault();
        void handleCompleteOutcome({
          stage: 'Contacted',
          category: 'No answer',
          outcome: 'Not Answered',
          defaultNote: 'No Answer',
        });
      } else if (key === '3') {
        e.preventDefault();
        void handleCompleteOutcome({
          stage: 'Follow Up',
          outcome: 'Interested',
          defaultNote: 'Callback Tomorrow',
          followUpDays: 1,
        });
      } else if (key === '4') {
        e.preventDefault();
        void handleCompleteOutcome({
          stage: 'Trial',
          outcome: 'Scheduled Trial',
          defaultNote: 'Walk-In / Trial Booked',
          followUpDays: 1,
        });
      } else if (key === '5') {
        e.preventDefault();
        onOpenChange(false);
        onConvertLead(currentLead);
      } else if (key === '6') {
        e.preventDefault();
        void handleCompleteOutcome({
          stage: 'Lost',
          interest: 'Not Interested',
          outcome: 'Rejected',
          outOfSelection: true,
          defaultNote: 'Out of Selection',
        });
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const avgSecs = sessionCalls > 0 ? Math.round(totalSessionSeconds / sessionCalls) : 0;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-5xl w-[95vw] max-h-[92dvh] flex flex-col overflow-hidden rounded-2xl p-0">
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
        <DialogHeader className="border-b border-border pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="h-9 w-9 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 flex items-center justify-center">
                <Phone className="h-4 w-4" />
              </div>
              <div>
                <DialogTitle className="text-base font-black">
                  Guided Calling
                </DialogTitle>
                <div className="text-[11px] text-muted-foreground">
                  {safeQueue.length > 0 ? `${clampedIndex + 1} of ${safeQueue.length}` : '0 queued'} · Shortcuts:{' '}
                  <kbd className="px-1 border rounded">C</kbd> Call ·{' '}
                  <kbd className="px-1 border rounded">1-6</kbd> Log ·{' '}
                  <kbd className="px-1 border rounded">W</kbd> WhatsApp ·{' '}
                  <kbd className="px-1 border rounded">P</kbd>/<kbd className="px-1 border rounded">N</kbd> Prev/Next
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {onSyncLiveRedgits && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={syncingRedgits}
                  onClick={() => void onSyncLiveRedgits()}
                  className="h-7 px-2.5 text-[11px] font-bold border-emerald-500/40 text-emerald-400 hover:bg-emerald-500/10"
                >
                  <RefreshCw className={`h-3 w-3 mr-1 ${syncingRedgits ? 'animate-spin' : ''}`} />
                  {syncingRedgits ? 'Syncing RedGITS...' : '⚡ Live RedGITS'}
                </Button>
              )}
              <Badge className="bg-amber-500/15 text-amber-400 border-amber-500/30 font-mono">
                <Flame className="h-3 w-3 mr-1" /> {sessionCalls} logged
                {avgSecs > 0 ? ` · avg ${avgSecs}s` : ''}
              </Badge>
              <Badge
                className={`font-mono ${
                  callActive
                    ? 'bg-emerald-500/20 text-emerald-400 border-emerald-500/40 animate-pulse'
                    : 'bg-muted text-muted-foreground'
                }`}
              >
                <Clock className="h-3 w-3 mr-1" /> {formatTimer(callSeconds)}
              </Badge>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setLang((l) => (l === 'ar' ? 'en' : 'ar'))}
                className="h-7 text-[11px] font-bold"
              >
                {lang === 'ar' ? '🇪🇬 عربي Mode' : '🇬🇧 EN Mode'}
              </Button>
            </div>
          </div>

          {/* Queue Source Switcher + Filter Controls */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2.5">
            <div className="flex flex-wrap items-center gap-1.5">
              {QUEUE_SOURCE_META.map((src) => {
                const cnt = resolvedQueues[src.id]?.length ?? 0;
                const active = activeSource === src.id;
                const activeClass =
                  src.accent === 'orange'
                    ? 'bg-orange-500 text-white border-orange-500'
                    : src.accent === 'sky'
                    ? 'bg-sky-600 text-white border-sky-600'
                    : src.accent === 'emerald'
                    ? 'bg-emerald-600 text-white border-emerald-600'
                    : 'bg-primary text-primary-foreground border-primary';
                return (
                  <button
                    key={src.id}
                    type="button"
                    data-pill
                    onClick={() => {
                      setActiveSource(src.id);
                      setIndex(0);
                      setCallActive(false);
                      setCallSeconds(0);
                    }}
                    className={`px-2.5 py-1 rounded-full border text-[11px] font-bold flex items-center gap-1.5 transition-colors cursor-pointer ${
                      active
                        ? activeClass
                        : 'bg-background border-border text-muted-foreground hover:text-foreground hover:border-primary/40'
                    }`}
                  >
                    <span>{src.label}</span>
                    <span
                      className={`font-mono text-[10px] px-1.5 rounded-full ${
                        active ? 'bg-black/25 text-white' : 'bg-muted text-foreground/80'
                      }`}
                    >
                      {cnt}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                data-pill
                onClick={() => {
                  setHideCalledToday((v) => !v);
                  setIndex(0);
                }}
                className={`px-2 py-1 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                  hideCalledToday
                    ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-400'
                    : 'bg-background border-border text-muted-foreground'
                }`}
              >
                {hideCalledToday ? '✓ Uncalled Today Only' : 'Show Called Today'}
              </button>
              <button
                type="button"
                data-pill
                onClick={() => {
                  setHasPhoneOnly((v) => !v);
                  setIndex(0);
                }}
                className={`px-2 py-1 rounded-lg border text-[11px] font-semibold cursor-pointer flex items-center gap-1 ${
                  hasPhoneOnly
                    ? 'bg-sky-500/15 border-sky-500/40 text-sky-400'
                    : 'bg-background border-border text-muted-foreground'
                }`}
              >
                <PhoneOff className="h-3 w-3" />
                {hasPhoneOnly ? 'Has Phone' : 'Include No-Phone'}
              </button>
            </div>
          </div>
        </DialogHeader>

        {!currentLead ? (
          <div className="py-14 text-center space-y-3">
            <p className="text-sm text-muted-foreground">
              No contacts match this queue &amp; filter combination.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2">
              {hideCalledToday && (
                <Button type="button" size="sm" variant="outline" onClick={() => setHideCalledToday(false)}>
                  Include Already Called Today
                </Button>
              )}
              {activeSource !== 'expired' && resolvedQueues.expired.length > 0 && (
                <Button
                  type="button"
                  size="sm"
                  className="bg-orange-600 hover:bg-orange-700 text-white"
                  onClick={() => {
                    setActiveSource('expired');
                    setIndex(0);
                  }}
                >
                  Switch to Expired Members ({resolvedQueues.expired.length})
                </Button>
              )}
              {onSyncLiveRedgits && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={syncingRedgits}
                  onClick={() => void onSyncLiveRedgits()}
                >
                  <RefreshCw className={`h-3.5 w-3.5 mr-1 ${syncingRedgits ? 'animate-spin' : ''}`} />
                  Pull Live RedGITS Leads
                </Button>
              )}
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 pt-2">
            {/* Left: Active Lead / Expired Member Dial Card */}
            <div className="lg:col-span-7 space-y-4">
              {(isCurrentExpired || isCurrentExpiring) && (
                <div
                  className={`rounded-xl border px-3.5 py-2.5 text-xs flex flex-wrap items-center justify-between gap-2 ${
                    isCurrentExpired
                      ? 'border-orange-500/45 bg-orange-500/10 text-orange-300'
                      : 'border-sky-500/45 bg-sky-500/10 text-sky-300'
                  }`}
                >
                  <div className="flex items-center gap-2 font-bold">
                    <RotateCcw className="h-4 w-4 shrink-0" />
                    <span>
                      {isCurrentExpired ? 'WIN-BACK TARGET (EXPIRED MEMBER)' : 'EXPIRING SOON RENEWAL'} · #
                      {currentLead.memberId || currentLead.redgitsId || currentLead.id}
                    </span>
                  </div>
                  <div className="font-mono text-[11px]">
                    {currentLead.packageType || currentLead.primaryPackageName || 'Past Membership'}
                    {currentLead.membershipExpiry && (
                      <>
                        {' · '}
                        {isCurrentExpired ? 'Expired' : 'Expires'}{' '}
                        {safeFormatDate(currentLead.membershipExpiry, 'MMM d, yyyy')}
                        {currentExpiryDeltaDays !== null && (
                          <span className="ml-1 font-bold">
                            ({currentExpiryDeltaDays < 0
                              ? `${Math.abs(currentExpiryDeltaDays)}d ago`
                              : `${currentExpiryDeltaDays}d left`})
                          </span>
                        )}
                      </>
                    )}
                  </div>
                </div>
              )}

              <div className="rounded-2xl border border-border bg-muted/20 p-4 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="text-xl font-black">{currentLead.name || 'Unnamed Lead'}</h3>
                      {isCurrentExpired ? (
                        <Badge className="bg-orange-500/20 text-orange-400 border-orange-500/40 font-bold">
                          Expired Member
                        </Badge>
                      ) : isCurrentExpiring ? (
                        <Badge className="bg-sky-500/20 text-sky-400 border-sky-500/40 font-bold">
                          Expiring Soon
                        </Badge>
                      ) : scoreInfo ? (
                        <Badge
                          className={
                            scoreInfo.tier === 'hot'
                              ? 'bg-rose-500/20 text-rose-400 border-rose-500/40'
                              : scoreInfo.tier === 'warm'
                              ? 'bg-amber-500/20 text-amber-400 border-amber-500/40'
                              : 'bg-zinc-500/20 text-zinc-400'
                          }
                        >
                          🔥 {scoreInfo.score}% Close Score
                        </Badge>
                      ) : null}
                    </div>
                    <div className="text-sm font-mono font-bold text-emerald-400 mt-1">
                      {currentLead.phone || 'No phone number'}
                    </div>
                    <div className="text-xs text-muted-foreground mt-0.5">
                      Source: <strong>{currentLead.source || 'Unknown'}</strong> · Stage:{' '}
                      <strong>{currentLead.stage || (isCurrentExpired ? 'Expired' : 'New')}</strong>
                      {currentLead.createdAt &&
                        ` · Created ${safeFormatDate(currentLead.createdAt, 'MMM d, yyyy')}`}
                    </div>
                    {!isCurrentExpired && !isCurrentExpiring && (touchInfo || crmAudit) && (
                      <div className="flex flex-wrap items-center gap-1.5 mt-2">
                        {touchInfo && (
                          <Badge
                            variant="outline"
                            className={`text-[10px] font-semibold ${
                              touchInfo.isOverdue
                                ? 'border-red-500/40 bg-red-500/10 text-red-400'
                                : 'border-sky-500/40 bg-sky-500/10 text-sky-400'
                            }`}
                          >
                            Touch {touchInfo.touchNumber}/5 ({touchInfo.timingLabel})
                            {touchInfo.isOverdue ? ' · Overdue' : ''}
                          </Badge>
                        )}
                        {slaInfo && slaInfo.status === 'breached' && (
                          <Badge variant="outline" className="text-[10px] font-semibold border-red-500/40 bg-red-500/10 text-red-400">
                            {slaInfo.slaMinutes}m Response Missed
                          </Badge>
                        )}
                        {crmAudit && (
                          <Badge
                            variant="outline"
                            title={crmAudit.missingFields.join(', ')}
                            className={`text-[10px] font-semibold ${
                              crmAudit.complete
                                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-400'
                                : 'border-amber-500/40 bg-amber-500/10 text-amber-400'
                            }`}
                          >
                            CRM {crmAudit.filledCount}/{crmAudit.totalCount}
                            {!crmAudit.complete ? ` · Missing: ${crmAudit.missingFields[0]}` : ''}
                          </Badge>
                        )}
                        {followUpExpiry && followUpExpiry.status !== 'not_applicable' && (
                          <Badge
                            variant="outline"
                            title={
                              followUpExpiry.isOwnershipExpired
                                ? 'Standard lead >60d with no new comment — eligible for reassignment'
                                : followUpExpiry.isReminderDue
                                ? 'Referral/Invitation >60d without comment — stays with rep, reminder only'
                                : 'Logging any comment resets this 60-day clock'
                            }
                            className={`text-[10px] font-semibold ${
                              followUpExpiry.isOwnershipExpired
                                ? 'border-red-500/40 bg-red-500/10 text-red-400'
                                : followUpExpiry.isReminderDue
                                ? 'border-amber-500/40 bg-amber-500/15 text-amber-300'
                                : 'border-emerald-500/35 bg-emerald-500/10 text-emerald-400'
                            }`}
                          >
                            {followUpExpiry.isOwnershipExpired
                              ? `Follow-Up Expired (${followUpExpiry.daysSinceLastComment}d) · Eligible for Transfer`
                              : followUpExpiry.isReminderDue
                              ? `Ref/Invite Reminder (${followUpExpiry.daysSinceLastComment}d · Stays Yours)`
                              : `60d Clock: ${followUpExpiry.daysRemaining}d left (Resets on comment)`}
                          </Badge>
                        )}
                      </div>
                    )}
                    <div className="text-[11px] text-amber-400/90 font-medium mt-1.5">
                      100% CTA: &ldquo;{INZAN_SALES_BENCHMARKS.mandatoryCta}&rdquo;
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <Button
                      type="button"
                      variant="outline"
                      size="icon"
                      onClick={advancePrev}
                      disabled={safeQueue.length <= 1}
                      title="[P] Previous"
                      className="h-9 w-9"
                    >
                      <ChevronLeft className="h-4 w-4" />
                    </Button>
                    <Button
                      type="button"
                      onClick={handleDialCurrent}
                      className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold gap-1.5"
                    >
                      <Phone className="h-4 w-4" /> [C] Dial Now
                    </Button>
                    <Button type="button" variant="outline" onClick={advanceNext} disabled={safeQueue.length <= 1}>
                      <SkipForward className="h-4 w-4 mr-1" /> [N] Skip
                    </Button>
                  </div>
                </div>

                {scoreInfo && scoreInfo.reasons.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {scoreInfo.reasons.map((r, i) => (
                      <Badge key={i} variant="outline" className="text-[10px]">
                        {r}
                      </Badge>
                    ))}
                  </div>
                )}

                <div className="rounded-xl border border-border/80 bg-background/70 p-3 text-xs">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-amber-400 mr-2">
                    Latest Note:
                  </span>
                  {latestNote ? latestNote.text : 'No previous notes logged.'}
                </div>
              </div>

              {/* Voice Dictate + Quick Note */}
              <div className="space-y-2">
                <div className="flex items-center gap-2">
                  <Input
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder={
                      lang === 'ar'
                        ? 'اكتب ملاحظة المكالمة أو اضغط الميكروفون...'
                        : 'Type call note or click mic to dictate...'
                    }
                    className="h-10 text-xs flex-1"
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant={listening ? 'destructive' : 'outline'}
                    onClick={toggleVoiceDictation}
                    className="h-10 px-3 text-xs font-bold shrink-0"
                  >
                    {listening ? (
                      <>
                        <MicOff className="h-4 w-4 mr-1 animate-pulse" /> Stop
                      </>
                    ) : (
                      <>
                        <Mic className="h-4 w-4 mr-1 text-emerald-400" /> Voice ({lang.toUpperCase()})
                      </>
                    )}
                  </Button>
                  <div className="flex flex-col shrink-0">
                    <Input
                      type="date"
                      value={followUpDate}
                      onChange={(e) => setFollowUpDate(e.target.value)}
                      className="h-10 w-36 text-xs"
                      aria-label="Next follow-up date"
                      title="Next follow-up date"
                    />
                  </div>
                </div>

                {/* 1-Tap Follow-Up Preset Chips */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[10px] uppercase tracking-wider font-bold text-muted-foreground mr-1">
                    Follow Up:
                  </span>
                  {[
                    { label: 'Today', days: 0 },
                    { label: 'Tomorrow', days: 1 },
                    { label: '+3 Days', days: 3 },
                    { label: 'Next Week', days: 7 },
                  ].map((chip) => {
                    const target = cairoDayKey(Date.now() + chip.days * 86_400_000);
                    const isActive = followUpDate === target;
                    return (
                      <button
                        key={chip.label}
                        type="button"
                        onClick={() => setFollowUpDate(target)}
                        className={`px-2.5 py-1 rounded-full border text-[11px] font-semibold cursor-pointer transition-colors ${
                          isActive
                            ? 'bg-emerald-600 text-white border-emerald-500'
                            : 'bg-background border-border text-foreground hover:bg-muted'
                        }`}
                      >
                        {chip.label}
                      </button>
                    );
                  })}
                  {followUpDate && (
                    <button
                      type="button"
                      onClick={() => setFollowUpDate('')}
                      className="px-2 py-1 text-[11px] font-semibold text-rose-400 hover:underline cursor-pointer"
                    >
                      Clear
                    </button>
                  )}
                </div>

                {/* Smart WhatsApp Quick Actions */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[10px] uppercase tracking-wider font-bold text-muted-foreground mr-1">
                    WhatsApp ({lang.toUpperCase()}):
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 px-2.5 text-[11px] text-emerald-400 border-emerald-500/40"
                    onClick={() => void handleSendSmartWhatsApp('missed_call')}
                  >
                    <MessageCircle className="h-3 w-3 mr-1" /> [W] Missed Call
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 px-2.5 text-[11px] text-emerald-400 border-emerald-500/40"
                    onClick={() => void handleSendSmartWhatsApp('vip_tour')}
                  >
                    VIP Tour Invite
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 px-2.5 text-[11px] text-emerald-400 border-emerald-500/40"
                    onClick={() => void handleSendSmartWhatsApp('follow_up_offer')}
                  >
                    {isCurrentExpired || isCurrentExpiring ? 'Win-Back / Renewal Offer' : 'Offer / BNPL Follow-Up'}
                  </Button>
                </div>

                {/* 1-Tap Objection Analytics Chips */}
                <div className="flex flex-wrap items-center gap-1 pt-0.5">
                  <span className="text-[10px] uppercase tracking-wider font-bold text-rose-400 mr-1">
                    Objections:
                  </span>
                  {OBJECTION_SCRIPTS.map((obj) => {
                    const active = dialedObjections.includes(obj.id);
                    return (
                      <button
                        key={obj.id}
                        type="button"
                        onClick={() => {
                          setShowObjections(true);
                          setExpandedObjId(obj.id);
                          setDialedObjections((prev) =>
                            prev.includes(obj.id) ? prev.filter((x) => x !== obj.id) : [...prev, obj.id]
                          );
                        }}
                        className={`px-2 py-0.5 rounded-md border text-[10px] font-semibold cursor-pointer ${
                          active
                            ? 'bg-rose-500/20 border-rose-500/50 text-rose-300'
                            : 'bg-background border-border text-muted-foreground hover:text-foreground'
                        }`}
                      >
                        {obj.titleEn.split(' (')[0]}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Outcomes moved to sticky footer below so Convert/Sell is always visible */}
              {upNextQueue.length > 0 && (
                <div className="rounded-xl border border-border bg-muted/15 p-3 space-y-2">
                  <div className="text-[10px] font-black uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                    <Users className="h-3.5 w-3.5 text-emerald-400" />
                    Up Next in Queue ({safeQueue.length - clampedIndex - 1} remaining)
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    {upNextQueue.map((item, offset) => {
                      const targetIdx = clampedIndex + 1 + offset;
                      const st = String(item.status || '').toLowerCase();
                      const tagLabel =
                        st === 'expired' ? 'EXPIRED' : st !== 'lead' && item.membershipExpiry ? 'EXPIRING' : 'LEAD';
                      return (
                        <button
                          key={item.id || targetIdx}
                          type="button"
                          onClick={() => {
                            setCallActive(false);
                            setCallSeconds(0);
                            setIndex(targetIdx);
                          }}
                          className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border border-border/70 bg-background/70 hover:border-emerald-500/50 text-left text-xs transition-colors cursor-pointer"
                        >
                          <div className="min-w-0">
                            <div className="font-semibold truncate">{item.name || 'Unnamed'}</div>
                            <div className="text-[10px] font-mono text-muted-foreground truncate">
                              {item.phone || 'No phone'}
                            </div>
                          </div>
                          <Badge
                            variant="outline"
                            className={`text-[9px] shrink-0 ${
                              tagLabel === 'EXPIRED'
                                ? 'border-orange-500/40 text-orange-400'
                                : tagLabel === 'EXPIRING'
                                ? 'border-sky-500/40 text-sky-400'
                                : 'border-emerald-500/40 text-emerald-400'
                            }`}
                          >
                            {tagLabel}
                          </Badge>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* Right: Live Bilingual Objection Crusher */}
            <div className="lg:col-span-5 rounded-2xl border border-border bg-muted/15 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div className="text-xs font-black uppercase tracking-wider flex items-center gap-1.5 text-amber-400">
                  <ShieldQuestion className="h-4 w-4" />
                  Objection Crusher ({lang.toUpperCase()})
                </div>
                <button
                  type="button"
                  onClick={() => setShowObjections((v) => !v)}
                  className="text-[11px] text-muted-foreground hover:text-foreground"
                >
                  {showObjections ? <X className="h-3.5 w-3.5" /> : 'Show'}
                </button>
              </div>

              {showObjections && (
                <div className="space-y-2 max-h-[380px] overflow-y-auto pr-1">
                  {OBJECTION_SCRIPTS.map((script) => {
                    const isOpen = expandedObjId === script.id;
                    const title = lang === 'ar' ? script.titleAr : script.titleEn;
                    const rebuttal = lang === 'ar' ? script.rebuttalAr : script.rebuttalEn;
                    const waText = (lang === 'ar' ? script.whatsappAr : script.whatsappEn).replace(
                      '{{name}}',
                      String(currentLead.name || 'Champion').split(/\s+/)[0] || 'Champion'
                    );

                    return (
                      <div
                        key={script.id}
                        className="rounded-xl border border-border bg-background/80 p-2.5 space-y-1.5"
                      >
                        <button
                          type="button"
                          onClick={() => setExpandedObjId(isOpen ? '' : script.id)}
                          className="w-full text-left text-xs font-bold flex items-center justify-between gap-2 cursor-pointer"
                        >
                          <span>{title}</span>
                          <CheckCircle2
                            className={`h-3.5 w-3.5 shrink-0 ${
                              isOpen ? 'text-amber-400' : 'text-muted-foreground/40'
                            }`}
                          />
                        </button>
                        {isOpen && (
                          <div className="space-y-2 pt-1">
                            <p
                              className={`text-xs leading-relaxed text-foreground/90 ${
                                lang === 'ar' ? 'text-right' : 'text-left'
                              }`}
                              dir={lang === 'ar' ? 'rtl' : 'ltr'}
                            >
                              {rebuttal}
                            </p>
                            <div className="flex items-center gap-1.5">
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                className="h-6 px-2 text-[10px]"
                                onClick={() => {
                                  void navigator.clipboard.writeText(rebuttal);
                                  toast.success('Copied rebuttal');
                                }}
                              >
                                <Copy className="h-3 w-3 mr-1" /> Copy
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                className="h-6 px-2 text-[10px] text-emerald-400 border-emerald-500/40"
                                onClick={() => {
                                  const digits = String(currentLead.phone || '').replace(/\D/g, '');
                                  const cleanPhone = digits.startsWith('0')
                                    ? `20${digits.slice(1)}`
                                    : digits;
                                  window.open(
                                    `https://wa.me/${cleanPhone}?text=${encodeURIComponent(waText)}`,
                                    '_blank',
                                    'noopener,noreferrer'
                                  );
                                }}
                              >
                                <MessageCircle className="h-3 w-3 mr-1" /> Send WhatsApp
                              </Button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}
        </div>
        {currentLead && (
          <div className="shrink-0 border-t border-border bg-card/95 backdrop-blur-sm p-3 pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))]">
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={submitting}
                className="min-h-[44px] sm:min-h-0 sm:h-10 text-xs font-bold border-sky-500/40 text-sky-400"
                onClick={() =>
                  void handleCompleteOutcome({
                    stage: 'Follow Up',
                    outcome: 'Interested',
                    defaultNote: 'Answered — Follow Up scheduled',
                    followUpDays: 1,
                  })
                }
              >
                [1] Answered
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={submitting}
                className="min-h-[44px] sm:min-h-0 sm:h-10 text-xs font-bold border-rose-500/40 text-rose-400"
                onClick={() =>
                  void handleCompleteOutcome({
                    stage: 'Contacted',
                    category: 'No answer',
                    outcome: 'Not Answered',
                    defaultNote: 'No Answer',
                  })
                }
              >
                [2] No Answer
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={submitting}
                className="min-h-[44px] sm:min-h-0 sm:h-10 text-xs font-bold border-amber-500/40 text-amber-400"
                onClick={() =>
                  void handleCompleteOutcome({
                    stage: 'Follow Up',
                    outcome: 'Interested',
                    defaultNote: 'Callback Tomorrow',
                    followUpDays: 1,
                  })
                }
              >
                [3] Callback
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={submitting}
                className="min-h-[44px] sm:min-h-0 sm:h-10 text-xs font-bold border-purple-500/40 text-purple-400"
                onClick={() =>
                  void handleCompleteOutcome({
                    stage: 'Trial',
                    outcome: 'Scheduled Trial',
                    defaultNote: 'Walk-In / Trial Booked',
                    followUpDays: 1,
                  })
                }
              >
                [4] Book Trial
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={submitting}
                className="min-h-[44px] sm:min-h-0 sm:h-10 text-xs font-bold border-zinc-500/40 text-zinc-400"
                onClick={() =>
                  void handleCompleteOutcome({
                    stage: 'Lost',
                    interest: 'Not Interested',
                    outcome: 'Not Interested',
                    outOfSelection: true,
                    defaultNote: 'Archived / DNC',
                  })
                }
              >
                <Ban className="h-3.5 w-3.5 mr-1" /> [6] Archive
              </Button>
              <Button
                type="button"
                disabled={submitting}
                className="min-h-[44px] sm:min-h-0 sm:h-10 text-xs font-extrabold bg-emerald-600 hover:bg-emerald-700 text-white"
                onClick={() => {
                  onOpenChange(false);
                  onConvertLead(currentLead);
                }}
              >
                <Sparkles className="h-3.5 w-3.5 mr-1" />
                {isCurrentExpired || isCurrentExpiring ? '[5] Renew' : '[5] Convert'}
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
};

export default PowerDialerModal;
