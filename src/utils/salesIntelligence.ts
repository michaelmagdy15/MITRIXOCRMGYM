import type { Client, Payment, User } from '../types';
import { isAssignableSalesUser } from '../constants';
import { toValidDate } from './dateUtils';
import { normalizeEgyptPhone } from './phoneUtils';
import { getEffectivePaymentCollected } from './pricing';
import {
  getLatestLeadNote,
  isCalledToday,
  isConvertedLead,
  isOutOfSelectionLead,
} from './salesPipelineBuckets';

export interface LeadCloseScore {
  score: number;
  tier: 'hot' | 'warm' | 'cold';
  reasons: string[];
}

export function scoreLeadCloseProbability(
  lead: Partial<Client>,
  now = new Date()
): LeadCloseScore {
  if (isConvertedLead(lead)) {
    return { score: 99, tier: 'hot', reasons: ['Converted member'] };
  }
  if (isOutOfSelectionLead(lead)) {
    return { score: 5, tier: 'cold', reasons: ['Out of Selection'] };
  }

  let score = 35;
  const reasons: string[] = [];

  // 1. Source intent weight
  const src = String(lead.source || lead.comeFromType || '').trim().toLowerCase();
  if (src === 'walk-in' || src === 'walk in' || (lead as any).isWalkIn) {
    score += 25;
    reasons.push('Walk-in (+25)');
  } else if (src.includes('referral') || src === 'word of mouth' || (lead as any).referredByClientId) {
    score += 22;
    reasons.push('Referral (+22)');
  } else if (src === 'call in') {
    score += 18;
    reasons.push('Inbound call (+18)');
  } else if (src === 'whatsapp') {
    score += 15;
    reasons.push('WhatsApp inquiry (+15)');
  } else if (src === 'instagram' || src === 'ads' || src === 'facebook' || src === 'tiktok') {
    score += 10;
    reasons.push(`${lead.source || 'Social'} (+10)`);
  }

  // 2. Recency boost
  const createdDt = toValidDate(lead.createdAt);
  if (createdDt) {
    const daysOld = Math.max(0, Math.floor((now.getTime() - createdDt.getTime()) / 86_400_000));
    if (daysOld <= 2) {
      score += 20;
      reasons.push('Fresh <=48h (+20)');
    } else if (daysOld <= 7) {
      score += 12;
      reasons.push('Recent <=7d (+12)');
    } else if (daysOld <= 30) {
      score += 5;
    } else if (daysOld > 60) {
      score -= 12;
      reasons.push('Older lead (-12)');
    }
  }

  // 3. Stage momentum
  const stage = String(lead.stage || '').trim().toLowerCase();
  const cat = String(lead.category || '').trim().toLowerCase();
  if (stage === 'trial' || stage === 'trial/visit' || stage === 'proposal' || stage === 'qualified') {
    score += 24;
    reasons.push(`${lead.stage} momentum (+24)`);
  } else if (stage === 'follow up' || stage === 'contacted' || stage === 'interested') {
    score += 14;
    reasons.push('Active follow-up (+14)');
  } else if (stage === 'new' || stage === '') {
    score += 8;
  } else if (/no.?answer/.test(stage) || /no.?answer/.test(cat)) {
    score -= 10;
    reasons.push('No Answer (-10)');
  } else if (stage === 'lost') {
    score -= 30;
  }

  // 4. Engagement & readiness signals
  if (String(lead.phone || '').trim().length >= 8) {
    score += 5;
  }
  if (toValidDate((lead as any).nextFollowUpDate || lead.nextReminderDate)) {
    score += 8;
    reasons.push('Scheduled callback (+8)');
  }
  if (getLatestLeadNote(lead)) {
    score += 6;
  }

  const clamped = Math.max(5, Math.min(99, Math.round(score)));
  const tier: 'hot' | 'warm' | 'cold' =
    clamped >= 70 ? 'hot' : clamped >= 45 ? 'warm' : 'cold';

  return {
    score: clamped,
    tier,
    reasons: reasons.slice(0, 3),
  };
}

