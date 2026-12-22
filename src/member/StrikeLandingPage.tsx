import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  ArrowUp,
  Calendar,
  Check,
  ChevronDown,
  MapPin,
  PhoneCall,
  QrCode,
  RotateCw,
  ShieldCheck,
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
  numeral: string;
  title: string;
  tagline: string;
  ages: string;
  description: string;
  image: string;
  details: string[];
}

interface LocationCard {
  id: 'maxim' | 'mivida' | 'impact';
  numeral: string;
  name: string;
  address: string;
  image: string;
  note: string;
  directionsUrl: string;
}

type PhoneScreenId = 'home' | 'schedule' | 'profile';

const PROGRAMS: ProgramCard[] = [
  {
    id: 'Adults Boxing',
    numeral: '01',
    title: 'Adults Boxing',
    tagline: 'Technical rounds & fighter conditioning',
    ages: '16+',
    description:
      'Pad work, heavy-bag rounds, footwork, and conditioning. Built for complete first-timers and experienced boxers alike.',
    image: '/strike-packages/hero-adults.jpg',
    details: [
      'Drop-in, 5–30 session packs, or 6-month memberships',
      '1-on-1 private coaching & InBody tracking available',
    ],
  },
  {
    id: 'Juniors Boxing',
    numeral: '02',
    title: 'Juniors Boxing',
    tagline: 'Discipline, footwork & Fighter Team pathway',
    ages: '11–15',
    description:
      'Structured youth progression focused on clean technique, athletic stamina, and optional competitive team tracks.',
    image: '/strike-packages/banner-juniors.jpg',
    details: [
      '4-step Welcome, Foundation & Pro level progression',
      '3, 6 & 12-month Fighter Team options',
    ],
  },
  {
    id: 'Kids Boxing',
    numeral: '03',
    title: 'Kids Boxing',
    tagline: 'Coordination, focus & fearless confidence',
    ages: '5–10',
    description:
      'Safe, high-energy fundamentals teaching balance, focus, and self-confidence through non-contact boxing drills.',
    image: '/strike_kids_outdoor.png',
    details: [
      'Non-contact skill work, reflexes & coached games',
      'Dedicated Mivida Kids & Maxim Compound groups',
    ],
  },
];

const HOW_IT_WORKS = [
  {
    numeral: '01',
    title: 'Pick a Club',
    description: 'Maxim, Mivida, or Impact — choose the New Cairo floor closest to you.',
    icon: MapPin,
    sub: '3 Branches',
  },
  {
    numeral: '02',
    title: 'Book a Round',
    description: 'Request your free trial in 20 seconds. Our team calls personally to lock your slot.',
    icon: Calendar,
    sub: 'Confirmed by Call',
  },
  {
    numeral: '03',
    title: 'Train Together',
    description: 'Scan in with your QR pass, step onto the canvas, and track every round in the app.',
    icon: Users,
    sub: 'Track in App',
  },
];

const PHONE_SCREENS: {
  id: PhoneScreenId;
  numeral: string;
  label: string;
  caption: string;
  src: string;
  alt: string;
}[] = [
  {
    id: 'home',
    numeral: '01',
    label: 'Home Pass',
    caption: 'Live session balance, status & 3-step quick guide',
    src: '/strike-app-screens/screen-home.png',
    alt: 'Strike Boxing Club app home screen showing active member pass and available sessions',
  },
  {
    id: 'schedule',
    numeral: '02',
    label: 'Live Schedule',
    caption: 'Official branch timetable with instant class reservation',
    src: '/strike-app-screens/screen-timetable.png',
    alt: 'Strike Boxing Club app weekly timetable showing Adult Boxing at Mivida',
  },
  {
    id: 'profile',
    numeral: '03',
    label: 'Member Profile',
    caption: 'Active package credits, home club & check-in streak',
    src: '/strike-app-screens/screen-profile.png',
    alt: 'Strike Boxing Club app member profile showing active package and branch details',
  },
];

const FAQS = [
  {
    q: 'Do I need boxing experience or my own gloves?',
    a: 'Zero experience needed. Just wear athletic clothes, sneakers, and bring water. Coaches walk you through stance, wraps, and basics from your very first round.',
  },
  {
    q: 'What happens after I request a free trial?',
    a: 'Your request goes straight to our Strike CRM desk. Our sales team calls you shortly to confirm your branch, class time, and coach before you arrive.',
  },
  {
    q: 'What are the age groups?',
    a: 'Kids Boxing is ages 5–10, Juniors Boxing is ages 11–15, and Adults Boxing is 16 and up.',
  },
  {
    q: 'Which branches are open year-round?',
    a: 'Maxim Compound, Mivida Compound, and Impact by Strike (Maxim Mall) in New Cairo. Playa North Coast operates seasonally.',
  },
];

const NAV_LINKS = [
  { id: 'how-it-works', numeral: '01', label: 'How it works', href: '#how-it-works' },
  { id: 'app', numeral: '02', label: 'App', href: '#app' },
  { id: 'programs', numeral: '03', label: 'Programs', href: '#programs' },
  { id: 'locations', numeral: '04', label: 'Locations', href: '#locations' },
  { id: 'free-trial', numeral: '05', label: 'Free trial', href: '#free-trial' },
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

/** Desktop-only trailing spring cursor ring (disabled automatically on touch & reduced-motion) */
function StrikeDesktopCursor() {
  const dotRef = useRef<HTMLDivElement | null>(null);
  const ringRef = useRef<HTMLDivElement | null>(null);
  const [enabled, setEnabled] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const canHover = window.matchMedia?.(
      '(hover: hover) and (pointer: fine) and (min-width: 1024px)'
    ).matches;
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (!canHover || reduced) return;

    setEnabled(true);
    let targetX = -100;
    let targetY = -100;
    let ringX = -100;
    let ringY = -100;
    let hoveringInteractive = false;
    let visible = false;
    let raf = 0;

    const tick = () => {
      ringX += (targetX - ringX) * 0.17;
      ringY += (targetY - ringY) * 0.17;
      if (dotRef.current) {
        dotRef.current.style.transform = `translate3d(${targetX}px, ${targetY}px, 0) translate(-50%, -50%) scale(${
          hoveringInteractive ? 1.5 : 1
        })`;
        dotRef.current.style.opacity = visible ? '1' : '0';
      }
      if (ringRef.current) {
        ringRef.current.style.transform = `translate3d(${ringX.toFixed(1)}px, ${ringY.toFixed(
          1
        )}px, 0) translate(-50%, -50%) scale(${hoveringInteractive ? 1.42 : 1})`;
        ringRef.current.style.opacity = visible ? (hoveringInteractive ? '0.95' : '0.45') : '0';
      }
      raf = requestAnimationFrame(tick);
    };

    const onMove = (e: MouseEvent) => {
      targetX = e.clientX;
      targetY = e.clientY;
      if (!visible) {
        ringX = targetX;
        ringY = targetY;
        visible = true;
      }
      const target = e.target as HTMLElement | null;
      hoveringInteractive = Boolean(
        target?.closest('a, button, select, input, [role="tab"], [data-cursor-expand]')
      );
    };

    const onLeave = () => {
      visible = false;
    };

    window.addEventListener('mousemove', onMove, { passive: true });
    document.addEventListener('mouseleave', onLeave);
    raf = requestAnimationFrame(tick);

    return () => {
      window.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseleave', onLeave);
      cancelAnimationFrame(raf);
    };
  }, []);

  if (!enabled) return null;

  return (
    <>
      <div
        ref={dotRef}
        aria-hidden="true"
        className="pointer-events-none fixed left-0 top-0 z-[9999] h-1.5 w-1.5 rounded-full bg-red-500 opacity-0 transition-[opacity] duration-200 will-change-transform"
      />
      <div
        ref={ringRef}
        aria-hidden="true"
        className="pointer-events-none fixed left-0 top-0 z-[9998] h-10 w-10 rounded-full border border-red-500/55 bg-red-500/[0.04] opacity-0 transition-[opacity] duration-200 will-change-transform"
      />
    </>
  );
}

