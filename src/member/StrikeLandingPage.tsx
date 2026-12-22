import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Calendar,
  Check,
  ChevronDown,
  MapPin,
  PhoneCall,
  Smartphone,
  Users,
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

/** Apple-style bidirectional scroll reveal: fades in on entry, gently eases out off-screen */
function useRevealOnScroll<T extends HTMLElement>(once = false) {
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
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setVisible(true);
            if (once) observer.disconnect();
          } else if (!once) {
            setVisible(false);
          }
        }
      },
      { threshold: 0.08, rootMargin: '0px 0px -4% 0px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [once]);

  return { ref, visible };
}

type PhoneScreenId = 'home' | 'schedule' | 'profile';

const PHONE_SCREENS: {
  id: PhoneScreenId;
  label: string;
  caption: string;
  src: string;
  alt: string;
}[] = [
  {
    id: 'home',
    label: 'Home Pass',
    caption: 'Live session balance & quick-booking guide',
    src: '/strike-app-screens/screen-home.png',
    alt: 'Strike Boxing Club app home screen showing active member pass and available sessions',
  },
  {
    id: 'schedule',
    label: 'Live Schedule',
    caption: 'Official branch timetable with instant booking',
    src: '/strike-app-screens/screen-timetable.png',
    alt: 'Strike Boxing Club app weekly timetable showing Adult Boxing at Mivida',
  },
  {
    id: 'profile',
    label: 'Member Profile',
    caption: 'Package status, home club & progress',
    src: '/strike-app-screens/screen-profile.png',
    alt: 'Strike Boxing Club app member profile showing active package and branch details',
  },
];

