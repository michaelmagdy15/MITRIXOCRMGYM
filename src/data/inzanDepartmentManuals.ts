/**
 * Authentic, Structured Interactive Department Manuals for INZAN Athletics
 * Extracted directly from `C:\I _ A G8 Workspace`.
 *
 * STRICTLY PROPRIETARY TO INZAN ATHLETICS (`isInzan` tenant only).
 * Never expose to Strike Boxing Club or other CRM tenants.
 */

import type { MonthlyPlanDepartment } from '../utils/inzanMonthlyPlanSchema';

export type ManualDepartmentId =
  | 'experience'
  | 'fitness'
  | 'sales'
  | 'operations'
  | 'management'
  | 'marketing'
  | 'finance'
  | 'legal';

export interface ManualHeadlineMetric {
  value: string;
  label: string;
  sublabel?: string;
}

export interface ManualScriptCard {
  scenario: string;
  action?: string;
  script: string;
}

export interface ManualSection {
  id: string;
  code: string;
  title: string;
  summary: string;
  bullets?: string[];
  callout?: string;
  scripts?: ManualScriptCard[];
  table?: {
    headers: string[];
    rows: string[][];
  };
  checklist?: string[];
}

export interface DepartmentManual {
  id: ManualDepartmentId;
  departmentLabel: string;
  linkedPlanDepartment?: MonthlyPlanDepartment;
  title: string;
  subtitle: string;
  version: string;
  accentColor: string;
  sourceFile: string;
  confidentialityNote: string;
  headlineMetrics: ManualHeadlineMetric[];
  sections: ManualSection[];
}

