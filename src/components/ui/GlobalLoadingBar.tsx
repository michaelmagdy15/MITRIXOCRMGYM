import React from 'react';

interface GlobalLoadingBarProps {
  active: boolean;
  label?: string;
}

/**
 * Fixed top-of-viewport progress bar that surfaces active background
 * syncs, global searches, and heavy collection fetches anywhere in the app.
 */
export const GlobalLoadingBar: React.FC<GlobalLoadingBarProps> = ({ active }) => {
  if (!active) return null;
  return (
    <div
      role="progressbar"
      aria-busy="true"
      aria-label="Loading data"
      className="fixed top-0 left-0 right-0 z-[2000] h-[3px] overflow-hidden bg-primary/15 pointer-events-none"
    >
      <div
        className="h-full w-2/5 rounded-full bg-gradient-to-r from-primary/60 via-primary to-emerald-400 animate-pulse"
        style={{
          animation: 'inzanLoadingSweep 1.1s ease-in-out infinite',
        }}
      />
      <style>{`
        @keyframes inzanLoadingSweep {
          0% { transform: translateX(-110%); width: 32%; }
          50% { transform: translateX(95%); width: 52%; }
          100% { transform: translateX(260%); width: 32%; }
        }
      `}</style>
    </div>
  );
};

/**
 * Compact inline progress bar for search dropdowns, command palette, and modals
 * so users immediately see active database lookups instead of false "0 results".
 */
export const InlineSearchLoadingBar: React.FC<GlobalLoadingBarProps> = ({
  active,
  label = 'Searching database...',
}) => {
  if (!active) return null;
  return (
    <div className="w-full space-y-1.5 py-1.5 px-3 bg-primary/5 border-b border-primary/15">
      <div className="w-full h-[2.5px] rounded-full overflow-hidden bg-primary/15">
        <div
          className="h-full rounded-full bg-gradient-to-r from-primary via-sky-400 to-emerald-400"
          style={{
            animation: 'inzanLoadingSweep 1.0s ease-in-out infinite',
          }}
        />
      </div>
      <div className="flex items-center justify-between text-[11px] font-medium text-primary">
        <span>{label}</span>
        <span className="font-mono text-[10px] opacity-80">Live Lookup</span>
      </div>
      <style>{`
        @keyframes inzanLoadingSweep {
          0% { transform: translateX(-110%); width: 35%; }
          50% { transform: translateX(95%); width: 50%; }
          100% { transform: translateX(260%); width: 35%; }
        }
      `}</style>
    </div>
  );
};
