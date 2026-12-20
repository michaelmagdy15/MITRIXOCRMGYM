import assert from 'node:assert/strict';
import {
  compileMicrositeHtml,
  detectSourceFormat,
  normalizeSlug,
  RESERVED_SUBDOMAINS,
  validateRedirectUrl,
  validateSubdomainSlug,
} from './micrositeCompiler';

// 1. Slug normalization & reserved guardrails
assert.equal(normalizeSlug('  Guide Book 2026! '), 'guide-book-2026');
assert.equal(validateSubdomainSlug('guidebook').valid, true);
assert.equal(validateSubdomainSlug('admin').valid, false);
assert.equal(validateSubdomainSlug('db').valid, false);
assert.equal(validateSubdomainSlug('kiosk').valid, false);
assert.equal(validateSubdomainSlug('a').valid, false);
assert.equal(RESERVED_SUBDOMAINS.has('locker'), true);

// 2. Format auto-detection
assert.equal(detectSourceFormat('<!doctype html><html><body>Hi</body></html>'), 'html');
assert.equal(
  detectSourceFormat("import React, { useState } from 'react'; export default function App(){ return <div/>; }"),
  'react'
);
assert.equal(detectSourceFormat('# Owner Handbook\n\n## Shift Rules\n- Rule 1'), 'markdown');
assert.equal(detectSourceFormat('anything', 'handbook.md'), 'markdown');
assert.equal(detectSourceFormat('anything', 'Widget.tsx'), 'react');

// 3. Claude artifact link validation
const claudeCheck = validateRedirectUrl('https://claude.ai/artifact/QRW3YxabntPyXNymKAxyE1#roles');
assert.equal(claudeCheck.valid, true);
assert.equal(claudeCheck.isClaudeArtifact, true);
assert.equal(claudeCheck.normalizedUrl, 'https://claude.ai/artifact/QRW3YxabntPyXNymKAxyE1#roles');

assert.equal(validateRedirectUrl('http://insecure.example.com').valid, false);
assert.equal(validateRedirectUrl('javascript:alert(1)').valid, false);

// 4. Markdown -> INZAN Brand Book HTML handbook
const mdHtml = compileMicrositeHtml({
  title: 'Coach & Front Desk Guide',
  format: 'markdown',
  sourceCode: `# Roles & SOP\n\nWelcome to **INZAN Athletics**.\n\n## Shift Check-In\n- Greet every member <script>alert(1)</script>\n\n| Role | Opening |\n| --- | --- |\n| Coach | 06:00 |`,
});
assert.match(mdHtml, /Michroma/);
assert.match(mdHtml, /Mulish/);
assert.match(mdHtml, /id="docSearch"/);
assert.match(mdHtml, /href="#roles-sop"/);
assert.match(mdHtml, /href="#shift-check-in"/);
assert.doesNotMatch(mdHtml, /<script>alert\(1\)<\/script>/);
assert.match(mdHtml, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);

// 5. React artifact -> Standalone HTML + script-tag escaping
const reactHtml = compileMicrositeHtml({
  title: 'Staff Calculator',
  format: 'react',
  sourceCode: `import React, { useState } from 'react';
import { Shield, Users as TeamIcon } from 'lucide-react';
export default function StaffCalc() {
  const [n, setN] = useState(1);
  const tricky = "</script>";
  return <div><Shield /><TeamIcon />{n} {tricky}</div>;
}`,
});
assert.match(reactHtml, /babel\.min\.js/);
assert.match(reactHtml, /function StaffCalc/);
assert.match(reactHtml, /const \{ Shield, TeamIcon \} = IconFallbackProxy;/);
assert.match(reactHtml, /const ResolvedRoot = StaffCalc;/);
assert.doesNotMatch(reactHtml, /"<\/script>"/);
assert.match(reactHtml, /"<\\\/script>"/);

// 6. HTML fragment wrapping
const rawWrapped = compileMicrositeHtml({
  title: 'Quick Flyer',
  format: 'html',
  sourceCode: '<section><h1>Welcome</h1></section>',
});
assert.match(rawWrapped, /^<!doctype html>/i);
assert.match(rawWrapped, /Quick Flyer — INZAN Athletics/);

console.log('micrositeCompiler tests passed (6/6).');
