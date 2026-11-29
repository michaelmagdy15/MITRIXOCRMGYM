import assert from 'node:assert/strict';
import { buildPasswordResetEmailHtml, buildWelcomeEmailHtml } from './brevoMailer';

console.log('--- Running Brevo Mailer Unit Tests ---');

const welcomeHtml = buildWelcomeEmailHtml({
  brandName: 'INZAN Athletics',
  memberName: 'Omar <script>alert(1)</script>',
  memberId: 'MEM-1042',
  email: 'omar@example.com',
  portalUrl: 'https://admin.inzanathletics.com',
  verifyLink: 'https://inzan-crm-spark-26.firebaseapp.com/__/auth/action?mode=verifyEmail&oobCode=abc',
});

assert.ok(welcomeHtml.includes('INZAN Athletics'), 'Includes brand name');
assert.ok(welcomeHtml.includes('MEM-1042'), 'Includes Member ID');
assert.ok(welcomeHtml.includes('omar@example.com'), 'Includes login email');
assert.ok(welcomeHtml.includes('Verify Email Address'), 'Includes verify CTA');
assert.ok(!welcomeHtml.includes('<script>'), 'Escapes untrusted HTML in memberName');

const resetHtml = buildPasswordResetEmailHtml({
  brandName: 'INZAN Athletics',
  recipientName: 'Omar',
  memberId: 'MEM-1042',
  email: 'omar@example.com',
  resetLink: 'https://inzan-crm-spark-26.firebaseapp.com/__/auth/action?mode=resetPassword&oobCode=xyz',
});

assert.ok(resetHtml.includes('Set New Password'), 'Includes reset CTA');
assert.ok(resetHtml.includes('oobCode=xyz'), 'Includes Firebase oobCode reset link');
assert.ok(resetHtml.includes('MEM-1042'), 'Includes Member ID badge');

console.log('✅ All Brevo Mailer Unit Tests Passed!');
