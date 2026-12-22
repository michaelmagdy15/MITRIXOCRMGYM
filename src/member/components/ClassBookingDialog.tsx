import React, { useState, useEffect } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { auth, db, getTenantId } from '../../firebase';
import { collection, query, where, getDocs, addDoc } from 'firebase/firestore';
import { Client, Package } from '../../types';
import { ClassSchedule } from '../../types/class';
import { 
  Calendar, Clock, MapPin, Users, CheckCircle2, AlertTriangle, 
  Dumbbell, ShoppingBag, CreditCard, Sparkles, Loader2, ArrowRight, Wallet
} from 'lucide-react';
import { format, parseISO } from 'date-fns';
import { safeFormatDate, safeFormatTime, safeParseExpiryToEndOfDay } from '../../utils/dateUtils';
import { isSessionBranchAllowed, getMemberCategory } from '../../utils/memberCategories';
import { isBookingCutoffExceeded, formatCutoffBadgeText, getBookingCutoffMinutes } from '../../utils/bookingCutoff';
import { useSettings } from '../../contexts/SettingsContext';
import { canClientBookSgfClass, isSgfClassSchedule } from '../../utils/sgfScope';
import { isTenantInzan } from '../../utils/inzanOrg';
import { useCart } from '../CartContext';

interface ClassBookingDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  gymClass: ClassSchedule | null;
  client: Client | null;
  onBookingSuccess?: () => void;
  onSwitchToStore?: (packageId?: string) => void;
}

