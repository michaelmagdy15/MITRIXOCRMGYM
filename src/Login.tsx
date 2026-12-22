import React, { useState } from 'react';
import { useAuth } from './contexts/AuthContext';
import { useSettings } from './contexts/SettingsContext';
import { sendPasswordReset, getTenantId, auth } from './firebase';
import { RecaptchaVerifier, signInWithPhoneNumber, ConfirmationResult, updatePassword } from 'firebase/auth';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { UserRole } from './types';
import { Eye, EyeOff, ShieldCheck, Dumbbell, Users, ArrowLeft, CheckCircle2, Globe, Smartphone, KeyRound, Mail, AlertCircle } from 'lucide-react';
import { useLanguage } from './contexts/LanguageContext';
import SignupWizard from './SignupWizard';
import { InzanLogo } from './components/InzanLogo';
import {
  convertArabicDigits,
  resolveStaffLoginViaWorker,
  selfResetStaffPasswordViaWorker,
  type WorkerResolveStaffLoginResponse,
} from './utils/staffAuthResolution';

const InzanGuestPortal = React.lazy(() => import('./member/InzanGuestPortal'));

type View = 'login' | 'signup' | 'signup-success' | 'guest-portal';

const AUTH_INPUT_CLASS =
  'h-11 sm:h-12 rounded-xl px-3.5 text-base sm:text-sm bg-background/70 dark:bg-[#131315] border-border/80 placeholder:text-muted-foreground/70 focus-visible:border-foreground/45 focus-visible:ring-2 focus-visible:ring-foreground/15 transition-colors';

const AUTH_PASSWORD_TOGGLE_CLASS =
  'absolute right-0 inset-y-0 w-11 flex items-center justify-center rounded-r-xl text-muted-foreground hover:text-foreground transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

const AUTH_TABS_LIST_BASE =
  'grid w-full group-data-horizontal/tabs:h-auto items-stretch gap-1 rounded-xl bg-muted/70 dark:bg-[#131315] p-1.5 ring-1 ring-border/60';

const AUTH_TAB_TRIGGER_CLASS =
  'h-full min-h-[40px] min-w-0 flex items-center justify-center gap-1 sm:gap-1.5 rounded-lg px-2 py-2 text-xs sm:text-[13px] font-medium whitespace-nowrap truncate border border-transparent text-muted-foreground hover:text-foreground transition-all after:hidden data-active:bg-background data-active:text-foreground data-active:shadow-sm data-active:border-border/70 dark:data-active:bg-[#2b2b30] dark:data-active:text-foreground dark:data-active:border-[#4a4a52]/80';


interface LoginProps {
  onSwitchToMemberStore?: () => void;
  isSuperAdmin?: boolean;
}