export interface SalesRadarSummary {
  hotGoingCold: Client[];
  overdueFollowUps: Client[];
  renewalsDue14d: Client[];
}

function toDayKey(dt: Date): string {
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(
    dt.getDate()
  ).padStart(2, '0')}`;
}

export function computeSalesRadar(
  scopedLeads: Client[],
  allClients: Client[],
  repUser?: User | null,
  now = new Date()
): SalesRadarSummary {
  const todayKey = toDayKey(now);
  const nowMs = now.getTime();
  const oneDayMs = 86_400_000;
  const fourteenDaysMs = 14 * oneDayMs;

  const hotGoingCold: Client[] = [];
  const overdueFollowUps: Client[] = [];

  for (const lead of scopedLeads) {
    if (!lead || lead.isDeleted || isConvertedLead(lead) || isOutOfSelectionLead(lead)) {
      continue;
    }

    const createdDt = toValidDate(lead.createdAt);
    const hasContact =
      isCalledToday(lead, now) ||
      Boolean(toValidDate(lead.lastContactDate || (lead as any).lastCalledAt)) ||
      (Array.isArray(lead.interactions) && lead.interactions.length > 0);
    const src = String(lead.source || lead.comeFromType || '').toLowerCase();
    const isFreshOrWalkin =
      src === 'walk-in' ||
      src === 'referral' ||
      src === 'call in' ||
      String(lead.stage || '').toLowerCase() === 'new' ||
      !lead.stage;

    if (createdDt && !hasContact && isFreshOrWalkin && nowMs - createdDt.getTime() > oneDayMs && nowMs - createdDt.getTime() <= 30 * oneDayMs) {
      hotGoingCold.push(lead);
    }

    const fDt = toValidDate((lead as any).nextFollowUpDate || lead.nextReminderDate);
    if (fDt && toDayKey(fDt) < todayKey) {
      overdueFollowUps.push(lead);
    }
  }

  const repId = repUser?.id || '';
  const repNameLower = String(repUser?.name || '').trim().toLowerCase();

  const renewalsDue14d = (allClients || []).filter((c) => {
    if (!c || c.isDeleted || c.status === 'Merged' || (c as any).mergedInto) return false;
    if (c.status !== 'Active' && c.status !== 'Nearly Expired') return false;

    if (repUser) {
      const matchesRep =
        (repId && (c.assignedTo === repId || c.salesRep === repId)) ||
        (repNameLower &&
          (String(c.salesName || '').trim().toLowerCase() === repNameLower ||
            String(c.salesRep || '').trim().toLowerCase() === repNameLower));
      if (!matchesRep) return false;
    }

    const expDt = toValidDate(c.membershipExpiry);
    if (!expDt) return false;
    const diff = expDt.getTime() - nowMs;
    return diff >= -2 * oneDayMs && diff <= fourteenDaysMs;
  });

  renewalsDue14d.sort(
    (a, b) =>
      (toValidDate(a.membershipExpiry)?.getTime() || 0) -
      (toValidDate(b.membershipExpiry)?.getTime() || 0)
  );

  return {
    hotGoingCold,
    overdueFollowUps,
    renewalsDue14d,
  };
}

export interface ObjectionScriptItem {
  id: 'price' | 'think' | 'time' | 'past_experience' | 'competitor' | 'partner';
  titleEn: string;
  titleAr: string;
  rebuttalEn: string;
  rebuttalAr: string;
  whatsappEn: string;
  whatsappAr: string;
}

export const OBJECTION_SCRIPTS: ObjectionScriptItem[] = [
  {
    id: 'price',
    titleEn: 'Too Expensive (Shift to Gain)',
    titleAr: 'السعر غالي / الميزانية',
    rebuttalEn:
      'Shift the conversation to what they will gain across our 11 training zones and 4 connected disciplines (training, recovery, rehab, nutrition) — never apologize for pricing or offer unauthorized discounts.',
    rebuttalAr:
      'حوّل الكلام للي العضو هيكسبه بدل ما يدفعه: ١١ زون تدريب متخصصة + ٤ أنظمة متكاملة (تدريب، استشفاء، علاج طبيعي، تغذية) ومتاح خطط تقسيط مريحة بدون ما نقلل من قيمة النادي.',
    whatsappEn:
      'Hi {{name}}, totally understand checking the value! Let’s look at what this actually gets you across our 11 performance zones and connected training, recovery, rehab & nutrition model. Want me to walk you through the options on a quick tour?',
    whatsappAr:
      'أهلاً يا {{name}}، فاهمك جداً! الأهم نشوف النتيجة اللي هتوصلها مع الـ ١١ زون تدريب والـ ٤ أنظمة المتكاملة (تدريب + استشفاء + علاج طبيعي + تغذية). تحب نراجع الأنسب لهدفك في جولة سريعة؟',
  },
  {
    id: 'think',
    titleEn: 'I Need to Think About It',
    titleAr: 'هفكر وأرجعلك',
    rebuttalEn:
      'Gently press for the real underlying blocker before letting the conversation end, re-anchor to their goal, and lock a clear next visit choice (today, tomorrow, or later this week).',
    rebuttalAr:
      'اسأل بلطف عن السبب الحقيقي ورا التأجيل قبل ما تقفل المكالمة: "أكيد حقك، بس إيه النقطة الواحدة اللي لسه حابب تتأكد منها؟" وحدد ميعاد زيارة واضح النهاردة أو بكرة أو آخر الأسبوع.',
    whatsappEn:
      'Hi {{name}}, of course — take your time! Just so I can help properly, what is the one thing you are still weighing? Would you prefer to visit today, tomorrow, or later this week to see the floor in person?',
    whatsappAr:
      'أهلاً يا {{name}}، خد وقتك أكيد! بس قولي إيه النقطة الواحدة اللي شاغلاك عشان أساعدك فيها؟ تفضل تشرفنا النهاردة ولا بكرة ولا آخر الأسبوع؟',
  },
  {
    id: 'time',
    titleEn: "I'm Too Busy (Routine Fit)",
    titleAr: 'مافيش وقت / مضغوط',
    rebuttalEn:
      'Dig into their real daily routine — shifts open early through 12:00 AM midnight and structured sessions easily fit their schedule.',
    rebuttalAr:
      'ادخل في تفاصيل يومهم الفعلي عشان تلاقي الميعاد المناسب: النادي شغال لحد ١٢ بالليل وفيه مواعيد مرنة وساعات كلاسات سريعة تناسب جدول الشغل.',
    whatsappEn:
      'Hi {{name}}, busy schedules are exactly why we stay open until 12:00 AM with structured sessions that fit around your workday. Which time slot works better in your routine — morning or evening?',
    whatsappAr:
      'يا {{name}} ده بالظبط سبب إن ساعاتنا ممتدة لحد ١٢ بالليل بمواعيد مرنة تظبط مع شغلك. إيه التوقيت الأنسب في يومك — الصبح ولا بالليل؟',
  },
  {
    id: 'past_experience',
    titleEn: "I've Done This Before and Gave Up",
    titleAr: 'جربت قبل كده ووقفت',
    rebuttalEn:
      'Ask what got in the way last time, then show how INZAN’s connected training, recovery, rehabilitation, nutrition, and first-month follow-ups keep members consistent.',
    rebuttalAr:
      'اسأل إيه اللي وقفهم المرة اللي فاتت، ووضح الفرق في INZAN: متابعة أول ٣٠ يوم، ربط التدريب بالتغذية والاستشفاء، وتجربة ممتدة عبر ١١ زون متخصصة.',
    whatsappEn:
      'Hi {{name}}, out of curiosity — what got in the way last time you started? At INZAN we pair your training with recovery, nutrition, and personal check-ins from month one so you stay consistent.',
    whatsappAr:
      'يا {{name}} سؤال سريع — إيه اللي خلاك توقف المرة اللي فاتت؟ في INZAN بنربط التمرين بالاستشفاء والتغذية وبنتابع معاك من أول شهر عشان تكمل وتوصل لهدفك.',
  },
  {
    id: 'competitor',
    titleEn: 'Competitor Comparison (Never Criticize)',
    titleAr: 'مقارنة بجيم تاني',
    rebuttalEn:
      'Never criticize or compare local competitors directly. Redirect calmly to INZAN’s 3,000 m² connected training / recovery / rehabilitation / nutrition ecosystem.',
    rebuttalAr:
      'ممنوع تماماً انتقاد أو مقارنة أي منافس بشكل مباشر — وجّه الكلام لنموذج INZAN المتكامل (٣٠٠٠ م² · ١١ زون · تدريب + استشفاء + علاج طبيعي + تغذية) واعزمهم يشوفوا المكان بنفسهم.',
    whatsappEn:
      'Hi {{name}}, I can only speak for INZAN — the best way to feel our 3,000 m² connected training, recovery, rehab, and nutrition setup is a quick physical walkthrough. Would tomorrow morning or afternoon work better?',
    whatsappAr:
      'يا {{name}} أقدر أكلمك عن تجربة INZAN بس — أحسن طريقة تحكم بيها هي جولة سريعة على الطبيعة تشوف الـ ٣٠٠٠ م² والتكامل بين التدريب والاستشفاء والتغذية. يناسبك بكرة الصبح ولا بعد الضهر؟',
  },
  {
    id: 'partner',
    titleEn: 'Need to Ask Partner / Family',
    titleAr: 'هسأل شريكي / البيت',
    rebuttalEn:
      'Acknowledge respectfully, offer to include their partner/family in a follow-up tour or call together, and lock a specific follow-up time.',
    rebuttalAr:
      'احترم القرار جداً واعرض ضم الشريك أو الأسرة في جولة تعريفية أو مكالمة مشتركة، وحدد ميعاد متابعة محدد.',
    whatsappEn:
      'Hi {{name}}, totally respect that! We would love to host both of you together for a walkthrough or quick call. What day and time works for us to reconnect?',
    whatsappAr:
      'أهلاً يا {{name}}، طبعاً بكل سرور! يسعدنا تشرفونا انت والأسرة سوا في جولة للنادي أو مكالمة سريعة. تحب نتواصل تاني إمتى بالظبط؟',
  },
];

export type SmartSalesTemplateId =
  | 'missed_call'
  | 'vip_tour'
  | 'follow_up_offer'
  | 'trial_reminder'
  | 'renewal_vip';

export function buildSmartSalesWhatsAppUrl(
  lead: Partial<Client>,
  templateId: SmartSalesTemplateId,
  lang: 'ar' | 'en' = 'ar',
  repName = 'INZAN Team'
): string | null {
  const e164 = normalizeEgyptPhone(lead.phone || '');
  const digits = e164.replace(/\D/g, '');
  if (!digits || digits.length < 10) return null;

  const firstName = String(lead.name || 'Champion').trim().split(/\s+/)[0] || 'Champion';
  const pkg = lead.packageType && lead.packageType !== 'None' ? lead.packageType : 'INZAN Athletics';

  const messages: Record<SmartSalesTemplateId, { ar: string; en: string }> = {
    missed_call: {
      ar: `أهلاً يا ${firstName} 👋 معاك ${repName} من فريق INZAN Athletics. حاولت أكلمك بخصوص استفسارك وماعرفتش أوصلك — تحب أكلمك الساعة كام النهاردة؟`,
      en: `Hi ${firstName} 👋 This is ${repName} from INZAN Athletics. I just tried calling regarding your inquiry — what time works best for a quick 2-minute call today?`,
    },
    vip_tour: {
      ar: `أهلاً يا ${firstName}! حابب أدعوك لجولة VIP مجانية في INZAN Athletics تشوف الـ ١٢ زون وتقابل الكباتن بنفسك. يناسبك إمتى النهاردة أو بكرة؟`,
      en: `Hi ${firstName}! Would love to invite you for a complimentary VIP tour of INZAN Athletics to check out our 12 zones and meet the coaches. Does today or tomorrow work for you?`,
    },
    follow_up_offer: {
      ar: `مساء الفل يا ${firstName}، معاك ${repName} من INZAN Athletics. حبيت أتابع معاك بخصوص باقات الشهر الحالي ومواعيد التقسيط المتاحة — جاهز أساعدك تختار الأنسب لهدفك!`,
      en: `Hi ${firstName}, ${repName} from INZAN Athletics here! Checking in on your fitness goal — I can share this month’s membership options and split-payment plans whenever you're ready.`,
    },
    trial_reminder: {
      ar: `جاهز للتمرين يا ${firstName}؟ 💪 مستنيينك في زيارتك التجريبية في INZAN Athletics! ابعتلي لو محتاج أي تفاصيل أو اللوكيشن قبل ما تتحرك.`,
      en: `Ready to train, ${firstName}? 💪 Looking forward to welcoming you for your trial visit at INZAN Athletics! Message me if you need directions or timing confirmation.`,
    },
    renewal_vip: {
      ar: `أهلاً كابتن ${firstName} 🌟 معاك ${repName} من INZAN Athletics. اشتراكك (${pkg}) قرب يخلص وحابب نحجزلك عرض التجديد المبكر بنفس المميزات قبل انتهاء الصلاحية!`,
      en: `Hi ${firstName} 🌟 ${repName} from INZAN Athletics here. Your ${pkg} is expiring soon — let’s lock in your early renewal perks seamlessly before your access pauses!`,
    },
  };

  const text = messages[templateId][lang];
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}

