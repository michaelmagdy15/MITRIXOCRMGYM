import React, { useEffect, useState } from 'react';
import { addDoc, collection } from 'firebase/firestore';
import {
  CheckCircle2,
  Loader2,
  PhoneCall,
  ArrowRight,
  RotateCcw,
  ShieldCheck,
  AlertCircle,
} from 'lucide-react';
import { db } from '../../firebase';
import {
  sanitizePhoneDigits,
  validateCheckoutEmail,
  validateCheckoutName,
  validateCheckoutPhone,
} from '../../utils/checkoutValidation';
import {
  getOrCreateVisitorId,
  getStoredAcquisitionAttribution,
  mapAttributionToLeadSource,
  trackTelemetryFunnelStep,
} from '../../services/liveTelemetryService';
import {
  getStoredStrikeAttribution,
  trackStrikeEvent,
} from '../../utils/strikeAnalytics';

export const STRIKE_TRIAL_BRANCHES = [
  { id: 'maxim', label: 'Maxim Compound', subtitle: 'Maxim Country Club' },
  { id: 'mivida', label: 'Mivida Compound', subtitle: 'Lake District' },
  { id: 'impact', label: 'Impact by Strike', subtitle: 'Maxim Mall' },
] as const;

export const STRIKE_TRIAL_PROGRAMS = [
  'Adults Boxing',
  'Juniors Boxing',
  'Kids Boxing',
] as const;

export type StrikeProgramOption = (typeof STRIKE_TRIAL_PROGRAMS)[number];

export interface StrikeTrialBookingFormProps {
  selectedProgram?: StrikeProgramOption;
  selectedBranch?: string;
  initialConfirmed?: boolean;
  onMemberLogin?: () => void;
  onProgramChange?: (program: StrikeProgramOption) => void;
  onBranchChange?: (branch: string) => void;
}

interface ConfirmedSummary {
  branch: string;
  program: string;
  name: string;
  phone: string;
}

function updateTrialConfirmedUrl(confirmed: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    const url = new URL(window.location.href);
    if (confirmed) {
      url.searchParams.set('trial', 'confirmed');
    } else {
      url.searchParams.delete('trial');
    }
    window.history.replaceState({}, '', url.toString());
  } catch {
    // Non-fatal if history API is restricted
  }
}

