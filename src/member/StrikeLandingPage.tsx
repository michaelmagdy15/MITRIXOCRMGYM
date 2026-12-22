import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Calendar,
  Check,
  ChevronDown,
  Clock,
  MapPin,
  Menu,
  PhoneCall,
  QrCode,
  Smartphone,
  Users,
  Wallet,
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
  title: string;
  ages: string;
  description: string;
  image: string;
  details: string[];
}

interface LocationCard {
  id: 'maxim' | 'mivida' | 'impact';
  name: string;
  address: string;
  image: string;
  note: string;
  directionsUrl: string;
}

const PROGRAMS: ProgramCard[] = [
  {
    id: 'Adults Boxing',
    title: 'Adults Boxing',
    ages: '16+',
    description:
      'Pad work, bag rounds, footwork, and conditioning. Open to first-timers and experienced fighters.',
    image: '/strike-packages/hero-adults.jpg',
    details: ['Drop-in, 5–30 sessions, or 6-month plans', '1-on-1 private coaching available'],
  },
  {
    id: 'Juniors Boxing',
    title: 'Juniors Boxing',
    ages: '11–15',
    description:
      'Progressive youth boxing focused on technique, stamina, and optional Fighter Team pathways.',
    image: '/strike-packages/banner-juniors.jpg',
    details: ['Welcome, Foundation & Pro pathways', '3, 6 & 12-month Fighter Team options'],
  },
  {
    id: 'Kids Boxing',
    title: 'Kids Boxing',
    ages: '5–10',
    description:
      'Safe, energetic fundamentals teaching coordination, focus, and confidence through boxing drills.',
    image: '/strike_kids_outdoor.png',
    details: ['Non-contact skill work & games', 'Dedicated Mivida Kids & Maxim groups'],
  },
];

const HOW_IT_WORKS = [
  {
    title: 'Pick a Club',
    description: 'Maxim, Mivida, or Impact — pick the club closest to you.',
    icon: MapPin,
    accent: 'from-red-500/35 via-red-900/20 to-transparent',
    sub: '3 Branches',
  },
  {
    title: 'Book a Round',
    description: 'Request your free trial. Our team calls to confirm your slot.',
    icon: Calendar,
    accent: 'from-red-500/35 via-red-900/20 to-transparent',
    sub: 'Confirmed by Call',
  },
  {
    title: 'Train Together',
    description: 'Check in with QR, meet coaches, and track your rounds.',
    icon: Users,
    accent: 'from-red-500/35 via-red-900/20 to-transparent',
    sub: 'Track in App',
  },
];

const FAQS = [
  {
    q: 'Do I need boxing experience or my own gloves?',
    a: 'No experience needed. Just wear athletic clothes, sneakers, and bring water. Coaches walk you through stance, wraps, and basics from your first round.',
  },
  {
    q: 'What happens after I request a free trial?',
    a: 'Our sales team calls you shortly to confirm your branch, class time, and coach before you arrive.',
  },
  {
    q: 'What are the age groups?',
    a: 'Kids Boxing is 5–10, Juniors Boxing is 11–15, and Adults Boxing is 16 and up.',
  },
  {
    q: 'Which branches are open year-round?',
    a: 'Maxim Compound, Mivida Compound, and Impact by Strike (Maxim Mall) in New Cairo. Playa North Coast runs seasonally.',
  },
];

const NAV_LINKS = [
  { label: 'How it works', href: '#how-it-works' },
  { label: 'Programs', href: '#programs' },
  { label: 'Locations', href: '#locations' },
  { label: 'App', href: '#app' },
];

/** Subtle scroll-reveal hook matching Playball's crisp entrance motion */
function useRevealOnScroll<T extends HTMLElement>() {
  const ref = useRef<T | null>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { threshold: 0.14 }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return { ref, visible };
}

