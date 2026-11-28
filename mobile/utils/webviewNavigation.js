/**
 * Pure WebView navigation classifier for iOS WKWebView & Android WebView.
 *
 * Ensures:
 * 1. Blank/srcdoc/blob/data utility frames load in-place inside WebView.
 * 2. Non-top-frame iframes (e.g., Firebase Auth helpers, embedded videos, Google APIs)
 *    never hijack the top-level screen by calling Linking.openURL to Safari.
 * 3. Top-frame external URLs and communication schemes (whatsapp, tel, mailto, sms, maps)
 *    open cleanly outside the app.
 */

const SAFE_EMBED_HOSTS = [
  'firebaseapp.com',
  'firebase.googleapis.com',
  'googleapis.com',
  'gstatic.com',
  'google.com',
  'accounts.google.com',
  'youtube.com',
  'www.youtube.com',
  'youtube-nocookie.com',
  'www.youtube-nocookie.com',
  'youtu.be',
  'vimeo.com',
  'player.vimeo.com',
  'cloudflareinsights.com',
];

const EXTERNAL_SCHEME_REGEX = /^(whatsapp:|tel:|mailto:|sms:|itms-apps:|maps:)/i;
const EXTERNAL_WEB_LINK_REGEX = /^https?:\/\/(wa\.me|api\.whatsapp\.com|maps\.google\.com|maps\.apple\.com)/i;

function hostMatchesList(hostname, list) {
  if (!hostname || !Array.isArray(list)) return false;
  const normalized = hostname.toLowerCase();
  return list.some((entry) => {
    const clean = String(entry || '').trim().toLowerCase();
    if (!clean) return false;
    return normalized === clean || normalized.endsWith(`.${clean}`);
  });
}

function getAllowedHostsForTenant(tenantKey, productionUrl) {
  const isInzan = String(tenantKey || '').toLowerCase().includes('inzan');
  const hosts = isInzan
    ? ['admin.inzanathletics.com', 'inzanathletics.com', 'inzan-crm-spark-26.firebaseapp.com']
    : ['strike-egy.com', 'www.strike-egy.com', 'strike-production-f5242.firebaseapp.com'];

  if (productionUrl) {
    try {
      const parsed = new URL(productionUrl);
      if (parsed.hostname && !hosts.includes(parsed.hostname.toLowerCase())) {
        hosts.push(parsed.hostname.toLowerCase());
      }
    } catch (_) {
      // Ignore malformed override URL
    }
  }
  return hosts;
}

/**
 * Classifies a WebView onShouldStartLoadWithRequest event.
 * @param {{ url?: string, isTopFrame?: boolean } | string} request
 * @param {string[]} allowedHosts
 * @returns {'allow' | 'external' | 'block'}
 */
function classifyNavigationRequest(request, allowedHosts = []) {
  const url = typeof request === 'string' ? request : (request?.url || '');
  const isTopFrame = typeof request === 'object' && request !== null && 'isTopFrame' in request
    ? request.isTopFrame !== false
    : true;

  if (!url || typeof url !== 'string') {
    return 'block';
  }

  // Allow WKWebView internal/synthetic document URLs without launching external browser
  if (/^(about:blank|about:srcdoc|blob:|data:)/i.test(url)) {
    return 'allow';
  }

  // Block dangerous script/local-file execution schemes outright
  if (/^(javascript:|file:|vbscript:)/i.test(url)) {
    return 'block';
  }

  // Explicit communication / deep-link schemes & known external app domains always open externally
  if (EXTERNAL_SCHEME_REGEX.test(url) || EXTERNAL_WEB_LINK_REGEX.test(url)) {
    return 'external';
  }

  let parsed;
  try {
    parsed = new URL(url);
  } catch (_) {
    return 'block';
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return 'block';
  }

  const hostname = parsed.hostname.toLowerCase();

  // Tenant-owned origins stay inside the WebView
  if (hostMatchesList(hostname, allowedHosts)) {
    return 'allow';
  }

  // Subframe iframes (e.g. Firebase Auth iframe, YouTube exercise video embeds):
  // Never hijack iOS into Safari from an embedded frame; allow trusted embeds and block untrusted ones.
  if (!isTopFrame) {
    if (parsed.protocol === 'https:' && hostMatchesList(hostname, SAFE_EMBED_HOSTS)) {
      return 'allow';
    }
    return 'block';
  }

  // Any top-frame click to a third-party website opens in the system browser
  return 'external';
}

module.exports = {
  SAFE_EMBED_HOSTS,
  getAllowedHostsForTenant,
  classifyNavigationRequest,
};
