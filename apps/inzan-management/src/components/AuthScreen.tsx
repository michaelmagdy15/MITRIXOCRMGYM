import React, { useState } from 'react';
import { toast } from 'sonner';
import { useAuth } from '../context/AuthContext';
import { resolveInzanStaffIdentifier, sendInzanPasswordReset } from '../lib/firebase';
import { InzanLogoSvg } from '../ops/InzanLogoSvg';

export function AuthScreen() {
  const { authMode, signInEmail, signInDevPersona } = useAuth();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [resetMessage, setResetMessage] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!identifier.trim() || !password) return;
    setResetMessage(null);
    setSubmitting(true);
    try {
      await signInEmail(identifier, password);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Sign-in failed');
    } finally {
      setSubmitting(false);
    }
  };

  const handleForgotPassword = async () => {
    const raw = identifier.trim();
    if (!raw) {
      toast.error('Enter your email, phone number, Staff ID, or Coach ID first.');
      return;
    }
    setResetting(true);
    setResetMessage(null);
    try {
      const resolved = await resolveInzanStaffIdentifier(raw);
      const targetEmail = resolved?.email || (raw.includes('@') ? raw.toLowerCase() : '');
      if (!targetEmail) {
        toast.error('No active INZAN staff account found for that identifier.');
        return;
      }
      if (resolved?.isInternalEmail && !resolved?.hasRealEmail) {
        const msg =
          'This account uses an internal placeholder email (@inzan.com). Please attach your real email on admin.inzanathletics.com (Settings → My Profile) or contact the GM.';
        setResetMessage(msg);
        toast.error('No personal recovery email linked yet.');
        return;
      }
      await sendInzanPasswordReset(targetEmail);
      const masked = resolved?.maskedEmail || targetEmail;
      const msg = `Password reset link sent to ${masked}. Check your inbox and spam folder.`;
      setResetMessage(msg);
      toast.success(msg);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not send reset email.');
    } finally {
      setResetting(false);
    }
  };

  return (
    <div className="ops-auth-shell">
      <div style={{ width: '100%', maxWidth: 440 }}>
        <div style={{ textAlign: 'center', marginBottom: 24 }}>
          <InzanLogoSvg className="ops-auth-logo" />
          <p className="kicker" style={{ textTransform: 'uppercase', letterSpacing: '0.16em', fontSize: 11 }}>
            Internal Management OS
          </p>
          <h1 style={{ fontSize: 'clamp(22px, 4vw, 28px)', marginBottom: 8 }}>Sign in</h1>
          <p className="fine" style={{ margin: '0 auto' }}>
            Same account as admin.inzanathletics.com · Email, Phone, Staff ID, or Coach ID
          </p>
        </div>

        <div className="ops-auth-card">
          <form onSubmit={handleSubmit}>
            <label htmlFor="auth-identifier">
              Email, phone number, Staff ID, or Coach ID
              <input
                id="auth-identifier"
                type="text"
                autoComplete="username"
                placeholder="e.g. fady@inzanathletics.com, 01..., STAFF-005, COACH-009"
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                required
              />
            </label>
            <label htmlFor="auth-password">
              Password
              <input
                id="auth-password"
                type="password"
                autoComplete="current-password"
                placeholder="Your INZAN CRM password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
            </label>
            <div className="acts2" style={{ marginTop: 18, marginBottom: 0 }}>
              <button type="submit" className="btn" style={{ width: '100%' }} disabled={submitting}>
                {submitting ? 'Signing in…' : 'Sign in'}
              </button>
            </div>
            <div style={{ marginTop: 12, textAlign: 'center' }}>
              <button
                type="button"
                className="linkbtn"
                style={{ marginLeft: 0, fontSize: 13 }}
                disabled={resetting}
                onClick={() => void handleForgotPassword()}
              >
                {resetting ? 'Sending reset link…' : 'Forgot password?'}
              </button>
            </div>
          </form>

          {resetMessage && (
            <p className="open" style={{ marginTop: 14, marginBottom: 0 }}>
              {resetMessage}
            </p>
          )}

          <p
            className="fine"
            style={{ marginTop: 16, marginBottom: 0, borderTop: '1px solid var(--line)', paddingTop: 12 }}
          >
            Gated by INZAN Firebase Auth and live CRM staff verification. Member accounts cannot sign in here.
          </p>
        </div>

        {authMode?.devMode && authMode.devUsers.length > 0 && (
          <div className="ops-auth-card" style={{ marginTop: 16 }}>
            <h3 style={{ marginBottom: 8 }}>Local dev personas</h3>
            <p className="fine" style={{ marginBottom: 12 }}>
              Quick sign-in enabled locally. Disabled in production.
            </p>
            <div style={{ display: 'grid', gap: 8, maxHeight: 240, overflowY: 'auto' }}>
              {authMode.devUsers.map((u) => (
                <button
                  key={u.id}
                  type="button"
                  className="ops-auth-persona"
                  onClick={() => void signInDevPersona(u.email)}
                >
                  <span>
                    <span className="hi" style={{ display: 'block', fontSize: 14 }}>
                      {u.fullName}
                    </span>
                    <span className="dim" style={{ fontSize: 12 }}>
                      {u.jobTitle}
                    </span>
                  </span>
                  <span className="st">{u.department}</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
