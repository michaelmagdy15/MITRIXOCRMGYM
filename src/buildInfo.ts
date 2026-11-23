/**
 * Build information - injected at build time via Vite `define` and env vars.
 */

declare const __APP_BUILD_ID__: string | undefined;
declare const __APP_BUILD_COMMIT__: string | undefined;
declare const __APP_BUILD_DATE__: string | undefined;
declare const __APP_BUILT_AT__: string | undefined;

const SYSTEM_VERSION = '12.5';
const RESOLVED_COMMIT =
  (typeof __APP_BUILD_COMMIT__ !== 'undefined' && __APP_BUILD_COMMIT__) ||
  import.meta.env?.VITE_BUILD_COMMIT ||
  'local';
const RESOLVED_BUILD_ID =
  (typeof __APP_BUILD_ID__ !== 'undefined' && __APP_BUILD_ID__) || RESOLVED_COMMIT;
const LAST_UPDATE_DATE =
  (typeof __APP_BUILD_DATE__ !== 'undefined' && __APP_BUILD_DATE__) || 'Nov 23, 2026';
const BUILT_AT_ISO =
  (typeof __APP_BUILT_AT__ !== 'undefined' && __APP_BUILT_AT__) || '';

export const buildInfo = {
  systemVersion: SYSTEM_VERSION,
  version: `v${SYSTEM_VERSION}`,
  buildId: RESOLVED_BUILD_ID,
  commit: RESOLVED_COMMIT.substring(0, 7),
  fullCommit: RESOLVED_COMMIT,
  lastUpdated: LAST_UPDATE_DATE,
  builtAt: BUILT_AT_ISO,
  timestamp: LAST_UPDATE_DATE,
  displayText: `System v${SYSTEM_VERSION} • ${RESOLVED_COMMIT.substring(0, 7)} • ${LAST_UPDATE_DATE}`,
};

export default buildInfo;