/** Smooth scroll-triggered number counter */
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
    <div ref={ref} className="text-center px-3 py-5">
      <p className="strike-display text-3xl sm:text-4xl font-bold tracking-tight text-white tabular-nums">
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
    el.style.setProperty('--mx', `${e.clientX - rect.left}px`);
    el.style.setProperty('--my', `${e.clientY - rect.top}px`);
  };

  return (
    <div
      ref={cardRef}
      onMouseMove={handleMove}
      data-cursor-expand
      className={`strike-spotlight-card ${className}`}
      style={style}
    >
      {children}
    </div>
  );
}

/**
 * Sticky Scroll-Scrubbed 3-Phone Real App Stage (Archiza blueprint + Playball 3-phone fan).
 * - Desktop (`lg:`): 215vh tall section with sticky 100vh stage; scrolling automatically scrubs
 *   through 01 Home Pass -> 02 Live Schedule -> 03 Member Profile with a synchronized HUD bar.
 * - Mobile (`< lg`): Clean auto-height responsive stage with tap pills + horizontal touch-swipe!
 */
function StrikePhoneShowcase({
  onStartTrial,
  scrollOffset = 0,
}: {
  onStartTrial: () => void;
  scrollOffset?: number;
}) {
  const sectionRef = useRef<HTMLElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const touchStartXRef = useRef<number | null>(null);
  const { ref: revealRef, visible } = useRevealOnScroll<HTMLDivElement>(true);

  const [activePhone, setActivePhone] = useState<PhoneScreenId>('schedule');
  const [scrubPct, setScrubPct] = useState<number>(50);
  const [tilt, setTilt] = useState<{ rx: number; ry: number }>({ rx: 0, ry: 0 });

  // Desktop sticky scroll-scrub listener
  useEffect(() => {
    if (typeof window === 'undefined') return;
    let raf = 0;
    const updateScrub = () => {
      raf = 0;
      if (window.innerWidth < 1024) return;
      const el = sectionRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const scrollable = rect.height - window.innerHeight;
      if (scrollable <= 20) return;
      if (rect.top <= 0 && rect.bottom >= window.innerHeight * 0.65) {
        const raw = Math.min(Math.max(-rect.top / scrollable, 0), 1);
        setScrubPct(Math.round(raw * 100));
        const nextId: PhoneScreenId =
          raw < 0.34 ? 'home' : raw < 0.68 ? 'schedule' : 'profile';
        setActivePhone((prev) => (prev === nextId ? prev : nextId));
      }
    };
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(updateScrub);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll, { passive: true });
    updateScrub();
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      if (raf) cancelAnimationFrame(raf);
    };
  }, []);

  const activeIndex = Math.max(
    0,
    PHONE_SCREENS.findIndex((s) => s.id === activePhone)
  );
  const activeMeta = PHONE_SCREENS[activeIndex] ?? PHONE_SCREENS[1];

  const selectPhoneStage = useCallback((id: PhoneScreenId, idx: number) => {
    setActivePhone(id);
    const targetPct = idx === 0 ? 16 : idx === 1 ? 50 : 86;
    setScrubPct(targetPct);
    if (typeof window !== 'undefined' && window.innerWidth >= 1024 && sectionRef.current) {
      const rect = sectionRef.current.getBoundingClientRect();
      const scrollable = rect.height - window.innerHeight;
      if (scrollable > 40) {
        const sectionTop = window.scrollY + rect.top;
        const targetRatio = idx === 0 ? 0.12 : idx === 1 ? 0.5 : 0.88;
        window.scrollTo({
          top: sectionTop + scrollable * targetRatio,
          behavior: 'smooth',
        });
      }
    }
  }, []);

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

  const handleStageLeave = () => setTilt({ rx: 0, ry: 0 });

  const handleTouchStart = (e: React.TouchEvent) => {
    touchStartXRef.current = e.touches[0]?.clientX ?? null;
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (touchStartXRef.current === null) return;
    const dx = (e.changedTouches[0]?.clientX ?? touchStartXRef.current) - touchStartXRef.current;
    touchStartXRef.current = null;
    if (Math.abs(dx) < 38) return;
    const nextIdx = dx < 0 ? (activeIndex + 1) % 3 : (activeIndex + 2) % 3;
    setActivePhone(PHONE_SCREENS[nextIdx].id);
    setScrubPct(nextIdx === 0 ? 16 : nextIdx === 1 ? 50 : 86);
  };

  const getSlot = (idx: number): -1 | 0 | 1 => {
    const diff = (idx - activeIndex + 3) % 3;
    if (diff === 0) return 0;
    if (diff === 1) return 1;
    return -1;
  };

  const hudProgress =
    typeof window !== 'undefined' && window.innerWidth >= 1024
      ? scrubPct
      : (activeIndex + 1) * 33;

  return (
    <section
      id="app"
      ref={sectionRef}
      className="relative bg-[#070809] border-t border-white/[0.06] lg:h-[215vh]"
    >
      <div
        ref={revealRef}
        className="relative overflow-hidden py-20 sm:py-24 lg:py-0 lg:sticky lg:top-0 lg:h-screen lg:flex lg:flex-col lg:justify-center"
      >
        {/* Subtle editorial scroll-drift watermark typography */}
        <div
          className="pointer-events-none absolute inset-x-0 top-1/2 -translate-y-1/2 overflow-hidden select-none flex justify-center"
          aria-hidden="true"
        >
          <span
            className="strike-display text-[22vw] font-bold tracking-[-0.06em] uppercase text-white/[0.025] leading-none whitespace-nowrap will-change-transform"
            style={{
              transform: `translate3d(${((scrollOffset % 1400) - 700) * -0.07}px, 0, 0)`,
            }}
          >
            STRIKE
          </span>
        </div>

        {/* Ambient pulsing red glow behind the phones */}
        <div
          className="strike-glow-pulse pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_center,rgba(225,29,46,0.18),transparent_60%)]"
          aria-hidden="true"
        />

        <div className="relative mx-auto w-full max-w-7xl px-4 sm:px-6 lg:px-8">
          {/* Archiza-inspired Top Stage HUD Bar */}
          <div className="mx-auto mb-6 lg:mb-4 flex max-w-xl items-center justify-between text-[10px] uppercase tracking-[0.24em] text-zinc-400">
            <span className="strike-kicker text-red-500">IN-APP EXPERIENCE</span>
            <span className="strike-kicker tabular-nums text-zinc-300">
              {activeMeta.numeral} / 03 · {Math.min(100, Math.max(8, hudProgress))}%
            </span>
          </div>

          {/* Mobile/Tablet crisp stacked headline (zero phone collision) */}
          <div
            className={`lg:hidden text-center mb-7 transition-all duration-700 ease-[cubic-bezier(0.22,1,0.36,1)] ${
              visible ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-5'
            }`}
          >
            <h2
              className="strike-display font-bold tracking-[-0.03em] leading-[1.06] text-white"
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
                className="strike-display font-bold tracking-[-0.035em] leading-[1.02] text-white"
                style={{ fontSize: 'clamp(2.4rem, 4.3vw, 3.75rem)' }}
              >
                Your Rounds,
              </h2>
              <p className="mt-3 text-sm text-zinc-400 max-w-[240px] ml-auto leading-relaxed">
                Scroll or click to explore the live member app.
              </p>
            </div>

            {/* Center Interactive 3-Phone Stage (real dark-mode Strike app screenshots) */}
            <div
              ref={stageRef}
              onMouseMove={handleStageMove}
              onMouseLeave={handleStageLeave}
              onTouchStart={handleTouchStart}
              onTouchEnd={handleTouchEnd}
              className="relative flex items-center justify-center h-[535px] sm:h-[565px] lg:h-[555px] w-full max-w-[560px] mx-auto select-none"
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
                      onClick={() => selectPhoneStage(screen.id, idx)}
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
                        className={`w-[236px] sm:w-[242px] lg:w-[236px] rounded-[39px] p-[1.5px] transition-all duration-500 ${
                          isCenter
                            ? 'bg-gradient-to-b from-zinc-400/90 via-zinc-600/70 to-zinc-500/80 shadow-[0_32px_80px_rgba(0,0,0,0.92),0_0_52px_rgba(225,29,46,0.2)]'
                            : 'bg-gradient-to-b from-zinc-600/70 via-zinc-800/70 to-zinc-700/70 shadow-[0_22px_55px_rgba(0,0,0,0.85)]'
                        }`}
                      >
                        {/* Inner Black Bezel */}
                        <div className="rounded-[37.5px] bg-black p-[6px]">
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
                className="strike-display font-bold tracking-[-0.035em] leading-[1.02] text-red-500"
                style={{ fontSize: 'clamp(2.4rem, 4.3vw, 3.75rem)' }}
              >
                Your Progress.
              </p>
              <p
                key={activeMeta.id}
                className="strike-caption-fade mt-3 text-sm text-zinc-300 max-w-[250px] leading-relaxed"
              >
                {activeMeta.caption}
              </p>
            </div>
          </div>

          {/* Synchronized Stage Rail + Interactive Screen Switcher Pills */}
          <div className="mt-6 lg:mt-4 flex flex-col items-center gap-3">
            {/* Thin synchronized progress rail */}
            <div className="w-56 h-[2px] rounded-full bg-white/10 overflow-hidden" aria-hidden="true">
              <div
                className="h-full bg-gradient-to-r from-red-700 via-red-500 to-red-400 transition-[width] duration-200 ease-out"
                style={{ width: `${Math.min(100, Math.max(12, hudProgress))}%` }}
              />
            </div>

            <div
              className="inline-flex flex-wrap items-center justify-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] p-1.5 backdrop-blur-md"
              role="tablist"
              aria-label="Preview Strike app screens"
            >
              {PHONE_SCREENS.map((screen, idx) => {
                const isActive = screen.id === activePhone;
                return (
                  <button
                    key={screen.id}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    onClick={() => selectPhoneStage(screen.id, idx)}
                    className={`ios-btn rounded-full px-4 py-2 text-xs sm:text-sm font-semibold transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                      isActive
                        ? 'bg-red-600 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.28),0_4px_20px_rgba(220,38,38,0.45)]'
                        : 'text-zinc-400 hover:text-white hover:bg-white/[0.08]'
                    }`}
                  >
                    <span className="text-[10px] opacity-70 mr-1.5">{screen.numeral}</span>
                    {screen.label}
                  </button>
                );
              })}
            </div>

            <p
              key={`mob-${activeMeta.id}`}
              className="lg:hidden strike-caption-fade text-xs sm:text-sm text-zinc-400 text-center min-h-[20px]"
            >
              Swipe or tap · {activeMeta.caption}
            </p>
          </div>

          <div className="mt-7 lg:mt-6 flex justify-center">
            <button
              type="button"
              onClick={onStartTrial}
              className="ios-btn ios-btn-primary strike-btn-sheen min-h-[50px] inline-flex items-center justify-center rounded-full px-9 text-sm sm:text-base font-bold text-white"
            >
              Start free trial
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}

