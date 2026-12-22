import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Check,
  ChevronDown,
  MapPin,
  Menu,
  PhoneCall,
  QrCode,
  Smartphone,
  Sparkles,
  Trophy,
  Users,
  X,
} from 'lucide-react';
import {
  STRIKE_BRANCH_COORDINATES,
  buildBranchDirectionsUrl,
  isIosUserAgent,
  openBranchDirections,
} from '../utils/branchDirections';
import { isRunningInNativeApp } from '../utils/nativeBridge';
import {
  captureStrikeAttribution,
  initStrikeTracking,
  injectStrikeLandingSeo,
  trackStrikeEvent,
} from '../utils/strikeAnalytics';
import StrikeTrialBookingForm, {
  type StrikeProgramOption,
} from './components/StrikeTrialBookingForm';

export interface StrikeLandingPageProps {
  onMemberLogin: () => void;
  onStaffLogin?: () => void;
}

interface ProgramCard {
  id: StrikeProgramOption;
  badge: string;
  title: string;
  ages: string;
  description: string;
  image: string;
  highlights: string[];
}

interface LocationCard {
  id: 'maxim' | 'mivida' | 'impact';
  name: string;
  address: string;
  image: string;
  highlight: string;
  directionsUrl: string;
}

const PROGRAMS: ProgramCard[] = [
  {
    id: 'Adults Boxing',
    badge: 'Most Popular',
    title: 'Adults Boxing',
    ages: 'Ages 16+ · All Levels',
    description:
      'High-intensity boxing conditioning and technical coaching built for beginners, everyday athletes, and competitive fighters.',
    image: '/strike-packages/hero-adults.jpg',
    highlights: [
      'Group Training (Drop-In, 5–30 Sessions & 6-Month)',
      '1-on-1 Private Coaching (PT) available',
      'Maxim, Mivida & Impact by Strike',
    ],
  },
  {
    id: 'Juniors Boxing',
    badge: 'Youth Pathway',
    title: 'Juniors Boxing',
    ages: 'Ages 11–15 · Foundations to Pro',
    description:
      'Progressive youth boxing focused on footwork, discipline, athleticism, and optional Fighter Team pathways.',
    image: '/strike-packages/banner-juniors.jpg',
    highlights: [
      'Structured Welcome, Foundation & Pro programs',
      'Fighter Team 3, 6 & 12-month tracks',
      'Certified youth boxing coaches',
    ],
  },
  {
    id: 'Kids Boxing',
    badge: 'Safe & Fun',
    title: 'Kids Boxing',
    ages: 'Ages 5–10 · Kids & Kids Pro',
    description:
      'High-energy, safe fundamentals that build confidence, coordination, focus, and respect from the very first round.',
    image: '/strike_kids_outdoor.png',
    highlights: [
      'Age-appropriate drills & non-contact skill work',
      'Kids & Kids Pro sessions across New Cairo',
      'Dedicated Mivida Kids training groups',
    ],
  },
];

const STEPS = [
  {
    num: '01',
    icon: MapPin,
    title: 'Pick your branch & request a Free Trial',
    description:
      'Choose Maxim Compound, Mivida Compound, or Impact by Strike and share your number in under 30 seconds.',
  },
  {
    num: '02',
    icon: PhoneCall,
    title: 'Quick confirmation call from the Strike team',
    description:
      'Our team calls you shortly to match you with the right level and confirm your exact session slot.',
  },
  {
    num: '03',
    icon: QrCode,
    title: 'Train & track check-ins in the Strike App',
    description:
      'Walk in, check in with your member QR code, manage bookings, and stay on top of every session.',
  },
];

const FAQS = [
  {
    q: 'Do I need boxing experience or my own gear for the free trial?',
    a: 'No experience needed at all. Our coaches walk first-timers through stance, basic combinations, and conditioning at your own pace. Just bring athletic clothes, sneakers, and water.',
  },
  {
    q: 'What happens after I submit the Free Trial form?',
    a: 'Our Strike sales team will call you shortly to confirm the best day and time slot at your chosen branch before you arrive.',
  },
  {
    q: 'Which ages can join Kids and Juniors Boxing?',
    a: 'Kids Boxing is designed for ages 5–10, Juniors Boxing serves ages 11–15 (including Fighter Team pathways), and Adults Boxing welcomes ages 16 and up across all fitness levels.',
  },
  {
    q: 'Do you also offer seasonal training outside New Cairo?',
    a: 'Our three year-round New Cairo clubs are Maxim Compound, Mivida Compound, and Impact by Strike. During summer seasons, Strike also activates Playa North Coast.',
  },
];

const NAV_LINKS = [
  { label: 'Programs', href: '#programs' },
  { label: 'Locations', href: '#locations' },
  { label: 'How It Works', href: '#how-it-works' },
  { label: 'App', href: '#app' },
];

