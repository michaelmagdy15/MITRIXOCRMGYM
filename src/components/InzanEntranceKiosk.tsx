import React from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { ArrowRight, QrCode, ShieldCheck, LogOut } from 'lucide-react';
import { InzanLogo } from './InzanLogo';

interface InzanEntranceKioskProps {
  onExitKiosk?: () => void;
  onOpenCheckin?: () => void;
}

export function InzanEntranceKiosk({ onExitKiosk, onOpenCheckin }: InzanEntranceKioskProps) {
  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://admin.inzanathletics.com';
  const guestPassUrl = `${origin}/?guest=1&source=Walk-in`;

  const handleOpenCheckin = () => {
    if (onOpenCheckin) {
      onOpenCheckin();
      return;
    }
    if (typeof window !== 'undefined') {
      window.location.href = '/checkin';
    }
  };

  const handleExit = () => {
    if (onExitKiosk) {
      onExitKiosk();
      return;
    }
    if (typeof window !== 'undefined') {
      window.location.href = '/';
    }
  };

  return (
    <div
      className="min-h-screen w-full flex flex-col justify-between p-6 md:p-10 select-none"
      style={{ backgroundColor: '#000000', color: '#FFFFFF' }}
    >
      {/* Top Bar */}
      <header className="w-full max-w-5xl mx-auto flex items-center justify-between border-b border-[#2B2B2B] pb-5">
        <div className="flex items-center gap-4">
          <InzanLogo variant="primary" tone="white" className="h-8 md:h-9 w-auto" />
        </div>
        <div className="flex items-center gap-3">
          <span className="hidden sm:inline-block text-[11px] tracking-[0.2em] uppercase text-[#A0A0A0]">
            [ ENTRANCE KIOSK · WALK-IN &amp; CHECK-IN ]
          </span>
          <button
            type="button"
            onClick={handleExit}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-[11px] tracking-[0.16em] uppercase border border-[#2B2B2B] text-[#D4D4D4] hover:border-white hover:text-white transition-colors"
            style={{ backgroundColor: '#1A1A1A' }}
          >
            <LogOut className="h-3.5 w-3.5" />
            Staff Login
          </button>
        </div>
      </header>

      {/* Main Split Kiosk Stage */}
      <main className="w-full max-w-5xl mx-auto my-8 grid grid-cols-1 md:grid-cols-2 gap-6 items-stretch">
        {/* Left: Scannable Guest QR Card */}
        <section
          className="border border-[#2B2B2B] p-8 flex flex-col items-center justify-center text-center gap-6"
          style={{ backgroundColor: '#1A1A1A' }}
        >
          <div className="space-y-2">
            <p className="inzan-eyebrow text-[11px] tracking-[0.22em] uppercase text-[#B5B5B5]">
              [ SCAN FOR GUEST PASS &amp; TRIAL REGISTRATION ]
            </p>
            <h1 className="inzan-display text-2xl md:text-3xl tracking-[0.18em] uppercase text-white">
              WELCOME TO INZAN
            </h1>
          </div>

          <div
            className="p-5 border border-[#2B2B2B] inline-flex items-center justify-center"
            style={{ backgroundColor: '#FFFFFF' }}
          >
            <QRCodeSVG
              value={guestPassUrl}
              size={240}
              bgColor="#FFFFFF"
              fgColor="#000000"
              level="M"
              includeMargin={false}
            />
          </div>

          <div className="space-y-2 max-w-sm">
            <p className="text-sm font-light text-[#E5E5E5] leading-relaxed">
              Point your phone camera at the QR code to register your guest pass, explore our 3,000 SQM 12-zone facility, and view today&apos;s class schedule.
            </p>
            <p className="text-[11px] tracking-[0.12em] uppercase text-[#8A8A8A] break-all">
              {guestPassUrl}
            </p>
          </div>
        </section>

        {/* Right: Club Check-In & Instructions */}
        <section
          className="border border-[#2B2B2B] p-8 flex flex-col justify-between gap-6"
          style={{ backgroundColor: '#1A1A1A' }}
        >
          <div className="space-y-6">
            <div className="space-y-2 border-b border-[#2B2B2B] pb-4">
              <p className="inzan-eyebrow text-[11px] tracking-[0.2em] uppercase text-[#B5B5B5]">
                [ VISITOR &amp; MEMBER FLOW ]
              </p>
              <h2 className="inzan-display text-lg md:text-xl tracking-[0.16em] uppercase text-white">
                SELECT ENTRY PATH
              </h2>
            </div>

            <div className="space-y-4">
              <div className="border border-[#2B2B2B] p-4 space-y-1.5" style={{ backgroundColor: '#000000' }}>
                <div className="flex items-center gap-2 text-xs tracking-[0.16em] uppercase text-white">
                  <QrCode className="h-4 w-4 shrink-0" />
                  [ 01 · FIRST-TIME GUESTS &amp; TRIALS ]
                </div>
                <p className="text-xs font-light text-[#B5B5B5] leading-relaxed">
                  Scan the QR code on the left to submit your details straight to Front Desk and unlock Guest Home Workouts immediately.
                </p>
              </div>

              <div className="border border-[#2B2B2B] p-4 space-y-1.5" style={{ backgroundColor: '#000000' }}>
                <div className="flex items-center gap-2 text-xs tracking-[0.16em] uppercase text-white">
                  <ShieldCheck className="h-4 w-4 shrink-0" />
                  [ 02 · ACTIVE MEMBERS ]
                </div>
                <p className="text-xs font-light text-[#B5B5B5] leading-relaxed">
                  Already a member? Tap Member Check-In below to verify your active pass and record today&apos;s club visit.
                </p>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={handleOpenCheckin}
            className="w-full min-h-[56px] px-6 py-4 border border-white flex items-center justify-between text-xs tracking-[0.2em] uppercase font-medium transition-colors hover:bg-[#E5E5E5]"
            style={{ backgroundColor: '#FFFFFF', color: '#000000' }}
          >
            <span>MEMBER CHECK-IN</span>
            <ArrowRight className="h-4 w-4" />
          </button>
        </section>
      </main>

      {/* Footer */}
      <footer className="w-full max-w-5xl mx-auto pt-4 border-t border-[#2B2B2B] flex flex-col sm:flex-row items-center justify-between gap-2 text-[11px] tracking-[0.18em] uppercase text-[#7A7A7A]">
        <span>INZAN ATHLETICS · SYSTEM OF HUMAN PERFORMANCE</span>
        <span>[ WALK-IN QR SOURCE: KIOSK ]</span>
      </footer>
    </div>
  );
}

export default InzanEntranceKiosk;