export function ClassBookingDialog({
  open,
  onOpenChange,
  gymClass,
  client,
  onBookingSuccess,
  onSwitchToStore,
}: ClassBookingDialogProps) {
  const { addToCart, setIsCartOpen } = useCart();
  const { bookingWindow } = useSettings();
  const isInzanTenant = (() => {
    const tid = getTenantId().toLowerCase();
    if (tid.includes('strike')) return false;
    return isTenantInzan() || tid.includes('inzan');
  })();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSuccess, setIsSuccess] = useState(false);
  const [availablePackages, setAvailablePackages] = useState<Package[]>([]);
  const [loadingPackages, setLoadingPackages] = useState(false);
  const [selectedUpsellPkg, setSelectedUpsellPkg] = useState<Package | null>(null);
  const [isRequestingPass, setIsRequestingPass] = useState(false);
  const [passRequestSuccess, setPassRequestSuccess] = useState(false);
  const [hasActiveCredits, setHasActiveCredits] = useState<boolean>(false);
  const [checkingEntitlement, setCheckingEntitlement] = useState(true);
  const [hasAcceptedBookingPolicy, setHasAcceptedBookingPolicy] = useState(false);

  // ── Credit & Package Verification (Entitlements) ──
  useEffect(() => {
    if (!open || !client?.id) return;
    const verifyEntitlement = async () => {
      try {
        if (isInzanTenant && gymClass && isSgfClassSchedule(gymClass)) {
          const sgfCheck = canClientBookSgfClass(client, gymClass);
          if (!sgfCheck.allowed) {
            setHasActiveCredits(false);
            setErrorMessage(sgfCheck.reason || 'Your SGF enrollment does not cover this class.');
            setCheckingEntitlement(false);
            return;
          }
          setHasActiveCredits(true);
          setCheckingEntitlement(false);
          return;
        }

        // First check client's direct packages / session balance (Strike tenant format)
        const now = Date.now();
        const hasActiveDirectPkg = (client.packages || []).some(
          (p: any) => {
            const isPt = p.type === 'pt' || p.isPT === true || 
              (p.name || '').toLowerCase().includes('pt') || 
              (p.packageName || '').toLowerCase().includes('pt') || 
              (p.name || '').toLowerCase().includes('private') || 
              (p.packageName || '').toLowerCase().includes('private');
            if (isPt) return false;

            return (p.status === 'Active' || String(p.status).toLowerCase() === 'active') &&
              (!p.endDate || (safeParseExpiryToEndOfDay(p.endDate)?.getTime() ?? 0) >= now) &&
              (p.sessionsRemaining === 'unlimited' || Number(p.sessionsRemaining) > 0);
          }
        ) || (
          (client.status === 'Active' || String(client.status).toLowerCase() === 'active') &&
          (client.sessionsRemaining === 'unlimited' || Number(client.sessionsRemaining) > 0) &&
          !(client.packages && client.packages.length > 0 && client.packages.every((p: any) => (p.name || '').toLowerCase().includes('pt') || (p.packageName || '').toLowerCase().includes('pt')))
        );

        if (hasActiveDirectPkg) {
          setHasActiveCredits(true);
          return;
        }

        const { checkEntitlement } = await import('../../services/entitlementService');
        const check = await checkEntitlement(client, 'class');
        setHasActiveCredits(check.canBook);
      } catch (err) {
        console.error("Failed to verify entitlement:", err);
        const fallbackActive = (client.packages || []).some(
          (p: any) => (p.status === 'Active' || String(p.status).toLowerCase() === 'active') &&
            (p.sessionsRemaining === 'unlimited' || Number(p.sessionsRemaining) > 0)
        ) || ((client.status === 'Active' || String(client.status).toLowerCase() === 'active') && Number(client.sessionsRemaining) > 0);
        setHasActiveCredits(fallbackActive);
      } finally {
        setCheckingEntitlement(false);
      }
    };
    verifyEntitlement();
  }, [open, client?.id, client?.packages, client?.sessionsRemaining, client?.status]);

  const loadAvailablePackages = async () => {
    setLoadingPackages(true);
    try {
      const snap = await getDocs(collection(db, 'packages'));
      const list = snap.docs.map(d => ({ id: d.id, ...d.data() } as Package));
      
      // Filter out corporate/group packages
      const filtered = list.filter(p => {
        const name = (p.name || '').toLowerCase();
        const archived = p.isActive === false || p.is_active === false || !!p.archivedAt;
        const isCorporate = name.includes('corporate') || name.includes('company') || (p.category || '').toLowerCase().includes('corporate');
        return !archived && !isCorporate;
      });

      // Prioritize packages matching class branch or session counts (Drop-in, 8, 12, Unlimited)
      const classBranchNorm = (gymClass?.branch || '').toLowerCase();
      const classNameLower = (gymClass?.name || '').toLowerCase();
      const classCategoryLower = (gymClass?.category || '').toLowerCase();
      const classTierLower = (gymClass?.tier || '').toLowerCase();

      const isClassPt = ((gymClass as any)?.type || '').toLowerCase() === 'pt' || 
                        ((gymClass as any)?.type || '').toLowerCase() === 'private' || 
                        classNameLower.includes(' pt') || 
                        classNameLower.includes('private');

      const isClassKids = classNameLower.includes('kid') || classCategoryLower.includes('kid') || classTierLower.includes('kid');
      const isClassJuniors = classNameLower.includes('junior') || classCategoryLower.includes('junior') || classTierLower.includes('junior');
      const isClassAdults = !isClassKids && !isClassJuniors;

      const relevantPackages = filtered.filter(p => {
        const pkgName = (p.name || '').toLowerCase();
        const isPkgPt = p.type === 'Private' || pkgName.includes(' pt') || pkgName.includes('private');

        if (isClassPt && !isPkgPt) return false;
        if (!isClassPt && isPkgPt) return false;

        const isPkgKids = pkgName.includes('kid');
        const isPkgJuniors = pkgName.includes('junior');

        if (isClassKids) {
          if (!isPkgKids && !pkgName.includes('drop session')) return false;
        } else if (isClassJuniors) {
          if (!isPkgJuniors && !pkgName.includes('drop session')) return false;
        } else if (isClassAdults) {
          if (isPkgKids || isPkgJuniors) return false;
        }

        const pkgBranch = (p.branch || '').toLowerCase();
        const isAllBranches = pkgBranch === 'all' || pkgBranch === 'all branches' || (p as any).is_all_branches === true;
        const isMividaMatch = (classBranchNorm.includes('mivida') || classBranchNorm.includes('mvida')) && 
                              (pkgBranch.includes('mivida') || pkgBranch.includes('mvida') || pkgName.includes('mivida') || pkgName.includes('mvida'));
        const isMaximMatch = classBranchNorm.includes('maxim') && (pkgBranch.includes('maxim') || pkgName.includes('maxim'));
        const isImpactMatch = classBranchNorm.includes('impact') && (pkgBranch.includes('impact') || pkgName.includes('impact'));

        if (!isAllBranches && !isMividaMatch && !isMaximMatch && !isImpactMatch && classBranchNorm && !pkgBranch.includes(classBranchNorm)) {
          return false;
        }

        return true;
      });

      const displayList = relevantPackages.length > 0 ? relevantPackages : filtered;
      displayList.sort((a, b) => {
        const aBranch = (a.branch || '').toLowerCase();
        const bBranch = (b.branch || '').toLowerCase();
        const aMatches = classBranchNorm ? (aBranch.includes(classBranchNorm) || aBranch === 'all' || aBranch === 'all branches') : false;
        const bMatches = classBranchNorm ? (bBranch.includes(classBranchNorm) || bBranch === 'all' || bBranch === 'all branches') : false;
        if (aMatches && !bMatches) return -1;
        if (!aMatches && bMatches) return 1;
        return (a.price || 0) - (b.price || 0);
      });
      setAvailablePackages(displayList.slice(0, 8));
      if (filtered.length > 0) {
        setSelectedUpsellPkg(displayList[0] || null);
      }
    } catch (err) {
      console.error("Error loading packages for booking upsell:", err);
    } finally {
      setLoadingPackages(false);
    }
  };

  // Reset state when dialog opens with a new class
  useEffect(() => {
    if (open && gymClass) {
      setIsSuccess(false);
      setErrorMessage(null);
      setSelectedUpsellPkg(null);
      setPassRequestSuccess(false);
      setHasAcceptedBookingPolicy(false);

      // If client needs a package, load available options
      if (!hasActiveCredits) {
        loadAvailablePackages();
      }
    }
  }, [open, gymClass?.id, client?.id, hasActiveCredits]);

  if (!gymClass || !client) return null;

  const isBooked = (gymClass.attendees || []).includes(client.id) ||
    Boolean(client.memberId && (gymClass.attendees || []).includes(client.memberId)) ||
    Boolean(client.portalUserId && (gymClass.attendees || []).includes(client.portalUserId));
  const isWaitlisted = (gymClass.waitlist || []).includes(client.id) ||
    Boolean(client.memberId && (gymClass.waitlist || []).includes(client.memberId)) ||
    Boolean(client.portalUserId && (gymClass.waitlist || []).includes(client.portalUserId));
  const isFull = (gymClass.attendees || []).length >= gymClass.capacity;
  const spotsLeft = Math.max(0, gymClass.capacity - (gymClass.attendees || []).length);
  const cutoffMinutes = getBookingCutoffMinutes(gymClass, bookingWindow);
  const isCutoff = isBookingCutoffExceeded(gymClass, cutoffMinutes);

  const matchingPackage: { packageName: string; sessionsRemaining?: any } | null = (client.packages || []).find(
    (p: any) => p.status === 'Active' && (p.sessionsRemaining === 'unlimited' || Number(p.sessionsRemaining) > 0)
  ) || (client.packageType && (client.sessionsRemaining === 'unlimited' || Number(client.sessionsRemaining) > 0)
    ? { packageName: client.packageType, sessionsRemaining: client.sessionsRemaining } 
    : null);

  const formatClassTime = () => {
    const start = safeFormatTime(gymClass.startTime, 'HH:mm');
    const end = safeFormatTime(gymClass.endTime, 'HH:mm');
    if (start && end) return `${start} - ${end}`;
    if (start) return start;
    return (gymClass as any).time || 'Class Session';
  };

  const formatClassDate = () => {
    const dateStr = gymClass.startTime ? gymClass.startTime.substring(0, 10) : (gymClass as any).date;
    return safeFormatDate(dateStr, 'EEEE, dd MMMM yyyy', (gymClass as any).date || 'Scheduled Date');
  };

  const handleConfirmBooking = async () => {
    if (isInzanTenant && isSgfClassSchedule(gymClass)) {
      const sgfCheck = canClientBookSgfClass(client, gymClass);
      if (!sgfCheck.allowed) {
        setErrorMessage(sgfCheck.reason || 'Your SGF enrollment does not cover this class.');
        return;
      }
    }
    if (isCutoff && !isBooked && !isWaitlisted) {
      setErrorMessage(
        `Booking for this session closed ${cutoffMinutes} minutes before start time. Please see the front desk for walk-in availability.`
      );
      return;
    }

    if (!hasAcceptedBookingPolicy) {
      setErrorMessage('Please accept the class booking terms before continuing.');
      return;
    }

    setIsSubmitting(true);
    setErrorMessage(null);

    // RBAC: Check branch access (Adults multi-branch, Youth home facility only)
    const memberCategory = getMemberCategory(client);
    const hasMultiBranch = Boolean(client?.has_multi_branch_access);
    const clientHomeBranch = client?.branch || client?.homeBranch || '';
    const classBranch = gymClass.branch || (gymClass as any).branchId || (gymClass as any).location || '';

    const branchAllowed = isSessionBranchAllowed(classBranch, clientHomeBranch, hasMultiBranch, memberCategory);
    if (!branchAllowed) {
      setErrorMessage(`Your membership (${memberCategory}) is registered for ${clientHomeBranch || 'your home facility'}. Bookings outside your home branch are restricted.`);
      setIsSubmitting(false);
      return;
    }

    try {
      const token = await auth.currentUser?.getIdToken();
      const action = isWaitlisted || isBooked ? 'leave' : 'join';
      const tenantId = getTenantId();
      const res = await fetch('/api/classes/book', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-tenant-id': tenantId,
          ...(token ? { 'Authorization': `Bearer ${token}` } : {})
        },
        body: JSON.stringify({
          classId: gymClass.id,
          action,
          clientId: client.id,
          tenantId,
          bookingPolicyAccepted: true,
          bookingPolicyVersion: '2026-09-14',
        })
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || "Failed to complete booking. Please try again.");
      }

      // If joining a class, verify success
      if (action === 'join' && !isWaitlisted && !isBooked) {
        // Atomic deduction is now handled by the /api/classes/book endpoint securely!
        console.log("Successfully joined class via atomic transaction.");
      }

      setIsSuccess(true);
      if (onBookingSuccess) onBookingSuccess();
    } catch (err: any) {
      console.error("Booking error:", err);
      setErrorMessage(err.message || "Failed to confirm class. Please try again.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleRequestFrontDeskPass = async () => {
    if (!selectedUpsellPkg) return;
    if (!hasAcceptedBookingPolicy) {
      setErrorMessage('Please accept the class booking terms before requesting a class pass.');
      return;
    }
    setIsRequestingPass(true);
    try {
      await addDoc(collection(db, 'bookingRequests'), {
        clientId: client.id,
        clientName: client.name || 'Member',
        clientPhone: client.phone || '',
        clientEmail: client.email || '',
        classId: gymClass.id,
        className: gymClass.name,
        classDate: (gymClass as any).date || gymClass.startTime?.substring(0, 10),
        classTime: (gymClass as any).time || formatClassTime(),
        packageId: selectedUpsellPkg.id,
        packageName: selectedUpsellPkg.name,
        packagePrice: selectedUpsellPkg.price,
        totalPrice: selectedUpsellPkg.price,
        items: [{
          packageId: selectedUpsellPkg.id,
          packageName: selectedUpsellPkg.name,
          price: selectedUpsellPkg.price,
          quantity: 1,
          sessions: selectedUpsellPkg.sessions || 1
        }],
        type: 'package_booking_request',
        classBookingPolicyAcceptedAt: new Date().toISOString(),
        classBookingPolicyVersion: '2026-09-14',
        status: 'Pending',
        createdAt: new Date().toISOString()
      });
      setPassRequestSuccess(true);
    } catch (err) {
      console.error("Error creating pass request:", err);
      setErrorMessage("Failed to send request. Please contact front desk.");
    } finally {
      setIsRequestingPass(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md max-w-[95vw] rounded-3xl p-6 bg-card border shadow-2xl">
        {isSuccess ? (
          <div className="py-6 text-center space-y-4 animate-in zoom-in-95 duration-300">
            <div className="h-16 w-16 bg-emerald-500/10 text-emerald-500 rounded-full flex items-center justify-center mx-auto border border-emerald-500/20 shadow-lg shadow-emerald-500/10">
              <CheckCircle2 className="h-8 w-8" />
            </div>
            <DialogHeader className="space-y-1">
              <DialogTitle className="text-xl font-black uppercase tracking-tight">
                {isWaitlisted ? 'Waitlist Confirmed!' : 'Booking Confirmed!'}
              </DialogTitle>
              <DialogDescription className="text-xs text-muted-foreground">
                {isWaitlisted 
                  ? `You are in line for ${gymClass.name}. We will notify you if a spot opens up.`
                  : `You're all set for ${gymClass.name} on ${formatClassDate()}.`}
              </DialogDescription>
            </DialogHeader>

            <div className="bg-muted/30 border rounded-2xl p-4 text-left space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">Class</span>
                <span className="font-bold text-foreground">{gymClass.name}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">Branch</span>
                <span className="font-bold text-primary">{gymClass.branch}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">Time</span>
                <span className="font-bold">{formatClassTime()}</span>
              </div>
              {matchingPackage && (
                <div className="flex items-center justify-between pt-2 border-t text-[11px]">
                  <span className="text-muted-foreground">Used Package</span>
                  <span className="font-mono text-emerald-600 dark:text-emerald-400 font-bold">{matchingPackage.packageName}</span>
                </div>
              )}
            </div>

            <Button
              className="w-full h-11 rounded-xl font-bold bg-primary text-primary-foreground shadow-lg hover:bg-primary/90"
              onClick={() => onOpenChange(false)}
            >
              Done
            </Button>
          </div>
        ) : (
          <div className="space-y-5">
            <DialogHeader className="space-y-1.5 text-left">
              <div className="flex items-center gap-2 flex-wrap">
                <Badge variant={gymClass.category === 'Event' ? 'default' : 'secondary'} className="text-[9px] uppercase tracking-wider h-5 px-2">
                  {gymClass.category || 'Class'}
                </Badge>
                <Badge variant="outline" className="text-[10px] font-bold text-primary border-primary/20">
                  {gymClass.branch}
                </Badge>
                {isCutoff && !isBooked && !isWaitlisted && (
                  <Badge variant="outline" className="text-[9px] font-bold text-destructive bg-destructive/10 border-destructive/30">
                    Booking closed (Cutoff was {formatCutoffBadgeText(cutoffMinutes)} prior to class)
                  </Badge>
                )}
              </div>
              <DialogTitle className="text-xl font-black uppercase tracking-tight text-foreground">
                {gymClass.name}
              </DialogTitle>
              <DialogDescription className="text-xs text-muted-foreground">
                Review your session details and package credit balance below.
              </DialogDescription>
            </DialogHeader>

            {/* ── Class Information Card ── */}
            <div className="bg-muted/30 border border-border/50 rounded-2xl p-4 space-y-2.5 text-xs">
              <div className="flex items-center gap-2 text-foreground font-semibold">
                <Calendar className="h-4 w-4 text-primary shrink-0" />
                <span>{formatClassDate()}</span>
              </div>
              <div className="flex items-center gap-2 text-foreground font-semibold">
                <Clock className="h-4 w-4 text-primary shrink-0" />
                <span>{formatClassTime()}</span>
              </div>
              <div className="flex items-center justify-between pt-2 border-t border-border/40 text-muted-foreground text-[11px]">
                <div className="flex items-center gap-1.5">
                  <Users className="h-3.5 w-3.5" />
                  <span>{(gymClass.attendees || []).length} / {gymClass.capacity} Spots Booked</span>
                </div>
                {spotsLeft <= 3 && spotsLeft > 0 && (
                  <Badge className="bg-strike-green/10 text-strike-green border-strike-green/20 text-[9px] font-bold">
                    {spotsLeft} spots left!
                  </Badge>
                )}
                {isFull && (
                  <Badge variant="secondary" className="text-[9px] font-bold text-yellow-600 bg-yellow-500/10">
                    Class Full (Waitlist Open)
                  </Badge>
                )}
              </div>
            </div>

            <div className="border border-amber-500/30 bg-amber-500/5 rounded-xl p-3 space-y-2">
              <div className="flex items-start gap-2">
                <Checkbox
                  id="class-booking-policy"
                  checked={hasAcceptedBookingPolicy}
                  onCheckedChange={(checked) => setHasAcceptedBookingPolicy(checked === true)}
                  className="mt-0.5"
                />
                <Label htmlFor="class-booking-policy" className="text-[11px] leading-relaxed cursor-pointer text-foreground">
                  I accept the class booking terms: cancel at least 2 hours before class for a credit refund. Late cancellations and no-shows keep the used credit; no-shows are recorded on my membership.
                </Label>
              </div>
            </div>

            {/* ── Scenario 1: Member HAS Active Credits ── */}
            {hasActiveCredits ? (
              <div className="space-y-3">
                <div className="bg-emerald-500/10 border border-emerald-500/20 rounded-2xl p-4 space-y-1.5 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5">
                      <Sparkles className="h-3.5 w-3.5" /> Active Package Found
                    </span>
                    <Badge variant="outline" className="border-emerald-500/30 text-emerald-500 text-[10px] font-bold">
                      {matchingPackage?.sessionsRemaining !== undefined 
                        ? `${matchingPackage.sessionsRemaining} Credits Left` 
                        : 'Unlimited Pass'}
                    </Badge>
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    Package: <strong>{matchingPackage?.packageName}</strong>. 1 credit will be used to reserve your spot.
                  </p>
                </div>

                {errorMessage && (
                  <div className="p-3 bg-destructive/10 border border-destructive/20 text-destructive text-xs rounded-xl flex items-center gap-2 font-medium">
                    <AlertTriangle className="h-4 w-4 shrink-0" />
                    <span>{errorMessage}</span>
                  </div>
                )}

                {isCutoff && !isBooked && !isWaitlisted && (
                  <div className="p-3 bg-destructive/10 border border-destructive/20 text-destructive text-xs rounded-xl flex items-start gap-2.5 text-left">
                    <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                    <div className="space-y-0.5">
                      <p className="font-bold">Booking Closed</p>
                      <p className="text-[11px] opacity-90 leading-relaxed">
                        Booking for this session closed {cutoffMinutes} minutes before start time. Please see the front desk for walk-in availability.
                      </p>
                    </div>
                  </div>
                )}

                <div className="flex items-center gap-2 pt-2">
                  <Button
                    variant="outline"
                    className="w-1/3 h-11 rounded-xl text-xs font-bold"
                    onClick={() => onOpenChange(false)}
                    disabled={isSubmitting}
                  >
                    Cancel
                  </Button>
                  <Button
                    className={`w-2/3 h-11 rounded-xl text-xs font-black uppercase tracking-wider ${
                      isCutoff && !isBooked && !isWaitlisted
                        ? 'bg-muted text-muted-foreground cursor-not-allowed border border-border/80'
                        : 'bg-primary text-primary-foreground shadow-lg hover:bg-primary/90'
                    }`}
                    onClick={handleConfirmBooking}
                    disabled={isSubmitting || (isCutoff && !isBooked && !isWaitlisted)}
                  >
                    {isSubmitting ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : isCutoff && !isBooked && !isWaitlisted ? (
                      'Booking Closed'
                    ) : isFull ? (
                      'Join Waitlist'
                    ) : (
                      'Confirm Booking'
                    )}
                  </Button>
                </div>
              </div>
            ) : (
              /* ── Scenario 2: Member NEEDS a Package / 0 Credits ── */
              <div className="space-y-4">
                <div className="bg-amber-500/10 border border-amber-500/25 rounded-2xl p-4 space-y-1.5 text-xs text-left">
                  <div className="flex items-center gap-2 text-amber-600 dark:text-amber-400 font-bold">
                    <AlertTriangle className="h-4 w-4 shrink-0" />
                    <span>No Active Class Package / Credits</span>
                  </div>
                  <p className="text-[11px] text-muted-foreground leading-relaxed">
                    You need a valid class package or session pass to attend this workout at <strong>{gymClass.branch}</strong>. Select an option below:
                  </p>
                </div>

                {isCutoff && !isBooked && !isWaitlisted && (
                  <div className="p-3 bg-destructive/10 border border-destructive/20 text-destructive text-xs rounded-xl flex items-start gap-2.5 text-left">
                    <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                    <div className="space-y-0.5">
                      <p className="font-bold">Booking Window Closed</p>
                      <p className="text-[11px] opacity-90 leading-relaxed">
                        Online booking for this session closed {cutoffMinutes} minutes before start time. Please see the front desk for walk-in availability.
                      </p>
                    </div>
                  </div>
                )}

                {passRequestSuccess ? (
                  <div className="bg-emerald-500/10 border border-emerald-500/20 rounded-2xl p-4 text-center space-y-2">
                    <CheckCircle2 className="h-6 w-6 text-emerald-500 mx-auto" />
                    <p className="text-xs font-bold text-foreground">Pass Request Sent to Front Desk!</p>
                    <p className="text-[10px] text-muted-foreground">
                      Our front desk team has received your request for <strong>{selectedUpsellPkg?.name}</strong> and will reserve your spot.
                    </p>
                    <Button size="sm" variant="outline" className="h-8 text-xs font-bold mt-2" onClick={() => onOpenChange(false)}>
                      Close
                    </Button>
                  </div>
                ) : (
                  <>
                    {/* Recommended Package Selector */}
                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-xs font-bold text-muted-foreground">
                        <span>Select a Package / Pass:</span>
                        {onSwitchToStore && (
                          <button
                            type="button"
                            onClick={() => {
                              if (selectedUpsellPkg) addToCart(selectedUpsellPkg);
                            setIsCartOpen(true);
                            onOpenChange(false);
                              onSwitchToStore(selectedUpsellPkg?.id);
                            }}
                            className="text-primary hover:underline text-[11px] flex items-center gap-1 font-semibold"
                          >
                            View All Packages <ArrowRight className="h-3 w-3" />
                          </button>
                        )}
                      </div>

                      {loadingPackages ? (
                        <div className="py-6 flex items-center justify-center">
                          <Loader2 className="h-5 w-5 animate-spin text-primary" />
                        </div>
                      ) : availablePackages.length === 0 ? (
                        <div className="p-4 border border-dashed rounded-xl text-center text-xs text-muted-foreground">
                          Please visit our store to choose a membership package.
                        </div>
                      ) : (
                        <div className="grid grid-cols-1 gap-2 max-h-48 overflow-y-auto pr-1 no-scrollbar">
                          {availablePackages.map(pkg => {
                            const isSelected = selectedUpsellPkg?.id === pkg.id;
                            return (
                              <div
                                key={pkg.id}
                                onClick={() => setSelectedUpsellPkg(pkg)}
                                className={`p-3 rounded-xl border transition-all cursor-pointer flex items-center justify-between text-xs ${
                                  isSelected 
                                    ? 'bg-primary/10 border-primary shadow-sm ring-1 ring-primary' 
                                    : 'bg-card/60 border-border hover:bg-muted/50'
                                }`}
                              >
                                <div>
                                  <p className="font-extrabold text-foreground uppercase text-[11px]">{pkg.name}</p>
                                  <p className="text-[10px] text-muted-foreground">{pkg.sessions} Sessions • {pkg.expiryDays} Days</p>
                                </div>
                                <div className="text-right">
                                  <span className="font-black text-xs text-primary">{pkg.price.toLocaleString()} LE</span>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    {errorMessage && (
                      <div className="p-3 bg-destructive/10 border border-destructive/20 text-destructive text-xs rounded-xl flex items-center gap-2 font-medium">
                        <AlertTriangle className="h-4 w-4 shrink-0" />
                        <span>{errorMessage}</span>
                      </div>
                    )}

                    {/* Action Buttons for Scenario 2 */}
                    <div className="space-y-2 pt-1">
                      {onSwitchToStore && selectedUpsellPkg && (
                        <Button
                          className="w-full h-11 rounded-xl text-xs font-black uppercase tracking-wider bg-primary text-primary-foreground shadow-lg hover:bg-primary/90 flex items-center justify-center gap-2"
                          onClick={() => {
                            addToCart(selectedUpsellPkg);
                            setIsCartOpen(true);
                            onOpenChange(false);
                            onSwitchToStore(selectedUpsellPkg.id);
                          }}
                        >
                          <ShoppingBag className="h-4 w-4" /> Buy {selectedUpsellPkg.name} ({selectedUpsellPkg.price.toLocaleString()} LE)
                        </Button>
                      )}

                      <Button
                        variant="outline"
                        className="w-full h-10 rounded-xl text-xs font-bold border-border/80 text-muted-foreground hover:text-foreground"
                        onClick={handleRequestFrontDeskPass}
                        disabled={isRequestingPass || !selectedUpsellPkg}
                      >
                        {isRequestingPass ? (
                          <Loader2 className="h-4 w-4 animate-spin mr-2" />
                        ) : (
                          <CreditCard className="h-3.5 w-3.5 mr-2" />
                        )}
                        Request Pass at Front Desk
                      </Button>
                    </div>
                  </>
                )}
              </div>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