export default function StrikeLandingPage({
  onMemberLogin,
  onStaffLogin,
}: StrikeLandingPageProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [selectedProgram, setSelectedProgram] =
    useState<StrikeProgramOption>('Adults Boxing');
  const [selectedBranch, setSelectedBranch] = useState<string>('Maxim Compound');
  const [openFaqIndex, setOpenFaqIndex] = useState<number | null>(0);
  const [appNotice, setAppNotice] = useState<string | null>(null);
  const [logoError, setLogoError] = useState(false);

  useEffect(() => {
    captureStrikeAttribution();
    injectStrikeLandingSeo();
    initStrikeTracking({
      metaPixelId: (import.meta as any).env?.VITE_STRIKE_META_PIXEL_ID,
      ga4MeasurementId: (import.meta as any).env?.VITE_STRIKE_GA4_MEASUREMENT_ID,
    });
  }, []);

  const initialConfirmed = useMemo(() => {
    if (typeof window === 'undefined') return false;
    try {
      return new URLSearchParams(window.location.search).get('trial') === 'confirmed';
    } catch {
      return false;
    }
  }, []);

  const locations = useMemo<LocationCard[]>(() => {
    const isIos = isIosUserAgent();
    return [
      {
        id: 'maxim',
        name: 'Maxim Compound',
        address: STRIKE_BRANCH_COORDINATES.maxim.address,
        image: '/strike-packages/banner-adults.jpg',
        highlight: 'Flagship outdoor & indoor boxing floor for Adults, Juniors & Kids.',
        directionsUrl: buildBranchDirectionsUrl(STRIKE_BRANCH_COORDINATES.maxim, isIos),
      },
      {
        id: 'mivida',
        name: 'Mivida Compound',
        address: STRIKE_BRANCH_COORDINATES.mivida.address,
        image: '/strike-packages/hero-kids-juniors.jpg',
        highlight: 'Community hub in Lake District with dedicated Mivida Kids & Adult classes.',
        directionsUrl: buildBranchDirectionsUrl(STRIKE_BRANCH_COORDINATES.mivida, isIos),
      },
      {
        id: 'impact',
        name: 'Impact by Strike',
        address: STRIKE_BRANCH_COORDINATES.impact.address,
        image: '/strike_impact_outdoor.png',
        highlight: 'Performance-driven studio at Maxim Mall built for conditioning & strength.',
        directionsUrl: buildBranchDirectionsUrl(STRIKE_BRANCH_COORDINATES.impact, isIos),
      },
    ];
  }, []);

  const scrollToTrialForm = (opts?: {
    program?: StrikeProgramOption;
    branch?: string;
  }) => {
    if (opts?.program) setSelectedProgram(opts.program);
    if (opts?.branch) setSelectedBranch(opts.branch);
    setMobileMenuOpen(false);
    const el = document.getElementById('free-trial');
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const handleAppDownload = (platform: 'ios' | 'android') => {
    trackStrikeEvent('ClickAppDownload', { platform });
    const iosUrl = (import.meta as any).env?.VITE_STRIKE_IOS_APP_URL as string | undefined;
    const androidUrl = (import.meta as any).env?.VITE_STRIKE_ANDROID_APP_URL as
      | string
      | undefined;
    const targetUrl = platform === 'ios' ? iosUrl : androidUrl;
    if (targetUrl) {
      window.open(targetUrl, '_blank', 'noopener,noreferrer');
      return;
    }
    setAppNotice(
      platform === 'ios'
        ? 'The Strike iOS app link is launching soon. Tap Member Login to open the Strike web portal right now.'
        : 'The Strike Android app link is launching soon. Tap Member Login to open the Strike web portal right now.'
    );
  };

  const handleDirections = (url: string) => {
    openBranchDirections(url, isRunningInNativeApp());
  };

  return (
    <div className="min-h-screen bg-white text-zinc-950 font-sans antialiased selection:bg-red-600 selection:text-white pb-20 md:pb-0">
      {/* Dynamic Playball-inspired keyframes (zero JS animation bloat) */}
      <style>{`
        @keyframes strikeMarquee {
          0% { transform: translateX(0); }
          100% { transform: translateX(-50%); }
        }
        @keyframes strikeKenBurns {
          0% { transform: scale(1) translate3d(0, 0, 0); }
          50% { transform: scale(1.07) translate3d(-1%, -1%, 0); }
          100% { transform: scale(1) translate3d(0, 0, 0); }
        }
        @keyframes strikeFloat {
          0%, 100% { transform: translateY(0px); }
          50% { transform: translateY(-10px); }
        }
        @keyframes strikeFloatSlow {
          0%, 100% { transform: translateY(0px); }
          50% { transform: translateY(-6px); }
        }
        .strike-marquee-track {
          display: flex;
          width: max-content;
          animation: strikeMarquee 26s linear infinite;
        }
        .strike-marquee-track:hover {
          animation-play-state: paused;
        }
        .strike-kenburns {
          animation: strikeKenBurns 18s ease-in-out infinite;
        }
        .strike-float {
          animation: strikeFloat 5s ease-in-out infinite;
        }
        .strike-float-slow {
          animation: strikeFloatSlow 6.5s ease-in-out infinite;
        }
        @media (prefers-reduced-motion: reduce) {
          .strike-marquee-track, .strike-kenburns, .strike-float, .strike-float-slow {
            animation: none !important;
          }
        }
      `}</style>

      {/* ── 1. STICKY FLOATING PLAYBALL-STYLE NAVBAR ── */}
      <header className="sticky top-0 z-50 border-b border-zinc-200/70 bg-white/90 backdrop-blur-xl shadow-xs">
        <div className="mx-auto flex h-16 sm:h-20 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
          <a
            href="#top"
            className="inline-flex items-center gap-2 shrink-0 min-w-[126px] focus:outline-none group"
            aria-label="Strike Boxing Club Home"
          >
            {!logoError ? (
              <img
                src="/strikelogo.png"
                alt="Strike Boxing Club"
                width={152}
                height={38}
                onError={() => setLogoError(true)}
                className="block h-8 sm:h-9 w-[128px] sm:w-[152px] object-contain object-left brightness-0 transition-transform duration-200 group-hover:scale-[1.03]"
              />
            ) : (
              <span className="font-black text-xl sm:text-2xl tracking-[0.22em] text-zinc-950 uppercase">
                STRIKE
              </span>
            )}
          </a>

          <nav className="hidden md:flex items-center gap-1 rounded-full border border-zinc-200/80 bg-zinc-50/90 px-2 py-1.5" aria-label="Primary">
            {NAV_LINKS.map((link) => (
              <a
                key={link.href}
                href={link.href}
                className="rounded-full px-4 py-1.5 text-sm font-bold text-zinc-700 transition hover:bg-white hover:text-zinc-950 hover:shadow-xs"
              >
                {link.label}
              </a>
            ))}
          </nav>

          <div className="hidden md:flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={onMemberLogin}
              className="min-h-[42px] rounded-full border border-zinc-200 bg-white px-4 text-sm font-bold text-zinc-900 transition hover:bg-zinc-100"
            >
              Member Login
            </button>
            <button
              type="button"
              onClick={() => scrollToTrialForm()}
              className="min-h-[44px] inline-flex items-center gap-1.5 rounded-full bg-red-600 px-5 text-sm font-extrabold uppercase tracking-wide text-white shadow-md shadow-red-600/25 transition duration-200 hover:scale-[1.03] hover:bg-red-700 active:scale-[0.98]"
            >
              Book Free Trial
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>

          <button
            type="button"
            onClick={() => setMobileMenuOpen((v) => !v)}
            className="inline-flex md:hidden h-11 w-11 items-center justify-center rounded-full border border-zinc-200 text-zinc-900 shrink-0"
            aria-label={mobileMenuOpen ? 'Close menu' : 'Open menu'}
            aria-expanded={mobileMenuOpen}
          >
            {mobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>

        {/* Mobile Menu */}
        {mobileMenuOpen && (
          <div className="md:hidden border-t border-zinc-200 bg-white px-4 pb-5 pt-3 shadow-lg">
            <nav className="flex flex-col space-y-1 mb-4" aria-label="Mobile Navigation">
              {NAV_LINKS.map((link) => (
                <a
                  key={link.href}
                  href={link.href}
                  onClick={() => setMobileMenuOpen(false)}
                  className="rounded-xl px-3 py-3 text-base font-bold text-zinc-900 hover:bg-zinc-100"
                >
                  {link.label}
                </a>
              ))}
            </nav>
            <div className="flex flex-col gap-2.5">
              <button
                type="button"
                onClick={() => scrollToTrialForm()}
                className="min-h-[48px] w-full rounded-full bg-red-600 px-5 text-sm font-extrabold uppercase tracking-wide text-white shadow-md shadow-red-600/25"
              >
                Book Free Trial
              </button>
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  onMemberLogin();
                }}
                className="min-h-[48px] w-full rounded-full border border-zinc-300 bg-white px-5 text-sm font-bold text-zinc-900"
              >
                Member Login
              </button>
            </div>
          </div>
        )}
      </header>

      <main id="top">
        {/* ── 2. DYNAMIC PLAYBALL-INSPIRED HERO ── */}
        <section className="relative overflow-hidden bg-zinc-950 text-white">
          <img
            src="/strike_slide_outdoor.png"
            alt="Strike Boxing Club outdoor training session"
            className="strike-kenburns absolute inset-0 h-full w-full object-cover object-center opacity-70"
          />
          <div
            className="absolute inset-0 bg-gradient-to-r from-zinc-950/95 via-zinc-950/75 to-zinc-950/35"
            aria-hidden="true"
          />
          <div
            className="absolute inset-0 bg-gradient-to-t from-zinc-950/90 via-transparent to-zinc-950/25"
            aria-hidden="true"
          />
          {/* Dynamic red energy glow */}
          <div
            className="pointer-events-none absolute -top-24 -right-24 h-96 w-96 rounded-full bg-red-600/25 blur-3xl"
            aria-hidden="true"
          />

          <div className="relative mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 pt-14 pb-16 sm:pt-20 sm:pb-24 lg:py-24">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 lg:gap-8 items-center">
              <div className="lg:col-span-7">
                <div className="inline-flex items-center gap-2 rounded-full bg-white/10 border border-white/20 px-4 py-1.5 text-xs font-extrabold uppercase tracking-[0.2em] text-white backdrop-blur-md mb-6">
                  <span className="relative flex h-2 w-2">
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-400 opacity-80" />
                    <span className="relative inline-flex rounded-full h-2 w-2 bg-red-500" />
                  </span>
                  New Cairo&apos;s Boxing Club · 3 Live Branches
                </div>

                <h1
                  className="font-black uppercase tracking-[-0.04em] leading-[0.94] text-white mb-6"
                  style={{ fontSize: 'clamp(2.75rem, 6.2vw, 5.25rem)' }}
                >
                  Train Like a Fighter.{' '}
                  <span className="relative inline-block text-red-500">
                    Book Free.
                    <span
                      className="absolute left-0 -bottom-1 h-1.5 w-full rounded-full bg-red-600/80"
                      aria-hidden="true"
                    />
                  </span>
                </h1>

                <p className="text-base sm:text-xl text-zinc-200 leading-relaxed max-w-xl mb-9">
                  High-energy boxing for <strong className="text-white">Adults</strong>,{' '}
                  <strong className="text-white">Juniors</strong>, and{' '}
                  <strong className="text-white">Kids</strong> across Maxim, Mivida, and
                  Impact by Strike. All levels welcome — zero experience required.
                </p>

                <div className="flex flex-col sm:flex-row gap-3.5">
                  <button
                    type="button"
                    onClick={() => scrollToTrialForm()}
                    className="min-h-[56px] inline-flex items-center justify-center gap-2 rounded-full bg-red-600 px-9 text-sm sm:text-base font-black uppercase tracking-wider text-white shadow-xl shadow-red-600/35 transition duration-200 hover:scale-[1.03] hover:bg-red-700 active:scale-[0.98]"
                  >
                    Book Free Trial
                    <ArrowRight className="h-5 w-5" />
                  </button>
                  <a
                    href="#app"
                    className="min-h-[56px] inline-flex items-center justify-center gap-2 rounded-full border-2 border-white/75 bg-white/10 px-8 text-sm sm:text-base font-extrabold uppercase tracking-wider text-white backdrop-blur-md transition duration-200 hover:scale-[1.03] hover:bg-white hover:text-zinc-950"
                  >
                    <Smartphone className="h-5 w-5" />
                    Get the App
                  </a>
                </div>

                {/* Trust Strip */}
                <div className="mt-12 grid grid-cols-3 gap-4 sm:gap-8 max-w-xl border-t border-white/20 pt-7">
                  <div>
                    <p className="text-2xl sm:text-4xl font-black text-white tracking-tight">3</p>
                    <p className="text-xs sm:text-sm font-semibold text-zinc-300 mt-0.5">
                      New Cairo Branches
                    </p>
                  </div>
                  <div>
                    <p className="text-2xl sm:text-4xl font-black text-white tracking-tight">5–60+</p>
                    <p className="text-xs sm:text-sm font-semibold text-zinc-300 mt-0.5">
                      Kids, Juniors &amp; Adults
                    </p>
                  </div>
                  <div>
                    <p className="text-2xl sm:text-4xl font-black text-white tracking-tight">100%</p>
                    <p className="text-xs sm:text-sm font-semibold text-zinc-300 mt-0.5">
                      Certified Coaches
                    </p>
                  </div>
                </div>
              </div>

              {/* Right Dynamic Action Collage (Playball kinetic energy) */}
              <div className="hidden lg:block lg:col-span-5 relative h-[480px]">
                <div className="strike-float-slow absolute right-0 top-0 w-[86%] h-[340px] overflow-hidden rounded-[2rem] border border-white/20 shadow-2xl shadow-black/60 rotate-[2deg] transition duration-300 hover:rotate-0">
                  <img
                    src="/strike-packages/hero-adults.jpg"
                    alt="Strike Adults Boxing training"
                    className="h-full w-full object-cover object-center"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-black/65 via-transparent to-transparent" />
                  <span className="absolute left-4 bottom-4 rounded-full bg-red-600 px-3.5 py-1 text-[11px] font-black uppercase tracking-widest text-white shadow">
                    Adults · Group &amp; PT
                  </span>
                </div>

                <div className="strike-float absolute left-0 bottom-0 w-[56%] h-[210px] overflow-hidden rounded-[1.75rem] border-2 border-white/25 shadow-2xl shadow-black/70 -rotate-[3deg] transition duration-300 hover:rotate-0">
                  <img
                    src="/strike_kids_outdoor.png"
                    alt="Strike Kids & Juniors Boxing"
                    className="h-full w-full object-cover object-center"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-black/65 via-transparent to-transparent" />
                  <span className="absolute left-3.5 bottom-3.5 rounded-full bg-white px-3 py-1 text-[10px] font-black uppercase tracking-wider text-zinc-950 shadow">
                    Kids &amp; Juniors
                  </span>
                </div>

                <div className="absolute right-4 bottom-8 rounded-2xl border border-white/25 bg-zinc-950/80 px-4 py-3 backdrop-blur-xl shadow-2xl">
                  <p className="text-[10px] font-extrabold uppercase tracking-[0.2em] text-red-400">
                    Free Trial
                  </p>
                  <p className="text-sm font-black text-white mt-0.5">
                    Confirmed by Call
                  </p>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* ── 2b. KINETIC MARQUEE TICKER (Playball Energy) ── */}
        <div className="overflow-hidden bg-red-600 py-3.5 text-white border-y border-red-500/40 select-none" aria-hidden="true">
          <div className="strike-marquee-track text-xs sm:text-sm font-black uppercase tracking-[0.22em]">
            {[0, 1].map((dup) => (
              <div key={dup} className="flex items-center gap-8 pr-8">
                <span>Adults Boxing</span>
                <Sparkles className="h-3.5 w-3.5 opacity-80" />
                <span>Juniors Pathway</span>
                <Sparkles className="h-3.5 w-3.5 opacity-80" />
                <span>Kids Boxing</span>
                <Sparkles className="h-3.5 w-3.5 opacity-80" />
                <span>Maxim Compound</span>
                <Sparkles className="h-3.5 w-3.5 opacity-80" />
                <span>Mivida Compound</span>
                <Sparkles className="h-3.5 w-3.5 opacity-80" />
                <span>Impact by Strike</span>
                <Sparkles className="h-3.5 w-3.5 opacity-80" />
                <span>1-on-1 Private Coaching</span>
                <Sparkles className="h-3.5 w-3.5 opacity-80" />
                <span>Book Your Free Trial</span>
                <Sparkles className="h-3.5 w-3.5 opacity-80" />
              </div>
            ))}
          </div>
        </div>

        {/* ── 3. PROGRAMS GRID ── */}
        <section id="programs" className="py-20 sm:py-28 bg-white">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-4 mb-12">
              <div className="max-w-2xl">
                <p className="text-xs font-extrabold uppercase tracking-[0.2em] text-red-600 mb-2">
                  Programs
                </p>
                <h2 className="text-3xl sm:text-5xl font-black uppercase tracking-[-0.03em] leading-none">
                  Built for Every Age &amp; Level
                </h2>
              </div>
              <p className="text-zinc-600 max-w-md text-sm sm:text-base">
                Whether you&apos;re stepping into gloves for the first time or chasing
                fighter conditioning, there&apos;s a Strike floor ready for you.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-6 lg:gap-8">
              {PROGRAMS.map((prog) => (
                <article
                  key={prog.id}
                  className="group flex flex-col overflow-hidden rounded-3xl border border-zinc-200 bg-white shadow-sm transition hover:-translate-y-1 hover:shadow-xl"
                >
                  <div className="relative h-60 w-full overflow-hidden bg-zinc-900">
                    <img
                      src={prog.image}
                      alt={prog.title}
                      loading="lazy"
                      className="h-full w-full object-cover object-center transition duration-500 group-hover:scale-105"
                    />
                    <div
                      className="absolute inset-0 bg-gradient-to-t from-zinc-950/75 via-transparent to-transparent"
                      aria-hidden="true"
                    />
                    <span className="absolute left-4 top-4 rounded-full bg-white px-3 py-1 text-[11px] font-extrabold uppercase tracking-wider text-zinc-950 shadow">
                      {prog.badge}
                    </span>
                    <span className="absolute left-4 bottom-4 rounded-full bg-red-600 px-3 py-1 text-xs font-bold text-white">
                      {prog.ages}
                    </span>
                  </div>

                  <div className="flex flex-1 flex-col p-6">
                    <h3 className="text-2xl font-black uppercase tracking-tight mb-2">
                      {prog.title}
                    </h3>
                    <p className="text-sm text-zinc-600 leading-relaxed mb-5">
                      {prog.description}
                    </p>

                    <ul className="space-y-2.5 mb-7 text-sm text-zinc-800">
                      {prog.highlights.map((item) => (
                        <li key={item} className="flex items-start gap-2.5">
                          <Check className="h-4 w-4 text-red-600 shrink-0 mt-0.5" />
                          <span>{item}</span>
                        </li>
                      ))}
                    </ul>

                    <button
                      type="button"
                      onClick={() => scrollToTrialForm({ program: prog.id })}
                      className="mt-auto min-h-[48px] w-full inline-flex items-center justify-center gap-2 rounded-full bg-zinc-950 px-5 text-sm font-extrabold uppercase tracking-wide text-white transition hover:bg-red-600"
                    >
                      Book Free Trial
                      <ArrowRight className="h-4 w-4" />
                    </button>
                  </div>
                </article>
              ))}
            </div>
          </div>
        </section>

        {/* ── 4. HOW IT WORKS (3 STEPS) ── */}
        <section id="how-it-works" className="py-20 sm:py-28 bg-zinc-100">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="text-center max-w-2xl mx-auto mb-14">
              <p className="text-xs font-extrabold uppercase tracking-[0.2em] text-red-600 mb-2">
                How It Works
              </p>
              <h2 className="text-3xl sm:text-5xl font-black uppercase tracking-[-0.03em] leading-none">
                From Click to First Round
              </h2>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-6 lg:gap-8">
              {STEPS.map((step) => {
                const Icon = step.icon;
                return (
                  <div
                    key={step.num}
                    className="rounded-3xl bg-white border border-zinc-200 p-7 sm:p-8 shadow-sm"
                  >
                    <div className="flex items-center justify-between mb-6">
                      <span className="inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-zinc-950 text-white">
                        <Icon className="h-5 w-5" />
                      </span>
                      <span className="text-4xl font-black text-zinc-200 tracking-tighter">
                        {step.num}
                      </span>
                    </div>
                    <h3 className="text-xl font-black tracking-tight mb-2.5 leading-snug">
                      {step.title}
                    </h3>
                    <p className="text-sm text-zinc-600 leading-relaxed">
                      {step.description}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* ── 5. LOCATIONS ── */}
        <section id="locations" className="py-20 sm:py-28 bg-white">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-4 mb-12">
              <div className="max-w-2xl">
                <p className="text-xs font-extrabold uppercase tracking-[0.2em] text-red-600 mb-2">
                  Locations
                </p>
                <h2 className="text-3xl sm:text-5xl font-black uppercase tracking-[-0.03em] leading-none">
                  Three New Cairo Clubs
                </h2>
              </div>
              <p className="text-sm text-zinc-600 max-w-md">
                Pick the branch closest to home. Also catch Strike seasonally at{' '}
                <strong className="text-zinc-950">Playa North Coast</strong>.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-6 lg:gap-8">
              {locations.map((loc) => (
                <article
                  key={loc.id}
                  className="flex flex-col overflow-hidden rounded-3xl border border-zinc-200 bg-zinc-50 shadow-sm"
                >
                  <div className="h-52 w-full overflow-hidden bg-zinc-900">
                    <img
                      src={loc.image}
                      alt={loc.name}
                      loading="lazy"
                      className="h-full w-full object-cover object-center"
                    />
                  </div>
                  <div className="flex flex-1 flex-col p-6">
                    <div className="flex items-start gap-2.5 mb-2">
                      <MapPin className="h-5 w-5 text-red-600 shrink-0 mt-0.5" />
                      <div>
                        <h3 className="text-xl font-black uppercase tracking-tight">
                          {loc.name}
                        </h3>
                        <p className="text-xs font-bold uppercase tracking-wider text-zinc-500">
                          {loc.address}
                        </p>
                      </div>
                    </div>
                    <p className="text-sm text-zinc-600 leading-relaxed mb-6 mt-2">
                      {loc.highlight}
                    </p>
                    <div className="mt-auto flex flex-col sm:flex-row gap-2.5">
                      <button
                        type="button"
                        onClick={() => scrollToTrialForm({ branch: loc.name })}
                        className="flex-1 min-h-[46px] rounded-full bg-red-600 px-4 text-xs font-extrabold uppercase tracking-wider text-white transition hover:bg-red-700"
                      >
                        Try This Branch
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDirections(loc.directionsUrl)}
                        className="flex-1 min-h-[46px] rounded-full border border-zinc-300 bg-white px-4 text-xs font-extrabold uppercase tracking-wider text-zinc-900 transition hover:bg-zinc-100"
                      >
                        Directions
                      </button>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          </div>
        </section>

        {/* ── 6. FREE TRIAL BOOKING FORM BAND ── */}
        <section
          id="free-trial"
          className="scroll-mt-16 py-20 sm:py-28 bg-zinc-950 text-white"
        >
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-14 items-start">
              <div className="lg:col-span-5 lg:pt-6">
                <p className="text-xs font-extrabold uppercase tracking-[0.2em] text-red-500 mb-3">
                  Start Training
                </p>
                <h2 className="text-3xl sm:text-5xl font-black uppercase tracking-[-0.03em] leading-[1.02] mb-5">
                  Claim Your Free Introductory Session
                </h2>
                <p className="text-zinc-300 text-base leading-relaxed mb-8">
                  Fill in your details and choose your branch. Our Strike team will call
                  you shortly to lock in your free trial slot — no card, no commitment.
                </p>

                <ul className="space-y-4">
                  {[
                    {
                      icon: Trophy,
                      title: 'Real coaching from round one',
                      desc: 'Learn stance, punches, and boxing conditioning with certified coaches.',
                    },
                    {
                      icon: Users,
                      title: 'Adults, Juniors & Kids welcomed',
                      desc: 'Dedicated age-appropriate programs across all three New Cairo clubs.',
                    },
                    {
                      icon: PhoneCall,
                      title: 'Fast human confirmation',
                      desc: 'We call you directly to confirm your slot and answer every question.',
                    },
                  ].map((item) => {
                    const Icon = item.icon;
                    return (
                      <li key={item.title} className="flex items-start gap-3.5">
                        <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-red-600/15 border border-red-500/30 text-red-400">
                          <Icon className="h-5 w-5" />
                        </span>
                        <div>
                          <p className="font-bold text-white text-sm sm:text-base">
                            {item.title}
                          </p>
                          <p className="text-xs sm:text-sm text-zinc-400">{item.desc}</p>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </div>

              <div className="lg:col-span-7">
                <StrikeTrialBookingForm
                  selectedProgram={selectedProgram}
                  selectedBranch={selectedBranch}
                  initialConfirmed={initialConfirmed}
                  onProgramChange={setSelectedProgram}
                  onMemberLogin={onMemberLogin}
                />
              </div>
            </div>
          </div>
        </section>

        {/* ── 7. APP DOWNLOAD SPOTLIGHT ── */}
        <section id="app" className="py-20 sm:py-28 bg-white">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="overflow-hidden rounded-[2rem] bg-zinc-950 text-white grid grid-cols-1 lg:grid-cols-12 items-center">
              <div className="lg:col-span-7 p-8 sm:p-12 lg:p-16">
                <p className="text-xs font-extrabold uppercase tracking-[0.2em] text-red-500 mb-3">
                  Strike Mobile App
                </p>
                <h2 className="text-3xl sm:text-5xl font-black uppercase tracking-[-0.03em] leading-[1.02] mb-5">
                  Book Classes. Scan In. Track Every Round.
                </h2>
                <p className="text-zinc-300 text-base leading-relaxed max-w-xl mb-8">
                  Manage your Strike Boxing Club membership straight from your phone —
                  instant QR check-ins, live branch schedules, session tracking, and
                  announcements in one fast app.
                </p>

                <div className="flex flex-col sm:flex-row gap-3.5">
                  <button
                    type="button"
                    onClick={() => handleAppDownload('ios')}
                    className="min-h-[54px] inline-flex items-center justify-center gap-3 rounded-full bg-white px-7 text-sm font-black uppercase tracking-wide text-zinc-950 transition hover:bg-zinc-200"
                  >
                    <Smartphone className="h-5 w-5" />
                    App Store (iOS)
                  </button>
                  <button
                    type="button"
                    onClick={() => handleAppDownload('android')}
                    className="min-h-[54px] inline-flex items-center justify-center gap-3 rounded-full border-2 border-white/40 bg-white/10 px-7 text-sm font-black uppercase tracking-wide text-white transition hover:bg-white hover:text-zinc-950"
                  >
                    <Smartphone className="h-5 w-5" />
                    Google Play (Android)
                  </button>
                </div>

                {appNotice && (
                  <div className="mt-5 rounded-2xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-zinc-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <span>{appNotice}</span>
                    <button
                      type="button"
                      onClick={onMemberLogin}
                      className="shrink-0 rounded-full bg-red-600 px-4 py-2 text-xs font-extrabold uppercase tracking-wide text-white hover:bg-red-700"
                    >
                      Open Web App
                    </button>
                  </div>
                )}
              </div>

              <div className="lg:col-span-5 relative h-72 lg:h-full min-h-[300px] bg-zinc-900">
                <img
                  src="/strike-packages/banner-impact.jpg"
                  alt="Strike Boxing Club app and training"
                  loading="lazy"
                  className="h-full w-full object-cover object-center opacity-85"
                />
                <div
                  className="absolute inset-0 bg-gradient-to-t from-zinc-950/70 via-transparent to-transparent lg:bg-gradient-to-r lg:from-zinc-950 lg:via-transparent"
                  aria-hidden="true"
                />
              </div>
            </div>
          </div>
        </section>

        {/* ── 8. FAQ ── */}
        <section className="py-16 sm:py-24 bg-zinc-100">
          <div className="mx-auto max-w-3xl px-4 sm:px-6 lg:px-8">
            <div className="text-center mb-10">
              <p className="text-xs font-extrabold uppercase tracking-[0.2em] text-red-600 mb-2">
                FAQ
              </p>
              <h2 className="text-3xl sm:text-4xl font-black uppercase tracking-[-0.03em]">
                Before Your First Session
              </h2>
            </div>

            <div className="space-y-3">
              {FAQS.map((item, idx) => {
                const isOpen = openFaqIndex === idx;
                return (
                  <div
                    key={item.q}
                    className="rounded-2xl border border-zinc-200 bg-white overflow-hidden"
                  >
                    <button
                      type="button"
                      onClick={() => setOpenFaqIndex(isOpen ? null : idx)}
                      aria-expanded={isOpen}
                      className="flex w-full items-center justify-between gap-4 px-5 py-4 text-left font-bold text-zinc-950"
                    >
                      <span className="text-sm sm:text-base">{item.q}</span>
                      <ChevronDown
                        className={`h-5 w-5 shrink-0 text-zinc-500 transition-transform ${
                          isOpen ? 'rotate-180' : ''
                        }`}
                      />
                    </button>
                    {isOpen && (
                      <div className="px-5 pb-5 text-sm text-zinc-600 leading-relaxed">
                        {item.a}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </section>
      </main>

      {/* ── 9. FOOTER ── */}
      <footer className="bg-zinc-950 text-zinc-400 border-t border-zinc-800">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-14">
          <div className="grid grid-cols-1 md:grid-cols-12 gap-10">
            <div className="md:col-span-5">
              <img
                src="/strikelogo_white.png"
                alt="Strike Boxing Club"
                className="h-10 w-auto object-contain mb-4"
              />
              <p className="text-sm text-zinc-400 max-w-sm leading-relaxed">
                High-contrast boxing &amp; conditioning club for Adults, Juniors, and
                Kids across New Cairo.
              </p>
            </div>

            <div className="md:col-span-3">
              <h3 className="text-xs font-extrabold uppercase tracking-[0.2em] text-white mb-4">
                Branches
              </h3>
              <ul className="space-y-2.5 text-sm">
                <li>Maxim Compound</li>
                <li>Mivida Compound</li>
                <li>Impact by Strike</li>
                <li className="text-zinc-500">Playa North Coast (Seasonal)</li>
              </ul>
            </div>

            <div className="md:col-span-2">
              <h3 className="text-xs font-extrabold uppercase tracking-[0.2em] text-white mb-4">
                Explore
              </h3>
              <ul className="space-y-2.5 text-sm">
                {NAV_LINKS.map((link) => (
                  <li key={link.href}>
                    <a href={link.href} className="hover:text-white transition">
                      {link.label}
                    </a>
                  </li>
                ))}
                <li>
                  <a href="/privacy.html" className="hover:text-white transition">
                    Privacy Policy
                  </a>
                </li>
              </ul>
            </div>

            <div className="md:col-span-2">
              <h3 className="text-xs font-extrabold uppercase tracking-[0.2em] text-white mb-4">
                Portals
              </h3>
              <ul className="space-y-2.5 text-sm">
                <li>
                  <button
                    type="button"
                    onClick={onMemberLogin}
                    className="hover:text-white transition text-left"
                  >
                    Member Login
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={onStaffLogin || onMemberLogin}
                    className="hover:text-white transition text-left"
                  >
                    Staff Login
                  </button>
                </li>
              </ul>
            </div>
          </div>

          <div className="mt-12 pt-6 border-t border-zinc-800/80 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-zinc-500">
            <p>© {new Date().getFullYear()} Strike Boxing Club. All rights reserved.</p>
            <p>Maxim · Mivida · Impact by Strike</p>
          </div>
        </div>
      </footer>

      {/* Sticky Mobile Quick-CTA Bar */}
      <div className="fixed inset-x-0 bottom-0 z-40 md:hidden border-t border-zinc-200 bg-white/95 px-4 py-3 backdrop-blur-xl shadow-[0_-8px_24px_rgba(0,0,0,0.08)]">
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => scrollToTrialForm()}
            className="min-h-[48px] flex-1 inline-flex items-center justify-center gap-2 rounded-full bg-red-600 px-5 text-sm font-black uppercase tracking-wide text-white shadow-md shadow-red-600/30"
          >
            Book Free Trial
            <ArrowRight className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={onMemberLogin}
            className="min-h-[48px] rounded-full border border-zinc-300 bg-white px-4 text-xs font-extrabold uppercase tracking-wide text-zinc-900"
          >
            Login
          </button>
        </div>
      </div>
    </div>
  );
}
