import type React from 'react';

function resolveBaseSearchAndPath(
  currentSearch?: string,
  currentPathname?: string
): { search: string; pathname: string } {
  const search =
    currentSearch !== undefined
      ? currentSearch
      : typeof window !== 'undefined'
      ? window.location.search
      : '';
  const pathname =
    currentPathname !== undefined
      ? currentPathname || '/'
      : typeof window !== 'undefined'
      ? window.location.pathname || '/'
      : '/';
  return { search, pathname };
}

/**
 * Builds an SPA href pointing to the Dashboard (`?tab=dashboard`),
 * preserving query flags like `tenant` or `lite` while clearing entity-specific params.
 */
export function buildDashboardHref(currentSearch?: string, currentPathname?: string): string {
  const { search, pathname } = resolveBaseSearchAndPath(currentSearch, currentPathname);
  const params = new URLSearchParams(search);
  params.set('tab', 'dashboard');
  params.delete('member');
  params.delete('section');
  params.delete('kpi');
  const qs = params.toString();
  return qs ? `${pathname}?${qs}` : pathname;
}

/**
 * Builds an SPA href pointing directly to a member/lead profile (`?tab=clients&member=<id>`),
 * enabling native Ctrl+Click / Cmd+Click / Middle-Click to open the profile in a new tab.
 */
export function buildMemberProfileHref(
  clientId: string,
  currentSearch?: string,
  currentPathname?: string
): string {
  const { search, pathname } = resolveBaseSearchAndPath(currentSearch, currentPathname);
  const params = new URLSearchParams(search);
  params.set('tab', 'clients');
  if (clientId) {
    params.set('member', clientId);
  } else {
    params.delete('member');
  }
  params.delete('section');
  params.delete('kpi');
  const qs = params.toString();
  return qs ? `${pathname}?${qs}` : pathname;
}

/**
 * Returns true if the click includes modifier keys or non-primary mouse button
 * meaning the browser should open the href in a new tab/window natively.
 */
export function isModifiedNewTabClick(e: {
  metaKey?: boolean;
  ctrlKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
  button?: number;
}): boolean {
  return Boolean(
    e.metaKey ||
      e.ctrlKey ||
      e.shiftKey ||
      e.altKey ||
      (typeof e.button === 'number' && e.button !== 0)
  );
}

/**
 * Handles clicks on `<a href="...">` SPA links:
 * allows native browser new-tab behavior on Ctrl/Cmd/Shift/Middle-click,
 * otherwise prevents full page reload and runs `onNavigate()`.
 */
export function handleSpaAnchorClick(
  e: React.MouseEvent<HTMLAnchorElement>,
  onNavigate: () => void
): void {
  if (isModifiedNewTabClick(e)) {
    return;
  }
  e.preventDefault();
  onNavigate();
}