export default function Login({ onSwitchToMemberStore, isSuperAdmin = false }: LoginProps = {}) {
  const { loginWithEmail, loginWithCoachId, loginWithMemberId, submitSignUpRequest, submitPasswordResetRequest, submitMemberPasswordResetRequest, isAuthReady, authError, setAuthError } = useAuth();
  const { branding } = useSettings();
  const { language, toggleLanguage } = useLanguage();

  const isStrike = React.useMemo(() => {
    const tenantId = getTenantId();
    return tenantId.toLowerCase().includes('strike') || (branding?.companyName || '').toLowerCase().includes('strike');
  }, [branding?.companyName]);

  const isInzan = React.useMemo(() => {
    const tenantId = getTenantId();
    return !isStrike && (tenantId.toLowerCase().includes('inzan') || (branding?.companyName || '').toLowerCase().includes('inzan'));
  }, [isStrike, branding?.companyName]);

  const guestSourceParam = React.useMemo(() => {
    try {
      const p = new URLSearchParams(window.location.search);
      return p.get('source') || undefined;
    } catch {
      return undefined;
    }
  }, []);

  const [view, setView] = useState<View>(() => {
    try {
      const p = new URLSearchParams(window.location.search);
      if (p.get('guest') === '1') return 'guest-portal';
    } catch {}
    return 'login';
  });

  // Email/password tab
  const [email, setEmail] = useState(() => {
    try { return localStorage.getItem('mitrixo_saved_login_email') || ''; } catch { return ''; }
  });
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  // Coach ID tab
  const [coachId, setCoachId] = useState(() => {
    try { return localStorage.getItem('mitrixo_saved_login_coach_id') || ''; } catch { return ''; }
  });
  const [coachPassword, setCoachPassword] = useState('');
  const [showCoachPassword, setShowCoachPassword] = useState(false);

  // Member ID tab
  const [memberId, setMemberId] = useState(() => {
    try { return localStorage.getItem('mitrixo_saved_login_member_id') || ''; } catch { return ''; }
  });
  const [memberPassword, setMemberPassword] = useState('');
  const [showMemberPassword, setShowMemberPassword] = useState(false);

  // Sign-up form
  const [signupName, setSignupName] = useState('');
  const [signupEmail, setSignupEmail] = useState('');
  const [signupRole, setSignupRole] = useState<UserRole>('rep');
  const [signupMessage, setSignupMessage] = useState('');

  // Forgot password dialog (staff / coach — email based)
  const [forgotOpen, setForgotOpen] = useState(false);
  const [forgotEmail, setForgotEmail] = useState('');
  const [forgotName, setForgotName] = useState('');
  const [forgotSubmitted, setForgotSubmitted] = useState(false);

  // INZAN Team Self-Service Forgot Password ($0 Free Email Reset + 6-Digit PIN Fallback)
  const [inzanTeamForgotOpen, setInzanTeamForgotOpen] = useState(false);
  const [inzanTeamForgotIdent, setInzanTeamForgotIdent] = useState('');
  const [inzanTeamForgotStep, setInzanTeamForgotStep] = useState<
    'lookup' | 'email-ready' | 'email-sent' | 'pin-reset' | 'pin-success' | 'no-method'
  >('lookup');
  const [inzanResolvedStaff, setInzanResolvedStaff] =
    useState<WorkerResolveStaffLoginResponse | null>(null);
  const [inzanResetPhone, setInzanResetPhone] = useState('');
  const [inzanResetPin, setInzanResetPin] = useState('');
  const [inzanResetNewPwd, setInzanResetNewPwd] = useState('');
  const [inzanResetConfirmPwd, setInzanResetConfirmPwd] = useState('');
  const [inzanResetShowPwd, setInzanResetShowPwd] = useState(false);
  const [inzanTeamForgotLoading, setInzanTeamForgotLoading] = useState(false);
  const [inzanTeamForgotError, setInzanTeamForgotError] = useState<string | null>(null);

  // Forgot password dialog (member — ID + phone + real email)
  const [memberForgotOpen, setMemberForgotOpen] = useState(false);
  const [memberForgotId, setMemberForgotId] = useState('');
  const [memberForgotPhone, setMemberForgotPhone] = useState('');
  const [memberForgotEmail, setMemberForgotEmail] = useState('');
  const [memberForgotSubmitted, setMemberForgotSubmitted] = useState(false);
  const [emailResetByMemberId, setEmailResetByMemberId] = useState(false);

  // Phone SMS OTP state (Method A)
  const [phoneResetNumber, setPhoneResetNumber] = useState('+201000680580');
  const [phoneOtpCode, setPhoneOtpCode] = useState('');
  const [phoneNewPassword, setPhoneNewPassword] = useState('');
  const [phoneConfirmPassword, setPhoneConfirmPassword] = useState('');
  const [phoneResetStep, setPhoneResetStep] = useState<'phone' | 'otp' | 'success'>('phone');
  const [confirmationResult, setConfirmationResult] = useState<ConfirmationResult | null>(null);
  const [phoneSmsLoading, setPhoneSmsLoading] = useState(false);
  const [phoneSmsError, setPhoneSmsError] = useState<string | null>(null);

  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');

  // Multi-profile family selection state ("Who is training today?")
  const [familyProfiles, setFamilyProfiles] = useState<any[] | null>(null);
  const [showProfileSelector, setShowProfileSelector] = useState(false);

  const handleError = (err: unknown) => {
    const code = (err as any)?.code || '';
    if (code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found') {
      setError('Invalid email or password. Please try again.');
    } else if (code === 'auth/too-many-requests') {
      setError('Too many failed attempts. Please wait a moment and try again.');
    } else if (code === 'auth/user-disabled') {
      setError('This account has been disabled. Please contact an administrator.');
    } else {
      setError((err as Error)?.message || 'An error occurred. Please try again.');
    }
  };

  const formatPhoneNumber = (phone: string) => {
    let clean = phone.trim().replace(/[\s-]/g, '');
    if (clean.startsWith('01')) {
      clean = '+20' + clean.substring(1);
    } else if (clean.startsWith('201')) {
      clean = '+' + clean;
    } else if (!clean.startsWith('+')) {
      clean = '+20' + clean;
    }
    return clean;
  };

  const handleSendPhoneSms = async (e: React.FormEvent) => {
    e.preventDefault();
    setPhoneSmsError(null);
    setPhoneSmsLoading(true);
    try {
      const formatted = formatPhoneNumber(phoneResetNumber);
      
      // Ensure existing verifier is cleaned up
      if ((window as any).recaptchaVerifier) {
        try {
          (window as any).recaptchaVerifier.clear();
        } catch {}
        (window as any).recaptchaVerifier = null;
      }

      const verifier = new RecaptchaVerifier(auth, 'phone-recaptcha-container', {
        size: 'invisible',
        callback: () => {
          // reCAPTCHA solved
        },
        'expired-callback': () => {
          setPhoneSmsError("reCAPTCHA expired. Please click Send SMS Code again.");
        }
      });
      (window as any).recaptchaVerifier = verifier;

      await verifier.render();

      const confirmation = await signInWithPhoneNumber(auth, formatted, verifier);
      setConfirmationResult(confirmation);
      setPhoneResetStep('otp');
    } catch (err: any) {
      console.error("SMS Send Error:", err);
      const code = err?.code || '';
      if (code === 'auth/invalid-app-credential') {
        setPhoneSmsError("Google SMS verification failed. Please ensure 'localhost' is in Firebase Authorized Domains or add this number under Firebase 'Phone numbers for testing'.");
      } else if (code === 'auth/quota-exceeded' || code === 'auth/too-many-requests') {
        setPhoneSmsError("SMS quota or rate limit exceeded. Please wait a few minutes or test with a designated test code.");
      } else if (code === 'auth/invalid-phone-number') {
        setPhoneSmsError("Invalid phone number format. Please enter a valid mobile number (e.g. +201000680580).");
      } else {
        setPhoneSmsError(err?.message || "Failed to send SMS code. Please verify your phone number and try again.");
      }
    } finally {
      setPhoneSmsLoading(false);
    }
  };

  const handleVerifyPhoneOtpAndReset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!confirmationResult) return;
    if (!phoneOtpCode || phoneOtpCode.length < 6) {
      setPhoneSmsError("Please enter the 6-digit verification code.");
      return;
    }
    if (phoneNewPassword.length < 6) {
      setPhoneSmsError("Password must be at least 6 characters long.");
      return;
    }
    if (phoneNewPassword !== phoneConfirmPassword) {
      setPhoneSmsError("Passwords do not match.");
      return;
    }

    setPhoneSmsError(null);
    setPhoneSmsLoading(true);
    try {
      const userCred = await confirmationResult.confirm(phoneOtpCode.trim());
      if (userCred.user) {
        await updatePassword(userCred.user, phoneNewPassword);
      }
      setPhoneResetStep('success');
    } catch (err: any) {
      console.error("OTP Verification Error:", err);
      setPhoneSmsError(err?.message || "Invalid verification code. Please check and try again.");
    } finally {
      setPhoneSmsLoading(false);
    }
  };


  const handleEmailLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email || !password) { setError('Please enter your email and password.'); return; }
    setError('');
    setAuthError(null);
    setIsLoading(true);
    try {
      try { localStorage.setItem('mitrixo_saved_login_email', email.trim()); } catch {}
      await loginWithEmail(email, password);
    } catch (err) { handleError(err); }
    finally { setIsLoading(false); }
  };

  // Unified Team login (INZAN): Email, Coach ID, or Phone
  const [teamIdentifier, setTeamIdentifier] = useState(() => {
    try {
      return localStorage.getItem('mitrixo_saved_login_email') || localStorage.getItem('mitrixo_saved_login_coach_id') || '';
    } catch {
      return '';
    }
  });
  const [teamPassword, setTeamPassword] = useState('');
  const [showTeamPassword, setShowTeamPassword] = useState(false);

  const handleTeamLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    const ident = teamIdentifier.trim();
    if (!ident || !teamPassword) {
      setError('Please enter your Email, Staff/Coach ID, or Phone Number and password.');
      return;
    }
    setError('');
    setAuthError(null);
    setIsLoading(true);
    try {
      if (ident.includes('@')) {
        try { localStorage.setItem('mitrixo_saved_login_email', ident); } catch {}
        try {
          await loginWithEmail(ident, teamPassword);
        } catch (emailErr) {
          // Alias emails (e.g. ahmed@inzan.com -> ahmedtarek@inzan.com or personal Gmail) resolve cleanly via loginWithCoachId
          try {
            await loginWithCoachId(ident, teamPassword);
          } catch (aliasErr: any) {
            if (aliasErr?.message && String(aliasErr.message).toLowerCase().includes('archived')) {
              throw aliasErr;
            }
            throw emailErr;
          }
        }
      } else {
        try { localStorage.setItem('mitrixo_saved_login_coach_id', ident); } catch {}
        await loginWithCoachId(ident, teamPassword);
      }
    } catch (err) {
      handleError(err);
    } finally {
      setIsLoading(false);
    }
  };

  const openInzanTeamForgotDialog = () => {
    setInzanTeamForgotIdent(teamIdentifier.trim());
    setInzanTeamForgotStep('lookup');
    setInzanResolvedStaff(null);
    setInzanResetPhone('');
    setInzanResetPin('');
    setInzanResetNewPwd('');
    setInzanResetConfirmPwd('');
    setInzanResetShowPwd(false);
    setInzanTeamForgotError(null);
    setInzanTeamForgotOpen(true);
  };

  const handleInzanTeamLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanIdent = inzanTeamForgotIdent.trim();
    if (!cleanIdent) {
      setInzanTeamForgotError('Please enter your Phone Number, Staff/Coach ID, or Email.');
      return;
    }
    setInzanTeamForgotLoading(true);
    setInzanTeamForgotError(null);
    try {
      const res = await resolveStaffLoginViaWorker(cleanIdent);
      if (!res.ok || !res.email) {
        setInzanTeamForgotError(
          res.error || 'Account not found. Please check your Phone Number, Staff/Coach ID, or Email.'
        );
        return;
      }
      setInzanResolvedStaff(res);
      if (res.hasRealEmail) {
        setInzanTeamForgotStep('email-ready');
      } else if (res.hasRecoveryPin) {
        setInzanTeamForgotStep('pin-reset');
      } else {
        setInzanTeamForgotStep('no-method');
      }
    } catch (err) {
      setInzanTeamForgotError(
        (err as Error)?.message || 'Could not look up your account right now. Please try again.'
      );
    } finally {
      setInzanTeamForgotLoading(false);
    }
  };

  const handleInzanSendRealEmailReset = async () => {
    const targetEmail = inzanResolvedStaff?.email?.trim();
    if (!targetEmail) return;
    setInzanTeamForgotLoading(true);
    setInzanTeamForgotError(null);
    try {
      await sendPasswordReset(targetEmail);
      setInzanTeamForgotStep('email-sent');
    } catch (err: any) {
      setInzanTeamForgotError(
        err?.message || 'Could not send reset email right now. Please try again.'
      );
    } finally {
      setInzanTeamForgotLoading(false);
    }
  };

  const handleInzanPinSelfReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setInzanTeamForgotError(null);
    const cleanPin = convertArabicDigits(inzanResetPin).replace(/\D/g, '');
    if (!inzanResetPhone.trim()) {
      setInzanTeamForgotError('Please enter your registered mobile phone number.');
      return;
    }
    if (cleanPin.length !== 6) {
      setInzanTeamForgotError('Please enter your 6-digit Recovery PIN.');
      return;
    }
    if (inzanResetNewPwd.length < 6) {
      setInzanTeamForgotError('Your new password must be at least 6 characters long.');
      return;
    }
    if (inzanResetNewPwd !== inzanResetConfirmPwd) {
      setInzanTeamForgotError('The two password fields do not match.');
      return;
    }
    setInzanTeamForgotLoading(true);
    try {
      const res = await selfResetStaffPasswordViaWorker({
        identifier: inzanTeamForgotIdent.trim(),
        fullPhone: inzanResetPhone.trim(),
        recoveryPin: cleanPin,
        newPassword: inzanResetNewPwd,
      });
      if (res.email) {
        setInzanResolvedStaff((prev) => (prev ? { ...prev, email: res.email } : { ok: true, email: res.email }));
      }
      setInzanTeamForgotStep('pin-success');
    } catch (err) {
      setInzanTeamForgotError(
        (err as Error)?.message ||
          'Could not reset password. Please check your registered phone number and 6-digit PIN.'
      );
    } finally {
      setInzanTeamForgotLoading(false);
    }
  };

  const handleAutoSignInAfterPinReset = async () => {
    const targetEmail = inzanResolvedStaff?.email?.trim() || inzanTeamForgotIdent.trim();
    if (!targetEmail || !inzanResetNewPwd) {
      setInzanTeamForgotOpen(false);
      return;
    }
    setInzanTeamForgotLoading(true);
    setInzanTeamForgotError(null);
    try {
      setTeamIdentifier(targetEmail);
      await loginWithEmail(targetEmail, inzanResetNewPwd);
      setInzanTeamForgotOpen(false);
    } catch {
      setTeamIdentifier(targetEmail);
      setTeamPassword(inzanResetNewPwd);
      setInzanTeamForgotOpen(false);
    } finally {
      setInzanTeamForgotLoading(false);
    }
  };

  const handleCoachLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!coachId || !coachPassword) { setError('Please enter your Coach ID and password.'); return; }
    setError('');
    setIsLoading(true);
    try {
      try { localStorage.setItem('mitrixo_saved_login_coach_id', coachId.trim()); } catch {}
      await loginWithCoachId(coachId, coachPassword);
    } catch (err) { handleError(err); }
    finally { setIsLoading(false); }
  };

  const handleMemberLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!memberId || !memberPassword) { setError('Please enter your Member ID or phone number and password.'); return; }
    setError('');
    setIsLoading(true);
    try {
      try { localStorage.setItem('mitrixo_saved_login_member_id', memberId.trim()); } catch {}
      const result = await loginWithMemberId(memberId, memberPassword);
      if (result?.requiresProfileSelection && result.profiles && result.profiles.length > 0) {
        setFamilyProfiles(result.profiles);
        setShowProfileSelector(true);
      }
    } catch (err) {
      handleError(err);
    } finally {
      setIsLoading(false);
    }
  };

  const handleSelectFamilyProfile = async (profile: any) => {
    setError('');
    setIsLoading(true);
    try {
      await loginWithMemberId(memberId, memberPassword, profile.memberId || profile.id);
      setShowProfileSelector(false);
      setFamilyProfiles(null);
    } catch (err) {
      handleError(err);
    } finally {
      setIsLoading(false);
    }
  };

  const handleSignUp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!signupName || !signupEmail) { setError('Please fill in all required fields.'); return; }
    setError('');
    setIsLoading(true);
    try {
      await submitSignUpRequest(signupName, signupEmail, signupRole, signupMessage);
      setView('signup-success');
    } catch (err) {
      setError((err as Error)?.message || 'Failed to submit request.');
    } finally {
      setIsLoading(false);
    }
  };

  // Self-service Email Password Reset (Branded Brevo email -> Firebase built-in fallback)
  const handleForgotPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanEmail = forgotEmail.trim();
    if (!cleanEmail) return;
    setIsLoading(true);
    setError('');
    try {
      const resp = await fetch('/api/auth/request-password-reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: cleanEmail }),
      });
      if (resp.ok) {
        setForgotSubmitted(true);
        return;
      }
      // Fall back cleanly to built-in Firebase password reset email on 4xx/5xx gateway error
      await sendPasswordReset(cleanEmail);
      setForgotSubmitted(true);
    } catch (err: any) {
      try {
        await sendPasswordReset(cleanEmail);
        setForgotSubmitted(true);
      } catch (fbErr: any) {
        if (fbErr?.code === 'auth/user-not-found' || err?.code === 'auth/user-not-found') {
          setForgotSubmitted(true);
        } else {
          setError(fbErr?.message || err?.message || 'Failed to send reset email. Please try again.');
        }
      }
    } finally {
      setIsLoading(false);
    }
  };

  // Member: Submit a password reset request for admin approval
  const handleMemberForgotPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!memberForgotId || !memberForgotPhone || !memberForgotEmail) return;
    setIsLoading(true);
    setError('');
    try {
      const resp = await fetch('/api/member/request-password-reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ 
          memberId: memberForgotId.trim(), 
          phone: memberForgotPhone.trim(),
          email: memberForgotEmail.trim()
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || 'Request failed.');
      }
      setMemberForgotSubmitted(true);
    } catch (err) {
      setError((err as Error)?.message || 'Failed to submit reset request. Please try again.');
    } finally {
      setIsLoading(false);
    }
  };

  React.useEffect(() => {
    if (!isAuthReady) return;
    const timer = setTimeout(() => {
      (window as any).__dismissMobileSplash?.();
    }, 150);
    return () => clearTimeout(timer);
  }, [isAuthReady]);

  if (!isAuthReady) {
    if (isInzan) {
      return (
        <div className="min-h-[100dvh] bg-background text-foreground flex flex-col items-center justify-center px-6 font-sans">
          <div className="flex flex-col items-center gap-6">
            <InzanLogo variant="primary" tone="auto" className="h-8 sm:h-10 w-auto max-w-[260px]" />
            <div className="h-[3px] w-32 bg-border rounded-full overflow-hidden relative">
              <div className="h-full w-1/2 bg-foreground rounded-full animate-[slide_1.5s_infinite_ease-in-out]" />
            </div>
            <p className="inzan-eyebrow text-muted-foreground">INZAN ATHLETICS · LOADING</p>
          </div>
          <style>{`
            @keyframes slide {
              0% { transform: translateX(-100%); }
              50% { transform: translateX(100%); }
              100% { transform: translateX(-100%); }
            }
          `}</style>
        </div>
      );
    }

    const rawName = (branding?.companyName || '').trim();
    const isStrike = !rawName || rawName.toLowerCase().includes('strike') || getTenantId().toLowerCase().includes('strike') || getTenantId() === 'default';
    const companyName = (!rawName || rawName.toLowerCase().includes('mitrixo')) ? (isStrike ? 'STRIKE' : 'CRM') : rawName;
    const logoUrl = (branding?.logoUrl && !branding.logoUrl.includes('mitrixogymcrmlogo.png') && !branding.logoUrl.includes('mitrixo'))
      ? branding.logoUrl
      : (isStrike ? '/strikelogo.png' : '/inzanlogo.png');

    return (
      <div className="min-h-[100dvh] bg-[#070709] flex flex-col items-center justify-center relative overflow-hidden font-sans">
        {/* Radial light source glow */}
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_center,var(--brand-accent-muted)_0%,transparent_60%)] pointer-events-none animate-[pulse_4s_infinite_ease-in-out]" />
        
        <div className="relative flex flex-col items-center z-10 scale-95 animate-[fadeIn_0.8s_ease-out_forwards]">
          <div className="relative flex items-center justify-center mb-6">
            {logoUrl ? (
              <div className="relative w-72 h-28 flex items-center justify-center">
                {/* Layer 1: Silhouette (faint outline) */}
                <img 
                  src={logoUrl} 
                  alt="Logo Silhouette" 
                  className="absolute inset-0 w-full h-full object-contain opacity-10 filter brightness-0 invert" 
                />

                {/* Layer 2: Animated mask container (glow & shine) */}
                <div 
                  className="absolute inset-0 w-full h-full filter drop-shadow-[0_0_15px_rgba(255,255,255,0.7)]"
                  style={{
                    maskImage: `url(${logoUrl})`,
                    WebkitMaskImage: `url(${logoUrl})`,
                    maskSize: 'contain',
                    WebkitMaskSize: 'contain',
                    maskRepeat: 'no-repeat',
                    WebkitMaskRepeat: 'no-repeat',
                    maskPosition: 'center',
                    WebkitMaskPosition: 'center',
                  }}
                >
                  {/* White reveal sweep */}
                  <div 
                    className="absolute inset-0 bg-white"
                    style={{
                      maskImage: 'linear-gradient(to right, white 40%, transparent 60%)',
                      WebkitMaskImage: 'linear-gradient(to right, white 40%, transparent 60%)',
                      maskSize: '200% 100%',
                      WebkitMaskSize: '200% 100%',
                      animation: 'revealLogo 3s cubic-bezier(0.4, 0, 0.2, 1) forwards'
                    }}
                  />

                  {/* Sweeping shine */}
                  <div 
                    className="absolute inset-0 bg-gradient-to-r from-transparent via-white/90 to-transparent"
                    style={{
                      backgroundSize: '200% 100%',
                      animation: 'sweepShine 2.5s cubic-bezier(0.4, 0, 0.2, 1) infinite'
                    }}
                  />
                </div>

                {/* Layer 3: Full color logo resolving on top */}
                <img 
                  src={logoUrl} 
                  alt={companyName} 
                  className="absolute inset-0 w-full h-full object-contain opacity-0" 
                  style={{
                    animation: 'resolveColor 3s cubic-bezier(0.4, 0, 0.2, 1) 0.5s forwards'
                  }}
                />
              </div>
            ) : (
              <div className="relative text-center flex flex-col items-center mb-6">
                {/* Layer 1: Silhouette / background text */}
                <h1 className="text-5xl font-black tracking-[0.25em] text-white/10 uppercase font-sans">
                  {companyName}
                </h1>

                {/* Layer 2: White reveal sweep text */}
                <h1 
                  className="absolute inset-0 text-5xl font-black tracking-[0.25em] text-white uppercase font-sans select-none pointer-events-none filter drop-shadow-[0_0_15px_rgba(255,255,255,0.8)]"
                  style={{
                    maskImage: 'linear-gradient(to right, white 40%, transparent 60%)',
                    WebkitMaskImage: 'linear-gradient(to right, white 40%, transparent 60%)',
                    maskSize: '200% 100%',
                    WebkitMaskSize: '200% 100%',
                    animation: 'revealLogo 3s cubic-bezier(0.4, 0, 0.2, 1) forwards'
                  }}
                >
                  {companyName}
                </h1>

                {/* Layer 3: Sweeping shine on text */}
                <h1 
                  className="absolute inset-0 text-5xl font-black tracking-[0.25em] text-transparent uppercase font-sans select-none pointer-events-none"
                  style={{
                    backgroundImage: 'linear-gradient(to right, transparent 30%, white 50%, transparent 70%)',
                    backgroundSize: '200% 100%',
                    WebkitBackgroundClip: 'text',
                    backgroundClip: 'text',
                    animation: 'sweepShine 2.5s cubic-bezier(0.4, 0, 0.2, 1) infinite'
                  }}
                >
                  {companyName}
                </h1>
                

              </div>
            )}
          </div>
          
          {/* Glowing loader bar */}
          <div className="h-1 w-28 bg-zinc-900 mt-10 rounded-full overflow-hidden border border-white/5 relative">
            <div className="h-full bg-gradient-to-r from-rose-500 to-rose-600 rounded-full animate-[slide_1.5s_infinite_ease-in-out] shadow-[0_0_10px_var(--brand-accent)]" />
          </div>
          <p className="text-[10px] tracking-[0.3em] text-zinc-500 uppercase mt-4 font-semibold animate-pulse">Initializing CRM Portal...</p>
        </div>

        <style>{`
          @keyframes slide {
            0% { transform: translateX(-100%); }
            50% { transform: translateX(100%); }
            100% { transform: translateX(-100%); }
          }
          @keyframes fadeIn {
            0% { opacity: 0; transform: scale(0.95); filter: blur(5px); }
            100% { opacity: 1; transform: scale(1); filter: blur(0); }
          }
          @keyframes revealLogo {
            0% {
              mask-position: 100% 0;
              -webkit-mask-position: 100% 0;
            }
            60% {
              mask-position: 0% 0;
              -webkit-mask-position: 0% 0;
            }
            100% {
              mask-position: 0% 0;
              -webkit-mask-position: 0% 0;
            }
          }
          @keyframes sweepShine {
            0% {
              background-position: 200% 0;
            }
            70% {
              background-position: -200% 0;
            }
            100% {
              background-position: -200% 0;
            }
          }
          @keyframes resolveColor {
            0% {
              opacity: 0;
              filter: drop-shadow(0 0 0px rgba(255,255,255,0));
            }
            40% {
              opacity: 0;
              filter: drop-shadow(0 0 0px rgba(255,255,255,0));
            }
            80% {
              opacity: 1;
              filter: drop-shadow(0 0 15px rgba(255,255,255,0.4));
            }
            100% {
              opacity: 1;
              filter: drop-shadow(0 0 10px rgba(255,255,255,0.2));
            }
          }
        `}</style>
      </div>
    );
  }

  if (isSuperAdmin) {
    return (
      <div className="min-h-[100dvh] bg-black text-white flex flex-col items-center justify-center px-4 sm:px-6 pt-[max(1.75rem,calc(var(--safe-top)+1rem))] pb-[max(2rem,calc(var(--safe-bottom)+1.5rem))] md:py-12 font-sans relative overflow-x-hidden overflow-y-auto">
        <div className="w-full max-w-[440px] animate-in fade-in slide-in-from-bottom-4 duration-500">
          <div className="mb-5 sm:mb-6 text-center flex flex-col items-center">
            <h1 className="text-3xl sm:text-4xl font-extralight tracking-[0.22em] uppercase text-rose-500 font-logo">PLATFORM</h1>
            <p className="text-xs font-medium text-zinc-500 uppercase tracking-[0.4em] font-logo mt-2">Super Admin Portal</p>
          </div>

          <div className="space-y-1.5 text-center mb-6 sm:mb-7">
            <h2 className="text-2xl sm:text-[28px] font-bold tracking-tight text-white">Sign In</h2>
            <p className="text-xs sm:text-sm text-zinc-400">Enter your platform credentials to access the central registry.</p>
          </div>

          <Card className="border-0 ring-1 ring-zinc-800 bg-zinc-950/90 shadow-2xl rounded-2xl py-0">
            <CardContent className="p-5 sm:p-7">
              {authError && (
                <Alert variant="destructive" className="mb-5 rounded-xl border-destructive/35 bg-destructive/10 px-3.5 py-3 text-destructive flex items-start gap-2.5">
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                  <AlertDescription className="break-words font-mono text-xs sm:text-sm leading-relaxed text-destructive">
                    {authError}
                  </AlertDescription>
                </Alert>
              )}
              {error && (
                <Alert variant="destructive" className="mb-5 rounded-xl border-destructive/35 bg-destructive/10 px-3.5 py-3 text-destructive flex items-start gap-2.5">
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                  <AlertDescription className="text-xs sm:text-sm leading-relaxed text-destructive">{error}</AlertDescription>
                </Alert>
              )}

              <form onSubmit={handleEmailLogin} className="space-y-4">
                <div className="space-y-1.5">
                  <Label htmlFor="admin-email" className="text-xs sm:text-[13px] font-medium text-zinc-300">Email Address</Label>
                  <Input
                    id="admin-email"
                    type="email"
                    placeholder="you@mitrixo.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="h-11 sm:h-12 rounded-xl px-3.5 text-base sm:text-sm bg-zinc-900 border-zinc-800 text-white placeholder:text-zinc-500 focus-visible:ring-rose-500"
                    required
                  />
                </div>
                <div className="space-y-1.5">
                  <div className="flex justify-between items-center">
                    <Label htmlFor="admin-password" className="text-xs sm:text-[13px] font-medium text-zinc-300">Password</Label>
                  </div>
                  <div className="relative">
                    <Input
                      id="admin-password"
                      type={showPassword ? 'text' : 'password'}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className="h-11 sm:h-12 rounded-xl px-3.5 pr-12 text-base sm:text-sm bg-zinc-900 border-zinc-800 text-white focus-visible:ring-rose-500"
                      required
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-0 inset-y-0 w-11 flex items-center justify-center rounded-r-xl text-zinc-500 hover:text-zinc-300 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500"
                    >
                      {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>
                <Button type="submit" disabled={isLoading} className="w-full h-11 sm:h-12 mt-1 bg-rose-600 hover:bg-rose-500 text-white font-semibold rounded-xl shadow-sm transition-all">
                  {isLoading ? 'Signing In...' : 'Access Portal'}
                </Button>
              </form>
            </CardContent>
          </Card>
        </div>
      </div>
    );
  }

  const Logo = () => (
    <div className="mb-5 sm:mb-6 text-center flex flex-col items-center">
      {isInzan ? (
        <InzanLogo variant="primary" className="h-7 sm:h-9 w-auto max-w-[260px]" />
      ) : branding.logoUrl ? (
        <img src={branding.logoUrl} alt={branding.companyName} className="h-11 sm:h-14 max-w-[230px] sm:max-w-[270px] w-auto object-contain dark:brightness-0 dark:invert" referrerPolicy="no-referrer" />
      ) : (
        <h1 className="text-3xl sm:text-4xl font-extralight tracking-[0.22em] uppercase text-primary font-logo">{branding.companyName}</h1>
      )}
    </div>
  );

  if (view === 'guest-portal' && isInzan) {
    return (
      <React.Suspense fallback={<div className="min-h-[100dvh] bg-[#1A1A1A]" />}>
        <InzanGuestPortal
          initialSource={guestSourceParam}
          onBackToLogin={() => setView('login')}
        />
      </React.Suspense>
    );
  }

  // ── Sign-up success view ──
  if (view === 'signup-success') {
    return (
      <div className="min-h-[100dvh] bg-background flex flex-col items-center justify-center px-4 sm:px-6 pt-[max(1.75rem,calc(var(--safe-top)+1rem))] pb-[max(2rem,calc(var(--safe-bottom)+1.5rem))] md:py-12 overflow-x-hidden overflow-y-auto">
        <div className="w-full max-w-[440px]">
          <Logo />
          <Card className="w-full bg-card/95 border-0 ring-1 ring-border/80 shadow-2xl shadow-black/10 dark:shadow-black/50 rounded-2xl text-center py-0">
            <CardContent className="p-6 sm:p-8 flex flex-col items-center gap-4">
              <CheckCircle2 className="h-16 w-16 text-green-500" />
              <h2 className="text-xl font-bold">Request Submitted!</h2>
              <p className="text-muted-foreground text-sm leading-relaxed">Your sign-up request has been sent to the administrators. You'll be notified once your account is approved.</p>
              <Button data-auth-cta="true" className="w-full h-11 rounded-xl font-semibold mt-1" onClick={() => setView('login')}>Back to Login</Button>
            </CardContent>
          </Card>

          {onSwitchToMemberStore && (
            <Button
              variant="outline"
              onClick={onSwitchToMemberStore}
              className="mt-4 w-full bg-background/50 border-border/80 hover:bg-muted text-xs font-bold h-11 rounded-xl"
            >
              ← Go to Member Storefront
            </Button>
          )}
        </div>
      </div>
    );
  }

  // ── Sign-up request view ──
  if (view === 'signup') {
    return <SignupWizard onBack={() => { setView('login'); setError(''); }} />;
  }

  // ── Main login view ──
  return (
    <div className="min-h-[100dvh] bg-background flex flex-col items-center justify-center px-4 sm:px-6 pt-[max(1.75rem,calc(var(--safe-top)+1rem))] pb-[max(2rem,calc(var(--safe-bottom)+1.5rem))] md:py-12 font-sans relative overflow-x-hidden overflow-y-auto">
      <div className="pointer-events-none fixed inset-0 bg-[radial-gradient(ellipse_at_top,rgba(255,255,255,0.045),transparent_55%)] dark:bg-[radial-gradient(ellipse_at_top,rgba(255,255,255,0.045),transparent_55%)]" />

      <div className="relative z-10 w-full max-w-[440px] animate-in fade-in slide-in-from-bottom-4 duration-500">
        {/* Logo */}
        <Logo />

        <div className="space-y-1.5 text-center mb-6 sm:mb-7">
          <h1 className={`text-2xl sm:text-[28px] font-bold tracking-tight text-foreground ${isInzan ? 'inzan-display text-xl sm:text-2xl font-normal' : ''}`}>
            {isInzan ? 'PORTAL ACCESS' : 'Welcome Back'}
          </h1>
          <p className="text-xs sm:text-sm text-muted-foreground">
            {isInzan
              ? 'What we do is fitness, but we are not defining it. Select your entry category.'
              : 'Select your portal role to sign in to your workspace.'}
          </p>
        </div>

        <Card className="bg-card/95 border-0 ring-1 ring-border/80 shadow-2xl shadow-black/10 dark:shadow-black/50 rounded-2xl py-0">
          <CardContent className="p-5 sm:p-7">
            {authError && (
              <Alert variant="destructive" className="mb-5 rounded-xl border-destructive/35 bg-destructive/10 px-3.5 py-3 text-destructive flex items-start gap-2.5">
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                <AlertDescription className="break-words font-mono text-xs sm:text-sm leading-relaxed text-destructive">
                  {authError}
                </AlertDescription>
              </Alert>
            )}
            {error && (
              <Alert variant="destructive" className="mb-5 rounded-xl border-destructive/35 bg-destructive/10 px-3.5 py-3 text-destructive flex items-start gap-2.5">
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                <AlertDescription className="text-xs sm:text-sm leading-relaxed text-destructive">{error}</AlertDescription>
              </Alert>
            )}

            {isInzan ? (
              <Tabs defaultValue="client" onValueChange={() => { setError(''); setAuthError(null); }}>
                <TabsList className={`${AUTH_TABS_LIST_BASE} grid-cols-3 mb-6`}>
                  <TabsTrigger value="guest" className={AUTH_TAB_TRIGGER_CLASS}>
                    <Globe className="h-3.5 w-3.5 shrink-0" /> Guest
                  </TabsTrigger>
                  <TabsTrigger value="client" className={AUTH_TAB_TRIGGER_CLASS}>
                    <Users className="h-3.5 w-3.5 shrink-0" /> Client
                  </TabsTrigger>
                  <TabsTrigger value="team" className={AUTH_TAB_TRIGGER_CLASS}>
                    <ShieldCheck className="h-3.5 w-3.5 shrink-0" /> Team
                  </TabsTrigger>
                </TabsList>

                {/* ── INZAN Guest Tab ── */}
                <TabsContent value="guest" className="m-0 space-y-4">
                  <div className="rounded-xl border border-border bg-muted/20 p-4 space-y-2">
                    <p className="inzan-eyebrow text-muted-foreground">[ WALK-IN · DROP-IN · TRIAL ]</p>
                    <p className="text-sm font-semibold text-foreground">First time at INZAN Athletics or exploring?</p>
                    <p className="text-xs text-muted-foreground leading-relaxed">
                      Register in 15 seconds to view the club timetable, explore our 12 zones, calculate daily macros, or generate an in-app home &amp; travel workout.
                    </p>
                  </div>
                  <Button
                    type="button"
                    data-auth-cta="true"
                    className="w-full h-11 sm:h-12 rounded-xl text-sm font-semibold"
                    onClick={() => setView('guest-portal')}
                  >
                    Enter Guest Portal →
                  </Button>
                </TabsContent>

                {/* ── INZAN Client Tab (Active Members & Non-Member Paying Clients) ── */}
                <TabsContent value="client" className="m-0">
                  <form onSubmit={handleMemberLogin} className="space-y-4">
                    <div className="space-y-1.5">
                      <Label htmlFor="member-id" className="text-xs sm:text-[13px] font-medium text-foreground/90">Client ID or Phone Number</Label>
                      <Input
                        id="member-id"
                        placeholder="e.g. P20 or 01000680580"
                        value={memberId}
                        onChange={e => setMemberId(e.target.value)}
                        className={AUTH_INPUT_CLASS}
                        autoComplete="username"
                        required
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="member-password" className="text-xs sm:text-[13px] font-medium text-foreground/90">Password</Label>
                      <div className="relative">
                        <Input
                          id="member-password"
                          type={showMemberPassword ? 'text' : 'password'}
                          placeholder="••••••••"
                          value={memberPassword}
                          onChange={e => setMemberPassword(e.target.value)}
                          className={`${AUTH_INPUT_CLASS} pr-12`}
                          autoComplete="current-password"
                          required
                        />
                        <button
                          type="button"
                          onClick={() => setShowMemberPassword(p => !p)}
                          aria-label={showMemberPassword ? 'Hide password' : 'Show password'}
                          className={AUTH_PASSWORD_TOGGLE_CLASS}
                        >
                          {showMemberPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                        </button>
                      </div>
                    </div>
                    <Button type="submit" data-auth-cta="true" className="w-full h-11 sm:h-12 rounded-xl text-sm font-semibold mt-1" disabled={isLoading}>
                      {isLoading ? 'Signing in...' : 'Sign In as Client'}
                    </Button>
                  </form>
                  <div className="mt-5 pt-3 border-t border-border/50 flex items-center justify-between gap-2 text-xs sm:text-[13px]">
                    <button
                      type="button"
                      className="text-muted-foreground hover:text-foreground underline-offset-4 hover:underline"
                      onClick={() => {
                        setForgotOpen(true);
                        setPhoneResetStep('phone');
                        setPhoneSmsError(null);
                        setError('');
                      }}
                    >
                      Forgot password?
                    </button>
                    <button type="button" className="text-foreground hover:opacity-80 font-semibold underline-offset-4 hover:underline" onClick={() => { setView('signup'); setError(''); }}>
                      Sign Up
                    </button>
                  </div>
                </TabsContent>

                {/* ── INZAN Unified Team Tab (Coaches + Instructors + Staff + Managers + Executive) ── */}
                <TabsContent value="team" className="m-0">
                  <form onSubmit={handleTeamLogin} className="space-y-4">
                    <div className="space-y-1.5">
                      <Label htmlFor="team-identifier" className="text-xs sm:text-sm font-semibold text-foreground/95">
                        Email, Staff/Coach ID, or Phone Number
                      </Label>
                      <Input
                        id="team-identifier"
                        placeholder="e.g. STAFF-001, COACH-009, 01151714366, or email"
                        value={teamIdentifier}
                        onChange={e => setTeamIdentifier(e.target.value)}
                        className={`${AUTH_INPUT_CLASS} h-12 text-base sm:text-sm`}
                        autoComplete="username"
                        required
                      />
                      <p className="text-[11px] sm:text-xs text-muted-foreground leading-relaxed">
                        Sign in with your <strong>STAFF / COACH ID</strong>, either <strong>Phone Number</strong>, or your <strong>Email</strong>.
                      </p>
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="team-password" className="text-xs sm:text-sm font-semibold text-foreground/95">
                        Password
                      </Label>
                      <div className="relative">
                        <Input
                          id="team-password"
                          type={showTeamPassword ? 'text' : 'password'}
                          placeholder="••••••••"
                          value={teamPassword}
                          onChange={e => setTeamPassword(e.target.value)}
                          className={`${AUTH_INPUT_CLASS} h-12 pr-12 text-base sm:text-sm`}
                          autoComplete="current-password"
                          required
                        />
                        <button
                          type="button"
                          onClick={() => setShowTeamPassword(p => !p)}
                          aria-label={showTeamPassword ? 'Hide password' : 'Show password'}
                          className={AUTH_PASSWORD_TOGGLE_CLASS}
                        >
                          {showTeamPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                        </button>
                      </div>
                    </div>
                    <Button type="submit" data-auth-cta="true" className="w-full h-12 rounded-xl text-sm sm:text-base font-bold mt-1" disabled={isLoading}>
                      {isLoading ? 'Signing in...' : 'Sign In as Team Member'}
                    </Button>
                  </form>
                  <div className="mt-5 pt-3 border-t border-border/50 flex items-center justify-center">
                    <button
                      type="button"
                      className="min-h-[40px] px-3 text-xs sm:text-sm font-semibold text-muted-foreground hover:text-foreground underline-offset-4 hover:underline cursor-pointer"
                      onClick={openInzanTeamForgotDialog}
                    >
                      Forgot password? Click here to reset
                    </button>
                  </div>
                </TabsContent>
              </Tabs>
            ) : (
            <Tabs defaultValue="member" onValueChange={() => { setError(''); setAuthError(null); }}>
              <TabsList className={`${AUTH_TABS_LIST_BASE} ${isStrike ? 'grid-cols-2' : 'grid-cols-3'} mb-6`}>
                <TabsTrigger value="member" className={AUTH_TAB_TRIGGER_CLASS}>
                  <Users className="h-3.5 w-3.5 shrink-0" /> Member
                </TabsTrigger>
                {!isStrike && (
                  <TabsTrigger value="coach" className={AUTH_TAB_TRIGGER_CLASS}>
                    <Dumbbell className="h-3.5 w-3.5 shrink-0" /> Coach / FM
                  </TabsTrigger>
                )}
                <TabsTrigger value="staff" className={AUTH_TAB_TRIGGER_CLASS}>
                  <ShieldCheck className="h-3.5 w-3.5 shrink-0" /> Staff
                </TabsTrigger>
              </TabsList>

              {/* ── Member Tab ── */}
              <TabsContent value="member" className="m-0">
                <form onSubmit={handleMemberLogin} className="space-y-4">
                  <div className="space-y-1.5">
                    <Label htmlFor="member-id" className="text-xs sm:text-[13px] font-medium text-foreground/90">Member ID or Phone Number</Label>
                    <Input
                      id="member-id"
                      placeholder={isStrike ? 'e.g. 01000680580 or MEM-001' : 'e.g. P20 or 01000680580'}
                      value={memberId}
                      onChange={e => setMemberId(e.target.value)}
                      className={AUTH_INPUT_CLASS}
                      autoComplete="username"
                      required
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="member-password" className="text-xs sm:text-[13px] font-medium text-foreground/90">Password</Label>
                    <div className="relative">
                      <Input
                        id="member-password"
                        type={showMemberPassword ? 'text' : 'password'}
                        placeholder="••••••••"
                        value={memberPassword}
                        onChange={e => setMemberPassword(e.target.value)}
                        className={`${AUTH_INPUT_CLASS} pr-12`}
                        autoComplete="current-password"
                        required
                      />
                      <button
                        type="button"
                        onClick={() => setShowMemberPassword(p => !p)}
                        aria-label={showMemberPassword ? 'Hide password' : 'Show password'}
                        className={AUTH_PASSWORD_TOGGLE_CLASS}
                      >
                        {showMemberPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </button>
                    </div>
                  </div>
                  <Button
                    type="submit"
                    data-auth-cta={!isStrike ? 'true' : undefined}
                    className={
                      isStrike
                        ? 'w-full h-11 sm:h-12 rounded-xl text-sm font-semibold mt-1 bg-gradient-to-r from-primary to-rose-600 hover:from-primary/95 hover:to-rose-600/95 text-white shadow-sm transition-all'
                        : 'w-full h-11 sm:h-12 rounded-xl text-sm font-semibold mt-1 bg-primary text-primary-foreground hover:bg-primary/90 shadow-sm transition-all'
                    }
                    disabled={isLoading}
                  >
                    {isLoading ? 'Signing in...' : 'Sign In as Member'}
                  </Button>
                </form>
                <div className="mt-5 pt-3 border-t border-border/50 flex items-center justify-between gap-2 text-xs sm:text-[13px]">
                  <button
                    type="button"
                    className="text-muted-foreground hover:text-foreground underline-offset-4 hover:underline"
                    onClick={() => {
                      setForgotOpen(true);
                      setPhoneResetStep('phone');
                      setPhoneSmsError(null);
                      setError('');
                    }}
                  >
                    Forgot password?
                  </button>
                  <button type="button" className="text-foreground hover:opacity-80 font-semibold underline-offset-4 hover:underline" onClick={() => { setView('signup'); setError(''); }}>
                    Sign Up
                  </button>
                </div>
              </TabsContent>

              {/* ── Coach Tab ── */}
              {!isStrike && (
                <TabsContent value="coach" className="m-0">
                  <form onSubmit={handleCoachLogin} className="space-y-4">
                    <div className="space-y-1.5">
                      <Label htmlFor="coach-id" className="text-xs sm:text-[13px] font-medium text-foreground/90">Phone Number, Coach ID, or Email</Label>
                      <Input
                        id="coach-id"
                        placeholder="e.g. 01151714366, COACH-011, or coach@inzanathletics.com"
                        value={coachId}
                        onChange={e => setCoachId(e.target.value)}
                        className={AUTH_INPUT_CLASS}
                        autoComplete="username"
                        required
                      />
                      <p className="text-[11px] text-muted-foreground">Works with your mobile number, Coach ID, name, or work email.</p>
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="coach-password" className="text-xs sm:text-[13px] font-medium text-foreground/90">Password</Label>
                      <div className="relative">
                        <Input
                          id="coach-password"
                          type={showCoachPassword ? 'text' : 'password'}
                          placeholder="••••••••"
                          value={coachPassword}
                          onChange={e => setCoachPassword(e.target.value)}
                          className={`${AUTH_INPUT_CLASS} pr-12`}
                          autoComplete="current-password"
                          required
                        />
                        <button
                          type="button"
                          onClick={() => setShowCoachPassword(p => !p)}
                          aria-label={showCoachPassword ? 'Hide password' : 'Show password'}
                          className={AUTH_PASSWORD_TOGGLE_CLASS}
                        >
                          {showCoachPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                        </button>
                      </div>
                    </div>
                    <Button type="submit" data-auth-cta="true" className="w-full h-11 sm:h-12 rounded-xl text-sm font-semibold mt-1 shadow-sm transition-all" disabled={isLoading}>
                      {isLoading ? 'Signing in...' : 'Sign In as Coach / Fitness Manager'}
                    </Button>
                  </form>
                  <div className="mt-5 pt-3 border-t border-border/50 flex items-center justify-center text-xs sm:text-[13px]">
                    <button type="button" className="text-muted-foreground hover:text-foreground underline-offset-4 hover:underline" onClick={() => { setForgotOpen(true); setForgotSubmitted(false); setForgotEmail(''); setForgotName(''); }}>
                      Forgot password?
                    </button>
                  </div>
                </TabsContent>
              )}

              {/* ── Staff Tab ── */}
              <TabsContent value="staff" className="m-0">
                <form onSubmit={handleEmailLogin} className="space-y-4">
                  <div className="space-y-1.5">
                    <Label htmlFor="staff-email" className="text-xs sm:text-[13px] font-medium text-foreground/90">Email</Label>
                    <Input id="staff-email" type="email" placeholder="you@example.com" value={email} onChange={e => setEmail(e.target.value)} className={AUTH_INPUT_CLASS} autoComplete="username" required />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="staff-password" className="text-xs sm:text-[13px] font-medium text-foreground/90">Password</Label>
                    <div className="relative">
                      <Input
                        id="staff-password"
                        type={showPassword ? 'text' : 'password'}
                        placeholder="••••••••"
                        value={password}
                        onChange={e => setPassword(e.target.value)}
                        className={`${AUTH_INPUT_CLASS} pr-12`}
                        autoComplete="current-password"
                        required
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword(p => !p)}
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                        className={AUTH_PASSWORD_TOGGLE_CLASS}
                      >
                        {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </button>
                    </div>
                  </div>
                  <Button type="submit" data-auth-cta={!isStrike ? 'true' : undefined} className="w-full h-11 sm:h-12 rounded-xl text-sm font-semibold mt-1 shadow-sm transition-all" disabled={isLoading}>
                    {isLoading ? 'Signing in...' : 'Sign In'}
                  </Button>
                </form>

                <div className="mt-5 pt-3 border-t border-border/50 flex items-center justify-center text-xs sm:text-[13px]">
                  <button type="button" className="text-muted-foreground hover:text-foreground underline-offset-4 hover:underline" onClick={() => { setForgotOpen(true); setForgotSubmitted(false); setForgotEmail(''); setForgotName(''); }}>
                    Forgot password?
                  </button>
                </div>
              </TabsContent>
            </Tabs>
            )}
          </CardContent>
        </Card>

        {onSwitchToMemberStore && (
          <Button
            variant="outline"
            onClick={onSwitchToMemberStore}
            className="mt-4 w-full bg-background/50 border-border/80 hover:bg-muted text-xs font-bold h-11 rounded-xl"
          >
            ← Go to Member Storefront
          </Button>
        )}

        <div className="mt-6 text-center text-xs text-muted-foreground/70">
          Made & managed by mitrixo.com systems
        </div>
      </div>

      {/* ── INZAN Team Self-Service Forgot Password Dialog ($0 Free Email Reset + 6-Digit PIN Backup) ── */}
      {isInzan && (
        <Dialog
          open={inzanTeamForgotOpen}
          onOpenChange={(open) => {
            setInzanTeamForgotOpen(open);
            if (!open) {
              setInzanTeamForgotError(null);
            }
          }}
        >
          <DialogContent className="sm:max-w-[480px] max-h-[92dvh] overflow-y-auto rounded-2xl">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2 text-xl font-bold">
                <KeyRound className="h-5 w-5 text-primary shrink-0" />
                <span>Team Password Reset</span>
              </DialogTitle>
              <DialogDescription className="text-sm leading-relaxed">
                {inzanTeamForgotStep === 'lookup'
                  ? 'Step 1 of 2: Enter your Phone Number, Staff/Coach ID, or Email to find your account.'
                  : inzanTeamForgotStep === 'email-ready'
                  ? 'Step 2 of 2: Send a free password reset link directly to your personal email inbox.'
                  : inzanTeamForgotStep === 'pin-reset'
                  ? 'Step 2 of 2: Verify your registered phone number and 6-Digit Recovery PIN to choose a new password.'
                  : 'Follow the instructions below to access your account.'}
              </DialogDescription>
            </DialogHeader>

            {inzanTeamForgotError && (
              <Alert
                variant="destructive"
                className="rounded-xl border-destructive/35 bg-destructive/10 px-3.5 py-3 text-destructive flex items-start gap-2.5"
              >
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                <AlertDescription className="text-xs sm:text-sm leading-relaxed text-destructive">
                  {inzanTeamForgotError}
                </AlertDescription>
              </Alert>
            )}

            {inzanTeamForgotStep === 'lookup' && (
              <form onSubmit={handleInzanTeamLookup} className="space-y-4 pt-1">
                <div className="space-y-2">
                  <Label htmlFor="inzan-team-forgot-ident" className="text-sm font-semibold">
                    Your Phone Number, Staff/Coach ID, or Email
                  </Label>
                  <Input
                    id="inzan-team-forgot-ident"
                    placeholder="e.g. 01151714366, STAFF-001, COACH-009, or email"
                    value={inzanTeamForgotIdent}
                    onChange={(e) => setInzanTeamForgotIdent(e.target.value)}
                    className="h-12 rounded-xl px-3.5 text-base"
                    autoFocus
                    required
                  />
                  <p className="text-xs text-muted-foreground leading-relaxed">
                    Works with either of your registered mobile numbers, <code>STAFF-001</code>,{' '}
                    <code>COACH-009</code>, your Gmail, or your old <code>@inzan.com</code> login.
                  </p>
                </div>

                <DialogFooter className="flex flex-col sm:flex-row gap-2 pt-2">
                  <Button
                    type="button"
                    variant="outline"
                    className="h-12 rounded-xl font-semibold"
                    onClick={() => setInzanTeamForgotOpen(false)}
                  >
                    Cancel
                  </Button>
                  <Button
                    type="submit"
                    data-auth-cta="true"
                    className="h-12 rounded-xl text-sm sm:text-base font-bold"
                    disabled={inzanTeamForgotLoading || !inzanTeamForgotIdent.trim()}
                  >
                    {inzanTeamForgotLoading ? 'Finding Account...' : 'Find My Account →'}
                  </Button>
                </DialogFooter>
              </form>
            )}

            {inzanTeamForgotStep === 'email-ready' && inzanResolvedStaff && (
              <div className="space-y-4 pt-1">
                <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 p-4 space-y-1.5">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="text-sm font-bold text-emerald-800 dark:text-emerald-200 flex items-center gap-1.5">
                      <CheckCircle2 className="h-4 w-4 shrink-0" />
                      <span>Account Found</span>
                    </span>
                    {inzanResolvedStaff.loginCode && (
                      <span className="text-xs font-mono font-bold px-2 py-0.5 rounded-md bg-background/80 border">
                        {inzanResolvedStaff.loginCode}
                      </span>
                    )}
                  </div>
                  <p className="text-xs sm:text-sm text-foreground/90 leading-relaxed">
                    We will send a free password reset link to your attached email:{' '}
                    <strong className="font-mono">
                      {inzanResolvedStaff.maskedEmail || inzanResolvedStaff.email}
                    </strong>
                  </p>
                </div>

                <Button
                  type="button"
                  data-auth-cta="true"
                  onClick={handleInzanSendRealEmailReset}
                  disabled={inzanTeamForgotLoading}
                  className="w-full h-12 rounded-xl text-sm sm:text-base font-bold gap-2"
                >
                  <Mail className="h-4 w-4 shrink-0" />
                  <span>
                    {inzanTeamForgotLoading
                      ? 'Sending Free Reset Link...'
                      : `Send Free Reset Link to ${
                          inzanResolvedStaff.maskedEmail || 'My Email'
                        }`}
                  </span>
                </Button>

                {inzanResolvedStaff.hasRecoveryPin && (
                  <button
                    type="button"
                    onClick={() => {
                      setInzanTeamForgotError(null);
                      setInzanTeamForgotStep('pin-reset');
                    }}
                    className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-border/80 bg-muted/40 hover:bg-muted/70 text-xs sm:text-sm font-semibold text-foreground transition-colors cursor-pointer"
                  >
                    Can&apos;t open your email right now? Click here to reset with your 6-Digit PIN
                  </button>
                )}

                <div className="flex justify-start">
                  <button
                    type="button"
                    onClick={() => {
                      setInzanTeamForgotError(null);
                      setInzanTeamForgotStep('lookup');
                    }}
                    className="text-xs sm:text-sm font-medium text-muted-foreground hover:text-foreground inline-flex items-center gap-1 cursor-pointer"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" />
                    <span>Use a different ID or Phone Number</span>
                  </button>
                </div>
              </div>
            )}

            {inzanTeamForgotStep === 'email-sent' && inzanResolvedStaff && (
              <div className="flex flex-col items-center gap-4 py-5 text-center">
                <CheckCircle2 className="h-14 w-14 text-emerald-500" />
                <div className="space-y-1.5">
                  <p className="font-bold text-lg">Password Reset Link Sent!</p>
                  <p className="text-sm text-muted-foreground leading-relaxed">
                    Open your email inbox at{' '}
                    <strong className="font-mono text-foreground">
                      {inzanResolvedStaff.maskedEmail || inzanResolvedStaff.email}
                    </strong>{' '}
                    (check Spam/Promotions if needed), tap the reset link to set your new password,
                    then return here to sign in.
                  </p>
                </div>
                <Button
                  type="button"
                  data-auth-cta="true"
                  className="w-full h-12 rounded-xl text-base font-bold mt-1"
                  onClick={() => setInzanTeamForgotOpen(false)}
                >
                  Done — Back to Sign In
                </Button>
              </div>
            )}

            {inzanTeamForgotStep === 'pin-reset' && inzanResolvedStaff && (
              <form onSubmit={handleInzanPinSelfReset} className="space-y-4 pt-1">
                <div className="rounded-xl border border-border/80 bg-muted/35 p-3.5 text-xs sm:text-sm flex items-center justify-between gap-2 flex-wrap">
                  <span className="font-semibold">
                    Account Verified
                    {inzanResolvedStaff.maskedPhoneLast2
                      ? ` • Phone ending in ••${inzanResolvedStaff.maskedPhoneLast2}`
                      : ''}
                  </span>
                  {inzanResolvedStaff.loginCode && (
                    <span className="font-mono font-bold px-2 py-0.5 rounded bg-background border text-xs">
                      {inzanResolvedStaff.loginCode}
                    </span>
                  )}
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="inzan-reset-phone" className="text-sm font-semibold">
                    1. Your Registered Mobile Phone Number
                  </Label>
                  <Input
                    id="inzan-reset-phone"
                    type="tel"
                    placeholder={
                      inzanResolvedStaff.maskedPhoneLast2
                        ? `01••••••••${inzanResolvedStaff.maskedPhoneLast2}`
                        : '01XXXXXXXXX'
                    }
                    value={inzanResetPhone}
                    onChange={(e) => setInzanResetPhone(e.target.value)}
                    className="h-12 rounded-xl px-3.5 text-base font-mono"
                    autoComplete="tel"
                    required
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="inzan-reset-pin" className="text-sm font-semibold">
                    2. Your 6-Digit Recovery PIN
                  </Label>
                  <Input
                    id="inzan-reset-pin"
                    type={inzanResetShowPwd ? 'text' : 'password'}
                    inputMode="numeric"
                    pattern="[0-9]*"
                    maxLength={6}
                    placeholder="••••••"
                    value={inzanResetPin}
                    onChange={(e) =>
                      setInzanResetPin(
                        convertArabicDigits(e.target.value).replace(/\D/g, '').slice(0, 6)
                      )
                    }
                    className="h-12 rounded-xl px-3.5 text-center font-mono text-xl tracking-[0.35em] font-bold"
                    required
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="inzan-reset-new-pwd" className="text-sm font-semibold">
                    3. Choose Your New Password
                  </Label>
                  <div className="relative">
                    <Input
                      id="inzan-reset-new-pwd"
                      type={inzanResetShowPwd ? 'text' : 'password'}
                      placeholder="At least 6 characters"
                      value={inzanResetNewPwd}
                      onChange={(e) => setInzanResetNewPwd(e.target.value)}
                      className="h-12 rounded-xl px-3.5 pr-12 text-base"
                      autoComplete="new-password"
                      required
                    />
                    <button
                      type="button"
                      onClick={() => setInzanResetShowPwd((v) => !v)}
                      aria-label={inzanResetShowPwd ? 'Hide password' : 'Show password'}
                      className={AUTH_PASSWORD_TOGGLE_CLASS}
                    >
                      {inzanResetShowPwd ? (
                        <EyeOff className="h-4 w-4" />
                      ) : (
                        <Eye className="h-4 w-4" />
                      )}
                    </button>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="inzan-reset-confirm-pwd" className="text-sm font-semibold">
                    4. Repeat Your New Password
                  </Label>
                  <Input
                    id="inzan-reset-confirm-pwd"
                    type={inzanResetShowPwd ? 'text' : 'password'}
                    placeholder="Re-enter new password"
                    value={inzanResetConfirmPwd}
                    onChange={(e) => setInzanResetConfirmPwd(e.target.value)}
                    className="h-12 rounded-xl px-3.5 text-base"
                    autoComplete="new-password"
                    required
                  />
                </div>

                <DialogFooter className="flex flex-col sm:flex-row gap-2 pt-2">
                  <Button
                    type="button"
                    variant="outline"
                    className="h-12 rounded-xl font-semibold"
                    onClick={() => {
                      setInzanTeamForgotError(null);
                      setInzanTeamForgotStep(
                        inzanResolvedStaff.hasRealEmail ? 'email-ready' : 'lookup'
                      );
                    }}
                  >
                    ← Back
                  </Button>
                  <Button
                    type="submit"
                    data-auth-cta="true"
                    className="h-12 rounded-xl text-sm sm:text-base font-bold"
                    disabled={
                      inzanTeamForgotLoading ||
                      !inzanResetPhone.trim() ||
                      inzanResetPin.length !== 6 ||
                      inzanResetNewPwd.length < 6 ||
                      !inzanResetConfirmPwd
                    }
                  >
                    {inzanTeamForgotLoading ? 'Resetting Password...' : 'Reset My Password Now'}
                  </Button>
                </DialogFooter>
              </form>
            )}

            {inzanTeamForgotStep === 'pin-success' && (
              <div className="flex flex-col items-center gap-4 py-5 text-center">
                <CheckCircle2 className="h-14 w-14 text-emerald-500 animate-in zoom-in-50" />
                <div className="space-y-1.5">
                  <p className="font-bold text-lg">Your New Password Is Ready!</p>
                  <p className="text-sm text-muted-foreground leading-relaxed">
                    Your password has been updated immediately. Click below to sign straight into
                    your workspace.
                  </p>
                </div>
                <Button
                  type="button"
                  data-auth-cta="true"
                  disabled={inzanTeamForgotLoading}
                  className="w-full h-12 rounded-xl text-base font-bold mt-1"
                  onClick={handleAutoSignInAfterPinReset}
                >
                  {inzanTeamForgotLoading ? 'Signing You In...' : 'Sign Me In Now →'}
                </Button>
              </div>
            )}

            {inzanTeamForgotStep === 'no-method' && (
              <div className="space-y-4 pt-1">
                <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-4 space-y-2 text-sm leading-relaxed">
                  <p className="font-bold text-amber-800 dark:text-amber-200">
                    One-Time Setup Needed First
                  </p>
                  <p className="text-foreground/90 text-xs sm:text-sm">
                    Your account still uses an internal <code>@inzan.com</code> club login and does
                    not have a personal Gmail or 6-Digit Recovery PIN linked yet.
                  </p>
                  <p className="text-foreground/90 text-xs sm:text-sm">
                    Ask your Manager or Admin to click <strong>&ldquo;Reset Password&rdquo;</strong>{' '}
                    once on your staff profile (temporary password: <code>12345678</code>). As soon
                    as you sign in, you&apos;ll be prompted to link your personal Gmail so you can
                    reset your password yourself for free anytime!
                  </p>
                </div>
                <DialogFooter className="flex flex-col sm:flex-row gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    className="h-12 rounded-xl font-semibold"
                    onClick={() => {
                      setInzanTeamForgotError(null);
                      setInzanTeamForgotStep('lookup');
                    }}
                  >
                    ← Try Another Phone or ID
                  </Button>
                  <Button
                    type="button"
                    className="h-12 rounded-xl font-bold"
                    onClick={() => setInzanTeamForgotOpen(false)}
                  >
                    Back to Sign In
                  </Button>
                </DialogFooter>
              </div>
            )}
          </DialogContent>
        </Dialog>
      )}

      {/* ── Unified Forgot Password Dialog (SMS Phone OTP & Email Link for All Roles) ── */}
      <Dialog open={forgotOpen} onOpenChange={open => { 
        setForgotOpen(open); 
        if (!open) { 
          setPhoneResetStep('phone');
          setPhoneSmsError(null); 
          setPhoneOtpCode('');
          setPhoneNewPassword('');
          setPhoneConfirmPassword('');
          setForgotSubmitted(false);
          setMemberForgotSubmitted(false);
          setEmailResetByMemberId(false);
          setError('');
        } 
      }}>
        <DialogContent className="sm:max-w-[450px]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-xl font-bold">
              <KeyRound className="h-5 w-5 text-primary" />
              Reset Your Password
            </DialogTitle>
            <DialogDescription>
              Choose your preferred method to verify your identity and set a new password.
            </DialogDescription>
          </DialogHeader>

          <Tabs defaultValue="email" className="w-full mt-2">
            <TabsList className={`${AUTH_TABS_LIST_BASE} grid-cols-2 mb-5`}>
              <TabsTrigger value="email" className={AUTH_TAB_TRIGGER_CLASS}>
                <Mail className="h-3.5 w-3.5 shrink-0" /> Email Reset Link
              </TabsTrigger>
              <TabsTrigger value="sms" className={AUTH_TAB_TRIGGER_CLASS}>
                <Smartphone className="h-3.5 w-3.5 shrink-0" /> Phone SMS Code
              </TabsTrigger>
            </TabsList>

            {/* ── Option 1: Phone SMS Reset ── */}
            <TabsContent value="sms" className="space-y-4 m-0">
              {phoneResetStep === 'success' ? (
                <div className="flex flex-col items-center gap-4 py-6 text-center">
                  <CheckCircle2 className="h-14 w-14 text-green-500 animate-in zoom-in-50" />
                  <div className="space-y-1">
                    <p className="font-bold text-lg">Password Reset Complete!</p>
                    <p className="text-sm text-muted-foreground">You can now sign in immediately with your new password.</p>
                  </div>
                  <Button data-auth-cta="true" className="w-full h-11 rounded-xl font-semibold mt-2" onClick={() => setForgotOpen(false)}>Sign In Now</Button>
                </div>
              ) : phoneResetStep === 'otp' ? (
                <form onSubmit={handleVerifyPhoneOtpAndReset} className="space-y-4 py-1">
                  <input type="text" name="username" value={phoneResetNumber} autoComplete="username" className="hidden" readOnly tabIndex={-1} aria-hidden="true" />
                  {phoneSmsError && (
                    <Alert variant="destructive" className="rounded-xl border-destructive/35 bg-destructive/10 px-3.5 py-3 text-destructive flex items-start gap-2.5">
                      <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                      <AlertDescription className="text-xs sm:text-sm leading-relaxed text-destructive">{phoneSmsError}</AlertDescription>
                    </Alert>
                  )}
                  
                  <div className="space-y-2">
                    <Label htmlFor="otp-input">6-Digit SMS Verification Code</Label>
                    <Input
                      id="otp-input"
                      placeholder="e.g. 123456"
                      value={phoneOtpCode}
                      onChange={e => setPhoneOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      className="h-12 rounded-xl text-center font-mono text-xl tracking-[0.3em] font-bold"
                      maxLength={6}
                      required
                      autoFocus
                    />
                    <p className="text-xs text-muted-foreground">Sent to {phoneResetNumber}</p>
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="new-pass">New Password</Label>
                    <Input
                      id="new-pass"
                      type="password"
                      placeholder="Min 6 characters"
                      value={phoneNewPassword}
                      onChange={e => setPhoneNewPassword(e.target.value)}
                      className="h-11 rounded-xl px-3.5 text-base sm:text-sm"
                      autoComplete="new-password"
                      required
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="confirm-pass">Confirm New Password</Label>
                    <Input
                      id="confirm-pass"
                      type="password"
                      placeholder="Re-enter new password"
                      value={phoneConfirmPassword}
                      onChange={e => setPhoneConfirmPassword(e.target.value)}
                      className="h-11 rounded-xl px-3.5 text-base sm:text-sm"
                      autoComplete="new-password"
                      required
                    />
                  </div>

                  <DialogFooter className="flex flex-col sm:flex-row gap-2 pt-2">
                    <Button type="button" variant="outline" className="h-11 rounded-xl" onClick={() => setPhoneResetStep('phone')}>Back</Button>
                    <Button type="submit" data-auth-cta="true" className="h-11 rounded-xl font-semibold" disabled={phoneSmsLoading || phoneOtpCode.length < 6 || !phoneNewPassword || !phoneConfirmPassword}>
                      {phoneSmsLoading ? 'Verifying...' : 'Set New Password'}
                    </Button>
                  </DialogFooter>
                </form>
              ) : (
                <form onSubmit={handleSendPhoneSms} className="space-y-4 py-1">
                  {phoneSmsError && (
                    <Alert variant="destructive" className="rounded-xl border-destructive/35 bg-destructive/10 px-3.5 py-3 text-destructive flex items-start gap-2.5">
                      <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                      <AlertDescription className="text-xs sm:text-sm leading-relaxed text-destructive">{phoneSmsError}</AlertDescription>
                    </Alert>
                  )}
                  
                  <div className="space-y-2">
                    <Label htmlFor="phone-input">Mobile Phone Number</Label>
                    <Input
                      id="phone-input"
                      type="tel"
                      placeholder="+201000680580"
                      value={phoneResetNumber}
                      onChange={e => setPhoneResetNumber(e.target.value)}
                      className="h-11 rounded-xl px-3.5 text-base sm:text-sm font-mono tracking-wide"
                      required
                      autoFocus
                    />
                    <p className="text-xs text-muted-foreground">Format: +201000680580 or 01000680580 (Egyptian mobile).</p>
                  </div>

                  {/* Invisible reCAPTCHA container for Firebase */}
                  <div id="phone-recaptcha-container"></div>

                  <DialogFooter className="flex flex-col sm:flex-row gap-2 pt-2">
                    <Button type="button" variant="outline" className="h-11 rounded-xl" onClick={() => setForgotOpen(false)}>Cancel</Button>
                    <Button type="submit" data-auth-cta="true" className="h-11 rounded-xl font-semibold" disabled={phoneSmsLoading || !phoneResetNumber.trim()}>
                      {phoneSmsLoading ? 'Sending SMS...' : 'Send SMS Code'}
                    </Button>
                  </DialogFooter>
                </form>
              )}
            </TabsContent>

            {/* ── Option 2: Email Reset Link ── */}
            <TabsContent value="email" className="space-y-4 m-0">
              {forgotSubmitted || memberForgotSubmitted ? (
                <div className="flex flex-col items-center gap-4 py-6 text-center">
                  <CheckCircle2 className="h-12 w-12 text-green-500" />
                  <div className="space-y-1">
                    <p className="font-semibold text-lg">Reset Link Sent!</p>
                    <p className="text-sm text-muted-foreground">
                      If an account matches <strong>{emailResetByMemberId ? memberForgotEmail : forgotEmail}</strong>, you will receive a password reset email shortly. Check your inbox (and spam folder).
                    </p>
                  </div>
                  <Button data-auth-cta="true" className="w-full h-11 rounded-xl font-semibold mt-2" onClick={() => setForgotOpen(false)}>Close</Button>
                </div>
              ) : emailResetByMemberId ? (
                <form onSubmit={handleMemberForgotPassword} className="space-y-3.5 py-1">
                  {error && (
                    <Alert variant="destructive" className="rounded-xl border-destructive/35 bg-destructive/10 px-3.5 py-3 text-destructive flex items-start gap-2.5">
                      <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                      <AlertDescription className="text-xs sm:text-sm leading-relaxed text-destructive">{error}</AlertDescription>
                    </Alert>
                  )}
                  <div className="space-y-1.5">
                    <Label htmlFor="member-forgot-id">Member ID</Label>
                    <Input id="member-forgot-id" placeholder={isStrike ? 'e.g. MEM-001' : 'e.g. P20 or 5639'} value={memberForgotId} onChange={e => setMemberForgotId(e.target.value)} className="h-11 rounded-xl px-3.5 text-base sm:text-sm" required />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="member-forgot-phone">Registered Phone Number</Label>
                    <Input id="member-forgot-phone" type="tel" placeholder="01XXXXXXXXX" value={memberForgotPhone} onChange={e => setMemberForgotPhone(e.target.value)} className="h-11 rounded-xl px-3.5 text-base sm:text-sm font-mono" required />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="member-forgot-email">Email for Reset Link</Label>
                    <Input id="member-forgot-email" type="email" placeholder="you@example.com" value={memberForgotEmail} onChange={e => setMemberForgotEmail(e.target.value)} className="h-11 rounded-xl px-3.5 text-base sm:text-sm" required />
                  </div>
                  <button
                    type="button"
                    className="text-xs text-primary hover:underline font-medium"
                    onClick={() => { setEmailResetByMemberId(false); setError(''); }}
                  >
                    ← Back to email-only reset
                  </button>
                  <DialogFooter className="flex flex-col sm:flex-row gap-2 pt-2">
                    <Button type="button" variant="outline" className="h-11 rounded-xl" onClick={() => setForgotOpen(false)}>Cancel</Button>
                    <Button type="submit" data-auth-cta="true" className="h-11 rounded-xl font-semibold" disabled={isLoading || !memberForgotId || !memberForgotPhone || !memberForgotEmail}>
                      {isLoading ? 'Sending...' : 'Verify & Send Reset Email'}
                    </Button>
                  </DialogFooter>
                </form>
              ) : (
                <form onSubmit={handleForgotPassword} className="space-y-4 py-1">
                  {error && (
                    <Alert variant="destructive" className="rounded-xl border-destructive/35 bg-destructive/10 px-3.5 py-3 text-destructive flex items-start gap-2.5">
                      <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                      <AlertDescription className="text-xs sm:text-sm leading-relaxed text-destructive">{error}</AlertDescription>
                    </Alert>
                  )}
                  <div className="space-y-2">
                    <Label>Email Address</Label>
                    <Input type="email" placeholder="you@example.com" value={forgotEmail} onChange={e => setForgotEmail(e.target.value)} className="h-11 rounded-xl px-3.5 text-base sm:text-sm" required />
                  </div>
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <p className="text-xs text-muted-foreground">We'll send a password reset link directly to your inbox.</p>
                    <button
                      type="button"
                      className="text-xs text-primary hover:underline font-medium"
                      onClick={() => { setEmailResetByMemberId(true); setError(''); }}
                    >
                      Forgot your email? Use Member ID &amp; Phone
                    </button>
                  </div>
                  <DialogFooter className="flex flex-col sm:flex-row gap-2 pt-2">
                    <Button type="button" variant="outline" className="h-11 rounded-xl" onClick={() => setForgotOpen(false)}>Cancel</Button>
                    <Button type="submit" data-auth-cta="true" className="h-11 rounded-xl font-semibold" disabled={isLoading || !forgotEmail}>
                      {isLoading ? 'Sending...' : 'Send Reset Link'}
                    </Button>
                  </DialogFooter>
                </form>
              )}
            </TabsContent>
          </Tabs>
        </DialogContent>
      </Dialog>

      {/* ── Multi-profile Family Account Selector ("Who is training today?") ── */}
      <Dialog open={showProfileSelector} onOpenChange={(open) => { if (!open) setShowProfileSelector(false); }}>
        <DialogContent className="max-w-md p-6 bg-card border border-border text-card-foreground rounded-2xl shadow-2xl">
          <DialogHeader className="text-center space-y-2 pb-2">
            <div className="mx-auto w-12 h-12 rounded-full bg-rose-500/10 border border-rose-500/20 flex items-center justify-center text-rose-500">
              <Users className="w-6 h-6" />
            </div>
            <DialogTitle className="text-xl font-bold tracking-tight">Who is training today?</DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground">
              Multiple student profiles are linked to this phone number. Select the profile to continue:
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-2.5 py-2 max-h-[60vh] overflow-y-auto">
            {familyProfiles?.map((profile) => (
              <button
                key={profile.id}
                type="button"
                disabled={isLoading}
                onClick={() => handleSelectFamilyProfile(profile)}
                className="w-full text-left p-3.5 rounded-xl border border-border bg-muted/40 hover:bg-muted hover:border-rose-500/50 transition-all flex items-center justify-between group cursor-pointer"
              >
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-full bg-muted flex items-center justify-center text-foreground font-bold border border-border overflow-hidden shrink-0">
                    {profile.photoUrl ? (
                      <img src={profile.photoUrl} alt={profile.name} className="w-full h-full object-cover" />
                    ) : (
                      profile.name?.slice(0, 2).toUpperCase() || 'ST'
                    )}
                  </div>
                  <div>
                    <div className="font-semibold text-sm text-foreground group-hover:text-rose-500 transition-colors">
                      {profile.name}
                    </div>
                    <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                      <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/20">
                        {profile.category || 'Member'}
                      </span>
                      {profile.branch && (
                        <span className="text-[10px] text-muted-foreground">
                          • {profile.branch}
                        </span>
                      )}
                      <span className="text-[10px] text-muted-foreground font-mono">
                        ({profile.memberId})
                      </span>
                    </div>
                  </div>
                </div>
                <span className="text-xs text-muted-foreground group-hover:text-rose-500 font-medium shrink-0 ml-2">
                  {isLoading ? 'Loading...' : 'Select →'}
                </span>
              </button>
            ))}
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              className="w-full"
              onClick={() => setShowProfileSelector(false)}
            >
              Cancel
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