export interface SalesLeaderboardEntry {
  repId: string;
  repName: string;
  callsToday: number;
  conversionsThisMonth: number;
  revenueThisMonth: number;
  activeLeadsCount: number;
  rank: number;
}

export function computeSalesLeaderboard(
  allLeads: Client[],
  allClients: Client[],
  payments: Payment[],
  users: User[],
  now = new Date()
): SalesLeaderboardEntry[] {
  const todayKey = toDayKey(now);
  const monthPrefix = todayKey.slice(0, 7);

  const repMap = new Map<string, SalesLeaderboardEntry>();
  const nameToId = new Map<string, string>();

  for (const u of users) {
    if (!isAssignableSalesUser(u) || u.status === 'nonworking') continue;
    const label = u.name || u.email || u.id;
    repMap.set(u.id, {
      repId: u.id,
      repName: label,
      callsToday: 0,
      conversionsThisMonth: 0,
      revenueThisMonth: 0,
      activeLeadsCount: 0,
      rank: 0,
    });
    if (u.name) nameToId.set(u.name.trim().toLowerCase(), u.id);
  }

  const resolveRepId = (idCandidate?: string, nameCandidate?: string): string | null => {
    if (idCandidate && repMap.has(idCandidate)) return idCandidate;
    const nLower = String(nameCandidate || '').trim().toLowerCase();
    if (nLower && nameToId.has(nLower)) return nameToId.get(nLower) || null;
    if (idCandidate && nameToId.has(idCandidate.trim().toLowerCase())) {
      return nameToId.get(idCandidate.trim().toLowerCase()) || null;
    }
    return null;
  };

  const seenClients = new Map<string, Client>();
  for (const c of [...allLeads, ...allClients]) {
    if (c?.id && !c.isDeleted && !seenClients.has(c.id)) {
      seenClients.set(c.id, c);
    }
  }

  for (const item of seenClients.values()) {
    const repId = resolveRepId(item.assignedTo || item.salesRep, item.salesName || item.salesRep);
    if (!repId) continue;
    const entry = repMap.get(repId);
    if (!entry) continue;

    if (isConvertedLead(item)) {
      const convDt = toValidDate((item as any).convertedAt || item.startDate || item.updatedAt || item.createdAt);
      if (convDt && toDayKey(convDt).startsWith(monthPrefix)) {
        entry.conversionsThisMonth += 1;
      }
    } else if (!isOutOfSelectionLead(item)) {
      entry.activeLeadsCount += 1;
    }

    if (isCalledToday(item, now)) {
      entry.callsToday += 1;
    }
  }

  for (const p of payments) {
    if (!p || p.deleted_at || p.status === 'refunded' || p.status === 'failed') continue;
    const dt = toValidDate(p.date || p.created_at);
    if (!dt || !toDayKey(dt).startsWith(monthPrefix)) continue;

    const repId = resolveRepId(p.sales_rep_id, p.salesName);
    if (!repId) continue;
    const entry = repMap.get(repId);
    if (!entry) continue;
    entry.revenueThisMonth += getEffectivePaymentCollected(p);
  }

  const sorted = Array.from(repMap.values()).sort(
    (a, b) =>
      b.revenueThisMonth - a.revenueThisMonth ||
      b.conversionsThisMonth - a.conversionsThisMonth ||
      b.callsToday - a.callsToday
  );

  sorted.forEach((entry, idx) => {
    entry.rank = idx + 1;
  });

  return sorted;
}

