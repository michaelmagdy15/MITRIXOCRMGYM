import React, { useEffect, useMemo, useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { auth, getTenantId } from '../firebase';
import {
  attachStaffRealEmailViaWorker,
  convertArabicDigits,
  isInternalNonInboxEmail,
  isInzanWorkerAuthEnabled,
  normalizeStaffPhoneCore,
  saveStaffRecoveryPinViaWorker,
} from '../utils/staffAuthResolution';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Alert, AlertDescription } from '@/components/ui/alert';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Mail,
  Phone,
  ShieldCheck,
} from 'lucide-react';

interface StaffRecoveryPinSetupProps {
  mode?: 'card' | 'first-login-modal';
}

export default function StaffRecoveryPinSetup({
  mode = 'card',
}: StaffRecoveryPinSetupProps) {
  const { currentUser, refreshUserData } = useAuth();

  const isEligibleInzanStaff = useMemo(() => {
    if (!currentUser) return false;
    if (currentUser.role === 'client') return false;
    if (
      typeof window !== 'undefined' &&
      (window.location.hostname.startsWith('superadmin.') ||
        window.location.pathname === '/superadmin')
    ) {
      return false;
    }
    const tenantId = getTenantId().toLowerCase();
    if (tenantId.includes('strike')) return false;
    return isInzanWorkerAuthEnabled() || tenantId.includes('inzan');
  }, [currentUser]);

  const extUser = currentUser as (typeof currentUser & {
    staffId?: string;
    secondaryPhone?: string;
    emailAliases?: string[];
    recoveryEmail?: string;
    recoveryPinSet?: boolean;
    realEmailAttached?: boolean;
  }) | null;

  const currentEmail = String(extUser?.email || '').trim();
  const isFakeInternalEmail = isInternalNonInboxEmail(currentEmail);
  const hasRealEmailAttached = Boolean(
    currentEmail && (!isFakeInternalEmail || extUser?.realEmailAttached)
  );
  const hasPinSet = Boolean(extUser?.recoveryPinSet);
  const loginIdBadge = extUser?.coachId || extUser?.staffId || '';
  const primaryPhone = String(extUser?.phone || '').trim();
  const secondaryPhone = String(extUser?.secondaryPhone || '').trim();
  const hasAnyRegisteredPhone = Boolean(
    normalizeStaffPhoneCore(primaryPhone) || normalizeStaffPhoneCore(secondaryPhone)
  );

  // First-login modal visibility (once per session when still on a fake @inzan.com / .local email)
  const [modalOpen, setModalOpen] = useState(false);

  useEffect(() => {
    if (mode !== 'first-login-modal' || !isEligibleInzanStaff || !extUser?.id) {
      setModalOpen(false);
      return;
    }
    if (extUser.mustChangePassword) {
      setModalOpen(false);
      return;
    }
    if (hasRealEmailAttached) {
      setModalOpen(false);
      return;
    }
    const dismissKey = `inzan_real_email_prompt_dismissed_${extUser.id}`;
    try {
      if (sessionStorage.getItem(dismissKey) === '1') {
        setModalOpen(false);
        return;
      }
    } catch {
      // ignore storage failure
    }
    setModalOpen(true);
  }, [
    mode,
    isEligibleInzanStaff,
    extUser?.id,
    extUser?.mustChangePassword,
    hasRealEmailAttached,
  ]);

  const handleDismissModal = () => {
    if (extUser?.id) {
      try {
        sessionStorage.setItem(`inzan_real_email_prompt_dismissed_${extUser.id}`, '1');
      } catch {
        // ignore
      }
    }
    setModalOpen(false);
  };

  // Real personal email form state
  const [realEmailInput, setRealEmailInput] = useState('');
  const [missingPhoneInput, setMissingPhoneInput] = useState('');
  const [isSavingEmail, setIsSavingEmail] = useState(false);
  const [emailStatus, setEmailStatus] = useState<{
    type: 'success' | 'info' | 'error';
    message: string;
  } | null>(null);

  useEffect(() => {
    if (extUser?.recoveryEmail && !isInternalNonInboxEmail(extUser.recoveryEmail)) {
      setRealEmailInput(extUser.recoveryEmail);
    } else if (!isFakeInternalEmail && currentEmail) {
      setRealEmailInput(currentEmail);
    }
  }, [extUser?.recoveryEmail, isFakeInternalEmail, currentEmail]);

  // Optional 6-digit PIN backup form state
  const [showPinSection, setShowPinSection] = useState(false);
  const [pinInput, setPinInput] = useState('');
  const [confirmPinInput, setConfirmPinInput] = useState('');
  const [showPinDigits, setShowPinDigits] = useState(false);
  const [isSavingPin, setIsSavingPin] = useState(false);
  const [pinStatus, setPinStatus] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  if (!isEligibleInzanStaff || !extUser) {
    return null;
  }

  const handleAttachRealEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    setEmailStatus(null);
    const cleanEmail = realEmailInput.trim().toLowerCase();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setEmailStatus({
        type: 'error',
        message: 'Please enter a valid personal email address (for example: yourname@gmail.com).',
      });
      return;
    }
    if (isInternalNonInboxEmail(cleanEmail)) {
      setEmailStatus({
        type: 'error',
        message:
          'Please enter a real email inbox you can open (like Gmail, iCloud, Outlook, or Yahoo), not an @inzan.com address.',
      });
      return;
    }

    const fbUser = auth.currentUser;
    if (!fbUser) {
      setEmailStatus({
        type: 'error',
        message: 'Your login session expired. Please sign in again.',
      });
      return;
    }

    setIsSavingEmail(true);
    try {
      const idToken = await fbUser.getIdToken();
      const result = await attachStaffRealEmailViaWorker(idToken, {
        realEmail: cleanEmail,
        ...(!hasAnyRegisteredPhone && missingPhoneInput.trim()
          ? { phone: missingPhoneInput.trim() }
          : {}),
      });

      if (result.verificationSent) {
        setEmailStatus({
          type: 'info',
          message:
            result.message ||
            `We sent a confirmation link to ${cleanEmail}. Open your email inbox and tap it once to finish!`,
        });
      } else {
        // Refresh Firebase user token quietly; if Firebase rotates session after server-side email update, handle gracefully
        try {
          await fbUser.reload();
          await fbUser.getIdToken(true);
        } catch {
          // Session may refresh on next sign-in; Firestore profile is already updated
        }
        await refreshUserData().catch(() => {});
        setEmailStatus({
          type: 'success',
          message:
            result.message ||
            `Linked ${cleanEmail}! You can now receive free password reset links anytime, and your ID & phone logins still work.`,
        });
        if (mode === 'first-login-modal') {
          setTimeout(() => handleDismissModal(), 1600);
        }
      }
    } catch (err) {
      setEmailStatus({
        type: 'error',
        message: (err as Error)?.message || 'Could not link your personal email. Please try again.',
      });
    } finally {
      setIsSavingEmail(false);
    }
  };

  const handleSaveBackupPin = async (e: React.FormEvent) => {
    e.preventDefault();
    setPinStatus(null);
    const cleanPin = convertArabicDigits(pinInput).replace(/\D/g, '');
    const cleanConfirm = convertArabicDigits(confirmPinInput).replace(/\D/g, '');
    if (cleanPin.length !== 6) {
      setPinStatus({
        type: 'error',
        message: 'Your Recovery PIN must be 6 digits (numbers only).',
      });
      return;
    }
    if (cleanPin !== cleanConfirm) {
      setPinStatus({
        type: 'error',
        message: 'The two 6-digit PIN boxes do not match. Please check and try again.',
      });
      return;
    }
    if (!hasAnyRegisteredPhone && !normalizeStaffPhoneCore(missingPhoneInput)) {
      setPinStatus({
        type: 'error',
        message: 'Please enter your mobile phone number so we can verify you during a reset.',
      });
      return;
    }

    const fbUser = auth.currentUser;
    if (!fbUser) {
      setPinStatus({
        type: 'error',
        message: 'Your login session expired. Please sign in again.',
      });
      return;
    }

    setIsSavingPin(true);
    try {
      const idToken = await fbUser.getIdToken();
      await saveStaffRecoveryPinViaWorker(idToken, {
        recoveryPin: cleanPin,
        ...(realEmailInput.trim() && !isInternalNonInboxEmail(realEmailInput)
          ? { recoveryEmail: realEmailInput.trim().toLowerCase() }
          : {}),
        ...(!hasAnyRegisteredPhone && missingPhoneInput.trim()
          ? { phone: missingPhoneInput.trim() }
          : {}),
        ...(fbUser.refreshToken ? { firebaseRefreshToken: fbUser.refreshToken } : {}),
      });
      await refreshUserData().catch(() => {});
      setPinInput('');
      setConfirmPinInput('');
      setPinStatus({
        type: 'success',
        message:
          '6-Digit Backup Recovery PIN saved! You can reset your password on the login screen anytime with your phone + PIN.',
      });
    } catch (err) {
      setPinStatus({
        type: 'error',
        message: (err as Error)?.message || 'Failed to save 6-digit PIN. Please try again.',
      });
    } finally {
      setIsSavingPin(false);
    }
  };

  const IdentityBadgesBox = (
    <div className="rounded-xl border border-border/80 bg-muted/35 p-3.5 space-y-2">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
          Your Ways to Sign In
        </span>
        {hasRealEmailAttached ? (
          <Badge className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30 font-semibold">
            Real Email Linked ✓
          </Badge>
        ) : (
          <Badge
            variant="outline"
            className="bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30 font-semibold"
          >
            Internal Email (No Inbox Yet)
          </Badge>
        )}
      </div>

      <div className="flex flex-wrap gap-2 text-xs sm:text-sm">
        {loginIdBadge && (
          <div className="inline-flex items-center gap-1.5 rounded-lg bg-background border px-2.5 py-1.5 font-mono font-bold">
            <ShieldCheck className="h-3.5 w-3.5 text-primary shrink-0" />
            <span>ID: {loginIdBadge}</span>
          </div>
        )}
        {primaryPhone && (
          <div className="inline-flex items-center gap-1.5 rounded-lg bg-background border px-2.5 py-1.5 font-mono font-medium">
            <Phone className="h-3.5 w-3.5 text-primary shrink-0" />
            <span>{primaryPhone}</span>
          </div>
        )}
        {secondaryPhone && (
          <div className="inline-flex items-center gap-1.5 rounded-lg bg-background border px-2.5 py-1.5 font-mono font-medium">
            <Phone className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
            <span>2nd: {secondaryPhone}</span>
          </div>
        )}
        {currentEmail && (
          <div className="inline-flex items-center gap-1.5 rounded-lg bg-background border px-2.5 py-1.5 font-medium">
            <Mail className="h-3.5 w-3.5 text-primary shrink-0" />
            <span className="truncate max-w-[240px]">{currentEmail}</span>
          </div>
        )}
      </div>

      <p className="text-xs text-muted-foreground leading-relaxed">
        You can sign in using <strong>any</strong> of these: your{' '}
        {loginIdBadge ? <strong>{loginIdBadge} ID, </strong> : 'ID, '}
        your <strong>Phone Number</strong>, or your <strong>Email</strong>.
      </p>
    </div>
  );

  const EmailAndPinForms = (
    <div className="space-y-4">
      {IdentityBadgesBox}

      {/* Primary Step: Real Personal Email for Free Automated Password Resets */}
      <form onSubmit={handleAttachRealEmail} className="space-y-3.5">
        <div className="space-y-1.5">
          <Label htmlFor={`real-email-${mode}`} className="text-sm font-semibold">
            {hasRealEmailAttached
              ? 'Your Personal Email (for Free Password Reset Links)'
              : 'Enter Your Personal Email (Gmail, iCloud, Outlook, Yahoo)'}
          </Label>
          <Input
            id={`real-email-${mode}`}
            type="email"
            placeholder="e.g. yourname@gmail.com"
            value={realEmailInput}
            onChange={(e) => setRealEmailInput(e.target.value)}
            className="h-12 rounded-xl px-3.5 text-base"
            autoComplete="email"
            required
          />
          <p className="text-xs text-muted-foreground leading-relaxed">
            If you ever forget your password, click <strong>&ldquo;Forgot password?&rdquo;</strong>{' '}
            and we will email you a free reset link immediately — no waiting for an admin! Your old{' '}
            <code>@inzan.com</code> login, ID, and phone numbers will keep working too.
          </p>
        </div>

        {!hasAnyRegisteredPhone && (
          <div className="space-y-1.5">
            <Label htmlFor={`staff-phone-${mode}`} className="text-sm font-semibold">
              Your Mobile Phone Number (Optional — lets you log in by phone!)
            </Label>
            <Input
              id={`staff-phone-${mode}`}
              type="tel"
              placeholder="e.g. 01012345678"
              value={missingPhoneInput}
              onChange={(e) => setMissingPhoneInput(e.target.value)}
              className="h-12 rounded-xl px-3.5 text-base font-mono"
              autoComplete="tel"
            />
          </div>
        )}

        {emailStatus && (
          <Alert
            variant={emailStatus.type === 'error' ? 'destructive' : 'default'}
            className={`rounded-xl px-3.5 py-3 flex items-start gap-2.5 ${
              emailStatus.type === 'success'
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200'
                : emailStatus.type === 'info'
                ? 'border-blue-500/40 bg-blue-500/10 text-blue-800 dark:text-blue-200'
                : ''
            }`}
          >
            {emailStatus.type === 'error' ? (
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
            ) : (
              <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
            )}
            <AlertDescription className="text-xs sm:text-sm leading-relaxed">
              {emailStatus.message}
            </AlertDescription>
          </Alert>
        )}

        <Button
          type="submit"
          disabled={isSavingEmail || !realEmailInput.trim()}
          className="w-full h-12 rounded-xl text-sm sm:text-base font-bold gap-2 cursor-pointer"
        >
          {isSavingEmail ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>Linking Personal Email...</span>
            </>
          ) : (
            <>
              <Mail className="h-4 w-4" />
              <span>
                {hasRealEmailAttached
                  ? 'Update My Personal Email'
                  : 'Link My Personal Email (Free Resets)'}
              </span>
            </>
          )}
        </Button>
      </form>

      {/* Secondary Collapsible Option: 6-Digit Backup Recovery PIN */}
      <div className="pt-2 border-t border-border/60">
        <button
          type="button"
          onClick={() => setShowPinSection((v) => !v)}
          className="w-full min-h-[44px] px-3 py-2 rounded-xl bg-muted/40 hover:bg-muted/70 border border-border/70 flex items-center justify-between gap-2 text-left text-xs sm:text-sm font-semibold transition-colors cursor-pointer"
        >
          <span className="flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-primary shrink-0" />
            <span>
              {hasPinSet
                ? 'Backup 6-Digit Recovery PIN is Active ✓ (Click here to change)'
                : "Optional Backup: Don't use email? Click here to set a 6-Digit Recovery PIN"}
            </span>
          </span>
          {showPinSection ? (
            <ChevronUp className="h-4 w-4 shrink-0 text-muted-foreground" />
          ) : (
            <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" />
          )}
        </button>

        {showPinSection && (
          <form
            onSubmit={handleSaveBackupPin}
            className="mt-3 rounded-xl border border-border/80 bg-background/70 p-4 space-y-3.5 animate-in fade-in-50 duration-200"
          >
            <p className="text-xs text-muted-foreground leading-relaxed">
              Choose an easy-to-remember <strong>6-digit number</strong>. You can use your
              registered phone number + this 6-digit PIN to reset your password right on the login
              screen without opening email.
            </p>

            {!hasAnyRegisteredPhone && (
              <div className="space-y-1.5">
                <Label htmlFor={`pin-phone-${mode}`} className="text-sm font-semibold">
                  Your Mobile Phone Number (Required for PIN Reset) *
                </Label>
                <Input
                  id={`pin-phone-${mode}`}
                  type="tel"
                  placeholder="e.g. 01012345678"
                  value={missingPhoneInput}
                  onChange={(e) => setMissingPhoneInput(e.target.value)}
                  className="h-12 rounded-xl px-3.5 text-base font-mono"
                  required
                />
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor={`pin-1-${mode}`} className="text-sm font-semibold">
                  6-Digit Recovery PIN
                </Label>
                <div className="relative">
                  <Input
                    id={`pin-1-${mode}`}
                    type={showPinDigits ? 'text' : 'password'}
                    inputMode="numeric"
                    pattern="[0-9]*"
                    maxLength={6}
                    placeholder="6 digits"
                    value={pinInput}
                    onChange={(e) =>
                      setPinInput(convertArabicDigits(e.target.value).replace(/\D/g, '').slice(0, 6))
                    }
                    className="h-12 rounded-xl px-3.5 pr-11 text-center font-mono text-lg tracking-[0.3em] font-bold"
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowPinDigits((v) => !v)}
                    aria-label={showPinDigits ? 'Hide PIN' : 'Show PIN'}
                    className="absolute right-0 inset-y-0 w-11 flex items-center justify-center text-muted-foreground hover:text-foreground"
                  >
                    {showPinDigits ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor={`pin-2-${mode}`} className="text-sm font-semibold">
                  Repeat 6-Digit PIN
                </Label>
                <Input
                  id={`pin-2-${mode}`}
                  type={showPinDigits ? 'text' : 'password'}
                  inputMode="numeric"
                  pattern="[0-9]*"
                  maxLength={6}
                  placeholder="Repeat PIN"
                  value={confirmPinInput}
                  onChange={(e) =>
                    setConfirmPinInput(
                      convertArabicDigits(e.target.value).replace(/\D/g, '').slice(0, 6)
                    )
                  }
                  className="h-12 rounded-xl px-3.5 text-center font-mono text-lg tracking-[0.3em] font-bold"
                  required
                />
              </div>
            </div>

            {pinStatus && (
              <Alert
                variant={pinStatus.type === 'error' ? 'destructive' : 'default'}
                className={`rounded-xl px-3.5 py-3 flex items-start gap-2.5 ${
                  pinStatus.type === 'success'
                    ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200'
                    : ''
                }`}
              >
                {pinStatus.type === 'error' ? (
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                ) : (
                  <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
                )}
                <AlertDescription className="text-xs sm:text-sm leading-relaxed">
                  {pinStatus.message}
                </AlertDescription>
              </Alert>
            )}

            <Button
              type="submit"
              variant="secondary"
              disabled={isSavingPin || pinInput.length !== 6 || confirmPinInput.length !== 6}
              className="w-full h-12 rounded-xl text-sm font-bold gap-2 cursor-pointer"
            >
              {isSavingPin ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>Saving 6-Digit PIN...</span>
                </>
              ) : (
                <>
                  <KeyRound className="h-4 w-4" />
                  <span>{hasPinSet ? 'Update 6-Digit Backup PIN' : 'Save 6-Digit Backup PIN'}</span>
                </>
              )}
            </Button>
          </form>
        )}
      </div>
    </div>
  );

  if (mode === 'first-login-modal') {
    return (
      <Dialog
        open={modalOpen}
        onOpenChange={(open) => {
          if (!open) handleDismissModal();
        }}
      >
        <DialogContent className="sm:max-w-[500px] max-h-[92dvh] overflow-y-auto rounded-2xl">
          <DialogHeader className="space-y-1.5">
            <DialogTitle className="flex items-center gap-2 text-xl font-bold">
              <Mail className="h-5 w-5 text-primary shrink-0" />
              Attach Your Real Email for Free Password Resets
            </DialogTitle>
            <DialogDescription className="text-sm leading-relaxed">
              Hi {extUser.name?.split(' ')[0] || 'there'}! Your account currently uses an internal{' '}
              <code>{currentEmail}</code> login with no email inbox. Link your real Gmail/email once
              so you can reset your password anytime for free.
            </DialogDescription>
          </DialogHeader>

          {EmailAndPinForms}

          <DialogFooter className="pt-1">
            <Button
              type="button"
              variant="ghost"
              onClick={handleDismissModal}
              className="w-full h-11 rounded-xl text-xs sm:text-sm text-muted-foreground hover:text-foreground cursor-pointer"
            >
              Remind Me Later (You can set this anytime in Settings → My Profile)
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  }

  return (
    <Card className="max-w-xl border-primary/25 shadow-xs">
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base sm:text-lg">
          <Mail className="h-5 w-5 text-primary shrink-0" />
          <span>Self-Service Login &amp; Free Password Recovery</span>
        </CardTitle>
        <CardDescription className="text-xs sm:text-sm leading-relaxed">
          Attach your real personal email for instant free password reset links, or set a backup
          6-digit Recovery PIN.
        </CardDescription>
      </CardHeader>
      <CardContent>{EmailAndPinForms}</CardContent>
    </Card>
  );
}
