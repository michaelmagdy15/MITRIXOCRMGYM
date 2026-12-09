import React, { useState } from 'react';
import { toast } from 'sonner';
import { Lock, ShieldCheck, Sparkles } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { Button, Card, DepartmentBadge, Input } from './ui';

export function AuthScreen() {
  const { authMode, signInEmail, signInDevPersona, darkMode, toggleDarkMode } = useAuth();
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
    <div className="min-h-[100dvh] flex flex-col items-center justify-center px-4 pt-[max(3.5rem,env(safe-area-inset-top))] pb-[max(1.5rem,env(safe-area-inset-bottom))] bg-[var(--background)] text-[var(--foreground)] relative">
      <div className="absolute top-[max(1rem,env(safe-area-inset-top))] right-4">
        <Button variant="secondary" size="sm" onClick={toggleDarkMode}>
          {darkMode ? 'Light Mode' : 'Dark Mode'}
        </Button>
      </div>

      <div className="w-full max-w-md space-y-5">
        <div className="text-center space-y-3">
          <img
            src={darkMode ? '/inzanlogo_white.png' : '/inzanlogo.png'}
            alt="INZAN Athletics"
            className="h-11 sm:h-12 mx-auto object-contain"
          />
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-[var(--muted-foreground)]">
              Internal Corporate Operating System
            </p>
            <h1 className="text-2xl font-bold tracking-tight mt-1">INZAN Management OS</h1>
            <p className="text-xs text-[var(--muted-foreground)] mt-1">
              Documentation · Approvals · Eisenhower Matrix · Milestones · Meetings · Coordination
            </p>
          </div>
        </div>

        <Card className="p-5 sm:p-6 space-y-4">
          <form onSubmit={handleSubmit} className="space-y-3.5">
            <div>
              <label className="block text-xs font-medium mb-1">Staff Email</label>
              <Input
                type="email"
                autoComplete="email"
                inputMode="email"
                placeholder="name@inzanathletics.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Password</label>
              <Input
                type="password"
                autoComplete="current-password"
                placeholder="Your INZAN CRM password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
            </div>
            <Button type="submit" className="w-full" disabled={submitting}>
              <Lock className="w-4 h-4" />
              {submitting ? 'Authenticating...' : 'Sign In with INZAN Staff Account'}
            </Button>
          </form>

          <div className="flex items-center gap-2 pt-2 border-t border-[var(--border)] text-[11px] text-[var(--muted-foreground)]">
            <ShieldCheck className="w-4 h-4 text-emerald-500 shrink-0" />
            <span>
              Secured by INZAN Firebase Auth + Cloudflare Edge Workers & D1 ($0/mo zero-CRM-read architecture).
            </span>
          </div>
        </Card>

        {authMode?.devMode && authMode.devUsers.length > 0 && (
          <Card className="p-4 sm:p-5 space-y-3 border-amber-500/35">
            <div className="flex items-center gap-2 text-xs font-semibold text-amber-500">
              <Sparkles className="w-4 h-4" />
              Local Development Mode — Quick Persona Login
            </div>
            <p className="text-[11px] text-[var(--muted-foreground)]">
              Active because <code className="px-1 py-0.5 rounded bg-[var(--secondary)]">ALLOW_DEV_AUTH=true</code> is set locally in <code className="px-1 py-0.5 rounded bg-[var(--secondary)]">.dev.vars</code>. Disabled in production.
            </p>
            <div className="grid grid-cols-1 gap-1.5 max-h-60 overflow-y-auto pr-1">
              {authMode.devUsers.map((u) => (
                <button
                  key={u.id}
                  type="button"
                  onClick={() => void signInDevPersona(u.email)}
                  className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg border border-[var(--border)] hover:bg-[var(--secondary)] text-left transition cursor-pointer"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-semibold truncate">{u.fullName}</p>
                    <p className="text-[11px] text-[var(--muted-foreground)] truncate">{u.jobTitle}</p>
                  </div>
                  <DepartmentBadge department={u.department} />
                </button>
              ))}
            </div>
          </Card>
        )}
      </div>
    </div>
  );
}
