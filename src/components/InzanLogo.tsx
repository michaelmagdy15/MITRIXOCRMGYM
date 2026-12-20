import React from 'react';
import {
  INZAN_LOGO_BLACK_DATA_URI,
  INZAN_LOGO_WHITE_DATA_URI,
  INZAN_LOGO_WIDTH,
  INZAN_LOGO_HEIGHT,
} from '../assets/inzanLogoData';

export interface InzanLogoProps {
  /** 'primary' = horizontal INZAN | ATHLETICS lockup; 'emblem' = I | A square monogram */
  variant?: 'primary' | 'emblem';
  /** Monochrome Brand Book rule: white on dark grounds (#000000 / #1A1A1A), black on light grounds */
  tone?: 'white' | 'black' | 'auto';
  className?: string;
}

/**
 * Official INZAN Athletics Monochrome Brand Mark (Brand Book 1.1).
 * Strictly monochrome (#FFFFFF or #000000) — uses exact official INZAN | ATHLETICS artwork
 * with never-blurred, never-shadowed Light/Dark instant theme switching.
 */
export function InzanLogo({
  variant = 'primary',
  tone = 'auto',
  className = '',
}: InzanLogoProps) {
  const colorClass =
    tone === 'white'
      ? 'text-white'
      : tone === 'black'
        ? 'text-black'
        : 'text-foreground dark:text-white';

  if (variant === 'emblem') {
    return (
      <svg
        viewBox="0 0 120 80"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        role="img"
        aria-label="INZAN Athletics Emblem"
        className={`select-none shrink-0 ${colorClass} ${className}`.trim()}
      >
        {/* Left stem "I" */}
        <line x1="34" y1="16" x2="34" y2="64" stroke="currentColor" strokeWidth="2.6" />
        {/* Hairline vertical divider */}
        <line x1="60" y1="10" x2="60" y2="70" stroke="currentColor" strokeOpacity="0.28" strokeWidth="1" />
        {/* Stylized geometric "A" matching official wordmark (/| diagonal left + straight vertical right stem) */}
        <path d="M72 64 L98 16 V64" stroke="currentColor" strokeWidth="2.6" strokeLinecap="square" strokeLinejoin="miter" />
      </svg>
    );
  }

  if (tone === 'white') {
    return (
      <img
        src={INZAN_LOGO_WHITE_DATA_URI}
        width={INZAN_LOGO_WIDTH}
        height={INZAN_LOGO_HEIGHT}
        alt="INZAN Athletics"
        draggable={false}
        className={`select-none shrink-0 object-contain ${className}`.trim()}
      />
    );
  }

  if (tone === 'black') {
    return (
      <img
        src={INZAN_LOGO_BLACK_DATA_URI}
        width={INZAN_LOGO_WIDTH}
        height={INZAN_LOGO_HEIGHT}
        alt="INZAN Athletics"
        draggable={false}
        className={`select-none shrink-0 object-contain ${className}`.trim()}
      />
    );
  }

  return (
    <>
      <img
        src={INZAN_LOGO_BLACK_DATA_URI}
        width={INZAN_LOGO_WIDTH}
        height={INZAN_LOGO_HEIGHT}
        alt="INZAN Athletics"
        draggable={false}
        className={`block dark:hidden select-none shrink-0 object-contain ${className}`.trim()}
      />
      <img
        src={INZAN_LOGO_WHITE_DATA_URI}
        width={INZAN_LOGO_WIDTH}
        height={INZAN_LOGO_HEIGHT}
        alt="INZAN Athletics"
        draggable={false}
        className={`hidden dark:block select-none shrink-0 object-contain ${className}`.trim()}
      />
    </>
  );
}

export default InzanLogo;
