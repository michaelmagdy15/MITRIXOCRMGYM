import assert from 'node:assert/strict';
import {
  buildPasswordResetEmailHtml,
  buildWelcomeEmailHtml,
  DEFAULT_INZAN_WHITE_LOGO,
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
  assert.ok(welcomeHtml.includes('omar&#8203;@example&#8203;.com'), 'Prevents Gmail auto-link on displayed email');
  assert.ok(!welcomeHtml.includes('mailto:'), 'Does not render mailto anchor inside info box');
  assert.ok(welcomeHtml.includes('Verify Email Address'), 'Includes verify CTA');
  assert.ok(welcomeHtml.includes('<img'), 'Includes header logo image');
  assert.ok(welcomeHtml.includes(DEFAULT_INZAN_WHITE_LOGO), 'Includes official white INZAN logo URL');
  assert.ok(
    welcomeHtml.includes('bgcolor="#000000"') && welcomeHtml.includes('bgcolor="#FFFFFF"'),
    'Uses black logo-only banner and editorial light card'
  );
  assert.ok(welcomeHtml.includes('bgcolor="#111113"'), 'Uses high-contrast primary CTA background');
  assert.ok(
    !welcomeHtml.includes('background-color:#FFFFFF;background-image:linear-gradient'),
    'Does not put linear-gradient on card body or CTA buttons'
  );
  assert.ok(!welcomeHtml.includes('<script>'), 'Escapes untrusted HTML in memberName');

  const resetHtml = buildPasswordResetEmailHtml({
    brandName: 'INZAN Athletics',
    recipientName: 'Omar',
    memberId: 'MEM-1042',
    email: 'omar@example.com',
    resetLink: 'https://inzan-crm-spark-26.firebaseapp.com/__/auth/action?mode=resetPassword&oobCode=xyz',
    logoUrl: DEFAULT_INZAN_WHITE_LOGO,
  });

  assert.ok(resetHtml.includes('<img'), 'Reset email includes header logo image');
  assert.ok(resetHtml.includes(DEFAULT_INZAN_WHITE_LOGO), 'Reset email uses INZAN white logo URL');
  assert.ok(resetHtml.includes('Set New Password'), 'Includes reset CTA');
  assert.ok(resetHtml.includes('oobCode=xyz'), 'Includes Firebase oobCode reset link');
  assert.ok(resetHtml.includes('MEM-1042'), 'Includes Member ID badge');

  // Non-Inzan tenant isolation check
  const strikeHtml = buildWelcomeEmailHtml({
    brandName: 'STRIKE',
    memberName: 'Karim',
    memberId: 'STR-101',
    email: 'karim@example.com',
    portalUrl: 'https://strike-egy.com',
    logoUrl: 'https://strike-egy.com/strikelogo_white.png',
  });
  assert.ok(strikeHtml.includes('https://strike-egy.com/strikelogo_white.png'), 'Uses Strike logo URL');
  assert.ok(!strikeHtml.toLowerCase().includes('inzan'), 'Never leaks INZAN branding to Strike template');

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