/** Playball-exact 3 angled phone showcase displaying authentic Strike app UI */
function StrikePhoneShowcase({ onStartTrial }: { onStartTrial: () => void }) {
  const { ref, visible } = useRevealOnScroll<HTMLDivElement>();

  return (
    <section
      id="app"
      ref={ref}
      className="relative overflow-hidden bg-[#080a09] py-20 sm:py-28 border-t border-white/5"
    >
      <div
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_center,rgba(220,38,38,0.14),transparent_62%)]"
        aria-hidden="true"
      />
      <div className="relative mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 lg:grid-cols-[1fr_auto_1fr] items-center gap-8 lg:gap-4">
          {/* Left Headline */}
          <div
            className={`text-center lg:text-right transition-all duration-700 ${
              visible ? 'opacity-100 translate-x-0' : 'opacity-0 -translate-x-6'
            }`}
          >
            <h2
              className="font-extrabold tracking-[-0.03em] leading-[1.02] text-white"
              style={{ fontSize: 'clamp(2.3rem, 4.4vw, 3.65rem)' }}
            >
              Your Rounds,
            </h2>
          </div>

          {/* Center 3-Phone Fan (hover widens subtly like Playball) */}
          <div className="group/phones relative flex items-center justify-center h-[390px] sm:h-[450px] lg:h-[500px] w-full max-w-[540px] mx-auto select-none">
            {/* Left Phone — Member Pass */}
            <div
              className={`hidden sm:flex flex-col w-[186px] lg:w-[202px] h-[364px] lg:h-[398px] rounded-[28px] border-[5px] border-zinc-700/80 bg-[#0d0e10] p-3.5 shadow-2xl shadow-black/90 -mr-10 -rotate-[7deg] translate-y-4 overflow-hidden transition-all duration-700 ease-out group-hover/phones:-translate-x-4 group-hover/phones:-rotate-[10deg] ${
                visible ? 'opacity-100' : 'opacity-0 translate-y-12'
              }`}
            >
              <div className="mx-auto mb-3 h-4 w-16 rounded-full bg-black" />
              <div className="flex items-center justify-between text-[10px] text-zinc-400 mb-3">
                <span className="font-bold text-white">Member Pass</span>
                <span className="rounded-full bg-red-600/20 px-2 py-0.5 text-[9px] font-semibold text-red-400">
                  Active
                </span>
              </div>
              <div className="rounded-2xl bg-zinc-900 border border-zinc-800 p-3 flex flex-col items-center gap-2 mb-3">
                <div className="h-24 w-24 rounded-xl bg-white p-2 flex items-center justify-center">
                  <QrCode className="h-full w-full text-zinc-950" strokeWidth={1.6} />
                </div>
                <p className="text-[10px] font-semibold text-zinc-300 tracking-wider">ID #4821</p>
              </div>
              <div className="space-y-2 text-[10px]">
                <div className="rounded-xl bg-zinc-900/90 border border-zinc-800 px-3 py-2 flex items-center justify-between">
                  <span className="text-zinc-400">Remaining</span>
                  <span className="font-bold text-white">12 Sessions</span>
                </div>
                <div className="rounded-xl bg-zinc-900/90 border border-zinc-800 px-3 py-2 flex items-center justify-between">
                  <span className="text-zinc-400">Home Club</span>
                  <span className="font-bold text-white">Mivida</span>
                </div>
                <div className="rounded-xl bg-zinc-900/90 border border-zinc-800 px-3 py-2 flex items-center justify-between">
                  <span className="text-zinc-400">Streak</span>
                  <span className="font-bold text-red-400">6 Weeks</span>
                </div>
              </div>
            </div>

            {/* Center Phone — Live Bookings */}
            <div
              className={`relative z-10 flex flex-col w-[226px] sm:w-[220px] lg:w-[240px] h-[428px] sm:h-[422px] lg:h-[466px] rounded-[32px] border-[6px] border-zinc-600/90 bg-[#0b0c0e] p-4 shadow-[0_32px_90px_rgba(0,0,0,0.9)] overflow-hidden transition-all duration-700 ease-out group-hover/phones:-translate-y-2 ${
                visible ? 'opacity-100 scale-100' : 'opacity-0 scale-95 translate-y-8'
              }`}
            >
              <div className="mx-auto mb-3 h-4 w-20 rounded-full bg-black" />
              <div className="flex items-center justify-between mb-4">
                <img
                  src="/strikelogo.png"
                  alt=""
                  width={68}
                  height={16}
                  className="h-4 w-[68px] object-contain object-left opacity-95"
                />
                <span className="text-[10px] font-semibold text-zinc-400">Tue · Dec 22</span>
              </div>

              <p className="text-[11px] font-semibold text-zinc-400 mb-2">Today&apos;s classes</p>
              <div className="space-y-2.5 flex-1">
                <div className="rounded-2xl bg-zinc-900 border border-red-500/45 p-3">
                  <div className="flex items-center gap-1.5 mb-1.5">
                    <span className="rounded-full bg-red-600/20 px-2 py-0.5 text-[9px] font-semibold text-red-400">
                      Adults
                    </span>
                    <span className="rounded-full bg-zinc-800 px-2 py-0.5 text-[9px] font-medium text-zinc-300">
                      Mivida
                    </span>
                  </div>
                  <p className="text-xs font-bold text-white">Adult Boxing</p>
                  <div className="flex items-center gap-1 text-[10px] text-zinc-400 mt-1 mb-2.5">
                    <Clock className="h-3 w-3" />
                    <span>8:00 PM – 9:00 PM</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] text-zinc-400">14 / 20 joined</span>
                    <span className="rounded-full bg-red-600 px-3 py-1 text-[10px] font-bold text-white">
                      Book
                    </span>
                  </div>
                </div>

                <div className="rounded-2xl bg-zinc-900/70 border border-zinc-800 p-3">
                  <div className="flex items-center gap-1.5 mb-1.5">
                    <span className="rounded-full bg-zinc-800 px-2 py-0.5 text-[9px] font-medium text-zinc-300">
                      Juniors
                    </span>
                    <span className="rounded-full bg-zinc-800 px-2 py-0.5 text-[9px] font-medium text-zinc-300">
                      Maxim
                    </span>
                  </div>
                  <p className="text-xs font-bold text-white">Juniors Foundation</p>
                  <div className="flex items-center gap-1 text-[10px] text-zinc-400 mt-1">
                    <Clock className="h-3 w-3" />
                    <span>6:00 PM – 7:00 PM</span>
                  </div>
                </div>

                <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 px-3 py-2 flex items-center gap-2">
                  <Check className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
                  <span className="text-[10px] font-semibold text-emerald-300">
                    Booking confirmed
                  </span>
                </div>
              </div>

              <div className="mt-3 pt-2.5 border-t border-zinc-800 flex items-center justify-around text-[9px] text-zinc-500">
                <div className="flex flex-col items-center gap-0.5">
                  <QrCode className="h-3.5 w-3.5" />
                  <span>Pass</span>
                </div>
                <div className="flex flex-col items-center gap-0.5 text-white">
                  <Calendar className="h-3.5 w-3.5" />
                  <span>Bookings</span>
                </div>
                <div className="flex flex-col items-center gap-0.5">
                  <Wallet className="h-3.5 w-3.5" />
                  <span>Wallet</span>
                </div>
              </div>
            </div>

            {/* Right Phone — Progress & Branches */}
            <div
              className={`hidden sm:flex flex-col w-[186px] lg:w-[202px] h-[364px] lg:h-[398px] rounded-[28px] border-[5px] border-zinc-700/80 bg-[#0d0e10] p-3.5 shadow-2xl shadow-black/90 -ml-10 rotate-[7deg] translate-y-4 overflow-hidden transition-all duration-700 ease-out group-hover/phones:translate-x-4 group-hover/phones:rotate-[10deg] ${
                visible ? 'opacity-100' : 'opacity-0 translate-y-12'
              }`}
            >
              <div className="mx-auto mb-3 h-4 w-16 rounded-full bg-black" />
              <p className="text-[10px] font-bold text-white mb-2.5">Your Progress</p>
              <div className="rounded-2xl bg-zinc-900 border border-zinc-800 p-3 mb-2.5">
                <p className="text-[9px] text-zinc-400 uppercase tracking-wider">This Month</p>
                <p className="text-2xl font-black text-white mt-0.5">11 Rounds</p>
                <div className="mt-2 h-1.5 w-full rounded-full bg-zinc-800 overflow-hidden">
                  <div className="h-full w-3/4 rounded-full bg-red-600" />
                </div>
              </div>
              <div className="space-y-2 text-[10px]">
                <div className="rounded-xl bg-zinc-900/90 border border-zinc-800 p-2.5">
                  <p className="font-semibold text-white">Maxim Compound</p>
                  <p className="text-zinc-400 text-[9px] mt-0.5">Adults · Juniors · Kids</p>
                </div>
                <div className="rounded-xl bg-zinc-900/90 border border-zinc-800 p-2.5">
                  <p className="font-semibold text-white">Mivida Compound</p>
                  <p className="text-zinc-400 text-[9px] mt-0.5">Lake District</p>
                </div>
                <div className="rounded-xl bg-zinc-900/90 border border-zinc-800 p-2.5">
                  <p className="font-semibold text-white">Impact by Strike</p>
                  <p className="text-zinc-400 text-[9px] mt-0.5">Maxim Mall</p>
                </div>
              </div>
            </div>
          </div>

          {/* Right Headline */}
          <div
            className={`text-center lg:text-left transition-all duration-700 ${
              visible ? 'opacity-100 translate-x-0' : 'opacity-0 translate-x-6'
            }`}
          >
            <p
              className="font-extrabold tracking-[-0.03em] leading-[1.02] text-red-500"
              style={{ fontSize: 'clamp(2.3rem, 4.4vw, 3.65rem)' }}
            >
              Your Progress.
            </p>
          </div>
        </div>

        <div className="mt-12 flex justify-center">
          <button
            type="button"
            onClick={onStartTrial}
            className="min-h-[52px] inline-flex items-center justify-center rounded-full bg-red-600 px-9 text-base font-bold text-white shadow-[0_0_28px_rgba(220,38,38,0.35)] transition duration-200 hover:scale-[1.04] hover:bg-red-500 active:scale-[0.98]"
          >
            Start free trial
          </button>
        </div>
      </div>
    </section>
  );
}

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
  const [scrolled, setScrolled] = useState(false);

  const howReveal = useRevealOnScroll<HTMLElement>();
  const programsReveal = useRevealOnScroll<HTMLElement>();
  const locationsReveal = useRevealOnScroll<HTMLElement>();

  useEffect(() => {
    captureStrikeAttribution();
    injectStrikeLandingSeo();
    initStrikeTracking({
      metaPixelId: (import.meta as any).env?.VITE_STRIKE_META_PIXEL_ID,
      ga4MeasurementId: (import.meta as any).env?.VITE_STRIKE_GA4_MEASUREMENT_ID,
    });
    const onScroll = () => setScrolled(window.scrollY > 24);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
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
        note: 'Adults, Juniors & Kids boxing floor.',
        directionsUrl: buildBranchDirectionsUrl(STRIKE_BRANCH_COORDINATES.maxim, isIos),
      },
      {
        id: 'mivida',
        name: 'Mivida Compound',
        address: STRIKE_BRANCH_COORDINATES.mivida.address,
        image: '/strike-packages/hero-kids-juniors.jpg',
        note: 'Lake District club for Adults & Mivida Kids.',
        directionsUrl: buildBranchDirectionsUrl(STRIKE_BRANCH_COORDINATES.mivida, isIos),
      },
      {
        id: 'impact',
        name: 'Impact by Strike',
        address: STRIKE_BRANCH_COORDINATES.impact.address,
        image: '/strike_impact_outdoor.png',
        note: 'Conditioning and strength studio at Maxim Mall.',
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
        ? 'iOS App Store link launching soon. Tap Log in to open Strike in your browser.'
        : 'Google Play link launching soon. Tap Log in to open Strike in your browser.'
    );
  };

  const handleDirections = (url: string) => {
    openBranchDirections(url, isRunningInNativeApp());
  };

  return (
    <div className="min-h-screen bg-[#080a09] text-white font-sans antialiased selection:bg-red-600 selection:text-white pb-20 md:pb-0">
      <style>{`
        @keyframes strikeZoom {
          0% { transform: scale(1); }
          50% { transform: scale(1.06); }
          100% { transform: scale(1); }
        }
        @keyframes strikePopIn {
          0% { opacity: 0; transform: translateY(18px) scale(0.97); }
          100% { opacity: 1; transform: translateY(0) scale(1); }
        }
        @keyframes strikeFloat {
          0%, 100% { transform: translateY(0px); }
          50% { transform: translateY(-7px); }
        }
        .strike-bg-zoom {
          animation: strikeZoom 20s ease-in-out infinite;
        }
        .strike-pop-1 { animation: strikePopIn 0.65s cubic-bezier(0.22, 1, 0.36, 1) both; }
        .strike-pop-2 { animation: strikePopIn 0.75s cubic-bezier(0.22, 1, 0.36, 1) 0.1s both; }
        .strike-pop-3 { animation: strikePopIn 0.8s cubic-bezier(0.22, 1, 0.36, 1) 0.2s both; }
        .strike-icon-float { animation: strikeFloat 4.2s ease-in-out infinite; }
        @media (prefers-reduced-motion: reduce) {
          .strike-bg-zoom, .strike-pop-1, .strike-pop-2, .strike-pop-3, .strike-icon-float {
            animation: none !important;
          }
        }
      `}</style>

      {/* ── 1. PLAYBALL-STYLE DARK HEADER (crisp white STRIKE logo) ── */}
      <header
        className={`sticky top-0 z-50 transition-all duration-300 ${
          scrolled
            ? 'bg-[#080a09]/92 backdrop-blur-xl border-b border-white/10 shadow-lg shadow-black/40'
            : 'bg-[#080a09]/80 backdrop-blur-md border-b border-transparent'
        }`}
      >
        <div className="mx-auto flex h-16 sm:h-[72px] max-w-7xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
          <a
            href="#top"
            className="inline-flex items-center shrink-0 focus:outline-none"
            aria-label="Strike Boxing Club Home"
          >
            <img
              src="/strikelogo.png"
              alt="Strike Boxing Club"
              width={136}
              height={32}
              className="block h-6 sm:h-7 w-[118px] sm:w-[136px] object-contain object-left"
            />
          </a>

          <nav className="hidden md:flex items-center gap-7" aria-label="Primary">
            {NAV_LINKS.map((link) => (
              <a
                key={link.href}
                href={link.href}
                className="text-sm font-medium text-zinc-300 transition hover:text-white"
              >
                {link.label}
              </a>
            ))}
          </nav>

          <div className="hidden md:flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => scrollToTrialForm()}
              className="min-h-[40px] inline-flex items-center rounded-full bg-red-600 px-5 text-sm font-bold text-white transition duration-200 hover:bg-red-500 hover:scale-[1.03] active:scale-[0.98]"
            >
              Start free trial
            </button>
            <button
              type="button"
              onClick={onMemberLogin}
              className="min-h-[40px] inline-flex items-center rounded-full border border-red-500/60 bg-transparent px-5 text-sm font-semibold text-white transition hover:bg-red-600/15"
            >
              Log in
            </button>
          </div>

          <button
            type="button"
            onClick={() => setMobileMenuOpen((v) => !v)}
            className="inline-flex md:hidden h-10 w-10 items-center justify-center rounded-full border border-zinc-700 text-white shrink-0"
            aria-label={mobileMenuOpen ? 'Close menu' : 'Open menu'}
            aria-expanded={mobileMenuOpen}
          >
            {mobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>

        {mobileMenuOpen && (
          <div className="md:hidden border-t border-white/10 bg-[#080a09] px-4 pb-5 pt-3">
            <nav className="flex flex-col space-y-1 mb-4" aria-label="Mobile Navigation">
              {NAV_LINKS.map((link) => (
                <a
                  key={link.href}
                  href={link.href}
                  onClick={() => setMobileMenuOpen(false)}
                  className="rounded-lg px-3 py-2.5 text-base font-medium text-zinc-200 hover:bg-white/5"
                >
                  {link.label}
                </a>
              ))}
            </nav>
            <div className="flex flex-col gap-2.5">
              <button
                type="button"
                onClick={() => scrollToTrialForm()}
                className="min-h-[46px] w-full rounded-full bg-red-600 px-5 text-sm font-bold text-white"
              >
                Start free trial
              </button>
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  onMemberLogin();
                }}
                className="min-h-[46px] w-full rounded-full border border-red-500/60 px-5 text-sm font-semibold text-white"
              >
                Log in
              </button>
            </div>
          </div>
        )}
      </header>

      <main id="top">
        {/* ── 2. PLAYBALL-STYLE CENTERPIECE BOXING HERO ── */}
        <section className="relative overflow-hidden bg-[#080a09] min-h-[68vh] sm:min-h-[72vh] flex items-center justify-center">
          <img
            src="/strike_slide_outdoor.png"
            alt="Strike Boxing Club outdoor session"
            className="strike-bg-zoom absolute inset-0 h-full w-full object-cover object-center opacity-45"
          />
          <div
            className="absolute inset-0 bg-gradient-to-b from-[#080a09]/80 via-[#1b0608]/55 to-[#080a09]"
            aria-hidden="true"
          />
          <div
            className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_center,rgba(220,38,38,0.18),transparent_62%)]"
            aria-hidden="true"
          />

          <div className="relative z-10 mx-auto max-w-4xl px-4 sm:px-6 text-center py-20 sm:py-28">
            <img
              src="/strikelogo.png"
              alt="Strike Boxing Club"
              width={420}
              height={96}
              className="strike-pop-1 mx-auto block h-14 sm:h-20 md:h-24 w-[240px] sm:w-[340px] md:w-[420px] object-contain mb-5"
            />
            <p className="strike-pop-2 text-2xl sm:text-4xl font-extrabold tracking-tight text-red-500 mb-9">
              Train. Book. Connect.
            </p>
            <div className="strike-pop-3 flex flex-col sm:flex-row items-center justify-center gap-3.5">
              <a
                href="#download-app"
                className="min-h-[50px] w-full sm:w-auto inline-flex items-center justify-center rounded-full bg-red-600 px-8 text-sm sm:text-base font-bold text-white shadow-[0_0_30px_rgba(220,38,38,0.35)] transition duration-200 hover:scale-[1.04] hover:bg-red-500 active:scale-[0.98]"
              >
                Download App
              </a>
              <button
                type="button"
                onClick={() => scrollToTrialForm()}
                className="min-h-[50px] w-full sm:w-auto inline-flex items-center justify-center rounded-full border border-red-500/70 bg-black/30 px-8 text-sm sm:text-base font-bold text-white backdrop-blur-sm transition duration-200 hover:scale-[1.04] hover:bg-red-600/15"
              >
                Start free trial
              </button>
            </div>
          </div>
        </section>

        {/* ── 3. HOW IT WORKS (Playball-style red-glow cards) ── */}
        <section
          id="how-it-works"
          ref={howReveal.ref}
          className="bg-[#080a09] pt-6 pb-24 sm:pb-28"
        >
          <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
            <h2 className="text-center text-3xl sm:text-4xl font-extrabold tracking-[-0.02em] mb-16">
              <span className="text-red-500">How</span>{' '}
              <span className="text-white">It Works</span>
            </h2>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-8 lg:gap-7">
              {HOW_IT_WORKS.map((item, idx) => {
                const Icon = item.icon;
                return (
                  <div
                    key={item.title}
                    className={`group relative flex flex-col items-center text-center rounded-3xl border border-red-500/35 bg-gradient-to-b from-red-950/35 via-[#0e0f11] to-[#090a0b] px-7 pt-16 pb-10 transition-all duration-500 hover:-translate-y-2 hover:border-red-500/70 hover:shadow-[0_18px_50px_rgba(220,38,38,0.18)] ${
                      howReveal.visible ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-8'
                    }`}
                    style={{ transitionDelay: `${idx * 90}ms` }}
                  >
                    {/* Popped floating boxing badge */}
                    <div
                      className="strike-icon-float -mt-24 mb-5 flex h-20 w-20 items-center justify-center rounded-2xl border border-red-500/50 bg-gradient-to-br from-red-500 to-red-700 text-white shadow-[0_14px_34px_rgba(220,38,38,0.45)] transition-transform duration-300 group-hover:scale-110"
                      style={{ animationDelay: `${idx * 0.6}s` }}
                    >
                      <Icon className="h-9 w-9" strokeWidth={2.2} />
                    </div>
                    <h3 className="text-lg font-extrabold text-white tracking-tight">
                      {item.title}
                    </h3>
                    <p className="mt-2.5 text-sm text-zinc-400 leading-relaxed max-w-[240px]">
                      {item.description}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* ── 4. "Your Rounds, [3 Phones] Your Progress." ── */}
        <StrikePhoneShowcase onStartTrial={() => scrollToTrialForm()} />

        {/* ── 5. PROGRAMS ── */}
        <section
          id="programs"
          ref={programsReveal.ref}
          className="bg-white text-zinc-950 py-20 sm:py-24"
        >
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="max-w-xl mb-12">
              <h2 className="text-3xl sm:text-4xl font-extrabold tracking-[-0.03em]">
                Programs for every age
              </h2>
              <p className="mt-3 text-zinc-600 text-base">
                Pick the group that fits you and come try a session on us.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-6 lg:gap-8">
              {PROGRAMS.map((prog, idx) => (
                <article
                  key={prog.id}
                  className={`group flex flex-col overflow-hidden rounded-2xl border border-zinc-200 bg-white transition-all duration-500 hover:-translate-y-1.5 hover:shadow-xl ${
                    programsReveal.visible ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-8'
                  }`}
                  style={{ transitionDelay: `${idx * 80}ms` }}
                >
                  <div className="relative h-60 w-full overflow-hidden bg-zinc-100">
                    <img
                      src={prog.image}
                      alt={prog.title}
                      loading="lazy"
                      className="h-full w-full object-cover object-center transition duration-500 group-hover:scale-105"
                    />
                  </div>
                  <div className="flex flex-1 flex-col p-6">
                    <div className="flex items-baseline justify-between gap-2 mb-2">
                      <h3 className="text-xl font-bold tracking-tight">{prog.title}</h3>
                      <span className="text-xs font-semibold text-zinc-500">Ages {prog.ages}</span>
                    </div>
                    <p className="text-sm text-zinc-600 leading-relaxed mb-4">
                      {prog.description}
                    </p>
                    <ul className="space-y-1.5 mb-6 text-sm text-zinc-700">
                      {prog.details.map((item) => (
                        <li key={item} className="flex items-start gap-2">
                          <Check className="h-4 w-4 text-red-600 shrink-0 mt-0.5" />
                          <span>{item}</span>
                        </li>
                      ))}
                    </ul>
                    <button
                      type="button"
                      onClick={() => scrollToTrialForm({ program: prog.id })}
                      className="mt-auto min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-full bg-zinc-950 px-5 text-sm font-semibold text-white transition hover:bg-red-600"
                    >
                      Try {prog.title.replace(' Boxing', '')} free
                      <ArrowRight className="h-4 w-4" />
                    </button>
                  </div>
                </article>
              ))}
            </div>
          </div>
        </section>

        {/* ── 6. LOCATIONS ── */}
        <section
          id="locations"
          ref={locationsReveal.ref}
          className="bg-zinc-50 text-zinc-950 py-20 sm:py-24 border-y border-zinc-200/80"
        >
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="max-w-xl mb-12">
              <h2 className="text-3xl sm:text-4xl font-extrabold tracking-[-0.03em]">
                Three New Cairo clubs
              </h2>
              <p className="mt-3 text-zinc-600 text-base">
                Train close to home at Maxim Compound, Mivida Compound, or Impact by Strike.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-6 lg:gap-8">
              {locations.map((loc, idx) => (
                <article
                  key={loc.id}
                  className={`flex flex-col overflow-hidden rounded-2xl border border-zinc-200 bg-white transition-all duration-500 hover:-translate-y-1 hover:shadow-lg ${
                    locationsReveal.visible ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-8'
                  }`}
                  style={{ transitionDelay: `${idx * 80}ms` }}
                >
                  <div className="h-48 w-full overflow-hidden bg-zinc-100">
                    <img
                      src={loc.image}
                      alt={loc.name}
                      loading="lazy"
                      className="h-full w-full object-cover object-center transition duration-500 hover:scale-105"
                    />
                  </div>
                  <div className="flex flex-1 flex-col p-6">
                    <h3 className="text-lg font-bold tracking-tight">{loc.name}</h3>
                    <p className="text-xs text-zinc-500 mt-1">{loc.address}</p>
                    <p className="text-sm text-zinc-600 mt-3 mb-5">{loc.note}</p>
                    <div className="mt-auto flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => scrollToTrialForm({ branch: loc.name })}
                        className="min-h-[42px] flex-1 rounded-full bg-zinc-950 px-4 text-xs font-semibold text-white transition hover:bg-red-600"
                      >
                        Book trial here
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDirections(loc.directionsUrl)}
                        className="min-h-[42px] inline-flex items-center gap-1 rounded-full border border-zinc-300 px-4 text-xs font-semibold text-zinc-800 transition hover:bg-zinc-100"
                      >
                        <MapPin className="h-3.5 w-3.5" />
                        Map
                      </button>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          </div>
        </section>

        {/* ── 7. FREE TRIAL FORM ── */}
        <section id="free-trial" className="bg-[#080a09] text-white py-20 sm:py-24">
          <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 items-start">
              <div className="lg:col-span-5">
                <h2 className="text-3xl sm:text-4xl font-extrabold tracking-[-0.03em]">
                  Book your free trial
                </h2>
                <p className="mt-4 text-zinc-400 leading-relaxed">
                  Leave your details and preferred club. Our sales team will call you shortly to
                  confirm your slot before you arrive.
                </p>
                <div className="mt-8 space-y-3 text-sm text-zinc-300">
                  <p className="flex items-center gap-2.5">
                    <PhoneCall className="h-4 w-4 text-red-500 shrink-0" />
                    Confirmed personally by phone
                  </p>
                  <p className="flex items-center gap-2.5">
                    <Check className="h-4 w-4 text-red-500 shrink-0" />
                    No gear or experience required
                  </p>
                  <p className="flex items-center gap-2.5">
                    <MapPin className="h-4 w-4 text-red-500 shrink-0" />
                    Maxim, Mivida &amp; Impact by Strike
                  </p>
                </div>
              </div>

              <div className="lg:col-span-7">
                <div className="rounded-3xl bg-white text-zinc-950 p-6 sm:p-8 shadow-2xl">
                  <StrikeTrialBookingForm
                    selectedProgram={selectedProgram}
                    selectedBranch={selectedBranch}
                    onProgramChange={setSelectedProgram}
                    onBranchChange={setSelectedBranch}
                    initialConfirmed={initialConfirmed}
                  />
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* ── 8. DOWNLOAD APP ── */}
        <section id="download-app" className="bg-[#080a09] text-white py-20 sm:py-24 border-t border-white/10">
          <div className="mx-auto max-w-4xl px-4 sm:px-6 lg:px-8 text-center">
            <h2 className="text-3xl sm:text-4xl font-extrabold tracking-[-0.03em]">
              Get the Strike app
            </h2>
            <p className="mt-4 text-zinc-400 max-w-lg mx-auto">
              Book classes, check in with your member QR code, and track remaining sessions.
            </p>
            <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => handleAppDownload('ios')}
                className="min-h-[48px] inline-flex items-center gap-2 rounded-full bg-red-600 px-6 text-sm font-bold text-white transition hover:bg-red-500"
              >
                <Smartphone className="h-4 w-4" />
                Download for iOS
              </button>
              <button
                type="button"
                onClick={() => handleAppDownload('android')}
                className="min-h-[48px] inline-flex items-center gap-2 rounded-full border border-zinc-700 px-6 text-sm font-bold text-white transition hover:border-zinc-500"
              >
                <Smartphone className="h-4 w-4" />
                Download for Android
              </button>
            </div>
            {appNotice && (
              <p className="mt-4 text-xs text-zinc-400">
                {appNotice}{' '}
                <button
                  type="button"
                  onClick={onMemberLogin}
                  className="underline text-white font-semibold"
                >
                  Open Log in
                </button>
              </p>
            )}
          </div>
        </section>

        {/* ── 9. FAQ ── */}
        <section className="bg-white text-zinc-950 py-20 sm:py-24">
          <div className="mx-auto max-w-3xl px-4 sm:px-6 lg:px-8">
            <h2 className="text-3xl sm:text-4xl font-extrabold tracking-[-0.03em] mb-10">
              Questions
            </h2>
            <div className="divide-y divide-zinc-200 border-y border-zinc-200">
              {FAQS.map((item, idx) => {
                const isOpen = openFaqIndex === idx;
                return (
                  <div key={item.q}>
                    <button
                      type="button"
                      onClick={() => setOpenFaqIndex(isOpen ? null : idx)}
                      className="flex w-full items-center justify-between gap-4 py-5 text-left"
                      aria-expanded={isOpen}
                    >
                      <span className="text-base font-semibold text-zinc-950">{item.q}</span>
                      <ChevronDown
                        className={`h-5 w-5 text-zinc-400 shrink-0 transition-transform ${
                          isOpen ? 'rotate-180' : ''
                        }`}
                      />
                    </button>
                    {isOpen && (
                      <p className="pb-5 text-sm text-zinc-600 leading-relaxed">{item.a}</p>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </section>
      </main>

      {/* ── 10. FOOTER ── */}
      <footer className="bg-[#080a09] text-zinc-400 py-14 border-t border-white/10">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="grid grid-cols-1 md:grid-cols-12 gap-10">
            <div className="md:col-span-5">
              <img
                src="/strikelogo.png"
                alt="Strike Boxing Club"
                width={136}
                height={32}
                className="block h-7 w-[136px] object-contain object-left mb-4"
              />
              <p className="text-sm leading-relaxed max-w-sm">
                Boxing club for Adults, Juniors, and Kids across New Cairo.
              </p>
            </div>

            <div className="md:col-span-3">
              <h3 className="text-xs font-bold uppercase tracking-wider text-white mb-4">
                Locations
              </h3>
              <ul className="space-y-2.5 text-sm">
                <li>Maxim Compound</li>
                <li>Mivida Compound</li>
                <li>Impact by Strike</li>
                <li className="text-zinc-500">Playa North Coast (Seasonal)</li>
              </ul>
            </div>

            <div className="md:col-span-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-white mb-4">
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
              <h3 className="text-xs font-bold uppercase tracking-wider text-white mb-4">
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

          <div className="mt-12 pt-6 border-t border-white/10 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-zinc-500">
            <p>© {new Date().getFullYear()} Strike Boxing Club.</p>
            <p>Maxim · Mivida · Impact by Strike</p>
          </div>
        </div>
      </footer>

      {/* Sticky Mobile Quick-CTA Bar */}
      <div className="fixed inset-x-0 bottom-0 z-40 md:hidden border-t border-white/10 bg-[#080a09]/95 px-4 py-3 backdrop-blur-md">
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => scrollToTrialForm()}
            className="min-h-[46px] flex-1 rounded-full bg-red-600 px-5 text-sm font-bold text-white"
          >
            Start free trial
          </button>
          <button
            type="button"
            onClick={onMemberLogin}
            className="min-h-[46px] rounded-full border border-red-500/60 px-4 text-sm font-semibold text-white"
          >
            Log in
          </button>
        </div>
      </div>
    </div>
  );
}
