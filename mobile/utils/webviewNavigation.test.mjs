import test from 'node:test';
import assert from 'node:assert/strict';
import nav from './webviewNavigation.js';

const { classifyNavigationRequest, getAllowedHostsForTenant } = nav;

test('getAllowedHostsForTenant isolates Inzan and Strike hosts', () => {
  const inzanHosts = getAllowedHostsForTenant('inzanathletics', 'https://admin.inzanathletics.com/');
  assert.ok(inzanHosts.includes('admin.inzanathletics.com'));
  assert.ok(inzanHosts.includes('inzan-crm-spark-26.firebaseapp.com'));
  assert.ok(!inzanHosts.includes('strike-egy.com'));

  const strikeHosts = getAllowedHostsForTenant('strike', 'https://strike-egy.com/');
  assert.ok(strikeHosts.includes('strike-egy.com'));
  assert.ok(!strikeHosts.includes('admin.inzanathletics.com'));
});

test('allows tenant URLs and WKWebView synthetic schemes inside WebView', () => {
  const hosts = getAllowedHostsForTenant('inzanathletics', 'https://admin.inzanathletics.com');
  assert.equal(classifyNavigationRequest({ url: 'https://admin.inzanathletics.com/?tab=home', isTopFrame: true }, hosts), 'allow');
  assert.equal(classifyNavigationRequest({ url: 'about:blank', isTopFrame: true }, hosts), 'allow');
  assert.equal(classifyNavigationRequest({ url: 'about:srcdoc', isTopFrame: false }, hosts), 'allow');
  assert.equal(classifyNavigationRequest({ url: 'blob:https://admin.inzanathletics.com/abc-123', isTopFrame: false }, hosts), 'allow');
});

test('allows safe third-party iframes inside WebView without hijacking Safari', () => {
  const hosts = getAllowedHostsForTenant('inzanathletics', 'https://admin.inzanathletics.com');
  assert.equal(
    classifyNavigationRequest({ url: 'https://inzan-crm-spark-26.firebaseapp.com/__/auth/iframe', isTopFrame: false }, hosts),
    'allow'
  );
  assert.equal(
    classifyNavigationRequest({ url: 'https://www.youtube.com/embed/dQw4w9WgXcQ', isTopFrame: false }, hosts),
    'allow'
  );
  // Untrusted non-top-frame iframe should be blocked rather than hijacking top-level Safari
  assert.equal(
    classifyNavigationRequest({ url: 'https://ad-tracker.example.com/pixel', isTopFrame: false }, hosts),
    'block'
  );
});

test('routes top-frame external links and communication schemes externally', () => {
  const hosts = getAllowedHostsForTenant('inzanathletics', 'https://admin.inzanathletics.com');
  assert.equal(classifyNavigationRequest({ url: 'https://instagram.com/inzan', isTopFrame: true }, hosts), 'external');
  assert.equal(classifyNavigationRequest({ url: 'whatsapp://send?phone=201000000000', isTopFrame: true }, hosts), 'external');
  assert.equal(classifyNavigationRequest({ url: 'https://wa.me/201000000000', isTopFrame: true }, hosts), 'external');
  assert.equal(classifyNavigationRequest({ url: 'tel:+201000000000', isTopFrame: true }, hosts), 'external');
  assert.equal(classifyNavigationRequest({ url: 'mailto:support@inzanathletics.com', isTopFrame: true }, hosts), 'external');
});

test('blocks dangerous script and local file schemes', () => {
  const hosts = getAllowedHostsForTenant('inzanathletics', 'https://admin.inzanathletics.com');
  assert.equal(classifyNavigationRequest({ url: 'javascript:alert(1)', isTopFrame: true }, hosts), 'block');
  assert.equal(classifyNavigationRequest({ url: 'file:///etc/passwd', isTopFrame: true }, hosts), 'block');
});