export const INZAN_DEPARTMENT_MANUALS: DepartmentManual[] = [
  {
    id: 'experience',
    departmentLabel: 'Experience (Front Desk)',
    linkedPlanDepartment: 'Experience',
    title: 'Experience Department Manual',
    subtitle: 'Operating standards, member experience scripts, booking channels, and accountability framework for every shift.',
    version: '2026.1',
    accentColor: '#14b8a6',
    sourceFile: 'I _ A G8 Experience / Experience Department Manual.pdf',
    confidentialityNote: 'Proprietary INZAN Athletics IP — For Experience & Management Staff Only.',
    headlineMetrics: [
      { value: '3 SEC', label: 'To greet every arrival', sublabel: 'Eye contact + smile, stand if seated' },
      { value: '3 RINGS', label: 'Max to answer phone', sublabel: 'Use facility + name greeting' },
      { value: '5× COST', label: 'Acquire vs. retain a member', sublabel: '30 sec to form first impression' },
      { value: '72 HR', label: 'Membership refund window', sublabel: 'Manager approval required for refunds' },
    ],
    sections: [
      {
        id: 'exp_purpose',
        code: '01',
        title: 'Our Purpose & Welcoming Policy',
        summary: 'Members do not remember the squat rack, AC, or music — they remember how they were welcomed, solved, and treated.',
        bullets: [
          'To the Member: Every member is greeted within 3 seconds. Every problem is heard, owned, and resolved or escalated. Every visit ends as well as it began.',
          'To the Team: Every standard is trainable, every promotion is earned on measurable criteria, and every shift is supported.',
          'To the Brand: Every transaction is documented, every facility issue is logged and closed, zero tolerance for bad interactions.',
          'Desk staffed at all times — arrange coverage before stepping away; fast-track when queue hits 3+ people.',
          'Match the member’s language and thank every departure by name when known.',
        ],
        callout: 'Six Pillars: Client Experience · Daily Operations · Financial Discipline · Escalation (FD → Supervisor → Manager) · Facility Care (See it, tag it, report it) · One Team Unit.',
      },
      {
        id: 'exp_welcome_routing',
        code: '02',
        title: 'Five-Step Welcome Process & Booking Channels',
        summary: 'Consistent arrival handling and strict routing across WhatsApp, Member App, and Front Desk.',
        bullets: [
          '1. Acknowledge (<= 3 sec): Eye contact, smile, body turned toward member, stand if seated — "How can I help you?"',
          '2. Verify (<= 15 sec): Scan QR code or look up by ID; confirm active membership status.',
          '3. Assist (as needed): Apply LAST method (Listen, Apologize, Solve, Thank) for class, locker, water, or PT.',
          '4. Direct (<= 30 sec): Confirm studio/coach/clinic direction clearly by name and room.',
          '5. Farewell (on exit): Acknowledge departure by name ("See you tomorrow, [Name]").',
        ],
        table: {
          headers: ['Service Type', 'Mandatory Booking Channel', 'Handled By / Rule'],
          rows: [
            ['Assessments & Clinic', 'WhatsApp Queue', 'Clinic coordinator within 2 hours (FD does NOT book verbally)'],
            ['Group Classes', 'Member Mobile App', 'Self-service booking (FD assists only if app is down); 4h free cancel, 30m waitlist'],
            ['PT & Nutrition', 'Front Desk Only', 'Booked at the desk same shift — never via WhatsApp; 24h PT cancel window'],
          ],
        },
      },
      {
        id: 'exp_shifts',
        code: '03',
        title: 'Daily Shift Cycles & Opening / Closing Order',
        summary: 'Three structured shifts (Morning 07:00–15:00, Midday 12:00–20:00, Evening 16:00–00:00) with exact opening/closing sequences.',
        bullets: [
          'Morning Opener (07:00 AM – 03:00 PM) — Set the Tone: Walk-through (cleanliness, lighting, AC, music), POS float verification, overnight tickets review, peak morning greeting, restock desk cards.',
          'Midday Admin (12:00 PM – 08:00 PM) — Drive Renewals: Priority renewal call-backs, process WhatsApp assessment queue, inventory re-orders, coach handoff, afternoon cleanliness sweep.',
          'Evening Closer (04:00 PM – 12:00 AM) — Close Clean: Daily revenue reconciliation & POS report, cash drop to safe, final cleanliness inspection across all zones, system shutdown, lock-up & alarm.',
        ],
        checklist: [
          '06:30 AM: Disarm alarm, switch lighting to day mode, verify AC & thermostats',
          'Walk every zone & note defects in shift log before 06:55 AM readiness',
          'POS / CRM login, opening float count & check member-app bookings',
          'Confirm coaches for 7:00 AM slot have arrived; music on; reception cleared',
          '11:30 PM Closing: Sweep locker rooms, studios & floor — no member left behind',
          'Reconcile Cash + Card + InstaPay -> POS Daily Revenue Report -> cash drop to safe',
        ],
      },
      {
        id: 'exp_finance',
        code: '04',
        title: 'Financial Discipline & Payment Matrix',
        summary: 'No transaction without a receipt. No receipt without a system entry. Reconciling later is unacceptable.',
        bullets: [
          'Refund Policy: Zero refunds after 72 hours from payment date. Front desk can NEVER process refunds or adjustments unilaterally.',
          'Audit Cadence: Daily (checklists + cash/card/InstaPay POS match + tickets), Weekly (renewal pipeline + Lost & Found audit + mystery greeting + coach handoff), Monthly (Front Desk Scorecard + NPS + Director refund audit).',
        ],
        table: {
          headers: ['Payment Category', 'Required Documentation', 'Evidence Filed', 'Timing'],
          rows: [
            ['Memberships & Renewals', 'CRM log, printed receipt, signed member contract', 'Daily revenue report + scanned contract', 'At point of sale — no exceptions'],
            ['PT & Nutrition', 'Session type, member, coach, date, paid amount', 'PT booking system updated + receipt issued', 'Before first session begins'],
            ['Clinic & SGF Services', 'Separate receipt, clinic log status, practitioner sign-off', 'Clinic register + receipt copy to finance', 'End of clinic session, same day'],
            ['Refunds & Adjustments', 'Written/signed manager approval, reason code, original receipt', 'Adjustment log + manager initials', 'Manager approval required first'],
          ],
        },
      },
      {
        id: 'exp_escalation',
        code: '05',
        title: 'Escalation Matrix, Safety & Lost & Found',
        summary: 'Clear timing SLAs for complaints, equipment hazards, emergencies (Ambulance 123 · Police 122 · Fire 180), and Lost & Found retention.',
        bullets: [
          'Level 1 — Front Desk (<= 5 min): Standard inquiries, app/locker issues, audio/AC, schedule questions. Escalate if >5 min, raised voice, or financial dispute.',
          'Level 2 — Supervisor (<= 15 min): Booking conflicts, equipment complaints, conduct/training quality, safety/harassment, coach reassignments. Escalate on refund or injury.',
          'Level 3 — Gym Manager (Same-day): Refunds, contractual disputes, billing > EGP 2,000, safety incidents, legal/media (Director notified above EGP 10,000 or safety events).',
          'Maintenance 5-Step Loop: Identify -> Tag OUT OF SERVICE + Photo -> Log ticket -> Communicate to supervisor -> Close only after supervisor re-test (tag removed last).',
          'Lost & Found Retention: Clothing/towels/bottles 30 days · Electronics 60 days · Phones/jewellery/wallets/ID 90 days (ID check + signature on return).',
        ],
        scripts: [
          {
            scenario: 'Welcome — Returning Member',
            action: 'Stand, eye contact, smile within 3 seconds',
            script: '"Good morning, [Name]. Welcome back. Anything I can help with today?"',
          },
          {
            scenario: 'Broken / Unsafe Equipment',
            action: 'Tag OUT OF SERVICE, photograph, log maintenance ticket same shift',
            script: '"Thank you for letting us know — we\'re tagging it out now. I\'ll send you a message once it\'s back."',
          },
          {
            scenario: 'Upset Member / Raised Voice',
            action: 'Step out from behind desk to a quiet corner; listen first',
            script: '"I hear you — let\'s step over here so I can give you my full attention."',
          },
          {
            scenario: 'Refund Request',
            action: 'Do not commit; move to Level 2 Supervisor immediately',
            script: '"I want to make sure this is handled properly — let me bring our supervisor in right now."',
          },
          {
            scenario: 'Expired Membership Arrival',
            action: 'Allow entry today only with supervisor note; open renewal gently',
            script: '"Welcome back — your renewal came due last week. Want to handle that after your session?"',
          },
        ],
      },
    ],
  },
  {
    id: 'fitness',
    departmentLabel: 'Fitness & Coaching',
    linkedPlanDepartment: 'Fitness',
    title: 'Fitness Department Manual',
    subtitle: 'Structure, 7-level commission ladder (20%–60%), role KPIs, oral & practical exam standards, and floor conduct.',
    version: '2026.1',
    accentColor: '#22c55e',
    sourceFile: 'I _ A G8 Fitness / I _ A Fitness Manual.pdf',
    confidentialityNote: 'Proprietary INZAN Athletics IP — For Fitness Leadership & Coaching Team.',
    headlineMetrics: [
      { value: '7 LEVELS', label: 'Fixed role commission ladder', sublabel: '20% Trainee up to 60% Studio Mgr' },
      { value: '15 MIN', label: 'Client lateness cutoff', sublabel: 'State remaining time before starting' },
      { value: '24 HR', label: 'Lead contact & PT cancel SLA', sublabel: '3 attempts over 3 consecutive days' },
      { value: 'QUARTERLY', label: 'Client reassessment cadence', sublabel: 'All workouts approved pre-session' },
    ],
    sections: [
      {
        id: 'fit_vision_ladder',
        code: '01',
        title: 'Vision & The 7-Level Commission Ladder',
        summary: 'Harmony, mutual respect, and collective organizational success. Commission is fixed strictly by promoted role.',
        bullets: [
          'Core Vision: Harmony (cooperation over individual glory), Mutual Respect (protect mutual interests), Collective Success (organization is the scoreboard).',
          'Promotion is the ONLY route to a higher commission tier; base salary is fixed per contract.',
          'Female Part-Time Schemes: Option 1 (6 hrs/day × 5 days) or Option 2 (8 hrs/day × 4 days).',
        ],
        table: {
          headers: ['Level', 'Role Title', 'Commission %', 'Active Athlete KPI / Package Notes'],
          rows: [
            ['01', 'Trainee', '20%', 'Assessment phase · 6–8 shadow sessions/mo · max 6–8h/day × 6 days'],
            ['02', 'Junior Coach', '30%', '8–10 active paying clients · mandatory practical exam on hire'],
            ['03', 'Coach', '35%', '10–12 active paying clients · reports to Senior Coach'],
            ['04', 'Senior Coach', '40%', '12–15 active paying clients · first line of QC for junior workouts'],
            ['05', 'Asst. Fitness Mgr', '45%', '10–12 active clients · owns monthly commission close & 4 interviews/mo'],
            ['06', 'Fitness Manager', '50%', 'Variable package · Strategy, Profitability, Cross-Dept Sync, Culture'],
            ['07', 'Studio Manager', '60%', '4+ external instructor interviews/mo · 4+ free classes/mo · daily boxing/zone sync'],
          ],
        },
      },
      {
        id: 'fit_conduct',
        code: '02',
        title: 'Floor Conduct, Programming & PT Policy',
        summary: 'Objective floor discipline, safety rules, leave coverage, and scheduled PT accountability.',
        bullets: [
          'Late Clients: Within 15 min -> train remaining session time. Over 15 min late -> clearly state remaining time before starting.',
          'Phone & Meals: Phones strictly for coaching/timing/gym comms; meals only on breaks in staff rooms; zero gossip or pricing promises.',
          'Programming Governance: Submit client workouts to Senior Coach/supervisor BEFORE sessions begin. No unapproved program changes (only safety/injury scaling). Quartery reassessments mandatory.',
          'Personal Training Priority: Client PT sessions ALWAYS take priority over coach personal workouts (max 90 min during shift; shoes/socks on gym floor, barefoot studio-only).',
          'Lead Rotation: Never request/swap clients without manager approval. Contact within 24h; >=3 attempts across 3 consecutive days.',
          'Leave: Request 7–14 days ahead (max 14 consecutive days except marriage/maternity) with a qualified substitute lined up.',
        ],
        callout: 'PT Session Payout Rule: Coaches are paid for Attended sessions, client No-Shows, and late cancels (<24h). Cancellations >=24h ahead stay floating; Unscheduled expired package sessions yield 0 EGP coach payout (100% gym-retained).',
      },
      {
        id: 'fit_hiring_exams',
        code: '03',
        title: 'Hiring Red Lines & Examination Standards',
        summary: 'Two-gate recruitment (Asst. Fitness Mgr -> GM/CEO) plus 9-question Oral Exam & 5-movement Practical Exam.',
        bullets: [
          '6 Immediate Red Lines: 1) Dishonesty · 2) Values mismatch · 3) Lack of discipline · 4) Availability conflicts · 5) Sales-driven instead of result-oriented · 6) Refusal to perform administrative work.',
          'Oral Exam (9 Questions): Motor units & all-or-none principle, shoulder internal rotators, static vs dynamic core stabilization, pec fly & squat joint actions, powerlifting vs Olympic lifting, burpee regressions for beginners, SITS rotator cuff muscles, sarcoplasmic hypertrophy (6–12 reps @ 1–3 RIR) vs myofibrillar hypertrophy (1–5 reps @ 85–100% 1RM).',
          'Practical Exam (5 Live Movements): BB Back Squat, BB Traditional Deadlift, BB Stiff-Leg Deadlift / RDL, Plank (posterior pelvic tilt + protraction), and Push-Up (45° elbows, rigid torso).',
        ],
        checklist: [
          'Accountability Escalation: 1st violation -> Verbal warning · 2nd -> Second verbal warning · 3rd -> Pay suspension & review · Serious misconduct -> Immediate termination',
          'Performance Workbook Tracking: Income, Assessments, Conversion Rate, PT Athletes Roster, Approved Program Logs (random audits pulled monthly)',
        ],
      },
    ],
  },
  {
    id: 'sales',
    departmentLabel: 'Sales & Growth',
    linkedPlanDepartment: 'Sales',
    title: 'Sales Department Manual',
    subtitle: 'Lead SLAs, 5-touch follow-up cadence, 3-act discovery tour, objection handling, and commission rules.',
    version: '2026.1',
    accentColor: '#f97316',
    sourceFile: 'I _ A G8 Sales / Emailing INZAN_Sales_Department_Manual_1.pdf',
    confidentialityNote: 'Proprietary INZAN Athletics IP — For Sales & Commercial Leadership.',
    headlineMetrics: [
      { value: '15 MIN', label: 'Inbound lead response SLA', sublabel: 'Never quote price on first DM' },
      { value: '40% MIN', label: 'Qualified conversion rate', sublabel: '45+ daily contacts · 12+ tours/wk' },
      { value: '5 TOUCHES', label: '15-day follow-up cadence', sublabel: 'Same Day · D2 · D5 · D10 · D15' },
      { value: '5%–7%', label: 'Collection commission ladder', sublabel: 'Paid post-14% VAT at >=80% target' },
    ],
    sections: [
      {
        id: 'sls_philosophy',
        code: '01',
        title: 'Sales Philosophy, Chain of Command & Professional Standards',
        summary: 'We do not sell memberships — we match each prospect’s physical goal to the right service across our 3,000 m², 11-zone club.',
        bullets: [
          'Chain of Command: GM/CEO -> Sales Manager -> Sales Manager Assistant -> Senior Sales / Team Leader -> Sales Team Member.',
          'Listen 70% of the time; audit physical intent & injury history before ever quoting rates.',
          'Zero tolerance for cheap pressure, unauthorized discounts, criticising local competitors, or quoting from memory instead of the official rate card.',
          'Mandatory Dark Neutral Uniform, wrinkle-free, closed-toe footwear, zero strong fragrance.',
        ],
      },
      {
        id: 'sls_leads_tour',
        code: '02',
        title: 'Lead SLA, 5-Touch Cadence & The 3-Act Tour',
        summary: 'No lead update = no lead ownership. Mandatory CRM fields required before closing any lead.',
        bullets: [
          'SLAs: Walk-ins greeted <= 3 min · Inbound DMs <= 15 min · Missed calls returned <= 2 hours · Active leads expire after 2 months of no response (Referrals & existing members NEVER expire).',
          'Mandatory CRM Fields: Full name + active phone, primary fitness goal, preferred training option, referral source, assigned next follow-up task.',
          '5-Touch Sequence: Same Day (goal audit) -> Day 2 (address friction) -> Day 5 (coaching depth) -> Day 10 (tour/incentive invite) -> Day 15 (final value closeout).',
          'Three-Act Tour: Act I Discovery (welcome & goal audit) -> Act II Showcase (Open Gym -> S&C -> Recovery Suites -> PT -> Lockers -> Nutrition across the 11 zones) -> Act III Solution (matched package + clear CTA).',
        ],
        table: {
          headers: ['Target Achievement Rate', 'Commission Rate (Collected ex-14% VAT)', 'Additional Policy Rules'],
          rows: [
            ['Below 80%', '0% (No Commission)', '3 consecutive months below target = termination review'],
            ['80% – 99%', '5.0%', 'Paid on collected cash only; refunds deducted'],
            ['100% – 119%', '5.5%', '100% CRM update accuracy required'],
            ['120% – 149%', '6.0%', 'Quarterly bonus unlocks at 120% full-quarter achievement'],
            ['150% – 199%', '6.5%', 'Eligible for Senior Sales / Team Leader track'],
            ['200%+', '7.0%', 'Top tier accelerator'],
          ],
        },
      },
      {
        id: 'sls_scripts',
        code: '03',
        title: 'Objection Handling & Daily Floor Scripts',
        summary: 'Every conversation ends with a binary appointment choice. Value before price, always.',
        scripts: [
          {
            scenario: '"It costs too much."',
            action: 'Re-anchor to physiological outcome — never offer unapproved discounts',
            script: '"Let\'s look at what this actually gets you — then you can judge the number against the result."',
          },
          {
            scenario: '"The gym down the road is cheaper."',
            action: 'Never criticise competitors; highlight 4-pillar connected model',
            script: '"I can only speak for us — here\'s what the four connected services (training, recovery, rehab, nutrition) actually do for your goal."',
          },
          {
            scenario: 'Price Asked Too Early (Call / DM)',
            action: 'Audit goal first before quoting',
            script: '"Happy to go through it — first tell me what you\'re training for, so I quote you the right thing and not the wrong one."',
          },
          {
            scenario: '"I\'ll think about it."',
            action: 'Surface the single concrete blocker',
            script: '"Of course — what\'s the one thing you\'re still unsure about?"',
          },
          {
            scenario: 'Walk-In Greeting & CTA',
            action: 'Always end with concrete day choice',
            script: '"Welcome to INZAN. My name is [Name]. What fitness goal are you currently working toward? Would you prefer to visit today, tomorrow, or later this week?"',
          },
        ],
        checklist: [
          'Before Close: Confirm goal match, session frequency, billing terms, 24h/cancellation rules, email routing',
          'After Close: Full CRM registration, digital receipt, face-to-face Front Desk handoff, book first assessment, set 30-day retention check-in',
        ],
      },
    ],
  },
  {
    id: 'operations',
    departmentLabel: 'Facility Operations & Hygiene',
    linkedPlanDepartment: 'Operations',
    title: 'Gym Operations & Luxury Hygiene Manual',
    subtitle: 'Opening/closing facility SOPs, grooming rules, 4-zone inspection rounds, 10 bathroom standards, and hourly audits.',
    version: '2026.1',
    accentColor: '#3b82f6',
    sourceFile: 'I _ A G8 Operation / Gym Operations Manual.pdf & SOPs.docx',
    confidentialityNote: 'Proprietary INZAN Athletics IP — For Operations, Maintenance & Housekeeping Staff.',
    headlineMetrics: [
      { value: '7AM–12AM', label: 'Daily facility hours (17h)', sublabel: 'Opening starts 6:30 AM sharp' },
      { value: '2–3 HRS', label: 'Mandatory cleaner zone rotation', sublabel: '3 morning + 3 evening cleaners' },
      { value: '50% MAX', label: 'Trash bin fill threshold', sublabel: 'Empty before half full; right-side bin' },
      { value: '20% / 3 MIN', label: 'Consumables restock trigger', sublabel: 'Never run out of supplies' },
    ],
    sections: [
      {
        id: 'ops_grooming',
        code: '01',
        title: 'Luxury Pillars, Grooming & On-Duty Etiquette',
        summary: 'Five-star hotel presentation across every square meter of the club.',
        bullets: [
          'Uniform & Footwear: Freshly ironed uniform daily, attached name tag, solid black closed-toe non-slip shoes (no sneakers/open-toe), solid plain black cotton hijab if worn, mandatory unscented deodorant.',
          'Phone & Dining Ban: Personal phones on silent in staff lockers — strictly banned on gym floor/restrooms during shifts. Food/drinks ONLY in designated Staff Break Rooms.',
          'Discretion: Greet members with a warm smile and courteous nod, zero staring or intruding on workouts.',
          'Consumable Restock Trigger (SOP): Check daily; reorder/restock at 20% remaining OR minimum 3 units on hand.',
        ],
      },
      {
        id: 'ops_zones_routines',
        code: '02',
        title: 'Opening, Closing & 4-Zone Walkthrough Routine',
        summary: 'Minute-by-minute daily opening (6:30–6:55 AM), closing (11:45 PM–12:00 AM), and zone audits.',
        checklist: [
          '6:30 AM: Check both electrical panels, turn on AC breakers, verify all thermostats against Opening Checklist',
          '6:35 AM: Verify Internet, sound system, reception PCs, tablets, and locker bridge',
          '6:45 AM: Inspect team punctuality, full uniform compliance, and shift readiness',
          '6:50 AM: Audit & refill consumables stock; 6:55 AM: Turn on ambient music & unlock doors',
          'Zone 1 (Strength & Cardio) & Zone 2 (Functional & Rubber): Machines aligned, planter boxes polished, 100% LED strips lit, zero sweat spots',
          'Zone 3 (Parquet & Free Weights) & Zone 4 (Boxing & Heavy Lifting): Mirrors streak-free, dumbbells racked, chalk cleared, boxing mats disinfected',
          '11:45 PM – 12:00 AM Closing: Music off (PA live), AC off, deep clean studios -> cardio -> hospitality -> reception',
        ],
      },
      {
        id: 'ops_bathrooms',
        code: '03',
        title: 'The 10 Luxury Bathroom Standards & Hourly Audits',
        summary: 'Both Male & Female restrooms (4 stalls + 4 showers each) audited hourly from 8:00 AM to 11:00 PM.',
        bullets: [
          '1. Toilets/urinals flushed, disinfected, 100% odor-free.',
          '2. Toilet paper folded to neat forward-facing point; full rolls only (never expose loose spare rolls).',
          '3. Waste bins strictly positioned on the right side of every stall; emptied before 50% capacity.',
          '4. Glass shower doors kept closed and completely free of water spots; drains hair-free.',
          '5. Zero stray hair, soap scum, lime stains, or pooled water; countertops 100% dry.',
          '6. Mirrors crystal clear; automated fragrance diffusers active; mops/chemicals hidden out of member sight.',
          '7. Hourly cleaner signature + Shift Manager verification twice per shift.',
        ],
      },
    ],
  },
  {
    id: 'management',
    departmentLabel: 'Executive Management & Governance',
    linkedPlanDepartment: 'Management',
    title: 'Management Code of Ethics, Conduct & KPIs',
    subtitle: 'Club-wide core values, ethical governance, confidentiality rules, and GM/Department Head accountability.',
    version: '2026.1',
    accentColor: '#a855f7',
    sourceFile: 'I _ A G8 Management / Code of Conduct, Ethics & GM KPIs',
    confidentialityNote: 'Mandatory Baseline Standard for All INZAN Athletics Personnel.',
    headlineMetrics: [
      { value: '5 VALUES', label: 'Code of Ethics pillars', sublabel: 'Integrity, Accountability, Professionalism, Objectivity, Equality' },
      { value: '7 DEPTS', label: 'Monthly Plan cadence', sublabel: 'Due 1st of month · Mid-month check Day 15' },
      { value: '3 AREAS', label: 'GM KPI evaluation pillars', sublabel: 'Ops/Exp · Mgmt/Reporting · Profit/Growth' },
      { value: 'ZERO NDA', label: 'Strict non-disclosure', sublabel: 'Client & company data strictly confidential' },
    ],
    sections: [
      {
        id: 'mgmt_ethics',
        code: '01',
        title: 'Code of Ethics (Non-Negotiable Values)',
        summary: 'Foundational values guiding every decision without exception across management and staff.',
        bullets: [
          'Integrity: Act with complete honesty and respect; honest with ourselves before others.',
          'Accountability: Take full ownership of every task without excuses or delays.',
          'Professionalism: Approachable, white-glove care going out of our way for member experience.',
          'Objectivity: Impartial decisions putting collective company & member interest ahead of personal interest.',
          'Equality: Full dignity across all ranks — hospitality staff and executives treated with equal respect.',
        ],
      },
      {
        id: 'mgmt_conduct',
        code: '02',
        title: 'Code of Conduct & Confidentiality',
        summary: 'Behavioral, planning, confidentiality, and leadership standards required of every employee.',
        bullets: [
          'Client & Collective Interest: Client and company come ahead of any individual — unless violating club rules.',
          'Planning & Perseverance: Never operate reactively or randomly; plan ahead monthly and execute until targets are closed.',
          'Confidentiality & NDA: All client records, pricing sheets, financial statements, and manuals are strictly confidential. Zero unauthorized sharing verbally or digitally.',
          'Zero Discrimination or Harassment: Respect workplace boundaries at all times.',
          'Assets, Uniform & Mentorship: Care for company assets and social accounts; wear the uniform with confident posture; lead by example ("walk the talk").',
        ],
      },
      {
        id: 'mgmt_kpis',
        code: '03',
        title: 'Monthly Planning & GM KPI Scorecard Framework',
        summary: 'Monthly plans open on the 1st of every month with executive review across 3 KPI blocks.',
        table: {
          headers: ['KPI Pillar', 'Tracked Sub-Metrics', 'Governance Owner'],
          rows: [
            ['1. Operation & Experience', 'Cleanliness & maintenance · Schedule coverage · Warmth & hospitality · Digital experience', 'GM + Ops + Experience'],
            ['2. Management & Reporting', 'Dept monthly planning · Cross-dept sync · Onboarding & SOP adherence · Monthly reporting close', 'GM + All 7 Dept Heads'],
            ['3. Profitability & Growth', 'Sales & Fitness targets · Budget adherence · Cost control · Client retention', 'CEO + GM + Finance + Sales + Fitness'],
          ],
        },
      },
    ],
  },
  {
    id: 'marketing',
    departmentLabel: 'Marketing & Brand',
    linkedPlanDepartment: 'Marketing',
    title: 'Marketing & Brand Identity Manual',
    subtitle: 'Official INZAN visual guidelines, dark-luxury design tokens, 3-step referral engine, and corporate partners.',
    version: '2026.1',
    accentColor: '#ec4899',
    sourceFile: 'I _ A G8 Marketing / I - A guidelines.docx & Referral Program.pdf',
    confidentialityNote: 'Proprietary INZAN Athletics IP — For Marketing, Creative & Partnerships Teams.',
    headlineMetrics: [
      { value: '#2B2B2B', label: 'Primary dark title tone', sublabel: 'Sleek, spacious dark luxury aesthetic' },
      { value: 'BANK GOTHIC', label: 'Primary headline typeface', sublabel: 'Double-spaced titles · Avenir Light body' },
      { value: '3 STEPS', label: 'Member referral flow', sublabel: 'Scout -> Encourage -> Submit via info@inzan.ca' },
      { value: '8 CORPS', label: 'Enterprise B2B deal decks', sublabel: 'Amazon, EFG, GSK, L\'Oréal, Nestlé, PMI, PwC, Unilever' },
    ],
    sections: [
      {
        id: 'mkt_brand',
        code: '01',
        title: 'Brand Identity & Visual Design Standards',
        summary: 'Every digital asset, print piece, and social visual follows strict dark-minimalist typography and spacing rules.',
        bullets: [
          'Primary Titles: Always set in Bank Gothic with double letter-spacing; titles in #2B2B2B (light surfaces) or crisp white on dark surfaces.',
          'Secondary / Body Copy: Avenir Light in high-contrast white on dark canvases.',
          'Structural Elements: Use thin hairline dividers and brackets [ ] instead of parentheses ( ).',
          'Aesthetic Direction: Maintain a sleek, spacious, dark-minimalist aesthetic — never cluttered or loud.',
        ],
      },
      {
        id: 'mkt_growth',
        code: '02',
        title: 'Referral Engine & Corporate Partnerships',
        summary: 'Structured word-of-mouth acquisition plus enterprise corporate wellness accounts.',
        bullets: [
          'Step 1 — Scout & Inquire: Identify friends/family committed to transforming their health or body composition.',
          'Step 2 — Encourage & Initiate: Member briefs friend personally that an INZAN consultant will reach out to schedule a complimentary tour & assessment.',
          'Step 3 — Route & Close: Submit First/Last name, phone, and email to info@inzan.ca (or CRM referral pipeline — zero expiry on member referrals).',
          'Corporate Account Pipeline Templates Active: Amazon, EFG Hermes, GSK, L\'Oréal, Nestlé, Philip Morris (PMI), PwC, and Unilever.',
        ],
      },
    ],
  },
  {
    id: 'finance',
    departmentLabel: 'Finance & Accounting',
    linkedPlanDepartment: 'Finance',
    title: 'Finance, Budget Categories & Control Manual',
    subtitle: 'Chart of income/expense accounts, transaction logging discipline, overdue controls, and monthly close KPIs.',
    version: '2026.1',
    accentColor: '#f59e0b',
    sourceFile: 'I _ A G8 Finance / Monthly budget.xlsx & Finance Monthly Plan.xlsx',
    confidentialityNote: 'Confidential — Strictly Restricted to Finance, Accounting & Executive Management.',
    headlineMetrics: [
      { value: '6 INCOME', label: 'Revenue ledger streams', sublabel: 'Memberships, PT, Zone, Rent, Peripherals, Misc' },
      { value: '11 EXPENSE', label: 'Cost center buckets', sublabel: 'Payroll, Rent, Utilities, Comm, Equipment, Debt' },
      { value: 'DAILY POS', label: 'Cash/Card/InstaPay match', sublabel: 'Zero unlogged transactions tolerated' },
      { value: 'DAY 1 CLOSE', label: 'Monthly P&L & plan cycle', sublabel: 'Audit overdue balances & budget variance' },
    ],
    sections: [
      {
        id: 'fin_chart',
        code: '01',
        title: 'Official Revenue Streams & Expense Cost Centers',
        summary: 'All club transactions map strictly into approved Summary & Transactions ledger categories.',
        table: {
          headers: ['Income Categories', 'Operating & CapEx Expense Categories'],
          rows: [
            ['Memberships (New & Renewals)', 'Salaries & Fixed Payroll'],
            ['Private Training (PT Packages)', 'Trainer & Sales Commissions'],
            ['Zone Revenue (Studios / Specialty)', 'Rent & Utilities'],
            ['Rent Revenue (Facility / Shoots)', 'Equipment & Light Current Infrastructure'],
            ['Peripherals (Kitchen / Shop / Lockers)', 'Accessories, Maintenance & Furniture'],
            ['Miscellaneous Income', 'Construction, Debt Service & Other'],
          ],
        },
      },
      {
        id: 'fin_controls',
        code: '02',
        title: 'Internal Controls, Commissions & Refund Governance',
        summary: 'Financial discipline enforced at point of sale, payroll close, and monthly budget variance review.',
        bullets: [
          'Every sale requires immediate CRM entry + receipt before services/PT sessions start.',
          'Refunds barred after 72 hours of payment; early exceptions require Manager written sign-off + reason code.',
          'Monthly KPI Targets Tracked: Revenue collected (EGP), Operating expenses (EGP), Net profit (EGP), Overdue member payments (EGP), Cost per member (EGP), and Budget variance %.',
          'PT Payroll Close: Attended + No-Show + Late Cancel (<24h) paid; Unscheduled expired sessions 100% gym-retained (0 EGP coach payout).',
        ],
      },
    ],
  },
  {
    id: 'legal',
    departmentLabel: 'Legal, Terms & Floor Culture',
    title: 'Club Terms, Conditions & Member Legal Rules',
    subtitle: 'Enforceable membership agreement clauses, freeze/transfer rules, safety liabilities, and Floor Culture standards.',
    version: '2026.1',
    accentColor: '#64748b',
    sourceFile: 'I _ A G8 Legal / TERMS AND CONDITIONS.docx',
    confidentialityNote: 'Official Club Membership Terms — Applicable to All Members, Guests & Staff.',
    headlineMetrics: [
      { value: '72 HR', label: 'Non-refundable cutoff', sublabel: 'All subscriptions final after 72 hours' },
      { value: '1,000 EGP', label: 'Newcomer transfer fee', sublabel: 'Official membership transfer rate' },
      { value: '3 MO / 1 WK', label: 'Max freeze / yr & min chunk', sublabel: 'No retroactive backdated freezes' },
      { value: '30 DAYS', label: 'Post-expiry renewal grace', sublabel: 'Membership annulled after 30 days' },
    ],
    sections: [
      {
        id: 'leg_membership',
        code: '01',
        title: 'Membership, Freeze, Transfer & Guest Policies',
        summary: 'Binding contractual rules governing billing, freezes, transfers, renewals, and guest access.',
        bullets: [
          'Refunds: All membership subscriptions are non-refundable after 72 hours from date of payment; advance class payments are non-refundable.',
          'Transfers: Subscriptions may be transferred to newcomers for 1,000 EGP.',
          'Freezes: Up to 3 months maximum per year, minimum 1 week per freeze — future/today start dates only (no retroactive backdating).',
          'Renewal Grace: Failure to renew within 30 days of expiry voids renewal benefits and requires a new membership.',
          'Guests & Invites: One guest at a time; same friend/family may enter via invite once only (repeat visits require drop-in fee). Full guest name + phone required at least 24 hours in advance.',
          'Non-Transferable Entry: QR code check-in at reception required; lending membership access causes immediate termination without refund.',
        ],
      },
      {
        id: 'leg_liability',
        code: '02',
        title: 'Safety, Privacy, Anti-Solicitation & Floor Culture',
        summary: 'Strict facility safety, camera ban, minor rules, and member floor etiquette.',
        bullets: [
          'Photography / Video Ban: Strictly prohibited inside changing rooms, sauna, and steam rooms (local authorities notified on violation).',
          'Under-16 Rule: Children under 16 must be accompanied by an INZAN personal trainer at all times and are strictly prohibited from sauna & steam rooms.',
          'Anti-Solicitation: Training fellow members or coaching clients unofficially inside INZAN triggers immediate termination with zero reimbursement.',
          'Liability & Damage: Training is at member’s own risk; property damage is billed at full replacement cost.',
          'Sound: Headphones required for all personal audio.',
        ],
        checklist: [
          'Floor Culture: Wear proper athletic attire & return every weight/plate to its rack',
          'Wipe down benches/machines after use; never hog shared stations',
          'Never throw equipment; always use a spotter on heavy lifts',
          'Arrive on time for classes — skipping warm-up risks injury',
        ],
      },
    ],
  },
];