export interface CommissionEstimate {
  revenueThisMonth: number;
  netRevenueExVatLe: number;
  vatDeductedLe: number;
  monthlyTarget: number;
  achievementPct: number;
  effectiveRatePct: number;
  tierLabel: string;
  projectedPayoutLe: number;
  quarterlyBonusEligible: boolean;
  nextTierLabel: string | null;
  gapToNextTierLe: number;
}

/**
 * Official INZAN Sales Manual (Section 25) Commission Ladder:
 * - Deducts 14% VAT before commission is calculated (revenue / 1.14)
 * - <80%: 0% (No commission)
 * - 80%–99%: 5%
 * - 100%–119%: 5.5%
 * - 120%–149%: 6% (+ Quarterly bonus eligible at 120%+)
 * - 150%–199%: 6.5%
 * - >=200%: 7%
 */
export function computeCommissionEstimate(
  revenueThisMonth: number,
  monthlyTarget: number,
  _deprecatedBaseRatePct?: number
): CommissionEstimate {
  const safeRev = Math.max(0, Number(revenueThisMonth) || 0);
  const safeTarget = Math.max(1, Number(monthlyTarget) || 200_000);
  const netRevenueExVatLe = Math.round(safeRev / 1.14);
  const vatDeductedLe = Math.max(0, Math.round(safeRev - netRevenueExVatLe));
  const achievementPct = Math.round((safeRev / safeTarget) * 100);

  let effectiveRatePct = 0;
  let tierLabel = 'Below 80% (No Commission)';
  let nextTierPct: number | null = 80;
  let nextTierLabel: string | null = '80% Tier (5%)';

  if (achievementPct >= 200) {
    effectiveRatePct = 7;
    tierLabel = 'Above 200% (7%)';
    nextTierPct = null;
    nextTierLabel = null;
  } else if (achievementPct >= 150) {
    effectiveRatePct = 6.5;
    tierLabel = '150% – 199% (6.5%)';
    nextTierPct = 200;
    nextTierLabel = 'Above 200% (7%)';
  } else if (achievementPct >= 120) {
    effectiveRatePct = 6;
    tierLabel = '120% – 149% (6%)';
    nextTierPct = 150;
    nextTierLabel = '150% Tier (6.5%)';
  } else if (achievementPct >= 100) {
    effectiveRatePct = 5.5;
    tierLabel = '100% – 119% (5.5%)';
    nextTierPct = 120;
    nextTierLabel = '120% Tier (6% + Q-Bonus)';
  } else if (achievementPct >= 80) {
    effectiveRatePct = 5;
    tierLabel = '80% – 99% (5%)';
    nextTierPct = 100;
    nextTierLabel = '100% Tier (5.5%)';
  }

  const projectedPayoutLe = Math.round(netRevenueExVatLe * (effectiveRatePct / 100));
  const nextThresholdLe = nextTierPct ? Math.round((safeTarget * nextTierPct) / 100) : 0;
  const gapToNextTierLe = nextTierPct ? Math.max(0, nextThresholdLe - Math.round(safeRev)) : 0;

  return {
    revenueThisMonth: Math.round(safeRev),
    netRevenueExVatLe,
    vatDeductedLe,
    monthlyTarget: safeTarget,
    achievementPct,
    effectiveRatePct,
    tierLabel,
    projectedPayoutLe,
    quarterlyBonusEligible: achievementPct >= 120,
    nextTierLabel,
    gapToNextTierLe,
  };
}
