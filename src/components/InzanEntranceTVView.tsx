import React, { useEffect, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import {
  Award,
  CupSoda,
  Lock,
  MapPin,
  Maximize2,
  Pause,
  Play,
  QrCode,
  ShieldCheck,
  Smartphone,
  Sparkles,
} from 'lucide-react';

const SLIDES = [
  {
    id: 'white-app',
    eyebrow: 'NEW WHITE-ICON INZAN APP • DIGITAL LOCKERS NOW LIVE',
    title: 'Upgrade From the Old Black App in 30 Seconds',
    subtitle:
      'Scan with your camera to open the new white-icon INZAN Athletics App, activate your QR Pass & Digital Locker, and unlock your App-Download Welcome Points.',
  },
  {
    id: 'loyalty',
    eyebrow: 'INZAN REWARDS & PAID REFERRALS',
    title: 'Spend Beyond Membership. Earn Faster Tiers.',
    subtitle:
      'Every PT pack, Earth’s Kitchen shake, or Cure Clinic booking automatically climbs Silver (>8k), Gold (>15k), and Elite Black (25k+ EGP/mo) — plus bonus points for paid friend referrals.',
  },
  {
    id: 'floor-kitchen',
    eyebrow: 'ZERO WAIT • SMART GYM FLOOR EXPERIENCE',
    title: 'Order From the Floor & Map Every Machine',
    subtitle:
      'Pre-order post-workout protein shakes at Earth’s Kitchen with live counter pickup alerts, and tap any machine on the interactive 2D Floor Plan to see animated exercise demos.',
  },
] as const;

export default function InzanEntranceTVView() {
  const [slideIdx, setSlideIdx] = useState(0);
  const [paused, setPaused] = useState(false);
  const [nowText, setNowText] = useState('');

  const origin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'https://admin.inzanathletics.com';

  useEffect(() => {
    const updateClock = () => {
      try {
        setNowText(
          new Intl.DateTimeFormat('en-GB', {
            timeZone: 'Africa/Cairo',
            weekday: 'short',
            day: 'numeric',
            month: 'short',
            hour: '2-digit',
            minute: '2-digit',
          }).format(new Date())
        );
      } catch {
        setNowText(new Date().toLocaleTimeString());
      }
    };
    updateClock();
    const t = window.setInterval(updateClock, 15_000);
    return () => window.clearInterval(t);
  }, []);

  useEffect(() => {
    if (paused) return;
    const t = window.setInterval(() => {
      setSlideIdx((prev) => (prev + 1) % SLIDES.length);
    }, 12_000);
    return () => window.clearInterval(t);
  }, [paused]);

  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  };

  const slide = SLIDES[slideIdx] ?? SLIDES[0];

  return (
    <div className="min-h-screen w-full bg-[#07090D] text-white flex flex-col justify-between p-6 sm:p-10 select-none overflow-hidden">
      {/* Top Bar */}
      <header className="flex items-center justify-between gap-4 border-b border-white/10 pb-5">
        <div className="flex items-center gap-4">
          <div className="h-12 w-12 rounded-2xl bg-white p-1.5 flex items-center justify-center shadow-lg">
            <img
              src="/inzanlogo.png"
              alt="INZAN Athletics"
              className="h-full w-full object-contain"
              onError={(e) => {
                (e.currentTarget as HTMLImageElement).style.display = 'none';
              }}
            />
          </div>
          <div>
            <div className="text-xl sm:text-2xl font-black tracking-tight uppercase">
              INZAN ATHLETICS
            </div>
            <div className="text-xs font-semibold uppercase tracking-[0.2em] text-emerald-400">
              Official White-Icon Member Ecosystem
            </div>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <div className="px-4 py-2 rounded-full border border-emerald-500/35 bg-emerald-500/10 text-emerald-300 text-xs sm:text-sm font-bold flex items-center gap-2">
            <Lock className="h-4 w-4" />
            App-First Digital Lockers Active
          </div>
          <div className="hidden sm:block font-mono text-sm text-zinc-300 px-3 py-2 rounded-xl bg-white/5 border border-white/10">
            {nowText} · Cairo
          </div>
        </div>
      </header>

      {/* Main Slide Body */}
      <main className="flex-1 grid lg:grid-cols-12 gap-8 items-center py-6 sm:py-10">
        <div className="lg:col-span-7 space-y-6">
          <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-white/10 border border-white/15 text-emerald-300 text-xs font-bold tracking-wider uppercase">
            <Sparkles className="h-3.5 w-3.5" />
            {slide.eyebrow}
          </div>

          <h1 className="text-3xl sm:text-5xl lg:text-6xl font-black tracking-tight leading-[1.06]">
            {slide.title}
          </h1>

          <p className="text-base sm:text-xl text-zinc-300 leading-relaxed max-w-2xl">
            {slide.subtitle}
          </p>

          {/* Slide-Specific Visual Highlights */}
          {slide.id === 'white-app' && (
            <div className="grid sm:grid-cols-3 gap-4 pt-2">
              <div className="p-4 rounded-2xl bg-white/5 border border-white/10 space-y-1.5">
                <Smartphone className="h-5 w-5 text-emerald-400" />
                <div className="font-bold text-sm">1. Retire Old App</div>
                <p className="text-xs text-zinc-400">
                  Switch to the new white-icon INZAN app for instant QR entry.
                </p>
              </div>
              <div className="p-4 rounded-2xl bg-white/5 border border-white/10 space-y-1.5">
                <Lock className="h-5 w-5 text-emerald-400" />
                <div className="font-bold text-sm">2. App Digital Lockers</div>
                <p className="text-xs text-zinc-400">
                  Request &amp; manage your locker straight from your phone.
                </p>
              </div>
              <div className="p-4 rounded-2xl bg-white/5 border border-white/10 space-y-1.5">
                <Award className="h-5 w-5 text-emerald-400" />
                <div className="font-bold text-sm">3. Welcome Points</div>
                <p className="text-xs text-zinc-400">
                  Automatic points credit on your very first sign-in.
                </p>
              </div>
            </div>
          )}

          {slide.id === 'loyalty' && (
            <div className="grid sm:grid-cols-3 gap-4 pt-2">
              <div className="p-4 rounded-2xl bg-zinc-900/90 border border-zinc-700 space-y-1">
                <div className="text-xs uppercase tracking-wider text-zinc-400 font-bold">Silver Tier</div>
                <div className="text-2xl font-black text-white">&gt; 8,000 EGP/mo</div>
                <div className="text-xs text-emerald-400 font-semibold">1.25x Points + Milestone Bonus</div>
              </div>
              <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-400/40 space-y-1">
                <div className="text-xs uppercase tracking-wider text-amber-300 font-bold">Gold Tier</div>
                <div className="text-2xl font-black text-amber-200">&gt; 15,000 EGP/mo</div>
                <div className="text-xs text-amber-300 font-semibold">1.5x Points + Priority Perks</div>
              </div>
              <div className="p-4 rounded-2xl bg-emerald-500/15 border border-emerald-400/50 space-y-1">
                <div className="text-xs uppercase tracking-wider text-emerald-300 font-bold">Elite Black</div>
                <div className="text-2xl font-black text-white">25,000+ EGP/mo</div>
                <div className="text-xs text-emerald-300 font-semibold">2.0x VIP Multiplier + Referrals</div>
              </div>
            </div>
          )}

          {slide.id === 'floor-kitchen' && (
            <div className="grid sm:grid-cols-3 gap-4 pt-2">
              <div className="p-4 rounded-2xl bg-white/5 border border-white/10 space-y-1.5">
                <CupSoda className="h-5 w-5 text-emerald-400" />
                <div className="font-bold text-sm">Earth&apos;s Kitchen Mobile</div>
                <p className="text-xs text-zinc-400">
                  Order blends on the floor &amp; collect ready at the counter.
                </p>
              </div>
              <div className="p-4 rounded-2xl bg-white/5 border border-white/10 space-y-1.5">
                <MapPin className="h-5 w-5 text-emerald-400" />
                <div className="font-bold text-sm">2D Gym Floor Map</div>
                <p className="text-xs text-zinc-400">
                  Tap any machine or exercise to see exact floor bays &amp; GIFs.
                </p>
              </div>
              <div className="p-4 rounded-2xl bg-white/5 border border-white/10 space-y-1.5">
                <ShieldCheck className="h-5 w-5 text-emerald-400" />
                <div className="font-bold text-sm">Protected PT Plans</div>
                <p className="text-xs text-zinc-400">
                  Section-by-section coach guidance right inside Workouts.
                </p>
              </div>
            </div>
          )}
        </div>

        {/* Right Side QR Launch Cards */}
        <div className="lg:col-span-5 grid sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2 gap-5">
          <div className="rounded-3xl bg-white text-zinc-950 p-5 flex flex-col items-center text-center shadow-2xl">
            <div className="text-xs font-extrabold uppercase tracking-wider text-emerald-700 mb-3 flex items-center gap-1.5">
              <QrCode className="h-4 w-4" /> White-Icon Member Portal
            </div>
            <div className="p-2 rounded-2xl bg-white border-2 border-zinc-100">
              <QRCodeSVG value={`${origin}/?pwa=1`} size={184} level="M" />
            </div>
            <div className="mt-3 font-black text-sm">Scan to Launch / Install</div>
            <div className="text-[11px] text-zinc-600 mt-0.5 break-all">
              admin.inzanathletics.com
            </div>
          </div>

          <div className="rounded-3xl bg-white text-zinc-950 p-5 flex flex-col items-center text-center shadow-2xl">
            <div className="text-xs font-extrabold uppercase tracking-wider text-zinc-700 mb-3 flex items-center gap-1.5">
              <Smartphone className="h-4 w-4" /> Direct Member Login
            </div>
            <div className="p-2 rounded-2xl bg-white border-2 border-zinc-100">
              <QRCodeSVG value={`${origin}/login`} size={184} level="M" />
            </div>
            <div className="mt-3 font-black text-sm">Instant Pass &amp; Lockers</div>
            <div className="text-[11px] text-zinc-600 mt-0.5">
              Need help? Ask Front Desk / Semary
            </div>
          </div>
        </div>
      </main>

      {/* Bottom Controls & Slide Progress */}
      <footer className="flex items-center justify-between gap-4 border-t border-white/10 pt-4 text-xs text-zinc-400">
        <div className="flex items-center gap-2">
          {SLIDES.map((s, idx) => (
            <button
              key={s.id}
              type="button"
              onClick={() => setSlideIdx(idx)}
              className={`h-2.5 rounded-full transition-all ${
                idx === slideIdx ? 'w-10 bg-emerald-400' : 'w-2.5 bg-white/20 hover:bg-white/40'
              }`}
              aria-label={`Slide ${idx + 1}`}
            />
          ))}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setPaused((p) => !p)}
            className="px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-white flex items-center gap-1.5"
          >
            {paused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
            {paused ? 'Resume' : 'Pause'}
          </button>
          <button
            type="button"
            onClick={toggleFullscreen}
            className="px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-white flex items-center gap-1.5"
          >
            <Maximize2 className="h-3.5 w-3.5" />
            Fullscreen
          </button>
        </div>
      </footer>
    </div>
  );
}