/** Smooth scroll-triggered number counter (GPU-friendly, respects reduced motion) */
function AnimatedMetric({
  target,
  suffix = '',
  label,
}: {
  target: number;
  suffix?: string;
  label: string;
}) {
  const { ref, visible } = useRevealOnScroll<HTMLDivElement>(true);
  const [value, setValue] = useState(0);

  useEffect(() => {
    if (!visible) return;
    if (
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    ) {
      setValue(target);
      return;
    }
    const duration = 900;
    const start = performance.now();
    let raf = 0;
    const step = (now: number) => {
      const progress = Math.min((now - start) / duration, 1);
      const eased = 1 - Math.pow(1 - progress, 3);
      setValue(Math.round(target * eased));
      if (progress < 1) {
        raf = requestAnimationFrame(step);
      }
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [visible, target]);

  return (
    <div ref={ref} className="text-center px-3 py-4">
      <p className="text-3xl sm:text-4xl font-black tracking-tight text-white tabular-nums">
        {value}
        <span className="text-red-500">{suffix}</span>
      </p>
      <p className="mt-1 text-xs sm:text-sm font-medium text-zinc-400">{label}</p>
    </div>
  );
}

/** Interactive cursor-spotlight card for How It Works */
function SpotlightCard({
  children,
  className = '',
  style,
}: {
  children: React.ReactNode;
  className?: string;
  style?: React.CSSProperties;
}) {
  const cardRef = useRef<HTMLDivElement | null>(null);

  const handleMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const el = cardRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    el.style.setProperty('--mx', `${x}px`);
    el.style.setProperty('--my', `${y}px`);
  };

  return (
    <div
      ref={cardRef}
      onMouseMove={handleMove}
      className={`strike-spotlight-card ${className}`}
      style={style}
    >
      {children}
    </div>
  );
}

/** Interactive 3-phone showcase using REAL dark-mode Strike app screenshots + 3D mouse-tilt */
function StrikePhoneShowcase({
  onStartTrial,
  scrollOffset = 0,
}: {
  onStartTrial: () => void;
  scrollOffset?: number;
}) {
  const { ref, visible } = useRevealOnScroll<HTMLDivElement>(true);
  const [activePhone, setActivePhone] = useState<PhoneScreenId>('schedule');
  const [tilt, setTilt] = useState<{ rx: number; ry: number }>({ rx: 0, ry: 0 });
  const stageRef = useRef<HTMLDivElement | null>(null);

  const activeIndex = PHONE_SCREENS.findIndex((s) => s.id === activePhone);
  const activeMeta = PHONE_SCREENS[activeIndex] ?? PHONE_SCREENS[1];

  const handleStageMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    ) {
      return;
    }
    const el = stageRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const px = (e.clientX - rect.left) / rect.width - 0.5;
    const py = (e.clientY - rect.top) / rect.height - 0.5;
    setTilt({
      rx: Number((-py * 8).toFixed(2)),
      ry: Number((px * 11).toFixed(2)),
    });
  };

  const handleStageLeave = () => {
    setTilt({ rx: 0, ry: 0 });
  };

  // Compute slot position relative to activePhone: -1 (left), 0 (center), 1 (right)
  const getSlot = (idx: number): -1 | 0 | 1 => {
    const diff = (idx - activeIndex + 3) % 3;
    if (diff === 0) return 0;
    if (diff === 1) return 1;
    return -1;
  };

  return (
    <section
      id="app"
      ref={ref}
      className="relative overflow-hidden bg-[#080a09] py-20 sm:py-28 border-t border-white/5"
    >
      {/* Subtle editorial scroll-drift watermark typography */}
      <div
        className="pointer-events-none absolute inset-x-0 top-1/2 -translate-y-1/2 overflow-hidden select-none flex justify-center"
        aria-hidden="true"
      >
        <span
          className="text-[22vw] font-black tracking-[-0.06em] uppercase text-white/[0.025] leading-none whitespace-nowrap will-change-transform"
          style={{
            transform: `translate3d(${((scrollOffset % 1200) - 600) * -0.06}px, 0, 0)`,
          }}
        >
          STRIKE
        </span>
      </div>
      {/* Ambient pulsing red glow behind the phones */}
      <div
        className="strike-glow-pulse pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_center,rgba(220,38,38,0.18),transparent_60%)]"
        aria-hidden="true"
      />
      <div className="relative mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        {/* Mobile/Tablet crisp stacked headline (avoids top/bottom phone collision) */}
        <div
          className={`lg:hidden text-center mb-8 transition-all duration-700 ease-[cubic-bezier(0.22,1,0.36,1)] ${
            visible ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-5'
          }`}
        >
          <h2
            className="font-extrabold tracking-[-0.03em] leading-[1.06] text-white"
            style={{ fontSize: 'clamp(2.1rem, 8vw, 3rem)' }}
          >
            Your Rounds,{' '}
            <span className="text-red-500 block sm:inline">Your Progress.</span>
          </h2>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-[1fr_auto_1fr] items-center gap-6 lg:gap-6">
          {/* Desktop Left Headline */}
          <div
            className={`hidden lg:block text-right transition-all duration-700 ${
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

          {/* Center Interactive 3-Phone Stage (real dark-mode Strike app screenshots) */}
          <div
            ref={stageRef}
            onMouseMove={handleStageMove}
            onMouseLeave={handleStageLeave}
            className="relative flex items-center justify-center h-[535px] sm:h-[580px] lg:h-[605px] w-full max-w-[560px] mx-auto select-none"
            style={{ perspective: '1200px' }}
          >
            <div
              className="relative w-full h-full flex items-center justify-center transition-transform duration-300 ease-out"
              style={{
                transform: `rotateX(${tilt.rx}deg) rotateY(${tilt.ry}deg)`,
                transformStyle: 'preserve-3d',
              }}
            >
              {PHONE_SCREENS.map((screen, idx) => {
                const slot = getSlot(idx);
                const isCenter = slot === 0;
                const isLeft = slot === -1;

                const transformStyle = isCenter
                  ? 'translate3d(0px, 0px, 40px) scale(1) rotate(0deg)'
                  : isLeft
                    ? 'translate3d(-126px, 20px, 0px) scale(0.84) rotate(-8deg)'
                    : 'translate3d(126px, 20px, 0px) scale(0.84) rotate(8deg)';

                return (
                  <button
                    key={screen.id}
                    type="button"
                    onClick={() => setActivePhone(screen.id)}
                    aria-label={`Focus ${screen.label} screen`}
                    aria-pressed={isCenter}
                    className={`ios-btn absolute focus:outline-none focus-visible:ring-2 focus-visible:ring-red-500 rounded-[40px] transition-all duration-700 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                      isCenter
                        ? 'z-30 cursor-default'
                        : 'z-10 cursor-pointer opacity-68 hover:opacity-100 hidden sm:block'
                    } ${visible ? '' : 'translate-y-12 opacity-0'}`}
                    style={{
                      transform: visible ? transformStyle : `${transformStyle} translateY(36px)`,
                    }}
                  >
                    {/* Titanium iPhone 16 Pro Outer Metallic Rim */}
                    <div
                      className={`w-[236px] sm:w-[248px] lg:w-[258px] rounded-[39px] p-[1.5px] transition-all duration-500 ${
                        isCenter
                          ? 'bg-gradient-to-b from-zinc-400/90 via-zinc-600/70 to-zinc-500/80 shadow-[0_32px_80px_rgba(0,0,0,0.92),0_0_52px_rgba(220,38,38,0.18)]'
                          : 'bg-gradient-to-b from-zinc-600/70 via-zinc-800/70 to-zinc-700/70 shadow-[0_22px_55px_rgba(0,0,0,0.85)]'
                      }`}
                    >
                      {/* Inner Black Bezel */}
                      <div className="rounded-[37.5px] bg-black p-[6px]">
                        {/* Exact Screen Container (no cropping, no overlapping island) */}
                        <div className="relative flex flex-col overflow-hidden rounded-[31.5px] bg-black">
                          {/* Dedicated iOS Status Bar strip ABOVE screenshot */}
                          <div
                            className="flex h-6 shrink-0 items-center justify-between bg-black px-4 text-[9px] font-semibold tracking-tight text-white/85"
                            aria-hidden="true"
                          >
                            <span className="tabular-nums">9:41</span>
                            <span className="h-[13px] w-[54px] rounded-full bg-[#111214] ring-1 ring-white/[0.06]" />
                            <span className="flex items-center gap-1">
                              <span className="inline-flex items-end gap-[1.5px] h-[7px]">
                                <span className="w-[1.5px] h-[3px] rounded-full bg-white/80" />
                                <span className="w-[1.5px] h-[4.5px] rounded-full bg-white/80" />
                                <span className="w-[1.5px] h-[6px] rounded-full bg-white/80" />
                                <span className="w-[1.5px] h-[7px] rounded-full bg-white/80" />
                              </span>
                              <span className="h-[7px] w-[13px] rounded-[2px] border border-white/60 p-[1px] flex items-center">
                                <span className="h-full w-full rounded-[0.5px] bg-white/85" />
                              </span>
                            </span>
                          </div>

                          {/* Full Uncropped Logged-In Strike App Screenshot */}
                          <img
                            src={screen.src}
                            alt={screen.alt}
                            loading="lazy"
                            draggable={false}
                            className="block h-auto w-full"
                          />

                          {/* Dedicated iOS Home Indicator Bar */}
                          <div
                            className="flex h-3.5 shrink-0 items-center justify-center bg-black"
                            aria-hidden="true"
                          >
                            <span className="h-[3px] w-[76px] rounded-full bg-white/30" />
                          </div>

                          {/* Subtle glass specular sheen */}
                          <div
                            className="pointer-events-none absolute inset-0 bg-gradient-to-tr from-transparent via-white/[0.02] to-white/[0.06]"
                            aria-hidden="true"
                          />
                        </div>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Desktop Right Headline */}
          <div
            className={`hidden lg:block text-left transition-all duration-700 ${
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

        {/* Interactive Screen Switcher Pills */}
        <div className="mt-8 flex flex-col items-center gap-3">
          <div
            className="inline-flex flex-wrap items-center justify-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] p-1.5 backdrop-blur-md"
            role="tablist"
            aria-label="Preview Strike app screens"
          >
            {PHONE_SCREENS.map((screen) => {
              const isActive = screen.id === activePhone;
              return (
                <button
                  key={screen.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => setActivePhone(screen.id)}
                  className={`ios-btn rounded-full px-4 py-2 text-xs sm:text-sm font-semibold transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                    isActive
                      ? 'bg-red-600 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.28),0_4px_20px_rgba(220,38,38,0.45)]'
                      : 'text-zinc-400 hover:text-white hover:bg-white/[0.08]'
                  }`}
                >
                  {screen.label}
                </button>
              );
            })}
          </div>
          <p
            key={activeMeta.id}
            className="strike-caption-fade text-xs sm:text-sm text-zinc-400 text-center min-h-[20px]"
          >
            Real Strike app preview · {activeMeta.caption}
          </p>
        </div>

        <div className="mt-9 flex justify-center">
          <button
            type="button"
            onClick={onStartTrial}
            className="ios-btn ios-btn-primary strike-btn-sheen min-h-[52px] inline-flex items-center justify-center rounded-full px-9 text-base font-bold text-white"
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
  const [scrollY, setScrollY] = useState(0);
  const [scrollProgress, setScrollProgress] = useState(0);

  const howReveal = useRevealOnScroll<HTMLElement>();
  const programsReveal = useRevealOnScroll<HTMLElement>();
  const locationsReveal = useRevealOnScroll<HTMLElement>();
  const trialReveal = useRevealOnScroll<HTMLElement>();
  const downloadReveal = useRevealOnScroll<HTMLElement>();
  const faqReveal = useRevealOnScroll<HTMLElement>();

  useEffect(() => {
    captureStrikeAttribution();
    injectStrikeLandingSeo();
    initStrikeTracking({
      metaPixelId: (import.meta as any).env?.VITE_STRIKE_META_PIXEL_ID,
      ga4MeasurementId: (import.meta as any).env?.VITE_STRIKE_GA4_MEASUREMENT_ID,
    });
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    let rafId = 0;
    const updateScroll = () => {
      rafId = 0;
      const y = window.scrollY;
      setScrolled(y > 24);
      const maxScroll = Math.max(
        document.documentElement.scrollHeight - window.innerHeight,
        1
      );
      setScrollProgress(Math.min(Math.max(y / maxScroll, 0), 1));
      if (!prefersReduced) {
        setScrollY(y);
      }
    };
    const onScroll = () => {
      if (!rafId) rafId = requestAnimationFrame(updateScroll);
    };
    updateScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      if (rafId) cancelAnimationFrame(rafId);
    };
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

  const STRIKE_IOS_APP_STORE_URL =
    ((import.meta as any).env?.VITE_STRIKE_IOS_APP_URL as string | undefined) ||
    'https://apps.apple.com/eg/app/strikeeg/id6782686771';

  const handleAppDownload = (platform: 'ios' | 'android') => {
    trackStrikeEvent('ClickAppDownload', { platform });
    if (platform === 'ios') {
      window.open(STRIKE_IOS_APP_STORE_URL, '_blank', 'noopener,noreferrer');
      return;
    }
    const androidUrl = (import.meta as any).env?.VITE_STRIKE_ANDROID_APP_URL as
      | string
      | undefined;
    if (androidUrl) {
      window.open(androidUrl, '_blank', 'noopener,noreferrer');
      return;
    }
    setAppNotice('Android app on Google Play is coming soon. Tap Log in to open Strike in your browser.');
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
        @keyframes strikeGlowPulse {
          0%, 100% { opacity: 0.72; transform: scale(1); }
          50% { opacity: 1; transform: scale(1.06); }
        }
        @keyframes strikeScrollDot {
          0% { transform: translateY(0); opacity: 1; }
          80% { transform: translateY(10px); opacity: 0; }
          100% { transform: translateY(0); opacity: 0; }
        }
        @keyframes strikeSheen {
          0% { transform: translateX(-120%) skewX(-18deg); }
          100% { transform: translateX(220%) skewX(-18deg); }
        }
        @keyframes strikeCaptionFade {
          0% { opacity: 0; transform: translateY(6px); filter: blur(4px); }
          100% { opacity: 1; transform: translateY(0); filter: blur(0); }
        }
        .strike-bg-zoom {
          animation: strikeZoom 20s ease-in-out infinite;
        }
        .strike-pop-1 { animation: strikePopIn 0.65s cubic-bezier(0.22, 1, 0.36, 1) both; }
        .strike-pop-2 { animation: strikePopIn 0.75s cubic-bezier(0.22, 1, 0.36, 1) 0.1s both; }
        .strike-pop-3 { animation: strikePopIn 0.8s cubic-bezier(0.22, 1, 0.36, 1) 0.2s both; }
        .strike-icon-float { animation: strikeFloat 4.2s ease-in-out infinite; }
        .strike-glow-pulse { animation: strikeGlowPulse 6s ease-in-out infinite; }
        .strike-scroll-dot { animation: strikeScrollDot 1.9s ease-in-out infinite; }
        .strike-caption-fade { animation: strikeCaptionFade 0.36s cubic-bezier(0.22, 1, 0.36, 1) both; }
        /* Apple / iOS tactile spring button system */
        .ios-btn {
          -webkit-tap-highlight-color: transparent;
          touch-action: manipulation;
          user-select: none;
          cursor: pointer;
          transition:
            transform 340ms cubic-bezier(0.22, 1, 0.36, 1),
            background-color 220ms cubic-bezier(0.22, 1, 0.36, 1),
            border-color 220ms cubic-bezier(0.22, 1, 0.36, 1),
            box-shadow 260ms cubic-bezier(0.22, 1, 0.36, 1),
            color 200ms ease,
            opacity 200ms ease;
          will-change: transform;
        }
        .ios-btn:hover {
          transform: translateY(-1px) scale(1.018);
        }
        .ios-btn:active {
          transform: scale(0.955);
          transition-duration: 90ms;
          transition-timing-function: cubic-bezier(0.25, 1, 0.5, 1);
        }
        .ios-btn-primary {
          background: linear-gradient(180deg, #ef2b2b 0%, #c81919 100%);
          box-shadow:
            inset 0 1px 0 rgba(255, 255, 255, 0.28),
            inset 0 -1px 0 rgba(0, 0, 0, 0.22),
            0 8px 26px rgba(220, 38, 38, 0.34);
        }
        .ios-btn-primary:hover {
          background: linear-gradient(180deg, #f83b3b 0%, #d41f1f 100%);
          box-shadow:
            inset 0 1px 0 rgba(255, 255, 255, 0.36),
            inset 0 -1px 0 rgba(0, 0, 0, 0.22),
            0 12px 34px rgba(220, 38, 38, 0.46);
        }
        .ios-btn-primary:active {
          box-shadow:
            inset 0 2px 6px rgba(0, 0, 0, 0.28),
            0 2px 10px rgba(220, 38, 38, 0.28);
          filter: brightness(0.94);
        }
        .ios-btn-glass {
          background: rgba(255, 255, 255, 0.06);
          border: 1px solid rgba(255, 255, 255, 0.2);
          backdrop-filter: blur(18px) saturate(160%);
          -webkit-backdrop-filter: blur(18px) saturate(160%);
          box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.16);
        }
        .ios-btn-glass:hover {
          background: rgba(255, 255, 255, 0.12);
          border-color: rgba(255, 255, 255, 0.34);
        }
        .ios-btn-glass:active {
          background: rgba(255, 255, 255, 0.08);
          opacity: 0.9;
        }
        .ios-btn-dark {
          background: linear-gradient(180deg, #222326 0%, #0d0d0f 100%);
          box-shadow:
            inset 0 1px 0 rgba(255, 255, 255, 0.18),
            0 4px 14px rgba(0, 0, 0, 0.18);
        }
        .ios-btn-dark:hover {
          background: linear-gradient(180deg, #ef2b2b 0%, #c81919 100%);
          box-shadow:
            inset 0 1px 0 rgba(255, 255, 255, 0.28),
            0 8px 22px rgba(220, 38, 38, 0.28);
        }
        .ios-btn-light {
          background: #ffffff;
          border: 1px solid rgba(24, 24, 27, 0.14);
          box-shadow: 0 2px 8px rgba(0, 0, 0, 0.05);
        }
        .ios-btn-light:hover {
          background: #f4f4f5;
          border-color: rgba(24, 24, 27, 0.24);
        }
        .strike-spotlight-card {
          position: relative;
          overflow: visible;
        }
        .strike-spotlight-card::before {
          content: '';
          position: absolute;
          inset: 0;
          border-radius: 1.5rem;
          pointer-events: none;
          background: radial-gradient(
            260px circle at var(--mx, 50%) var(--my, 0%),
            rgba(239, 68, 68, 0.22),
            transparent 65%
          );
          opacity: 0;
          transition: opacity 280ms ease;
        }
        .strike-spotlight-card:hover::before {
          opacity: 1;
        }
        .strike-btn-sheen {
          position: relative;
          overflow: hidden;
        }
        .strike-btn-sheen::after {
          content: '';
          position: absolute;
          inset: 0;
          width: 45%;
          background: linear-gradient(
            90deg,
            transparent,
            rgba(255, 255, 255, 0.28),
            transparent
          );
          transform: translateX(-140%) skewX(-18deg);
          pointer-events: none;
        }
        .strike-btn-sheen:hover::after {
          animation: strikeSheen 0.85s ease forwards;
        }
        @keyframes strikeMarquee {
          0% { transform: translate3d(0, 0, 0); }
          100% { transform: translate3d(-50%, 0, 0); }
        }
        .strike-marquee-track {
          display: flex;
          width: max-content;
          animation: strikeMarquee 28s linear infinite;
          will-change: transform;
        }
        .strike-marquee-wrap:hover .strike-marquee-track {
          animation-play-state: paused;
        }
        /* Smooth morphing hamburger lines */
        .strike-burger-line {
          display: block;
          width: 18px;
          height: 1.75px;
          border-radius: 999px;
          background: currentColor;
          transition: transform 320ms cubic-bezier(0.22, 1, 0.36, 1), opacity 180ms ease;
          transform-origin: center;
        }
        /* Smooth iOS-safe mobile drawer slide & fade */
        .strike-drawer-backdrop {
          transition: opacity 320ms cubic-bezier(0.22, 1, 0.36, 1), visibility 320ms ease;
        }
        .strike-drawer-panel {
          transition:
            transform 380ms cubic-bezier(0.22, 1, 0.36, 1),
            opacity 280ms cubic-bezier(0.22, 1, 0.36, 1);
          will-change: transform, opacity;
        }
        .strike-drawer-item {
          transition:
            transform 360ms cubic-bezier(0.22, 1, 0.36, 1),
            opacity 280ms cubic-bezier(0.22, 1, 0.36, 1);
        }
        @media (prefers-reduced-motion: reduce) {
          .strike-marquee-track,
          .strike-bg-zoom,
          .strike-pop-1,
          .strike-pop-2,
          .strike-pop-3,
          .strike-icon-float,
          .strike-glow-pulse,
          .strike-scroll-dot {
            animation: none !important;
          }
          .strike-btn-sheen::after,
          .strike-spotlight-card::before {
            display: none !important;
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
              src="/strikelogo_white.png"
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
              className="ios-btn ios-btn-primary strike-btn-sheen min-h-[40px] inline-flex items-center rounded-full px-5 text-sm font-bold text-white"
            >
              Start free trial
            </button>
            <button
              type="button"
              onClick={onMemberLogin}
              className="ios-btn ios-btn-glass min-h-[40px] inline-flex items-center rounded-full px-5 text-sm font-semibold text-white"
            >
              Log in
            </button>
          </div>

          <button
            type="button"
            onClick={() => setMobileMenuOpen((v) => !v)}
            className="ios-btn inline-flex md:hidden h-10 w-10 flex-col items-center justify-center gap-[5px] rounded-full border border-white/15 bg-white/[0.06] text-white shrink-0 backdrop-blur-md"
            aria-label={mobileMenuOpen ? 'Close menu' : 'Open menu'}
            aria-expanded={mobileMenuOpen}
          >
            <span
              className="strike-burger-line"
              style={{
                transform: mobileMenuOpen ? 'translateY(6.75px) rotate(45deg)' : 'none',
              }}
            />
            <span
              className="strike-burger-line"
              style={{
                opacity: mobileMenuOpen ? 0 : 1,
                transform: mobileMenuOpen ? 'scaleX(0.4)' : 'none',
              }}
            />
            <span
              className="strike-burger-line"
              style={{
                transform: mobileMenuOpen ? 'translateY(-6.75px) rotate(-45deg)' : 'none',
              }}
            />
          </button>
        </div>

        {/* Continuous crimson scroll progress bar */}
        <div
          className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] bg-white/[0.05]"
          aria-hidden="true"
        >
          <div
            className="h-full origin-left bg-gradient-to-r from-red-700 via-red-500 to-red-400 shadow-[0_0_10px_rgba(239,68,68,0.65)]"
            style={{ transform: `scaleX(${scrollProgress})` }}
          />
        </div>
      </header>

      {/* Smooth full-screen frosted mobile drawer (works fluidly on iOS Safari) */}
      <div
        className={`strike-drawer-backdrop md:hidden fixed inset-0 top-16 z-40 ${
          mobileMenuOpen ? 'opacity-100 visible pointer-events-auto' : 'opacity-0 invisible pointer-events-none'
        }`}
        aria-hidden={!mobileMenuOpen}
      >
        {/* Dimmed blurred backdrop */}
        <div
          className="absolute inset-0 bg-black/65 backdrop-blur-xl"
          onClick={() => setMobileMenuOpen(false)}
        />
        {/* Sliding glass drawer sheet */}
        <div
          className="strike-drawer-panel relative mx-3 mt-3 rounded-3xl border border-white/12 bg-[#0c0d0f]/95 p-5 shadow-[0_24px_70px_rgba(0,0,0,0.85)] backdrop-blur-2xl"
          style={{
            transform: mobileMenuOpen ? 'translate3d(0, 0, 0) scale(1)' : 'translate3d(0, -18px, 0) scale(0.97)',
            opacity: mobileMenuOpen ? 1 : 0,
          }}
        >
          <nav className="flex flex-col space-y-1 mb-5" aria-label="Mobile Navigation">
            {NAV_LINKS.map((link, idx) => (
              <a
                key={link.href}
                href={link.href}
                onClick={() => setMobileMenuOpen(false)}
                className="strike-drawer-item ios-btn flex items-center justify-between rounded-2xl px-4 py-3.5 text-lg font-semibold text-zinc-100 hover:bg-white/[0.08]"
                style={{
                  transitionDelay: mobileMenuOpen ? `${60 + idx * 45}ms` : '0ms',
                  opacity: mobileMenuOpen ? 1 : 0,
                  transform: mobileMenuOpen ? 'translate3d(0, 0, 0)' : 'translate3d(-10px, 8px, 0)',
                }}
              >
                <span>{link.label}</span>
                <ArrowRight className="h-4 w-4 text-red-500/80" />
              </a>
            ))}
          </nav>
          <div
            className="strike-drawer-item flex flex-col gap-2.5 pt-3 border-t border-white/10"
            style={{
              transitionDelay: mobileMenuOpen ? '250ms' : '0ms',
              opacity: mobileMenuOpen ? 1 : 0,
              transform: mobileMenuOpen ? 'translate3d(0, 0, 0)' : 'translate3d(0, 10px, 0)',
            }}
          >
            <button
              type="button"
              onClick={() => scrollToTrialForm()}
              className="ios-btn ios-btn-primary strike-btn-sheen min-h-[48px] w-full rounded-full px-5 text-sm font-bold text-white"
            >
              Start free trial
            </button>
            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                onMemberLogin();
              }}
              className="ios-btn ios-btn-glass min-h-[48px] w-full rounded-full px-5 text-sm font-semibold text-white"
            >
              Log in
            </button>
          </div>
        </div>
      </div>

      <main id="top">
        {/* ── 2. PLAYBALL-STYLE CENTERPIECE BOXING HERO ── */}
        <section className="relative overflow-hidden bg-[#080a09] min-h-[70vh] sm:min-h-[76vh] flex items-center justify-center">
          <div
            className="absolute inset-0 will-change-transform"
            style={{ transform: `translate3d(0, ${Math.min(scrollY * 0.22, 120)}px, 0)` }}
          >
            <img
              src="/strike_slide_outdoor.png"
              alt="Strike Boxing Club outdoor session"
              className="strike-bg-zoom h-full w-full object-cover object-center opacity-45"
            />
          </div>
          <div
            className="absolute inset-0 bg-gradient-to-b from-[#080a09]/80 via-[#1b0608]/55 to-[#080a09]"
            aria-hidden="true"
          />
          <div
            className="strike-glow-pulse pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_center,rgba(220,38,38,0.22),transparent_60%)]"
            aria-hidden="true"
          />

          <div
            className="relative z-10 mx-auto max-w-4xl px-4 sm:px-6 text-center py-20 sm:py-28 will-change-transform"
            style={{
              transform: `translate3d(0, ${Math.min(scrollY * 0.09, 48)}px, 0)`,
              opacity: Math.max(1 - scrollY / 720, 0.25),
            }}
          >
            <img
              src="/strikelogo_white.png"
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
                className="ios-btn ios-btn-primary strike-btn-sheen min-h-[50px] w-full sm:w-auto inline-flex items-center justify-center rounded-full px-8 text-sm sm:text-base font-bold text-white"
              >
                Download App
              </a>
              <button
                type="button"
                onClick={() => scrollToTrialForm()}
                className="ios-btn ios-btn-glass min-h-[50px] w-full sm:w-auto inline-flex items-center justify-center rounded-full px-8 text-sm sm:text-base font-bold text-white"
              >
                Start free trial
              </button>
            </div>
          </div>

          {/* Subtle scroll indicator */}
          <a
            href="#how-it-works"
            aria-label="Scroll to How It Works"
            className="hidden sm:flex absolute bottom-6 left-1/2 -translate-x-1/2 z-10 h-9 w-5 items-start justify-center rounded-full border border-white/25 p-1.5 hover:border-white/50 transition"
          >
            <span className="strike-scroll-dot h-2 w-1 rounded-full bg-red-500" />
          </a>
        </section>

        {/* ── 2b. ANIMATED CLUB METRICS STRIP ── */}
        <section className="bg-[#080a09] border-y border-white/5">
          <div className="mx-auto max-w-5xl px-4 sm:px-6 py-4 grid grid-cols-2 md:grid-cols-4 divide-x divide-white/5">
            <AnimatedMetric target={3} label="New Cairo Clubs" />
            <AnimatedMetric target={3} label="Age Programs" />
            <AnimatedMetric target={5} suffix="+" label="Ages Welcome" />
            <AnimatedMetric target={100} suffix="%" label="Certified Coaches" />
          </div>
        </section>

        {/* ── 3. HOW IT WORKS (Playball-style red-glow spotlight cards) ── */}
        <section
          id="how-it-works"
          ref={howReveal.ref}
          className="bg-[#080a09] pt-20 pb-24 sm:pb-28"
        >
          <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
            <h2 className="text-center text-3xl sm:text-4xl font-extrabold tracking-[-0.02em] mb-16">
              <span className="text-red-500">How</span>{' '}
              <span className="text-white">It Works</span>
            </h2>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-8 lg:gap-7">
              {HOW_IT_WORKS.map((item, idx) => {
                const Icon = item.icon;
                const parallaxShift =
                  idx === 1 ? Math.max(-22, Math.min(22, (scrollY - 620) * -0.045)) : 0;
                return (
                  <SpotlightCard
                    key={item.title}
                    className={`group flex flex-col items-center text-center rounded-3xl border border-red-500/35 bg-gradient-to-b from-red-950/35 via-[#0e0f11] to-[#090a0b] px-7 pt-16 pb-10 transition-all duration-500 hover:-translate-y-2 hover:border-red-500/70 hover:shadow-[0_18px_50px_rgba(220,38,38,0.2)] ${
                      howReveal.visible ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-8'
                    }`}
                    style={{
                      transitionDelay: `${idx * 90}ms`,
                      transform: howReveal.visible
                        ? `translate3d(0, ${parallaxShift}px, 0)`
                        : 'translate3d(0, 32px, 0)',
                    }}
                  >
                    {/* Popped floating boxing badge */}
                    <div
                      className="strike-icon-float relative z-10 -mt-24 mb-5 flex h-20 w-20 items-center justify-center rounded-2xl border border-red-500/50 bg-gradient-to-br from-red-500 to-red-700 text-white shadow-[0_14px_34px_rgba(220,38,38,0.45)] transition-transform duration-300 group-hover:scale-110"
                      style={{ animationDelay: `${idx * 0.6}s` }}
                    >
                      <Icon className="h-9 w-9" strokeWidth={2.2} />
                    </div>
                    <h3 className="relative z-10 text-lg font-extrabold text-white tracking-tight">
                      {item.title}
                    </h3>
                    <p className="relative z-10 mt-2.5 text-sm text-zinc-400 leading-relaxed max-w-[240px]">
                      {item.description}
                    </p>
                  </SpotlightCard>
                );
              })}
            </div>
          </div>
        </section>

        {/* ── 4. "Your Rounds, [3 Phones] Your Progress." ── */}
        <StrikePhoneShowcase onStartTrial={() => scrollToTrialForm()} scrollOffset={scrollY} />

        {/* ── 4b. KINETIC MARQUEE RIBBON ── */}
        <div
          className="strike-marquee-wrap overflow-hidden bg-[#0e0f11] border-y border-white/10 py-3.5 select-none"
          aria-hidden="true"
        >
          <div className="strike-marquee-track text-xs sm:text-sm font-extrabold uppercase tracking-[0.22em] text-zinc-300">
            {[0, 1].map((dup) => (
              <div key={dup} className="flex items-center gap-8 pr-8 shrink-0">
                <span>Maxim Compound</span>
                <span className="h-1.5 w-1.5 rounded-full bg-red-500" />
                <span>Mivida Compound</span>
                <span className="h-1.5 w-1.5 rounded-full bg-red-500" />
                <span>Impact by Strike</span>
                <span className="h-1.5 w-1.5 rounded-full bg-red-500" />
                <span className="text-white">Adults 16+</span>
                <span className="h-1.5 w-1.5 rounded-full bg-red-500" />
                <span className="text-white">Juniors 11–15</span>
                <span className="h-1.5 w-1.5 rounded-full bg-red-500" />
                <span className="text-white">Kids 5–10</span>
                <span className="h-1.5 w-1.5 rounded-full bg-red-500" />
                <span className="text-red-400">Free Trial Available</span>
                <span className="h-1.5 w-1.5 rounded-full bg-red-500" />
              </div>
            ))}
          </div>
        </div>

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
                      className="ios-btn ios-btn-dark mt-auto min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-full px-5 text-sm font-semibold text-white"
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
                        className="ios-btn ios-btn-dark min-h-[42px] flex-1 rounded-full px-4 text-xs font-semibold text-white"
                      >
                        Book trial here
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDirections(loc.directionsUrl)}
                        className="ios-btn ios-btn-light min-h-[42px] inline-flex items-center gap-1 rounded-full px-4 text-xs font-semibold text-zinc-800"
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
        <section
          id="free-trial"
          ref={trialReveal.ref}
          className="bg-[#080a09] text-white py-20 sm:py-24"
        >
          <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 items-start">
              <div
                className={`lg:col-span-5 transition-all duration-700 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                  trialReveal.visible ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-8'
                }`}
              >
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

              <div
                className={`lg:col-span-7 transition-all duration-700 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                  trialReveal.visible ? 'opacity-100 translate-y-0 scale-100' : 'opacity-0 translate-y-8 scale-[0.98]'
                }`}
                style={{ transitionDelay: '100ms' }}
              >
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
        <section
          id="download-app"
          ref={downloadReveal.ref}
          className="bg-[#080a09] text-white py-20 sm:py-24 border-t border-white/10"
        >
          <div
            className={`mx-auto max-w-4xl px-4 sm:px-6 lg:px-8 text-center transition-all duration-700 ease-[cubic-bezier(0.22,1,0.36,1)] ${
              downloadReveal.visible ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-8'
            }`}
          >
            <h2 className="text-3xl sm:text-4xl font-extrabold tracking-[-0.03em]">
              Get the Strike app
            </h2>
            <p className="mt-4 text-zinc-400 max-w-lg mx-auto">
              Book classes, check in with your member QR code, and track remaining sessions.
            </p>
            <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
              <a
                href={STRIKE_IOS_APP_STORE_URL}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => trackStrikeEvent('ClickAppDownload', { platform: 'ios' })}
                className="ios-btn ios-btn-primary strike-btn-sheen min-h-[48px] inline-flex items-center gap-2 rounded-full px-6 text-sm font-bold text-white"
              >
                <Smartphone className="h-4 w-4" />
                Download for iOS
              </a>
              <button
                type="button"
                onClick={() => handleAppDownload('android')}
                className="ios-btn ios-btn-glass min-h-[48px] inline-flex items-center gap-2 rounded-full px-6 text-sm font-bold text-white"
              >
                <Smartphone className="h-4 w-4" />
                <span>Android</span>
                <span className="rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-zinc-300">
                  Soon
                </span>
              </button>
            </div>
            {appNotice && (
              <p className="strike-caption-fade mt-5 inline-flex flex-wrap items-center justify-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-4 py-2 text-xs text-zinc-300 backdrop-blur-md">
                {appNotice}{' '}
                <button
                  type="button"
                  onClick={onMemberLogin}
                  className="ios-btn underline text-white font-semibold"
                >
                  Open Log in
                </button>
              </p>
            )}
          </div>
        </section>

        {/* ── 9. FAQ ── */}
        <section ref={faqReveal.ref} className="bg-white text-zinc-950 py-20 sm:py-24">
          <div
            className={`mx-auto max-w-3xl px-4 sm:px-6 lg:px-8 transition-all duration-700 ease-[cubic-bezier(0.22,1,0.36,1)] ${
              faqReveal.visible ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-8'
            }`}
          >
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
                        className={`h-5 w-5 text-zinc-400 shrink-0 transition-transform duration-300 ${
                          isOpen ? 'rotate-180 text-red-500' : ''
                        }`}
                      />
                    </button>
                    <div
                      className={`grid transition-all duration-300 ease-out ${
                        isOpen ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'
                      }`}
                    >
                      <div className="overflow-hidden">
                        <p className="pb-5 text-sm text-zinc-600 leading-relaxed">{item.a}</p>
                      </div>
                    </div>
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
                src="/strikelogo_white.png"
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
      <div className="fixed inset-x-0 bottom-0 z-40 md:hidden border-t border-white/10 bg-[#080a09]/88 px-4 py-3 backdrop-blur-xl">
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => scrollToTrialForm()}
            className="ios-btn ios-btn-primary strike-btn-sheen min-h-[46px] flex-1 rounded-full px-5 text-sm font-bold text-white"
          >
            Start free trial
          </button>
          <button
            type="button"
            onClick={onMemberLogin}
            className="ios-btn ios-btn-glass min-h-[46px] rounded-full px-5 text-sm font-semibold text-white"
          >
            Log in
          </button>
        </div>
      </div>
    </div>
  );
}
