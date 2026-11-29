import assert from 'node:assert/strict';
import {
  buildPasswordResetEmailHtml,
  buildWelcomeEmailHtml,
  resolveBrevoConfig,
  sanitizeBrevoSenderEmail,
} from './brevoMailer';

async function main() {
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

  // Sender sanitization tests
  assert.equal(sanitizeBrevoSenderEmail('michaelmitry13@gmail.com'), 'noreply@inzanathletics.com');
  assert.equal(
    sanitizeBrevoSenderEmail('michaelmitry13@gmail.com', 'noreply@strikeboxing-eg.pro'),
    'noreply@strikeboxing-eg.pro'
  );
  assert.equal(sanitizeBrevoSenderEmail('noreply@inzanathletics.com'), 'noreply@inzanathletics.com');

  const prevKey = process.env.BREVO_API_KEY;
  const prevSender = process.env.BREVO_SENDER_EMAIL;
  try {
    process.env.BREVO_API_KEY = 'dummy-test-key';
    process.env.BREVO_SENDER_EMAIL = 'michaelmitry13@gmail.com';
    const cfg = await resolveBrevoConfig(null);
    assert.equal(cfg.senderEmail, 'noreply@inzanathletics.com');
  } finally {
    if (prevKey === undefined) delete process.env.BREVO_API_KEY;
    else process.env.BREVO_API_KEY = prevKey;
    if (prevSender === undefined) delete process.env.BREVO_SENDER_EMAIL;
    else process.env.BREVO_SENDER_EMAIL = prevSender;
  }

  console.log('✅ All Brevo Mailer Unit Tests Passed!');
}

main();