/**
 * Archiza-inspired 3D Flippable Tactile Strike Guest Fight Pass Card.
 * Reflects the visitor's currently selected Program & Branch in real time.
 */
function StrikeFlippableFightPass({
  program,
  branch,
}: {
  program: StrikeProgramOption;
  branch: string;
}) {
  const [flipped, setFlipped] = useState(false);

  return (
    <div className="mt-8" style={{ perspective: '1200px' }}>
      <button
        type="button"
        onClick={() => setFlipped((f) => !f)}
        data-cursor-expand
        aria-label={
          flipped
            ? 'Flip Guest Fight Pass back to front'
            : 'Flip Guest Fight Pass to view trial details'
        }
        className="group relative block w-full max-w-[400px] text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-red-500 rounded-3xl"
      >
        <div
          className="relative min-h-[228px] w-full transition-transform duration-700 ease-[cubic-bezier(0.22,1,0.36,1)]"
          style={{
            transformStyle: 'preserve-3d',
            transform: flipped ? 'rotateY(180deg)' : 'rotateY(0deg)',
          }}
        >
          {/* FRONT FACE — Metallic Obsidian & Crimson Guest Fight Pass */}
          <div
            className="absolute inset-0 flex flex-col justify-between overflow-hidden rounded-3xl border border-red-500/35 bg-gradient-to-br from-[#16171b] via-[#0c0d10] to-[#1a070a] p-6 shadow-[0_24px_60px_rgba(0,0,0,0.75)]"
            style={{ backfaceVisibility: 'hidden', WebkitBackfaceVisibility: 'hidden' }}
          >
            {/* Inner metallic hairline frame */}
            <div
              className="pointer-events-none absolute inset-2.5 rounded-2xl border border-white/[0.07]"
              aria-hidden="true"
            />
            <div
              className="pointer-events-none absolute -right-12 -top-12 h-40 w-40 rounded-full bg-red-600/20 blur-2xl"
              aria-hidden="true"
            />

            <div className="relative z-10 flex items-center justify-between gap-3">
              <img
                src="/strikelogo_white.png"
                alt=""
                width={108}
                height={24}
                className="h-5 w-[104px] object-contain object-left opacity-95"
              />
              <span className="strike-kicker rounded-full border border-red-500/40 bg-red-500/15 px-2.5 py-1 text-[8.5px] uppercase tracking-[0.2em] text-red-300">
                Guest Pass
              </span>
            </div>

            <div className="relative z-10 my-3">
              <p className="strike-kicker text-[9px] uppercase tracking-[0.24em] text-zinc-400">
                01 Complimentary Introductory Round
              </p>
              <p className="strike-display mt-1.5 text-xl sm:text-2xl font-bold tracking-tight text-white">
                {program}
              </p>
              <p className="mt-0.5 text-xs font-medium text-red-400">{branch}</p>
            </div>

            <div className="relative z-10 flex items-center justify-between border-t border-white/10 pt-3 text-[11px] text-zinc-400">
              <span className="inline-flex items-center gap-1.5">
                <QrCode className="h-3.5 w-3.5 text-red-500" />
                CRM Verified Slot
              </span>
              <span className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-[0.18em] text-zinc-300 group-hover:text-white transition">
                <RotateCw className="h-3 w-3 text-red-400 transition-transform duration-500 group-hover:rotate-180" />
                Tap to flip
              </span>
            </div>
          </div>

          {/* BACK FACE — What's Included in Your Free Round */}
          <div
            className="absolute inset-0 flex flex-col justify-between overflow-hidden rounded-3xl border border-white/15 bg-gradient-to-br from-[#111216] via-[#0a0b0d] to-[#17090b] p-6 shadow-[0_24px_60px_rgba(0,0,0,0.75)]"
            style={{
              backfaceVisibility: 'hidden',
              WebkitBackfaceVisibility: 'hidden',
              transform: 'rotateY(180deg)',
            }}
          >
            <div
              className="pointer-events-none absolute inset-2.5 rounded-2xl border border-white/[0.07]"
              aria-hidden="true"
            />
            <div className="relative z-10">
              <p className="strike-kicker text-[9px] uppercase tracking-[0.24em] text-red-400">
                Included With Your Pass
              </p>
              <ul className="mt-3.5 space-y-2 text-xs sm:text-sm text-zinc-200">
                <li className="flex items-center gap-2">
                  <Check className="h-3.5 w-3.5 text-red-500 shrink-0" />
                  <span>Full coached boxing session at {branch}</span>
                </li>
                <li className="flex items-center gap-2">
                  <Check className="h-3.5 w-3.5 text-red-500 shrink-0" />
                  <span>Gloves &amp; starter orientation provided on arrival</span>
                </li>
                <li className="flex items-center gap-2">
                  <Check className="h-3.5 w-3.5 text-red-500 shrink-0" />
                  <span>Personal confirmation call from Strike reception</span>
                </li>
              </ul>
            </div>

            <div className="relative z-10 flex items-center justify-between border-t border-white/10 pt-3 text-[10px] uppercase tracking-[0.18em] text-zinc-400">
              <span>Maxim · Mivida · Impact</span>
              <span className="inline-flex items-center gap-1 text-zinc-200">
                <RotateCw className="h-3 w-3 text-red-400" />
                Flip back
              </span>
            </div>
          </div>
        </div>
      </button>
    </div>
  );
}