/**
 * Resolves which manual IDs a given CRM user can access.
 * CEO / GM / Admin / Super Admin / CRM Admin / Managers (Management) see ALL 8 manuals.
 * Department managers & staff see their own department manual plus Management (Code of Conduct/Ethics) and Legal (Club Terms).
 */
export function getAccessibleManualIdsForUser(user?: {
  role?: string;
  department?: string;
  jobTitle?: string;
} | null): ManualDepartmentId[] {
  const roleLower = String(user?.role || '').toLowerCase();
  const jobLower = String(user?.jobTitle || '').toLowerCase();
  const deptLower = String(user?.department || '').toLowerCase();

  const isExecutiveOrAdmin =
    roleLower === 'super_admin' ||
    roleLower === 'admin' ||
    roleLower === 'crm_admin' ||
    jobLower.includes('ceo') ||
    jobLower.includes('general manager') ||
    deptLower.includes('exec') ||
    deptLower === 'management';

  if (isExecutiveOrAdmin) {
    return INZAN_DEPARTMENT_MANUALS.map((m) => m.id);
  }

  const owned = new Set<ManualDepartmentId>(['management', 'legal']);
  const combined = `${deptLower} ${jobLower} ${roleLower}`;

  if (combined.includes('experience') || combined.includes('front desk') || combined.includes('reception') || roleLower === 'rep') {
    owned.add('experience');
  }
  if (combined.includes('fitness') || combined.includes('coach') || combined.includes('trainer') || combined.includes('nutrition') || combined.includes('zone')) {
    owned.add('fitness');
  }
  if (combined.includes('sales') || combined.includes('relationship')) {
    owned.add('sales');
  }
  if (combined.includes('operat') || combined.includes('maint') || combined.includes('housekeep') || combined.includes('kitchen') || combined.includes('floor')) {
    owned.add('operations');
  }
  if (combined.includes('market') || combined.includes('content') || combined.includes('graphic')) {
    owned.add('marketing');
  }
  if (combined.includes('finance') || combined.includes('account')) {
    owned.add('finance');
  }

  // Fallback for generic 'manager' without specific dept metadata: allow all operational manuals
  if (roleLower === 'manager' && owned.size === 2) {
    return INZAN_DEPARTMENT_MANUALS.map((m) => m.id);
  }

  return Array.from(owned);
}
