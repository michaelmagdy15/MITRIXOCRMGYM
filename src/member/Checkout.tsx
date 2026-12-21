import React, { useState, useEffect } from 'react';
import { useCart } from './CartContext';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useAuth } from '../contexts/AuthContext';
import { useSettings } from '../contexts/SettingsContext';
import { CheckCircle2, Eye, EyeOff, Dumbbell, Flame, Target, Activity, Key, Phone, Mail, ShieldAlert } from 'lucide-react';
import { addDoc, collection, query, where, getDocs } from 'firebase/firestore';
import { db, getTenantId, storage } from '../firebase';
import { isSparkStoragelessBucket } from '../services/storageService';
import { Client } from '../types';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Checkbox } from '@/components/ui/checkbox';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { useLanguage } from '../contexts/LanguageContext';
import { trackMetaPixelEvent } from '../services/metaPixelService';
import {
  getOrCreateVisitorId,
  getStoredAcquisitionAttribution,
  trackTelemetryFunnelStep,
} from '../services/liveTelemetryService';

export default function Checkout({ open, onOpenChange }: { open: boolean, onOpenChange: (open: boolean) => void }) {
  const { t } = useLanguage();
  const { items, totalPrice, clearCart } = useCart();
  const { currentUser, loginWithEmail, loginWithMemberId, registerFreeUser } = useAuth();
  const { branding } = useSettings();
  const isInzan = getTenantId().toLowerCase().includes('inzan');

  // Dialog Navigation steps
  // If not logged in, we start at 'auth'. Otherwise, we go straight to 'details' or 'payment'.
  const [step, setStep] = useState<'auth' | 'details' | 'payment' | 'success'>('auth');
  const [authTab, setAuthTab] = useState<'signin' | 'register'>('signin');
  const [signinType, setSigninType] = useState<'email' | 'memberId'>('email');

  // Login form state
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [loginMemberId, setLoginMemberId] = useState('');
  const [showLoginPassword, setShowLoginPassword] = useState(false);

  // Registration form states
  const [regName, setRegName] = useState('');
  const [regPhone, setRegPhone] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [regPassword, setRegPassword] = useState('');

  // Purchase details form state
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<'Instapay' | 'Cash'>('Cash');
  const [instapayRef, setInstapayRef] = useState('');
  const [clientDocId, setClientDocId] = useState<string | null>(null);
  const [hasAcceptedClassPolicy, setHasAcceptedClassPolicy] = useState(false);
  
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');

  // Auto-set the initial step when modal opens
  useEffect(() => {
    if (open) {
      trackMetaPixelEvent('InitiateCheckout', { value: totalPrice, currency: 'EGP', num_items: items.length, content_ids: items.map((i) => i.pkg.id) });
      trackTelemetryFunnelStep('started_checkout', `${items.length} item(s)`);
      if (currentUser) {
        setStep('details');
      } else {
        setStep('auth');
      }
    }
  }, [open, currentUser]);

  // Pre-fill user profile info if logged in
  useEffect(() => {
    if (currentUser) {
      setName(currentUser.name || '');
      setEmail(currentUser.email || '');
      if (currentUser.clientDocId) {
        setClientDocId(currentUser.clientDocId);
      }
      if (currentUser.clientRecordId) {
        const q = query(collection(db, 'clients'), where('memberId', '==', currentUser.clientRecordId.trim()));
        getDocs(q).then(snap => {
          if (!snap.empty && snap.docs[0]) {
            const clientData = snap.docs[0].data();
            if (clientData.phone) setPhone(clientData.phone);
            setClientDocId(snap.docs[0].id);
          }
        }).catch(err => console.error("Error fetching client phone:", err));
      }
    } else {
      setClientDocId(null);
    }
  }, [currentUser]);

  const handleSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoading(true);
    setError('');
    try {
      if (signinType === 'email') {
        if (!loginEmail || !loginPassword) throw new Error('Email and password are required.');
        await loginWithEmail(loginEmail, loginPassword);
      } else {
        if (!loginMemberId || !loginPassword) throw new Error('Member ID and password are required.');
        await loginWithMemberId(loginMemberId, loginPassword);
      }
      // Success: Firebase auth state updates, triggers the useEffect, advances to 'details'
    } catch (err: any) {
      setError(err.message || 'Login failed. Please check your credentials.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleRegisterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!regName || !regPhone || !regEmail || !regPassword) {
      setError('Please fill in all registration details.');
      return;
    }
    setIsLoading(true);
    setError('');
    try {
      const createdId = await registerFreeUser(regEmail, regPassword, {
        name: regName,
        phone: regPhone,
      });
      if (createdId) {
        setClientDocId(createdId);
      }
      trackMetaPixelEvent('CompleteRegistration', { content_name: 'Storefront Registration' }, `reg_${createdId || Date.now()}`);
      trackMetaPixelEvent('Lead', { content_name: 'Account Registration' }, `lead_reg_${createdId || Date.now()}`);
      trackTelemetryFunnelStep('lead_captured', 'Checkout Registration');
      // Success: Auto-logged in, will advance to 'details' step
    } catch (err: any) {
      setError(err.message || 'Failed to register account.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleDetailsSubmit = () => {
    if (!name || !phone) {
      setError('Name and phone are required.');
      return;
    }
    setError('');
    setStep('payment');
  };

  const handlePurchaseSubmit = async () => {
    const containsGroupClassPackage = items.some(item => item.pkg.type === 'Group');
    if (containsGroupClassPackage && !hasAcceptedClassPolicy) {
      setError('Please accept the class booking terms before submitting this request.');
      return;
    }

    if (paymentMethod === 'Instapay' && instapayRef && instapayRef.length !== 12) {
      setError('Please provide a valid 12-digit Instapay reference number.');
      return;
    }

    setIsLoading(true);
    setError('');

    try {
      const clientId = clientDocId || currentUser?.clientDocId || currentUser?.clientRecordId || 'GUEST-LEAD';
      const defaultTenantName = getTenantId() === 'inzanathletics' ? 'INZAN ATHLETICS' : 'STRIKE';
      const defaultTenantLogo = getTenantId() === 'inzanathletics' ? `${window.location.origin}/inzanlogo.png` : `${window.location.origin}/strikelogo.png`;
      const companyName = (branding?.companyName && branding.companyName.toLowerCase() !== 'mitrixogymcrm') ? branding.companyName : defaultTenantName;
      let logoUrlToUse = branding?.logoUrl || '';
      if (!logoUrlToUse || logoUrlToUse === '/mitrixogymcrmlogo.png') {
        logoUrlToUse = defaultTenantLogo;
      }
      const signatureTeamName = `${companyName} Team`;

      const description = items.map(i => `${i.quantity}x ${i.pkg.name} (${(i.pkg.price * i.quantity).toLocaleString()} EGP)`).join('\n') + 
        `\n\nTotal Price: ${totalPrice.toLocaleString()} EGP` +
        `\nPayment Method: ${paymentMethod}` + 
        (paymentMethod === 'Instapay' ? `\nInstapay Ref: ${instapayRef}` : '');
      const containsGroupClassPackage = items.some(item => item.pkg.type === 'Group');

      // Create a pending purchase task directly in Firestore (bypass context hook to avoid member permission issues)
      await addDoc(collection(db, 'tasks'), {
        title: `Package Purchase Request: ${name}`,
        description,
        dueDate: new Date().toISOString(),
        status: 'Pending',
        priority: 'High',
        clientId,
        assignedTo: '',
        createdBy: currentUser?.id || 'guest',
        createdAt: new Date().toISOString(),
      });

      // Also create a structured booking request in the `bookingRequests` collection
      const buyerEmail = email || regEmail || currentUser?.email || '';
      const attr = getStoredAcquisitionAttribution();
      const visitorId = getOrCreateVisitorId();
      const reqRef = await addDoc(collection(db, 'bookingRequests'), {
        clientName: name,
        clientPhone: phone,
        clientEmail: buyerEmail,
        clientId,
        visitorId,
        acquisitionAttribution: attr || null,
        items: items.map(i => ({
          packageId: i.pkg.id,
          packageName: i.pkg.name,
          price: i.pkg.price,
          quantity: i.quantity,
          sessions: i.pkg.sessions,
          type: i.pkg.type || 'Other',
          expiryDays: i.pkg.expiryDays
        })),
        totalPrice,
        paymentMethod,
        instapayRef: paymentMethod === 'Instapay' ? instapayRef : '',
        ...(containsGroupClassPackage ? {
          classBookingPolicyAcceptedAt: new Date().toISOString(),
          classBookingPolicyVersion: '2026-09-14'
        } : {}),
        status: 'Pending',
        createdAt: new Date().toISOString()
      });
      trackMetaPixelEvent('Purchase', { value: totalPrice, currency: 'EGP', content_ids: items.map((i) => i.pkg.id), num_items: items.length }, `order_${reqRef.id}`);
      trackTelemetryFunnelStep('order_submitted', `${totalPrice} EGP`);

      // Trigger push notification to admins
      try {
        const { notifyAdmins } = await import('../services/pushService');
        await notifyAdmins(
          'New Booking Request 🛒',
          `${name} has requested a package purchase of ${totalPrice.toLocaleString()} EGP.`
        );
      } catch (err) {
        console.error('Failed to send admin push notification:', err);
      }

      // Send confirmation email via Firestore trigger
      if (buyerEmail && !isSparkStoragelessBucket(storage?.app?.options?.storageBucket)) {
        try {
          await addDoc(collection(db, 'mail'), {
            to: buyerEmail,
            message: {
              subject: `Your ${companyName} Booking Request Received`,
              from: `"${companyName}" <info@mitrixogymcrm-egy.com>`,
              html: `
                <div style="background-color: #080b11; padding: 40px 10px; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;">
                  <div style="max-width: 600px; margin: auto; background-color: #121620; border: 1px solid #2d3748; border-radius: 24px; overflow: hidden; box-shadow: 0 20px 40px rgba(0,0,0,0.5);">
                    <div style="background: linear-gradient(180deg, #1a202c 0%, #121620 100%); padding: 40px 30px; text-align: center; border-bottom: 1px solid #2d3748;">
                      ${logoUrlToUse
                        ? `<img src="${logoUrlToUse}" alt="${companyName}" style="max-height: 70px; max-width: 220px; object-fit: contain; filter: drop-shadow(0 2px 8px rgba(255,255,255,0.15));" />`
                        : `<h1 style="color: #ffffff; margin: 0; font-size: 32px; font-weight: 900; letter-spacing: 4px; text-transform: uppercase; text-shadow: 0 2px 10px rgba(255,255,255,0.2);">${companyName}</h1>`
                      }
                      <p style="color: #a0aec0; margin: 10px 0 0 0; font-size: 11px; font-weight: 700; letter-spacing: 3px; text-transform: uppercase;">${isInzan ? 'ATHLETIC PERFORMANCE & TRAINING' : 'KICKBOXING & FUNCTIONAL TRAINING'}</p>
                    </div>
                    <div style="padding: 40px 35px;">
                      <h2 style="color: #ffffff; margin-top: 0; margin-bottom: 16px; font-size: 24px; font-weight: 800; letter-spacing: -0.5px;">Thank you for your request, ${name}!</h2>
                      <p style="color: #cbd5e0; font-size: 15px; line-height: 1.6; margin: 0 0 12px 0;">Your booking request has been successfully received and is currently pending activation.</p>
                      <p style="color: #e2e8f0; font-size: 15px; line-height: 1.6; font-weight: 700; margin: 0 0 24px 0;">One of our representatives will contact you shortly to confirm your booking.</p>
                      
                      <div style="background-color: #1a202c; border: 1px solid #4a5568; border-left: 4px solid #a0aec0; border-radius: 12px; padding: 24px; margin: 30px 0;">
                        <h3 style="color: #ffffff; margin-top: 0; margin-bottom: 12px; font-size: 13px; font-weight: 800; text-transform: uppercase; letter-spacing: 1.5px;">Order Summary</h3>
                        <p style="color: #e2e8f0; font-size: 14px; white-space: pre-wrap; margin-bottom: 0; line-height: 1.6; font-family: inherit;">${description}</p>
                        
                        <table style="width: 100%; border-top: 1px solid #4a5568; margin-top: 16px; padding-top: 16px; border-collapse: collapse;">
                          <tr>
                            <td style="font-weight: 700; color: #a0aec0; font-size: 15px; text-align: left; padding: 0;">Total Amount:</td>
                            <td style="font-weight: 900; color: #ffffff; font-size: 22px; text-align: right; padding: 0; text-shadow: 0 0 8px rgba(255,255,255,0.4);">${totalPrice.toLocaleString()} EGP</td>
                          </tr>
                        </table>
                      </div>
                      
                      <h3 style="color: #ffffff; font-size: 15px; font-weight: 800; margin-top: 24px; margin-bottom: 12px; text-transform: uppercase; letter-spacing: 1px;">Next Steps</h3>
                      <ul style="color: #cbd5e0; font-size: 14px; line-height: 1.7; padding-left: 20px; margin-top: 0; margin-bottom: 24px;">
                        <li style="margin-bottom: 10px;">Visit the branch to complete your payment on the spot.</li>
                        <li style="margin-bottom: 10px;">Your account will be instantly activated upon payment.</li>
                        <li style="margin-bottom: 0;">You will receive your <strong>Member ID</strong> to log in and access all active member features in the app.</li>
                      </ul>
                      
                      <hr style="border: none; border-top: 1px solid #2d3748; margin: 35px 0;" />
                      <p style="color: #a0aec0; font-size: 14px; line-height: 1.5; margin: 0;">Stay sharp,<br/><strong style="color: #ffffff; font-size: 16px;">${signatureTeamName}</strong></p>
                    </div>
                    <div style="background-color: #121620; padding: 24px 30px; text-align: center; font-size: 11px; color: #718096; border-top: 1px solid #2d3748;">
                      <p style="margin: 0;">© ${new Date().getFullYear()} ${companyName}. All rights reserved.</p>
                    </div>
                  </div>
                </div>
              `
            }
          });
        } catch (mailErr) {
          // Email sending is non-critical — don't block checkout success
          console.warn("Could not queue confirmation email:", mailErr);
        }
      }

      setStep('success');
      clearCart();
    } catch (err: any) {
      console.error("Purchase error:", err);
      setError('Failed to submit your request. Please try again.');
    } finally {
      setIsLoading(false);
    }
  };


  const resetAndClose = () => {
    onOpenChange(false);
    setTimeout(() => {
      setStep(currentUser ? 'details' : 'auth');
      setName('');
      setPhone('');
      setEmail('');
      setInstapayRef('');
      setHasAcceptedClassPolicy(false);
      setError('');
    }, 300);
  };

  return (
    <Dialog open={open} onOpenChange={(val) => { if (!val) resetAndClose(); }}>
      <DialogContent className="w-[95vw] sm:max-w-md bg-card max-h-[90vh] overflow-y-auto custom-scrollbar">
        <DialogHeader>
          <DialogTitle className="text-xl font-bold">Checkout</DialogTitle>
          <DialogDescription>Complete your session package request.</DialogDescription>
        </DialogHeader>

        {error && (
          <Alert className="my-2 border-border bg-secondary text-muted-foreground">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}

        {/* ── STEP 1: AUTHENTICATION ── */}
        {step === 'auth' && (
          <Tabs value={authTab} onValueChange={(v) => { setAuthTab(v as any); setError(''); }} className="w-full mt-2">
            <TabsList className="grid w-full grid-cols-2 bg-muted/50">
              <TabsTrigger value="signin" className="font-bold">Sign In</TabsTrigger>
              <TabsTrigger value="register" className="font-bold">Join Club</TabsTrigger>
            </TabsList>

            <TabsContent value="signin" className="space-y-4 pt-4">
              <div className="flex justify-center gap-4 bg-muted/30 p-1.5 rounded-lg border text-xs font-bold mb-2">
                <button
                  type="button"
                  onClick={() => setSigninType('email')}
                  className={`flex-1 py-1.5 rounded-md ${signinType === 'email' ? 'bg-background shadow-sm text-foreground' : 'text-muted-foreground'}`}
                >
                  Email
                </button>
                <button
                  type="button"
                  onClick={() => setSigninType('memberId')}
                  className={`flex-1 py-1.5 rounded-md ${signinType === 'memberId' ? 'bg-background shadow-sm text-foreground' : 'text-muted-foreground'}`}
                >
                  Member ID
                </button>
              </div>

              <form onSubmit={handleSignIn} className="space-y-3">
                {signinType === 'email' ? (
                  <div className="space-y-1.5">
                    <Label htmlFor="checkout-email">Email Address</Label>
                    <Input id="checkout-email" type="email" placeholder="you@example.com" value={loginEmail} onChange={e => setLoginEmail(e.target.value)} required />
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    <Label htmlFor="checkout-member-id">Member ID</Label>
                    <Input id="checkout-member-id" placeholder="MEM-001" value={loginMemberId} onChange={e => setLoginMemberId(e.target.value)} required />
                  </div>
                )}

                <div className="space-y-1.5">
                  <Label htmlFor="checkout-password">Password</Label>
                  <div className="relative">
                    <Input
                      id="checkout-password"
                      type={showLoginPassword ? 'text' : 'password'}
                      placeholder="••••••••"
                      value={loginPassword}
                      onChange={e => setLoginPassword(e.target.value)}
                      className="pr-10"
                      required
                    />
                    <button type="button" onClick={() => setShowLoginPassword(p => !p)} className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground">
                      {showLoginPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>

                <Button type="submit" className="w-full mt-4" disabled={isLoading}>
                  {isLoading ? 'Signing in...' : 'Sign In & Continue'}
                </Button>
              </form>
            </TabsContent>

            <TabsContent value="register" className="pt-2">
              <form onSubmit={handleRegisterSubmit} className="space-y-4">
                <div className="space-y-3 animate-in fade-in slide-in-from-right-4 duration-300">
                  <div className="space-y-1.5">
                    <Label>Full Name</Label>
                    <Input value={regName} onChange={e => setRegName(e.target.value)} placeholder="John Doe" required />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Phone Number</Label>
                    <Input type="tel" value={regPhone} onChange={e => setRegPhone(e.target.value)} placeholder="01XXXXXXXXX" required />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Email</Label>
                    <Input type="email" value={regEmail} onChange={e => setRegEmail(e.target.value)} placeholder="you@example.com" required />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Password</Label>
                    <Input type="password" value={regPassword} onChange={e => setRegPassword(e.target.value)} placeholder="••••••••" required minLength={6} />
                  </div>
                  <Button type="submit" className="w-full mt-4 bg-gradient-to-r from-primary to-blue-600 hover:from-primary/95 hover:to-blue-600/95 text-white" disabled={isLoading}>
                    {isLoading ? 'Creating...' : 'Register & Checkout'}
                  </Button>
                </div>
              </form>
            </TabsContent>
          </Tabs>
        )}

        {/* ── STEP 2: CONFIRM DETAILS ── */}
        {step === 'details' && (
          <div className="space-y-4 py-4">
            <div className="bg-muted/50 p-4 rounded-xl flex items-center justify-between border">
              <div>
                <p className="text-xs text-muted-foreground font-semibold uppercase">Selected Packages</p>
                <p className="text-sm font-bold mt-0.5">{items.length} Package(s) in cart</p>
              </div>
              <p className="text-lg font-black text-primary">{totalPrice.toLocaleString()} {t('payments.currency_le')}</p>
            </div>

            <div className="space-y-3">
              <div className="space-y-1.5">
                <Label>Billing/Member Name</Label>
                <Input placeholder="Enter your full name" value={name} onChange={e => setName(e.target.value)} required />
              </div>
              <div className="space-y-1.5">
                <Label>Phone Number</Label>
                <Input type="tel" placeholder="01XXXXXXXXX" value={phone} onChange={e => setPhone(e.target.value)} required />
              </div>
              <div className="space-y-1.5">
                <Label>Email Address (For Order Confirmation)</Label>
                <Input type="email" placeholder="you@example.com" value={email} onChange={e => setEmail(e.target.value)} />
              </div>
            </div>

            <Button className="w-full mt-4" onClick={handleDetailsSubmit}>Continue to Payment</Button>
          </div>
        )}

        {/* ── STEP 3: PAYMENT METHOD ── */}
        {step === 'payment' && (
          <div className="space-y-4 py-4">
            <div className="bg-muted/50 p-4 rounded-xl flex justify-between items-center border">
              <span className="font-bold text-sm">Total Price</span>
              <span className="text-xl font-black text-primary">{totalPrice.toLocaleString()} {t('payments.currency_le')}</span>
            </div>

            <div className="space-y-2">
              <Label>Select Payment Method</Label>
              <Select value={paymentMethod} onValueChange={(v) => setPaymentMethod(v === 'Instapay' ? 'Instapay' : 'Cash')}>
                <SelectTrigger className="h-12 rounded-xl">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="Instapay">Instapay Transfer</SelectItem>
                  <SelectItem value="Cash">Cash at Branch</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {paymentMethod === 'Instapay' && (
              <div className="space-y-3 animate-in fade-in slide-in-from-top-2 duration-300">
                <div className="bg-blue-500/10 text-blue-500 text-xs p-3.5 rounded-xl border border-blue-500/20 leading-relaxed">
                  Please transfer <strong>{totalPrice.toLocaleString()} {t('payments.currency_le')}</strong> to Instapay Address: <strong className="select-all text-white">mitrixogymcrm@instapay</strong>, then input your 12-digit transaction reference number below.
                </div>
                <div className="space-y-1.5">
                  <Label>12-Digit Instapay Reference Number</Label>
                  <Input 
                    placeholder="123456789012" 
                    value={instapayRef} 
                    onChange={e => setInstapayRef(e.target.value.replace(/\D/g, '').slice(0, 12))}
                    maxLength={12}
                    className="h-11 rounded-xl text-center font-mono tracking-widest text-md"
                  />
                </div>
              </div>
            )}

            {paymentMethod === 'Cash' && (
              <div className="bg-primary/10 text-primary text-xs p-3.5 rounded-xl border border-primary/20 leading-relaxed">
                You will need to pay the total amount of <strong>{totalPrice.toLocaleString()} {t('payments.currency_le')}</strong> {isInzan ? 'at the INZAN Athletics front desk' : 'at the Maxim Compound branch'} to activate your membership and receive your Member ID.
              </div>
            )}

            {items.some(item => item.pkg.type === 'Group') && (
              <div className="border border-amber-500/30 bg-amber-500/5 rounded-xl p-3">
                <div className="flex items-start gap-2">
                  <Checkbox
                    id="checkout-class-booking-policy"
                    checked={hasAcceptedClassPolicy}
                    onCheckedChange={(checked) => setHasAcceptedClassPolicy(checked === true)}
                    className="mt-0.5"
                  />
                  <Label htmlFor="checkout-class-booking-policy" className="text-xs leading-relaxed cursor-pointer">
                    I accept the class booking terms: cancellation is refundable only up to 2 hours before class. Late cancellations and no-shows use the class credit, and no-shows are recorded on my membership.
                  </Label>
                </div>
              </div>
            )}

            <div className="flex gap-3 pt-4">
              <Button type="button" variant="outline" className="w-1/3" onClick={() => setStep('details')}>Back</Button>
              <Button className="w-2/3 bg-gradient-to-r from-primary to-strike-green hover:from-primary/95 hover:to-strike-green/95 font-bold" onClick={handlePurchaseSubmit} disabled={isLoading || (items.some(item => item.pkg.type === 'Group') && !hasAcceptedClassPolicy)}>
                {isLoading ? 'Processing...' : 'Confirm Request'}
              </Button>
            </div>
          </div>
        )}

        {/* ── STEP 4: SUCCESS SCREEN ── */}
        {step === 'success' && (
          <div className="flex flex-col items-center gap-4 py-6 text-center animate-in zoom-in-95 duration-300">
            <CheckCircle2 className="h-16 w-16 text-green-500" />
            <h2 className="text-2xl font-black tracking-tight">Request Sent!</h2>
            <p className="text-xs text-muted-foreground max-w-xs leading-relaxed">
              Your session booking request has been submitted successfully.
              {(email || regEmail) && " We have sent an order confirmation to your email."}
            </p>
            
            <div className="bg-muted/40 p-4 rounded-2xl border text-xs text-left space-y-2 mt-2 leading-relaxed">
              <p className="font-bold text-foreground">Next steps to activate:</p>
              <ul className="list-disc list-inside space-y-1 text-muted-foreground">
                <li>{isInzan ? 'Visit the INZAN Athletics front desk to settle the payment.' : 'Visit the Maxim Compound branch to settle the payment.'}</li>
                <li>Your membership will be activated immediately by the staff.</li>
                <li>You will receive your official <strong>Member ID</strong> to log in and unlock premium features like session bookings, QR check-ins, and gym passes.</li>
              </ul>
            </div>
            
            <Button className="w-full mt-4 h-12 font-bold" onClick={resetAndClose}>Back to Storefront</Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