export default function StrikeLandingPage({
  onMemberLogin,
  onStaffLogin,
}: StrikeLandingPageProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [selectedProgram, setSelectedProgram] =
    useState<StrikeProgramOption>('Adults Boxing');
  const [showcaseProgramId, setShowcaseProgramId] =
    useState<StrikeProgramOption>('Adults Boxing');
  const [selectedBranch, setSelectedBranch] = useState<string>('Maxim Compound');
  const [openFaqIndex, setOpenFaqIndex] = useState<number | null>(0);
  const [appNotice, setAppNotice] = useState<string | null>(null);
  const [scrolled, setScrolled] = useState(false);
  const [showBackToTop, setShowBackToTop] = useState(false);
  const [scrollY, setScrollY] = useState(0);
  const [scrollProgress, setScrollProgress] = useState(0);
  const [activeNavId, setActiveNavId] = useState<string>('');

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
      setShowBackToTop(y > 680);
      const maxScroll = Math.max(
        document.documentElement.scrollHeight - window.innerHeight,
        1
      );
      setScrollProgress(Math.min(Math.max(y / maxScroll, 0), 1));
      if (!prefersReduced) {
        setScrollY(y);
      }

      // Active scroll-spy detection for navigation underline
      let currentSection = '';
      const probeY = window.innerHeight * 0.36;
      for (const item of NAV_LINKS) {
        const sec = document.getElementById(item.id);
        if (!sec) continue;
        const r = sec.getBoundingClientRect();
        if (r.top <= probeY && r.bottom >= 80) {
          currentSection = item.id;
        }
      }
      setActiveNavId(currentSection);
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
        numeral: '01',
        name: 'Maxim Compound',
        address: STRIKE_BRANCH_COORDINATES.maxim.address,
        image: '/strike-packages/banner-adults.jpg',
        note: 'Adults, Juniors & Kids boxing floor at Maxim Country Club.',
        directionsUrl: buildBranchDirectionsUrl(STRIKE_BRANCH_COORDINATES.maxim, isIos),
      },
      {
        id: 'mivida',
        numeral: '02',
        name: 'Mivida Compound',
        address: STRIKE_BRANCH_COORDINATES.mivida.address,
        image: '/strike-packages/hero-kids-juniors.jpg',
        note: 'Lake District club for Adults Boxing & Mivida Kids.',
        directionsUrl: buildBranchDirectionsUrl(STRIKE_BRANCH_COORDINATES.mivida, isIos),
      },
      {
        id: 'impact',
        numeral: '03',
        name: 'Impact by Strike',
        address: STRIKE_BRANCH_COORDINATES.impact.address,
        image: '/strike_impact_outdoor.png',
        note: 'Conditioning and strength boxing studio at Maxim Mall.',
        directionsUrl: buildBranchDirectionsUrl(STRIKE_BRANCH_COORDINATES.impact, isIos),
      },
    ];
  }, []);

  const activeShowcaseProgram =
    PROGRAMS.find((p) => p.id === showcaseProgramId) ?? PROGRAMS[0];

  const scrollToTrialForm = (opts?: {
    program?: StrikeProgramOption;
    branch?: string;
  }) => {
    if (opts?.program) {
      setSelectedProgram(opts.program);
      setShowcaseProgramId(opts.program);
    }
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
    setAppNotice(
      'Android app on Google Play is coming soon. Tap Log in to open Strike in your browser.'
    );
  };

  const handleDirections = (url: string) => {
    openBranchDirections(url, isRunningInNativeApp());
  };

  const scrollToTop = () => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <div className="strike-root min-h-screen bg-[#070809] text-white antialiased selection:bg-red-600 selection:text-white pb-20 md:pb-0">
      <style>{`
        :root {
          --strike-obsidian: #070809;
          --strike-surface: #0e1013;
          --strike-crimson: #e11d2e;
          --strike-crimson-bright: #f43f5e;
        }
        .strike-root {
          font-family: 'Mulish', -apple-system, BlinkMacSystemFont, 'SF Pro Text', sans-serif;
        }
        .strike-display {
          font-family: 'Space Grotesk', -apple-system, BlinkMacSystemFont, 'SF Pro Display', sans-serif;
        }
        .strike-kicker {
          font-family: 'Michroma', 'Space Grotesk', sans-serif;
        }
        /* Subtle 0.028 atmospheric film grain overlay (Archiza / Gamen signature) */
        .strike-grain {
          position: fixed;
          inset: 0;
          z-index: 60;
          pointer-events: none;
          opacity: 0.028;
          background-image: url("data:image/svg+xml,%3Csvg viewBox='0 0 200 200' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.82' numOctaves='3' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E");
        }
        @keyframes strikeZoom {
          0% { transform: scale(1.01); }
          50% { transform: scale(1.08); }
          100% { transform: scale(1.01); }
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
        @keyframes strikeScrollPulse {
          0% { transform: translateY(-100%); opacity: 0; }
          40% { opacity: 1; }
          100% { transform: translateY(140%); opacity: 0; }
        }
        @keyframes strikeSheen {
          0% { transform: translateX(-120%) skewX(-18deg); }
          100% { transform: translateX(220%) skewX(-18deg); }
        }
        @keyframes strikeCaptionFade {
          0% { opacity: 0; transform: translateY(6px); filter: blur(4px); }
          100% { opacity: 1; transform: translateY(0); filter: blur(0); }
        }
        @keyframes strikeMarquee {
          0% { transform: translate3d(0, 0, 0); }
          100% { transform: translate3d(-50%, 0, 0); }
        }
        @keyframes strikeOrbitCw {
          0% { transform: rotate(0deg); }
          100% { transform: rotate(360deg); }
        }
        @keyframes strikeOrbitCcw {
          0% { transform: rotate(360deg); }
          100% { transform: rotate(0deg); }
        }
        .strike-bg-zoom { animation: strikeZoom 22s ease-in-out infinite; }
        .strike-pop-1 { animation: strikePopIn 0.65s cubic-bezier(0.22, 1, 0.36, 1) both; }
        .strike-pop-2 { animation: strikePopIn 0.75s cubic-bezier(0.22, 1, 0.36, 1) 0.1s both; }
        .strike-pop-3 { animation: strikePopIn 0.8s cubic-bezier(0.22, 1, 0.36, 1) 0.2s both; }
        .strike-icon-float { animation: strikeFloat 4.2s ease-in-out infinite; }
        .strike-glow-pulse { animation: strikeGlowPulse 6s ease-in-out infinite; }
        .strike-scroll-streak { animation: strikeScrollPulse 2.2s cubic-bezier(0.4, 0, 0.2, 1) infinite; }
        .strike-caption-fade { animation: strikeCaptionFade 0.38s cubic-bezier(0.22, 1, 0.36, 1) both; }
        .strike-orbit-cw { animation: strikeOrbitCw 84s linear infinite; }
        .strike-orbit-ccw { animation: strikeOrbitCcw 62s linear infinite; }
        .strike-marquee-track {
          display: flex;
          width: max-content;
          animation: strikeMarquee 30s linear infinite;
          will-change: transform;
        }
        .strike-marquee-wrap:hover .strike-marquee-track {
          animation-play-state: paused;
        }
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
          transform: translateY(-1.5px) scale(1.018);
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
        .strike-spotlight-card:hover::before { opacity: 1; }
        .strike-btn-sheen {
          position: relative;
          overflow: hidden;
        }
        .strike-btn-sheen::after {
          content: '';
          position: absolute;
          inset: 0;
          width: 45%;
          background: linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.28), transparent);
          transform: translateX(-140%) skewX(-18deg);
          pointer-events: none;
        }
        .strike-btn-sheen:hover::after { animation: strikeSheen 0.85s ease forwards; }
        .strike-burger-line {
          display: block;
          width: 18px;
          height: 1.75px;
          border-radius: 999px;
          background: currentColor;
          transition: transform 320ms cubic-bezier(0.22, 1, 0.36, 1), opacity 180ms ease;
          transform-origin: center;
        }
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
          .strike-scroll-streak,
          .strike-orbit-cw,
          .strike-orbit-ccw {
            animation: none !important;
          }
          .strike-btn-sheen::after,
          .strike-spotlight-card::before {
            display: none !important;
          }
        }
      `}</style>

      {/* Atmospheric Film Grain & Desktop Spring Cursor */}
      <div className="strike-grain" aria-hidden="true" />
      <StrikeDesktopCursor />

      {/* ── 1. STICKY GLASSMORPHIC HEADER + SCROLL-SPY FILAMENT + PROGRESS BAR ── */}
      <header
        className={`sticky top-0 z-50 transition-all duration-300 ${
          scrolled
            ? 'bg-[#070809]/92 backdrop-blur-xl border-b border-white/10 shadow-lg shadow-black/40'
            : 'bg-[#070809]/75 backdrop-blur-md border-b border-transparent'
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
            {NAV_LINKS.map((link) => {
              const isActive = activeNavId === link.id;
              return (
                <a
                  key={link.href}
                  href={link.href}
                  className={`relative py-1.5 text-sm font-semibold transition-colors duration-200 ${
                    isActive ? 'text-white' : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  {link.label}
                  <span
                    aria-hidden="true"
                    className={`absolute inset-x-0 -bottom-0.5 h-[1.5px] rounded-full bg-red-500 transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] origin-left ${
                      isActive ? 'scale-x-100' : 'scale-x-0'
                    }`}
                  />
                </a>
              );
            })}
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
            className="ios-btn inline-flex md:hidden h-11 w-11 flex-col items-center justify-center gap-[5px] rounded-full border border-white/15 bg-white/[0.06] text-white shrink-0 backdrop-blur-md"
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

      {/* Numbered Editorial Frosted Mobile Drawer */}
      <div
        className={`strike-drawer-backdrop md:hidden fixed inset-0 top-16 z-40 ${
          mobileMenuOpen
            ? 'opacity-100 visible pointer-events-auto'
            : 'opacity-0 invisible pointer-events-none'
        }`}
        aria-hidden={!mobileMenuOpen}
      >
        <div
          className="absolute inset-0 bg-black/70 backdrop-blur-xl"
          onClick={() => setMobileMenuOpen(false)}
        />
        <div
          className="strike-drawer-panel relative mx-3 mt-3 rounded-3xl border border-white/12 bg-[#0c0d10]/95 p-5 shadow-[0_24px_70px_rgba(0,0,0,0.85)] backdrop-blur-2xl"
          style={{
            transform: mobileMenuOpen
              ? 'translate3d(0, 0, 0) scale(1)'
              : 'translate3d(0, -18px, 0) scale(0.97)',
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
                  transform: mobileMenuOpen
                    ? 'translate3d(0, 0, 0)'
                    : 'translate3d(-10px, 8px, 0)',
                }}
              >
                <span className="flex items-baseline gap-3">
                  <span className="strike-kicker text-[10px] text-red-500">{link.numeral}</span>
                  <span className="strike-display">{link.label}</span>
                </span>
                <ArrowRight className="h-4 w-4 text-red-500/80" />
              </a>
            ))}
          </nav>
          <div
            className="strike-drawer-item flex flex-col gap-2.5 pt-3 border-t border-white/10"
            style={{
              transitionDelay: mobileMenuOpen ? '270ms' : '0ms',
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
        {/* ── 2. STICKY CURTAIN-OVERLAP HERO + ROTATING RING COMPASS GEOMETRY ── */}
        <section className="relative bg-[#070809] lg:h-[114svh] lg:-mb-[14svh]">
          <div className="relative overflow-hidden min-h-[76svh] sm:min-h-[82svh] lg:sticky lg:top-0 lg:h-[100svh] flex items-center justify-center">
            {/* Slow breathing boxing canvas */}
            <div
              className="absolute inset-0 will-change-transform"
              style={{ transform: `translate3d(0, ${Math.min(scrollY * 0.2, 110)}px, 0)` }}
            >
              <img
                src="/strike_slide_outdoor.png"
                alt="Strike Boxing Club outdoor session"
                className="strike-bg-zoom h-full w-full object-cover object-center opacity-45"
              />
            </div>
            <div
              className="absolute inset-0 bg-gradient-to-b from-[#070809]/82 via-[#1b0608]/58 to-[#070809]"
              aria-hidden="true"
            />
            <div
              className="strike-glow-pulse pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_center,rgba(225,29,46,0.22),transparent_60%)]"
              aria-hidden="true"
            />

            {/* Archiza & Gamen Counter-Rotating Architectural Boxing Ring Compass SVG */}
            <div
              className="pointer-events-none absolute inset-0 flex items-center justify-center overflow-hidden"
              aria-hidden="true"
            >
              <svg
                viewBox="0 0 640 640"
                className="strike-orbit-cw h-[440px] w-[440px] sm:h-[620px] sm:w-[620px] opacity-[0.16]"
              >
                <circle
                  cx="320"
                  cy="320"
                  r="290"
                  fill="none"
                  stroke="rgba(255,255,255,0.28)"
                  strokeWidth="0.8"
                />
                <circle
                  cx="320"
                  cy="320"
                  r="238"
                  fill="none"
                  stroke="rgba(239,68,68,0.55)"
                  strokeWidth="1"
                  strokeDasharray="6 10"
                />
                <line
                  x1="320"
                  y1="14"
                  x2="320"
                  y2="74"
                  stroke="rgba(255,255,255,0.35)"
                  strokeWidth="0.9"
                />
                <line
                  x1="320"
                  y1="566"
                  x2="320"
                  y2="626"
                  stroke="rgba(255,255,255,0.35)"
                  strokeWidth="0.9"
                />
                <line
                  x1="14"
                  y1="320"
                  x2="74"
                  y2="320"
                  stroke="rgba(255,255,255,0.35)"
                  strokeWidth="0.9"
                />
                <line
                  x1="566"
                  y1="320"
                  x2="626"
                  y2="320"
                  stroke="rgba(255,255,255,0.35)"
                  strokeWidth="0.9"
                />
              </svg>
              <svg
                viewBox="0 0 520 520"
                className="strike-orbit-ccw absolute h-[320px] w-[320px] sm:h-[460px] sm:w-[460px] opacity-[0.14]"
              >
                <circle
                  cx="260"
                  cy="260"
                  r="210"
                  fill="none"
                  stroke="rgba(255,255,255,0.35)"
                  strokeWidth="0.8"
                  strokeDasharray="2 8"
                />
              </svg>
            </div>

            <div
              className="relative z-10 mx-auto max-w-4xl px-4 sm:px-6 text-center py-20 sm:py-28 will-change-transform"
              style={{
                transform: `translate3d(0, ${Math.min(scrollY * 0.08, 46)}px, 0)`,
                opacity: Math.max(1 - scrollY / 720, 0.2),
              }}
            >
              <p className="strike-pop-1 strike-kicker text-[10px] sm:text-[11px] uppercase tracking-[0.34em] text-zinc-300/90 mb-6">
                Maxim · Mivida · Impact by Strike
              </p>

              <img
                src="/strikelogo_white.png"
                alt="Strike Boxing Club"
                width={420}
                height={96}
                className="strike-pop-1 mx-auto block h-14 sm:h-20 md:h-24 w-[240px] sm:w-[340px] md:w-[420px] object-contain mb-5"
              />

              <p className="strike-pop-2 strike-display text-2xl sm:text-4xl font-bold tracking-tight text-red-500 mb-4">
                Train. Book. Connect.
              </p>
              <p className="strike-pop-2 mx-auto max-w-md text-sm sm:text-base text-zinc-300/90 mb-9 leading-relaxed">
                Coached boxing for Adults, Juniors, and Kids across New Cairo — zero experience or
                gear required to start.
              </p>

              <div className="strike-pop-3 flex flex-col sm:flex-row items-center justify-center gap-3.5">
                <button
                  type="button"
                  onClick={() => scrollToTrialForm()}
                  className="ios-btn ios-btn-primary strike-btn-sheen min-h-[52px] w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-full px-8 text-sm sm:text-base font-bold text-white"
                >
                  Start free trial
                  <ArrowRight className="h-4 w-4" />
                </button>
                <a
                  href="#download-app"
                  className="ios-btn ios-btn-glass min-h-[52px] w-full sm:w-auto inline-flex items-center justify-center rounded-full px-8 text-sm sm:text-base font-bold text-white"
                >
                  Download App
                </a>
              </div>

              <p className="strike-pop-3 mt-4 text-xs text-zinc-400">
                1st introductory session free · Confirmed personally by phone
              </p>
            </div>

            {/* Archiza-style vertical light-streak scroll cue */}
            <a
              href="#how-it-works"
              aria-label="Scroll to How It Works"
              className="hidden sm:flex flex-col items-center gap-2 absolute bottom-8 left-1/2 -translate-x-1/2 z-10 group"
            >
              <span className="strike-kicker text-[8.5px] uppercase tracking-[0.32em] text-zinc-400 group-hover:text-white transition">
                Scroll
              </span>
              <span className="relative h-7 w-[1px] overflow-hidden bg-white/15">
                <span className="strike-scroll-streak absolute inset-x-0 top-0 h-3.5 bg-gradient-to-b from-transparent via-red-500 to-white" />
              </span>
            </a>
          </div>
        </section>

        {/* ── ELEVATED CURTAIN WRAPPER (physically glides up over the pinned hero on desktop) ── */}
        <div className="relative z-20 rounded-t-[28px] sm:rounded-t-[36px] bg-[#070809] shadow-[0_-28px_70px_rgba(0,0,0,0.92)] border-t border-white/[0.08]">
          {/* ── 2b. ANIMATED CLUB METRICS STRIP ── */}
          <section className="border-b border-white/[0.06]">
            <div className="mx-auto max-w-5xl px-4 sm:px-6 py-3 grid grid-cols-2 md:grid-cols-4 divide-x divide-white/[0.06]">
              <AnimatedMetric target={3} label="New Cairo Clubs" />
              <AnimatedMetric target={3} label="Age Programs" />
              <AnimatedMetric target={5} suffix="+" label="Ages Welcome" />
              <AnimatedMetric target={100} suffix="%" label="Certified Coaches" />
            </div>
          </section>

          {/* ── 3. HOW IT WORKS (Playball red-glow spotlight cards + parallax depth) ── */}
          <section
            id="how-it-works"
            ref={howReveal.ref}
            className="bg-[#070809] pt-20 pb-24 sm:pb-28"
          >
            <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
              <div className="text-center mb-16">
                <p className="strike-kicker text-[10px] uppercase tracking-[0.28em] text-red-500 mb-3">
                  01 · First Round Flow
                </p>
                <h2 className="strike-display text-3xl sm:text-4xl font-bold tracking-[-0.025em]">
                  <span className="text-red-500">How</span>{' '}
                  <span className="text-white">It Works</span>
                </h2>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-9 md:gap-7">
                {HOW_IT_WORKS.map((item, idx) => {
                  const Icon = item.icon;
                  const parallaxShift =
                    idx === 1 ? Math.max(-20, Math.min(20, (scrollY - 620) * -0.045)) : 0;
                  return (
                    <SpotlightCard
                      key={item.title}
                      className={`group flex flex-col items-center text-center rounded-3xl border border-red-500/35 bg-gradient-to-b from-red-950/35 via-[#0e1013] to-[#08090b] px-7 pt-16 pb-10 transition-all duration-500 hover:-translate-y-2 hover:border-red-500/70 hover:shadow-[0_18px_50px_rgba(220,38,38,0.2)] ${
                        howReveal.visible ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-8'
                      }`}
                      style={{
                        transitionDelay: `${idx * 90}ms`,
                        transform: howReveal.visible
                          ? `translate3d(0, ${parallaxShift}px, 0)`
                          : 'translate3d(0, 32px, 0)',
                      }}
                    >
                      <div
                        className="strike-icon-float relative z-10 -mt-24 mb-5 flex h-20 w-20 items-center justify-center rounded-2xl border border-red-500/50 bg-gradient-to-br from-red-500 to-red-700 text-white shadow-[0_14px_34px_rgba(220,38,38,0.45)] transition-transform duration-300 group-hover:scale-110"
                        style={{ animationDelay: `${idx * 0.6}s` }}
                      >
                        <Icon className="h-9 w-9" strokeWidth={2.2} />
                      </div>
                      <span className="strike-kicker relative z-10 text-[9px] uppercase tracking-[0.24em] text-red-400/90 mb-1.5">
                        {item.numeral} · {item.sub}
                      </span>
                      <h3 className="strike-display relative z-10 text-xl font-bold text-white tracking-tight">
                        {item.title}
                      </h3>
                      <p className="relative z-10 mt-2.5 text-sm text-zinc-400 leading-relaxed max-w-[250px]">
                        {item.description}
                      </p>
                    </SpotlightCard>
                  );
                })}
              </div>
            </div>
          </section>

          {/* ── 4. STICKY SCROLL-SCRUBBED 3-PHONE SHOWCASE ── */}
          <StrikePhoneShowcase
            onStartTrial={() => scrollToTrialForm()}
            scrollOffset={scrollY}
          />

          {/* ── 4b. DUAL-CONTRAST KINETIC MARQUEE RIBBON (Gamen signature) ── */}
          <div
            className="strike-marquee-wrap overflow-hidden bg-[#0c0d10] border-y border-white/10 py-4 select-none"
            aria-hidden="true"
          >
            <div className="strike-marquee-track items-center">
              {[0, 1].map((dup) => (
                <div key={dup} className="flex items-center gap-9 pr-9 shrink-0">
                  <span className="strike-kicker text-[10px] uppercase tracking-[0.28em] text-zinc-500">
                    Maxim Compound
                  </span>
                  <span className="h-1.5 w-1.5 rounded-full bg-red-500" />
                  <span className="strike-display text-sm font-bold italic text-white/90">
                    Every round counts.
                  </span>
                  <span className="h-1.5 w-1.5 rounded-full bg-red-500" />
                  <span className="strike-kicker text-[10px] uppercase tracking-[0.28em] text-zinc-500">
                    Mivida Compound
                  </span>
                  <span className="h-1.5 w-1.5 rounded-full bg-red-500" />
                  <span className="strike-display text-sm font-bold text-white">
                    Adults 16+ · Juniors 11–15 · Kids 5–10
                  </span>
                  <span className="h-1.5 w-1.5 rounded-full bg-red-500" />
                  <span className="strike-kicker text-[10px] uppercase tracking-[0.28em] text-zinc-500">
                    Impact by Strike
                  </span>
                  <span className="h-1.5 w-1.5 rounded-full bg-red-500" />
                  <span className="strike-kicker text-[10px] uppercase tracking-[0.26em] text-red-400">
                    Complimentary First Session
                  </span>
                  <span className="h-1.5 w-1.5 rounded-full bg-red-500" />
                </div>
              ))}
            </div>
          </div>

          {/* ── 5. INTERACTIVE SPLIT PROGRAM SELECTOR + ORBITAL STAGE (Gamen Section 1 inspired) ── */}
          <section
            id="programs"
            ref={programsReveal.ref}
            className="bg-white text-zinc-950 py-20 sm:py-28"
          >
            <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
              <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-12">
                <div className="max-w-xl">
                  <p className="strike-kicker text-[10px] uppercase tracking-[0.26em] text-red-600 mb-2.5">
                    02 · Training Pathways
                  </p>
                  <h2 className="strike-display text-3xl sm:text-4xl font-bold tracking-[-0.03em]">
                    Programs for every age
                  </h2>
                </div>
                <p className="text-zinc-600 text-sm sm:text-base max-w-md">
                  Select a division below to preview the floor and reserve a complimentary session.
                </p>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-stretch">
                {/* Left Column: Interactive High-Contrast Selector Stack */}
                <div className="lg:col-span-5 flex flex-col gap-3.5">
                  {PROGRAMS.map((prog, idx) => {
                    const isSelected = prog.id === showcaseProgramId;
                    return (
                      <div
                        key={prog.id}
                        onClick={() => setShowcaseProgramId(prog.id)}
                        role="button"
                        tabIndex={0}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            setShowcaseProgramId(prog.id);
                          }
                        }}
                        className={`ios-btn rounded-2xl border p-5 sm:p-6 text-left transition-all duration-400 ${
                          isSelected
                            ? 'border-zinc-950 bg-zinc-950 text-white shadow-[0_20px_45px_rgba(9,9,11,0.22)] scale-[1.01]'
                            : 'border-zinc-200 bg-zinc-50/80 text-zinc-900 hover:border-zinc-400 hover:bg-white'
                        } ${
                          programsReveal.visible
                            ? 'opacity-100 translate-y-0'
                            : 'opacity-0 translate-y-8'
                        }`}
                        style={{ transitionDelay: `${idx * 80}ms` }}
                      >
                        <div className="flex items-center justify-between gap-2 mb-1.5">
                          <span
                            className={`strike-kicker text-[9.5px] uppercase tracking-[0.22em] ${
                              isSelected ? 'text-red-400' : 'text-red-600'
                            }`}
                          >
                            {prog.numeral} · Ages {prog.ages}
                          </span>
                          <span
                            className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                              isSelected
                                ? 'bg-white/12 text-white'
                                : 'bg-zinc-200/80 text-zinc-700'
                            }`}
                          >
                            {prog.tagline.split('&')[0]}
                          </span>
                        </div>

                        <h3 className="strike-display text-xl font-bold tracking-tight">
                          {prog.title}
                        </h3>
                        <p
                          className={`mt-1.5 text-sm leading-relaxed ${
                            isSelected ? 'text-zinc-300' : 'text-zinc-600'
                          }`}
                        >
                          {prog.description}
                        </p>

                        <div className="mt-4 flex items-center justify-between gap-3 pt-3 border-t border-current/10">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              scrollToTrialForm({ program: prog.id });
                            }}
                            className={`group/cta inline-flex items-center gap-2 text-xs font-bold uppercase tracking-wider ${
                              isSelected ? 'text-red-400 hover:text-red-300' : 'text-zinc-950 hover:text-red-600'
                            }`}
                          >
                            <span>Try {prog.title.replace(' Boxing', '')} free</span>
                            <span
                              aria-hidden="true"
                              className="h-[1.5px] w-5 bg-current transition-all duration-300 group-hover/cta:w-9"
                            />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Right Column: Framed Visual Stage with Orbital Rings & Crossfade Photo */}
                <div
                  className={`lg:col-span-7 relative overflow-hidden rounded-3xl bg-[#0b0c0f] text-white min-h-[380px] sm:min-h-[450px] flex flex-col justify-end p-6 sm:p-9 shadow-2xl transition-all duration-700 ${
                    programsReveal.visible ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-8'
                  }`}
                >
                  <img
                    key={activeShowcaseProgram.image}
                    src={activeShowcaseProgram.image}
                    alt={activeShowcaseProgram.title}
                    className="strike-caption-fade absolute inset-0 h-full w-full object-cover object-center opacity-75"
                  />
                  <div
                    className="absolute inset-0 bg-gradient-to-t from-[#070809] via-[#070809]/45 to-transparent"
                    aria-hidden="true"
                  />

                  {/* Subtle counter-rotating orbital ring watermark */}
                  <div
                    className="pointer-events-none absolute -right-20 -top-20 h-72 w-72 rounded-full border border-white/15 border-dashed strike-orbit-cw"
                    aria-hidden="true"
                  />
                  <div
                    className="pointer-events-none absolute -right-10 -top-10 h-52 w-52 rounded-full border border-red-500/25 strike-orbit-ccw"
                    aria-hidden="true"
                  />

                  <div
                    key={activeShowcaseProgram.id}
                    className="strike-caption-fade relative z-10 max-w-xl"
                  >
                    <span className="strike-kicker inline-block rounded-full border border-red-500/40 bg-red-600/20 px-3 py-1 text-[9px] uppercase tracking-[0.22em] text-red-300 backdrop-blur-md mb-3">
                      {activeShowcaseProgram.numeral} · Ages {activeShowcaseProgram.ages}
                    </span>
                    <h3 className="strike-display text-2xl sm:text-3xl font-bold tracking-tight text-white">
                      {activeShowcaseProgram.title}
                    </h3>
                    <p className="mt-1 text-sm text-zinc-300">{activeShowcaseProgram.tagline}</p>

                    <ul className="mt-4 space-y-1.5 text-sm text-zinc-200">
                      {activeShowcaseProgram.details.map((detail) => (
                        <li key={detail} className="flex items-center gap-2">
                          <Check className="h-4 w-4 text-red-500 shrink-0" />
                          <span>{detail}</span>
                        </li>
                      ))}
                    </ul>

                    <div className="mt-6">
                      <button
                        type="button"
                        onClick={() => scrollToTrialForm({ program: activeShowcaseProgram.id })}
                        className="ios-btn ios-btn-primary strike-btn-sheen min-h-[46px] inline-flex items-center gap-2 rounded-full px-6 text-sm font-bold text-white"
                      >
                        Book free {activeShowcaseProgram.title.replace(' Boxing', '')} trial
                        <ArrowRight className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                </div>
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
                <p className="strike-kicker text-[10px] uppercase tracking-[0.26em] text-red-600 mb-2.5">
                  03 · Club Floors
                </p>
                <h2 className="strike-display text-3xl sm:text-4xl font-bold tracking-[-0.03em]">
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
                    className={`group flex flex-col overflow-hidden rounded-3xl border border-zinc-200 bg-white transition-all duration-500 hover:-translate-y-1.5 hover:shadow-xl ${
                      locationsReveal.visible
                        ? 'opacity-100 translate-y-0'
                        : 'opacity-0 translate-y-8'
                    }`}
                    style={{ transitionDelay: `${idx * 80}ms` }}
                  >
                    <div className="relative h-52 w-full overflow-hidden bg-zinc-100">
                      <img
                        src={loc.image}
                        alt={loc.name}
                        loading="lazy"
                        className="h-full w-full object-cover object-center transition duration-700 group-hover:scale-105"
                      />
                      <span className="strike-kicker absolute left-4 top-4 rounded-full bg-black/70 px-3 py-1 text-[9px] uppercase tracking-[0.22em] text-white backdrop-blur-md">
                        {loc.numeral}
                      </span>
                    </div>
                    <div className="flex flex-1 flex-col p-6">
                      <h3 className="strike-display text-xl font-bold tracking-tight">
                        {loc.name}
                      </h3>
                      <p className="text-xs text-zinc-500 mt-1">{loc.address}</p>
                      <p className="text-sm text-zinc-600 mt-3 mb-6 leading-relaxed">{loc.note}</p>
                      <div className="mt-auto flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => scrollToTrialForm({ branch: loc.name })}
                          className="ios-btn ios-btn-dark min-h-[44px] flex-1 rounded-full px-4 text-xs font-semibold text-white"
                        >
                          Book trial here
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDirections(loc.directionsUrl)}
                          className="ios-btn ios-btn-light min-h-[44px] inline-flex items-center gap-1.5 rounded-full px-4 text-xs font-semibold text-zinc-800"
                        >
                          <MapPin className="h-3.5 w-3.5 text-red-600" />
                          Map
                        </button>
                      </div>
                    </div>
                  </article>
                ))}
              </div>
            </div>
          </section>

          {/* ── 7. FREE TRIAL FORM + 3D FLIPPABLE GUEST FIGHT PASS ── */}
          <section
            id="free-trial"
            ref={trialReveal.ref}
            className="bg-[#070809] text-white py-20 sm:py-28"
          >
            <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 items-start">
                <div
                  className={`lg:col-span-5 transition-all duration-700 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                    trialReveal.visible ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-8'
                  }`}
                >
                  <p className="strike-kicker text-[10px] uppercase tracking-[0.28em] text-red-500 mb-3">
                    04 · Complimentary Session
                  </p>
                  <h2 className="strike-display text-3xl sm:text-4xl font-bold tracking-[-0.03em]">
                    Book your free trial
                  </h2>
                  <p className="mt-4 text-zinc-400 leading-relaxed">
                    Leave your details and preferred club. Your request lands directly in our Strike
                    CRM desk and our team calls you shortly to confirm your slot.
                  </p>

                  {/* Interactive 3D Flippable Guest Fight Pass (Archiza signature) */}
                  <StrikeFlippableFightPass
                    program={selectedProgram}
                    branch={selectedBranch}
                  />

                  <div className="mt-7 space-y-2.5 text-sm text-zinc-300">
                    <p className="flex items-center gap-2.5">
                      <PhoneCall className="h-4 w-4 text-red-500 shrink-0" />
                      Confirmed personally by phone before you arrive
                    </p>
                    <p className="flex items-center gap-2.5">
                      <ShieldCheck className="h-4 w-4 text-red-500 shrink-0" />
                      No payment, commitment, or gear required
                    </p>
                  </div>
                </div>

                <div
                  className={`lg:col-span-7 transition-all duration-700 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                    trialReveal.visible
                      ? 'opacity-100 translate-y-0 scale-100'
                      : 'opacity-0 translate-y-8 scale-[0.98]'
                  }`}
                  style={{ transitionDelay: '100ms' }}
                >
                  <StrikeTrialBookingForm
                    selectedProgram={selectedProgram}
                    selectedBranch={selectedBranch}
                    onProgramChange={setSelectedProgram}
                    onBranchChange={setSelectedBranch}
                    onMemberLogin={onMemberLogin}
                    initialConfirmed={initialConfirmed}
                  />
                </div>
              </div>
            </div>
          </section>

          {/* ── 8. DOWNLOAD APP ── */}
          <section
            id="download-app"
            ref={downloadReveal.ref}
            className="bg-[#070809] text-white py-20 sm:py-24 border-t border-white/10"
          >
            <div
              className={`mx-auto max-w-4xl px-4 sm:px-6 lg:px-8 text-center transition-all duration-700 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                downloadReveal.visible ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-8'
              }`}
            >
              <p className="strike-kicker text-[10px] uppercase tracking-[0.28em] text-red-500 mb-3">
                Member Companion
              </p>
              <h2 className="strike-display text-3xl sm:text-4xl font-bold tracking-[-0.03em]">
                Get the Strike app
              </h2>
              <p className="mt-4 text-zinc-400 max-w-lg mx-auto">
                Reserve classes in seconds, scan through club turnstiles with your QR code, and
                track remaining rounds.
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
              <p className="strike-kicker text-[10px] uppercase tracking-[0.26em] text-red-600 mb-2.5">
                05 · Before Your First Round
              </p>
              <h2 className="strike-display text-3xl sm:text-4xl font-bold tracking-[-0.03em] mb-10">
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
                        <span className="strike-display text-base sm:text-lg font-bold text-zinc-950">
                          {item.q}
                        </span>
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
                          <p className="pb-5 text-sm sm:text-base text-zinc-600 leading-relaxed">
                            {item.a}
                          </p>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </section>
        </div>
      </main>

      {/* ── 10. EDITORIAL FOOTER ── */}
      <footer className="relative z-20 bg-[#070809] text-zinc-400 py-14 border-t border-white/10">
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
              <h3 className="strike-kicker text-[10px] uppercase tracking-[0.22em] text-white mb-4">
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
              <h3 className="strike-kicker text-[10px] uppercase tracking-[0.22em] text-white mb-4">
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
              <h3 className="strike-kicker text-[10px] uppercase tracking-[0.22em] text-white mb-4">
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

      {/* Desktop Floating Glass Back-to-Top Button (Gamen signature) */}
      <button
        type="button"
        onClick={scrollToTop}
        aria-label="Back to top"
        className={`ios-btn ios-btn-glass hidden md:inline-flex fixed bottom-7 right-7 z-40 h-11 w-11 items-center justify-center rounded-full text-white transition-all duration-300 ${
          showBackToTop
            ? 'opacity-100 translate-y-0 pointer-events-auto'
            : 'opacity-0 translate-y-4 pointer-events-none'
        }`}
      >
        <ArrowUp className="h-4 w-4" />
      </button>

      {/* Thumb-Zone Mobile Quick-CTA Bar */}
      <div className="fixed inset-x-0 bottom-0 z-40 md:hidden border-t border-white/10 bg-[#070809]/88 px-4 py-3 backdrop-blur-xl">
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
