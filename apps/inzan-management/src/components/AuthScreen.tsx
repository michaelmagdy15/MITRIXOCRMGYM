import React, { useState } from 'react';
import { toast } from 'sonner';
import { useAuth } from '../context/AuthContext';
import { InzanLogoSvg } from '../ops/InzanLogoSvg';

export function AuthScreen() {
  const { authMode, signInEmail, signInDevPersona } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim() || !password) return;
    setSubmitting(true);
    try {
      await signInEmail(email, password);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Sign-in failed');
    } finally {
      setSubmitting(false);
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
            Tasks · Time · Team · Shared Plans · Database · Inbox
          </p>
        </div>

        <div className="ops-auth-card">
          <form onSubmit={handleSubmit}>
            <label htmlFor="auth-email">
              Staff email
              <input
                id="auth-email"
                type="email"
                autoComplete="email"
                inputMode="email"
                placeholder="name@inzanathletics.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </label>
            <label htmlFor="auth-password">
              Password
              <input
                id="auth-password"
                type="password"
                autoComplete="current-password"
                placeholder="Your INZAN password"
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
          </form>
          <p className="fine" style={{ marginTop: 16, marginBottom: 0, borderTop: '1px solid var(--line)', paddingTop: 12 }}>
            Secured by INZAN Firebase Auth and Cloudflare D1.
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
