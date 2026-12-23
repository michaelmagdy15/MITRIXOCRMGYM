import React from 'react';
import { Client } from '../types';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { format, parseISO, differenceInDays } from 'date-fns';
import { safeFormatDate } from '../utils/dateUtils';
import { Calendar, CheckCircle2, AlertTriangle, PlayCircle, PauseCircle, Package, ShoppingBag, Clock } from 'lucide-react';
import { db } from '../firebase';
import { collection, query, where, getDocs, addDoc } from 'firebase/firestore';
import { toast } from 'sonner';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { validateFutureFreezeStartDate } from '../utils/inzanCoachRules';
import { getTenantId } from '../firebase';
import { useAppContext } from '../context';
import { useLanguage } from '../contexts/LanguageContext';

export default function MemberPackages({ client, onSwitchToStore, onBookSession }: { 
  client: Client | null; 
  onSwitchToStore?: () => void;
  onBookSession?: (pkg?: any) => void;
}) {
  const { branding } = useAppContext();
  const { language } = useLanguage();
  const isAr = language === 'ar';
  const isInzan = React.useMemo(() => {
    const tid = getTenantId().toLowerCase();
    return tid.includes('inzan') || (branding?.companyName || '').toLowerCase().includes('inzan');
  }, [branding?.companyName]);

  const todayYmd = new Date().toISOString().slice(0, 10);
  const [pendingRequests, setPendingRequests] = React.useState<any[]>([]);
  const [loadingPending, setLoadingPending] = React.useState(true);
  const [freezingPkgId, setFreezingPkgId] = React.useState<string | null>(null);
  const [freezeStartDate, setFreezeStartDate] = React.useState<string>(todayYmd);

  React.useEffect(() => {
    if (!client?.id) {
      setLoadingPending(false);
      return;
    }
    const q = query(
      collection(db, 'bookingRequests'),
      where('clientId', '==', client.id),
      where('status', '==', 'Pending')
    );
    getDocs(q).then((snap) => {
      const list = snap.docs.map(doc => ({ id: doc.id, ...doc.data() }));
      setPendingRequests(list);
    }).catch((err) => {
      console.error("Error loading pending requests:", err);
    }).finally(() => {
      setLoadingPending(false);
    });
  }, [client?.id]);

  if (!client) return null;

  const packages = client.packages || [];

  // Group packages by status
  const activePkgs = packages.filter(p => p.status === 'Active');
  const pastPkgs = packages.filter(p => p.status !== 'Active');

  const formatOptionalDate = (dateStr?: string) => safeFormatDate(dateStr, 'dd MMM yyyy', 'N/A');

  const handleRequestFreeze = async (pkg: any) => {
    if (!client) return;
    const validation = validateFutureFreezeStartDate(freezeStartDate);
    if (!validation.valid) {
      toast.error(validation.reason || 'Freeze start date cannot be in the past.');
      return;
    }
    setFreezingPkgId(pkg.id);
    try {
      await addDoc(collection(db, 'bookingRequests'), {
        clientId: client.id,
        clientName: client.name || 'Unknown',
        clientEmail: client.email || '',
        clientPhone: client.phone || '',
        packageId: pkg.id,
        packageName: pkg.packageName,
        requestedStartDate: freezeStartDate,
        type: 'freeze',
        status: 'Pending',
        createdAt: new Date().toISOString()
      });
      // Optionally reload pending requests or show success
      const q = query(
        collection(db, 'bookingRequests'),
        where('clientId', '==', client.id),
        where('status', '==', 'Pending')
      );
      const snap = await getDocs(q);
      const list = snap.docs.map(doc => ({ id: doc.id, ...doc.data() }));
      setPendingRequests(list);
      toast.success('Freeze request submitted successfully. Gym staff will review your request.');
    } catch (err: any) {
      console.error("Failed to request freeze:", err);
      toast.error(err?.message || "Failed to submit freeze request. Please contact front desk.");
    } finally {
      setFreezingPkgId(null);
    }
  };

  // Helper to render package info
  const renderPackageCard = (pkg: any) => {
    const isUnlimited = pkg.sessionsTotal === 'unlimited' || !pkg.sessionsTotal;
    const total = typeof pkg.sessionsTotal === 'number' ? pkg.sessionsTotal : 0;
    const remaining = typeof pkg.sessionsRemaining === 'number' ? pkg.sessionsRemaining : 0;
    const attended = Math.max(0, total - remaining);
    
    // Progress is of attended sessions
    const progressPercent = total > 0 ? (attended / total) * 100 : 0;

    // Days remaining calculations
    let daysRemaining: number | null = null;
    let isExpiredByDate = false;
    if (pkg.endDate) {
      try {
        const end = parseISO(pkg.endDate);
        daysRemaining = differenceInDays(end, new Date());
        if (daysRemaining < 0) {
          isExpiredByDate = true;
        }
      } catch {
        // ignore
      }
    }

    return (
      <Card key={pkg.id} className="border bg-card/40 hover:bg-card/70 transition-colors shadow-sm overflow-hidden">
        {/* Top Accent Strip */}
        <div className={`h-1 w-full ${
          pkg.status === 'Active' 
            ? pkg.isOnHold ? 'bg-strike-green' : 'bg-primary'
            : 'bg-muted'
        }`} />

        <CardContent className="p-5 space-y-4">
          <div className="flex justify-between items-start">
            <div className="space-y-1">
              <h4 className="text-sm font-bold leading-none tracking-tight">{pkg.packageName}</h4>
              <p className="text-[10px] text-muted-foreground flex items-center gap-1 mt-1">
                <Calendar className="h-3 w-3" />
                {formatOptionalDate(pkg.startDate)} — {formatOptionalDate(pkg.endDate)}
              </p>
            </div>
            
            <div className="flex flex-col items-end gap-1">
              {pkg.status === 'Active' ? (
                pkg.isOnHold ? (
                  <Badge className="bg-strike-green/10 text-strike-green hover:bg-strike-green/20 border-strike-green/20 text-[10px] flex items-center gap-1">
                    <PauseCircle className="h-3 w-3" /> {isAr ? 'موقوفة' : 'Hold'}
                  </Badge>
                ) : (
                  <Badge className="bg-emerald-500/10 text-emerald-500 hover:bg-emerald-500/20 border-emerald-500/20 text-[10px] flex items-center gap-1">
                    <PlayCircle className="h-3 w-3" /> {isAr ? 'نشطة' : 'Active'}
                  </Badge>
                )
              ) : (
                <Badge variant="secondary" className="text-[10px] opacity-70">
                  {isAr ? (pkg.status === 'Expired' ? 'منتهية' : pkg.status === 'Hold' ? 'موقوفة' : pkg.status) : pkg.status}
                </Badge>
              )}
            </div>
          </div>

          {pkg.status === 'Active' && !pkg.isOnHold && (
            <div className="flex flex-wrap items-center justify-end gap-2">
              {onBookSession && (remaining > 0 || isUnlimited) && (
                <Button 
                  size="sm" 
                  className="h-7 text-[10px] bg-primary text-primary-foreground hover:bg-primary/90 gap-1 font-bold shadow-xs cursor-pointer"
                  onClick={() => onBookSession(pkg)}
                >
                  <Calendar className="h-3 w-3" /> {isAr ? 'احجز حصة' : 'Book Session'}
                </Button>
              )}
              {!(pendingRequests.some(r => r.packageId === pkg.id && r.type === 'freeze')) && (pkg.freezeCount || 0) === 0 && (
                <div className="flex items-center gap-1.5">
                  <Label className="text-[10px] text-muted-foreground whitespace-nowrap">{isAr ? 'البدء:' : 'Start:'}</Label>
                  <Input
                    type="date"
                    min={todayYmd}
                    value={freezeStartDate}
                    onChange={(e) => setFreezeStartDate(e.target.value)}
                    className="h-7 w-32 text-[10px] px-1.5"
                    aria-label="Freeze start date"
                  />
                </div>
              )}
              <Button 
                variant="outline" 
                size="sm" 
                className="h-7 text-[10px] border-primary/20 text-primary hover:bg-primary/10 gap-1"
                disabled={freezingPkgId === pkg.id || (pkg.freezeCount || 0) > 0 || pendingRequests.some(r => r.packageId === pkg.id && r.type === 'freeze')}
                onClick={() => handleRequestFreeze(pkg)}
              >
                <PauseCircle className="h-3 w-3" /> 
                {pendingRequests.some(r => r.packageId === pkg.id && r.type === 'freeze') 
                  ? (isAr ? 'تم طلب التجميد' : 'Freeze Requested')
                  : (pkg.freezeCount || 0) > 0 
                    ? (isAr ? 'مجمدة مسبقاً' : 'Already Frozen')
                    : (isAr ? 'طلب تجميد (7 أيام)' : 'Request Freeze (7 Days)')}
              </Button>
            </div>
          )}

          {/* Sessions details with Progress Bar */}
          {!isUnlimited && pkg.status === 'Active' && (
            <div className="space-y-2">
              <div className="flex justify-between text-xs font-semibold">
                <span className="text-muted-foreground">{isAr ? 'الحصص المستخدمة' : 'Sessions Used'}</span>
                <span>{attended} / {total}</span>
              </div>
              <Progress value={progressPercent} className="h-2 bg-muted [&>div]:bg-primary" />
              <div className="flex justify-between text-[10px] text-muted-foreground font-mono">
                <span>{isAr ? `متبقي ${remaining} حصة` : `${remaining} sessions remaining`}</span>
                {daysRemaining !== null && (
                  <span className={daysRemaining <= 5 ? 'text-strike-green font-semibold' : ''}>
                    {isExpiredByDate 
                      ? (isAr ? 'منتهية' : 'Expired')
                      : daysRemaining === 0 
                        ? (isAr ? 'تنتهي اليوم' : 'Expires today')
                        : (isAr ? `متبقي ${daysRemaining} يوم` : `${daysRemaining} days left`)
                    }
                  </span>
                )}
              </div>
              {isInzan && remaining > 0 && (pkg.isPT === true || /\bpt\b|personal\s*train|private/i.test(String(pkg.packageName || ''))) && (
                <div className="mt-2 rounded-lg border border-emerald-500/25 bg-emerald-500/5 px-3 py-2 text-[11px] text-muted-foreground leading-relaxed">
                  <span className="font-semibold text-emerald-600 dark:text-emerald-400">Schedule your {remaining} remaining PT session{remaining === 1 ? '' : 's'}:</span>{' '}
                  Book slots directly with your coach before expiry. Free cancellation up to 24 hours before a scheduled session; cancellations under 24 hours or no-shows deduct 1 session.
                </div>
              )}
            </div>
          )}

          {isUnlimited && pkg.status === 'Active' && (
            <div className="space-y-1 bg-emerald-500/5 border border-emerald-500/10 rounded-xl p-3 flex items-center justify-between">
              <div>
                <p className="text-xs font-bold text-emerald-600 dark:text-emerald-400">{isAr ? 'باقة تدريب جماعي (GT)' : 'GT Membership Package'}</p>
                <p className="text-[10px] text-muted-foreground mt-0.5">{isAr ? 'دخول غير محدود للحصص الجماعية' : 'Access to unlimited group classes'}</p>
              </div>
              {daysRemaining !== null && (
                <div className="text-right">
                  <p className="text-xs font-bold text-foreground">
                    {isExpiredByDate ? (isAr ? 'منتهية' : 'Expired') : daysRemaining === 0 ? (isAr ? 'اليوم' : 'Today') : (isAr ? `${daysRemaining} يوم` : `${daysRemaining} days`)}
                  </p>
                  <p className="text-[9px] text-muted-foreground">{isAr ? 'متبقي' : 'Remaining'}</p>
                </div>
              )}
            </div>
          )}

          {/* Package Hold Detail */}
          {pkg.status === 'Active' && pkg.isOnHold && pkg.holdReason && (
            <div className="bg-secondary/50 border border-border rounded-xl p-3 flex items-start gap-2 animate-in fade-in">
              <AlertTriangle className="h-4 w-4 text-muted-foreground shrink-0 mt-0.5" />
              <div>
                <p className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">On Hold</p>
                <p className="text-xs text-muted-foreground mt-0.5">{pkg.holdReason}</p>
              </div>
            </div>
          )}

          {/* Past package details (Simplified) */}
          {pkg.status !== 'Active' && (
            <div className="flex justify-between text-xs text-muted-foreground border-t pt-2.5 font-medium">
              <span>{isUnlimited ? (isAr ? 'عضوية غير محدودة' : 'Unlimited Membership') : (isAr ? `باقة ${total} حصة` : `${total} Sessions Package`)}</span>
              <span className="flex items-center gap-1">
                <CheckCircle2 className="h-3.5 w-3.5 text-muted-foreground/60" /> {isAr ? 'مكتملة' : 'Complete'}
              </span>
            </div>
          )}
        </CardContent>
      </Card>
    );
  };

  return (
    <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-300">
      <div>
        <h2 className="text-xl font-bold tracking-tight">{isAr ? 'باقاتي' : 'My Packages'}</h2>
        <p className="text-xs text-muted-foreground mt-0.5">{isAr ? 'تابع عضوياتك ورصيد حصصك وتواريخ الانتهاء.' : 'Track your memberships, training credits, and expiration dates.'}</p>
      </div>

      {/* Pending Requests */}
      {!loadingPending && pendingRequests.length > 0 && (
        <div className="space-y-3 animate-in fade-in duration-300">
          <h3 className="text-xs font-extrabold uppercase tracking-widest text-muted-foreground flex items-center gap-1.5">
            <Clock className="h-4 w-4 text-muted-foreground" /> {isAr ? 'طلبات الباقات المعلقة' : 'Pending Package Requests'}
          </h3>
          <div className="space-y-3">
            {pendingRequests.map((req) => (
              <Card key={req.id} className="border border-border bg-secondary/40 hover:bg-secondary/60 transition-colors shadow-sm overflow-hidden">
                <div className="h-1 w-full bg-muted-foreground/30" />
                <CardContent className="p-4 space-y-3">
                  <div className="flex justify-between items-start">
                    <div className="space-y-1">
                      <h4 className="text-sm font-bold text-foreground">
                        {req.items && req.items.length > 0 
                          ? req.items.map((i: any) => `${i.quantity}x ${i.packageName}`).join(', ') 
                          : 'Package Purchase Request'}
                      </h4>
                      <p className="text-[10px] text-muted-foreground">
                        Requested on {safeFormatDate(req.createdAt, 'dd MMM yyyy HH:mm', 'N/A')}
                      </p>
                    </div>
                    <Badge className="bg-strike-green/15 text-strike-green border-strike-green/25 text-[10px]">
                      Awaiting Payment
                    </Badge>
                  </div>
                  <div className="flex justify-between items-center text-xs border-t border-border pt-2.5">
                    <span className="text-muted-foreground">Payment Method: {req.paymentMethod}</span>
                    <span className="font-bold text-strike-green">
                      {req.totalPrice?.toLocaleString()} EGP
                    </span>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        </div>
      )}

      {/* Active Packages */}
      <div className="space-y-3">
        <h3 className="text-xs font-extrabold uppercase tracking-widest text-primary flex items-center gap-1.5">
          <Package className="h-4 w-4 text-primary" /> {isAr ? 'الاشتراكات النشطة' : 'Active Subscriptions'}
        </h3>
        {activePkgs.length > 0 ? (
          <div className="space-y-3">
            {activePkgs.map(renderPackageCard)}
            {onSwitchToStore && (
              <Button 
                onClick={onSwitchToStore}
                variant="outline" 
                className="w-full border-dashed border-primary/30 text-primary hover:bg-primary/5 flex items-center justify-center gap-2 h-11 rounded-xl text-xs font-bold uppercase tracking-wider"
              >
                <ShoppingBag className="h-4 w-4" /> {isAr ? 'شراء باقة حصص جديدة' : 'Buy Another Session Package'}
              </Button>
            )}
          </div>
        ) : (
          <Card className="border-dashed bg-muted/20">
            <CardContent className="py-8 flex flex-col items-center gap-4 text-center">
              <p className="text-muted-foreground text-xs italic">
                {isAr ? 'لا توجد باقات نشطة حالياً. قم بشراء أو تجديد باقة أونلاين أو في الفرع.' : 'No active packages found. Purchase or renew a package online or at the branch.'}
              </p>
              {onSwitchToStore && (
                <Button 
                  onClick={onSwitchToStore}
                  className="bg-primary text-primary-foreground font-extrabold uppercase tracking-wider rounded-xl h-10 px-6 text-xs flex items-center gap-2 shadow-md shadow-primary/10"
                >
                  <ShoppingBag className="h-4 w-4" /> {isAr ? 'تصفح باقات الحصص' : 'Shop Session Packages'}
                </Button>
              )}
            </CardContent>
          </Card>
        )}
      </div>

      {/* Package History */}
      {pastPkgs.length > 0 && (
        <div className="space-y-3">
          <h3 className="text-xs font-extrabold uppercase tracking-widest text-muted-foreground">{isAr ? 'السجل' : 'History'}</h3>
          <div className="space-y-3">
            {pastPkgs.map(renderPackageCard)}
          </div>
        </div>
      )}
    </div>
  );
}