export default function StrikeTrialBookingForm({
  selectedProgram,
  selectedBranch,
  initialConfirmed = false,
  onMemberLogin,
  onProgramChange,
  onBranchChange,
}: StrikeTrialBookingFormProps) {
  const [branch, setBranch] = useState<string>(
    selectedBranch || STRIKE_TRIAL_BRANCHES[0].label
  );
  const [program, setProgram] = useState<StrikeProgramOption>(
    selectedProgram || 'Adults Boxing'
  );
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [preferredTimeNote, setPreferredTimeNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [confirmed, setConfirmed] = useState<boolean>(initialConfirmed);
  const [summary, setSummary] = useState<ConfirmedSummary | null>(null);

  useEffect(() => {
    if (selectedProgram && selectedProgram !== program) {
      setProgram(selectedProgram);
    }
  }, [selectedProgram]);

  useEffect(() => {
    if (selectedBranch && selectedBranch !== branch) {
      setBranch(selectedBranch);
    }
  }, [selectedBranch]);

  const handleProgramSelect = (next: StrikeProgramOption) => {
    setProgram(next);
    onProgramChange?.(next);
  };

  const handleReset = () => {
    setConfirmed(false);
    setSummary(null);
    setError('');
    setName('');
    setPhone('');
    setEmail('');
    setPreferredTimeNote('');
    updateTrialConfirmedUrl(false);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    const cleanName = name.trim();
    const cleanPhone = sanitizePhoneDigits(phone);
    const cleanEmail = email.trim();
    const cleanTimeNote = preferredTimeNote.trim();

    const nameErr = validateCheckoutName(cleanName);
    if (nameErr) {
      setError(nameErr);
      return;
    }

    const phoneErr = validateCheckoutPhone(cleanPhone);
    if (phoneErr) {
      setError(phoneErr);
      return;
    }

    if (cleanEmail) {
      const emailErr = validateCheckoutEmail(cleanEmail);
      if (emailErr) {
        setError(emailErr);
        return;
      }
    }

    setSubmitting(true);
    try {
      const strikeAttr = getStoredStrikeAttribution();
      const telemetryAttr = getStoredAcquisitionAttribution();
      const visitorId = getOrCreateVisitorId();
      const leadSource = mapAttributionToLeadSource(telemetryAttr);

      const mergedAttribution = {
        ...(telemetryAttr || {}),
        ...(strikeAttr || {}),
        utmSource: strikeAttr?.utm_source ?? telemetryAttr?.utmSource ?? undefined,
        utmMedium: strikeAttr?.utm_medium ?? telemetryAttr?.utmMedium ?? undefined,
        utmCampaign: strikeAttr?.utm_campaign ?? telemetryAttr?.utmCampaign ?? undefined,
        utmContent: strikeAttr?.utm_content ?? telemetryAttr?.utmContent ?? undefined,
        utmTerm: strikeAttr?.utm_term ?? telemetryAttr?.utmTerm ?? undefined,
        fbclid: strikeAttr?.fbclid ?? telemetryAttr?.fbclid ?? undefined,
        gclid: strikeAttr?.gclid ?? telemetryAttr?.gclid ?? undefined,
      };

      const hasAttribution = Object.values(mergedAttribution).some(
        (v) => v !== undefined && v !== null && v !== ''
      );

      const campaignPart = mergedAttribution.utmCampaign
        ? ` · Campaign: ${mergedAttribution.utmCampaign}`
        : '';
      const contentPart = mergedAttribution.utmContent
        ? ` · Ad: ${mergedAttribution.utmContent}`
        : '';
      const sourcePart = mergedAttribution.utmSource
        ? ` · Source: ${mergedAttribution.utmSource}`
        : '';
      const timePart = cleanTimeNote ? ` · Preferred Time: ${cleanTimeNote}` : '';
      const emailPart = cleanEmail ? ` · Email: ${cleanEmail}` : '';

      const payload: Record<string, unknown> = {
        kind: 'guest_lead',
        status: 'pending',
        name: cleanName,
        phone: cleanPhone,
        branch,
        interest: program,
        leadSource,
        stage: 'New',
        visitorId,
        acquisitionAttribution: hasAttribution ? mergedAttribution : null,
        notes: `Strike Landing Free Trial · Program: ${program} · Branch: ${branch}${timePart}${emailPart}${sourcePart}${campaignPart}${contentPart}`,
        createdAt: new Date().toISOString(),
      };

      if (cleanEmail) {
        payload.email = cleanEmail;
      }
      if (cleanTimeNote) {
        payload.preferredTimeNote = cleanTimeNote;
      }

      const docRef = await addDoc(collection(db, 'pendingAccounts'), payload);

      updateTrialConfirmedUrl(true);
      setSummary({ branch, program, name: cleanName, phone: cleanPhone });
      setConfirmed(true);

      // Fire conversion events strictly after confirmation is reached
      const eventPayload = {
        lead_id: docRef.id,
        branch,
        program,
        content_name: program,
        content_category: branch,
        utm_source: mergedAttribution.utmSource || undefined,
        utm_campaign: mergedAttribution.utmCampaign || undefined,
      };
      trackStrikeEvent('Lead', eventPayload, `lead_${docRef.id}`);
      trackStrikeEvent('CompleteRegistration', eventPayload, `reg_${docRef.id}`);
      try {
        trackTelemetryFunnelStep('lead_captured', program);
      } catch {
        // Non-fatal telemetry fallback
      }
    } catch (err: any) {
      setError(
        err?.message ||
          'We could not submit your free trial request right now. Please try again.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  if (confirmed) {
    return (
      <div
        className="rounded-3xl bg-white p-6 sm:p-8 text-zinc-950 shadow-2xl border border-zinc-200"
        data-testid="strike-trial-confirmation"
      >
        <div className="inline-flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-600 mb-5">
          <CheckCircle2 className="h-8 w-8" />
        </div>

        <p className="text-xs font-extrabold uppercase tracking-[0.2em] text-red-600 mb-2">
          Trial Request Confirmed
        </p>
        <h3 className="text-2xl sm:text-3xl font-black tracking-tight uppercase leading-tight mb-3">
          You&apos;re on the list!
        </h3>
        <p className="text-zinc-600 text-base leading-relaxed mb-6">
          <strong className="text-zinc-950">
            We&apos;ll call you shortly to confirm your slot.
          </strong>{' '}
          Our Strike sales team will reach out to finalize your free introductory
          session and answer any questions before you step on the floor.
        </p>

        {summary && (
          <div className="rounded-2xl bg-zinc-50 border border-zinc-200 p-4 mb-6 space-y-2 text-sm">
            <div className="flex items-center justify-between gap-4">
              <span className="text-zinc-500 font-medium">Program</span>
              <span className="font-bold text-zinc-950 text-right">{summary.program}</span>
            </div>
            <div className="flex items-center justify-between gap-4">
              <span className="text-zinc-500 font-medium">Branch</span>
              <span className="font-bold text-zinc-950 text-right">{summary.branch}</span>
            </div>
            <div className="flex items-center justify-between gap-4">
              <span className="text-zinc-500 font-medium">Phone</span>
              <span className="font-bold text-zinc-950 text-right">{summary.phone}</span>
            </div>
          </div>
        )}

        <div className="flex items-center gap-3 rounded-2xl bg-zinc-950 text-white p-4 mb-6">
          <PhoneCall className="h-5 w-5 text-red-500 shrink-0" />
          <p className="text-xs sm:text-sm text-zinc-200 leading-snug">
            Keep your phone handy — confirmation calls typically happen during club
            operating hours.
          </p>
        </div>

        <div className="flex flex-col sm:flex-row gap-3">
          {onMemberLogin && (
            <button
              type="button"
              onClick={onMemberLogin}
              className="ios-btn ios-btn-primary strike-btn-sheen flex-1 min-h-[48px] inline-flex items-center justify-center gap-2 rounded-full px-6 py-3 text-sm font-extrabold uppercase tracking-wide text-white"
            >
              Member Login
              <ArrowRight className="h-4 w-4" />
            </button>
          )}
          <button
            type="button"
            onClick={handleReset}
            className="ios-btn ios-btn-light flex-1 min-h-[48px] inline-flex items-center justify-center gap-2 rounded-full px-6 py-3 text-sm font-bold text-zinc-900"
          >
            <RotateCcw className="h-4 w-4" />
            Book Another Trial
          </button>
        </div>
      </div>
    );
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="rounded-3xl bg-white p-6 sm:p-8 text-zinc-950 shadow-2xl border border-zinc-200 space-y-5"
      noValidate
    >
      <div>
        <p className="text-xs font-extrabold uppercase tracking-[0.2em] text-red-600 mb-1">
          Free Trial Session
        </p>
        <h3 className="text-2xl font-black tracking-tight uppercase">
          Reserve Your Spot
        </h3>
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700"
        >
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {/* Program Selector */}
      <fieldset className="space-y-2">
        <legend className="text-xs font-bold uppercase tracking-wider text-zinc-600">
          Program *
        </legend>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          {STRIKE_TRIAL_PROGRAMS.map((opt) => {
            const active = program === opt;
            return (
              <button
                key={opt}
                type="button"
                onClick={() => handleProgramSelect(opt)}
                className={`ios-btn min-h-[46px] rounded-xl border px-3 py-2 text-xs sm:text-sm font-bold text-center ${
                  active
                    ? 'border-zinc-950 bg-zinc-950 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.2),0_4px_12px_rgba(0,0,0,0.16)]'
                    : 'border-zinc-200 bg-zinc-50 text-zinc-700 hover:border-zinc-400 hover:bg-white'
                }`}
              >
                {opt.replace(' Boxing', '')}
              </button>
            );
          })}
        </div>
      </fieldset>

      {/* Branch Selector */}
      <div className="space-y-1.5">
        <label
          htmlFor="strike-trial-branch"
          className="block text-xs font-bold uppercase tracking-wider text-zinc-600"
        >
          Preferred Branch *
        </label>
        <select
          id="strike-trial-branch"
          value={branch}
          onChange={(e) => {
            setBranch(e.target.value);
            onBranchChange?.(e.target.value);
          }}
          className="w-full min-h-[48px] rounded-xl border border-zinc-300 bg-white px-4 py-2.5 text-sm font-semibold text-zinc-950 outline-none transition focus:border-zinc-950 focus:ring-2 focus:ring-zinc-950/10"
        >
          {STRIKE_TRIAL_BRANCHES.map((b) => (
            <option key={b.id} value={b.label}>
              {b.label} — {b.subtitle}
            </option>
          ))}
        </select>
      </div>

      {/* Name + Phone */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="space-y-1.5">
          <label
            htmlFor="strike-trial-name"
            className="block text-xs font-bold uppercase tracking-wider text-zinc-600"
          >
            Full Name *
          </label>
          <input
            id="strike-trial-name"
            type="text"
            autoComplete="name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Your full name"
            required
            className="w-full min-h-[48px] rounded-xl border border-zinc-300 bg-white px-4 py-2.5 text-sm text-zinc-950 placeholder:text-zinc-400 outline-none transition focus:border-zinc-950 focus:ring-2 focus:ring-zinc-950/10"
          />
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="strike-trial-phone"
            className="block text-xs font-bold uppercase tracking-wider text-zinc-600"
          >
            Mobile Number *
          </label>
          <input
            id="strike-trial-phone"
            type="tel"
            inputMode="numeric"
            autoComplete="tel"
            value={phone}
            onChange={(e) => setPhone(sanitizePhoneDigits(e.target.value))}
            placeholder="01XXXXXXXXX"
            required
            className="w-full min-h-[48px] rounded-xl border border-zinc-300 bg-white px-4 py-2.5 text-sm text-zinc-950 placeholder:text-zinc-400 outline-none transition focus:border-zinc-950 focus:ring-2 focus:ring-zinc-950/10"
          />
        </div>
      </div>

      {/* Optional Email */}
      <div className="space-y-1.5">
        <label
          htmlFor="strike-trial-email"
          className="block text-xs font-bold uppercase tracking-wider text-zinc-600"
        >
          Email <span className="font-normal normal-case text-zinc-400">(optional)</span>
        </label>
        <input
          id="strike-trial-email"
          type="email"
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="you@example.com"
          className="w-full min-h-[48px] rounded-xl border border-zinc-300 bg-white px-4 py-2.5 text-sm text-zinc-950 placeholder:text-zinc-400 outline-none transition focus:border-zinc-950 focus:ring-2 focus:ring-zinc-950/10"
        />
      </div>

      {/* Preferred Time Note */}
      <div className="space-y-1.5">
        <label
          htmlFor="strike-trial-time-note"
          className="block text-xs font-bold uppercase tracking-wider text-zinc-600"
        >
          Preferred Time{' '}
          <span className="font-normal normal-case text-zinc-400">(optional)</span>
        </label>
        <input
          id="strike-trial-time-note"
          type="text"
          value={preferredTimeNote}
          onChange={(e) => setPreferredTimeNote(e.target.value)}
          placeholder="e.g. Weekdays after 6 PM or Saturday morning"
          className="w-full min-h-[48px] rounded-xl border border-zinc-300 bg-white px-4 py-2.5 text-sm text-zinc-950 placeholder:text-zinc-400 outline-none transition focus:border-zinc-950 focus:ring-2 focus:ring-zinc-950/10"
        />
      </div>

      <button
        type="submit"
        disabled={submitting}
        className="ios-btn ios-btn-primary strike-btn-sheen w-full min-h-[52px] inline-flex items-center justify-center gap-2 rounded-full px-6 py-3.5 text-sm font-black uppercase tracking-wider text-white disabled:opacity-60 disabled:cursor-not-allowed"
      >
        {submitting ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" />
            Submitting Request...
          </>
        ) : (
          <>
            Request My Free Trial
            <ArrowRight className="h-4 w-4" />
          </>
        )}
      </button>

      <div className="flex items-center justify-center gap-2 text-xs text-zinc-500">
        <ShieldCheck className="h-4 w-4 text-zinc-400 shrink-0" />
        <span>No payment required. Our team will call to confirm your slot.</span>
      </div>
    </form>
  );
}
