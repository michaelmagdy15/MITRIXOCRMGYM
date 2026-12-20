import React, { useState, useEffect } from 'react';
import { Client } from '../types';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Gift, Coins, ShoppingCart, CheckCircle2, AlertCircle, Sparkles, Clock, Star, Shield, Dumbbell, Coffee, Ticket, Percent, HandFist, Bath as BathIcon, QrCode } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { db } from '../firebase';
import { collection, getDocs, addDoc, query, where, doc, updateDoc } from 'firebase/firestore';
import { getOrCreateCoinsWallet, creditCoins, type CoinsWallet } from '../services/gamificationService';
import { getOrCreateWallet, getTransactionHistory, debitPoints, type PointsWallet, type PointsTransaction } from '../services/pointsService';
import { getPreferredMemberCode } from '../constants';
import { toast } from 'sonner';
import { isTenantInzan } from '../utils/inzanOrg';
import {
  INZAN_LOYALTY_FAQ,
  INZAN_LOYALTY_TIERS,
  INZAN_OFFICIAL_EARNING_ACTIONS,
  computeMemberTenureYears,
  evaluateInzanLoyaltyStatus,
} from '../utils/inzanLoyaltyProgram';
import { format, parseISO } from 'date-fns';

interface Reward {
  id: string;
  name: string;
  description: string;
  icon: string;
  coinsPrice: number;
  partnerName: string;
  type: 'partner' | 'internal';
  quantity: number;
  claimed: number;
  active: boolean;
  expiresAt?: string;
}

interface Redemption {
  id: string;
  memberId: string;
  rewardId: string;
  rewardName: string;
  coinsSpent: number;
  status: 'pending' | 'validated' | 'expired';
  createdAt: string;
}

// Map reward types/names to professional icons
const getRewardIcon = (name: string, type: 'partner' | 'internal') => {
  const n = name.toLowerCase();
  if (n.includes('shake') || n.includes('protein') || n.includes('drink') || n.includes('juice')) return Coffee;
  if (n.includes('guest') || n.includes('pass') || n.includes('friend')) return Ticket;
  if (n.includes('renewal') || n.includes('discount') || n.includes('off') || n.includes('%')) return Percent;
  if (n.includes('towel') || n.includes('service')) return BathIcon;
  if (n.includes('glove') || n.includes('boxing') || n.includes('gear') || n.includes('equipment')) return HandFist;
  if (n.includes('session') || n.includes('class') || n.includes('training')) return Dumbbell;
  if (n.includes('shield') || n.includes('protect')) return Shield;
  if (type === 'partner') return Gift;
  return Sparkles;
};

const DEFAULT_REWARDS: Omit<Reward, 'id'>[] = [
  {
    name: 'Free Protein Shake',
    description: 'Show this at the juice bar and grab any shake you like',
    icon: 'coffee',
    coinsPrice: 50,
    partnerName: 'Juice Bar',
    type: 'internal',
    quantity: 100,
    claimed: 0,
    active: true,
  },
  {
    name: 'Guest Pass (1 Day)',
    description: 'Bring a friend along for a free day at the gym',
    icon: 'ticket',
    coinsPrice: 100,
    partnerName: 'Gym',
    type: 'internal',
    quantity: 50,
    claimed: 0,
    active: true,
  },
  {
    name: '15% Off - Next Renewal',
    description: 'Knock 15% off your next membership renewal',
    icon: 'percent',
    coinsPrice: 200,
    partnerName: 'Gym',
    type: 'internal',
    quantity: 20,
    claimed: 0,
    active: true,
  },
  {
    name: 'Free Towel Service (1 Month)',
    description: 'A month of free towel service - leave yours at home',
    icon: 'towel',
    coinsPrice: 75,
    partnerName: 'Gym',
    type: 'internal',
    quantity: 30,
    claimed: 0,
    active: true,
  },
  {
    name: 'Boxing Gloves Upgrade',
    description: 'Swap to a premium pair of club gloves for your sessions',
    icon: 'boxing-glove',
    coinsPrice: 150,
    partnerName: 'Pro Shop',
    type: 'partner',
    quantity: 10,
    claimed: 0,
    active: true,
  },
];

const RewardIconWrapper = ({ icon: Icon, className = '' }: { icon: React.ComponentType<{ className?: string }>, className?: string }) => (
  <div className={`w-10 h-10 rounded-xl bg-primary/10 flex items-center justify-center text-primary ${className}`}>
    <Icon className="h-5 w-5" />
  </div>
);

export default function MemberRewards({ client }: { client: Client | null }) {
  const isInzanMember = isTenantInzan();
  const [inzanWallet, setInzanWallet] = useState<PointsWallet | null>(null);
  const [inzanTxns, setInzanTxns] = useState<PointsTransaction[]>([]);
  const [inzanVouchers, setInzanVouchers] = useState<
    Array<{
      id: string;
      voucherCode: string;
      rewardKey: string;
      rewardName: string;
      pointsSpent: number;
      status: string;
      createdAt: string;
    }>
  >([]);
  const [redeemingVoucherKey, setRedeemingVoucherKey] = useState<string | null>(null);
  const [activeVoucherModal, setActiveVoucherModal] = useState<{
    voucherCode: string;
    rewardName: string;
    pointsSpent: number;
    status: string;
    createdAt: string;
  } | null>(null);
  const [rewards, setRewards] = useState<Reward[]>([]);
  const [myRedemptions, setMyRedemptions] = useState<Redemption[]>([]);
  const [coinsWallet, setCoinsWallet] = useState<CoinsWallet | null>(null);
  const [loading, setLoading] = useState(true);
  const [redeemingId, setRedeemingId] = useState<string | null>(null);
  const [result, setResult] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [activeTab, setActiveTab] = useState<'shop' | 'my-rewards'>('shop');
  const [selectedReward, setSelectedReward] = useState<Reward | null>(null);

  useEffect(() => {
    if (!client?.id) { setLoading(false); return; }

    if (isInzanMember) {
      Promise.all([
        getOrCreateWallet(client.id).catch(() => null),
        getTransactionHistory(client.id, 30).catch(() => []),
        getDocs(query(collection(db, 'loyaltyRedemptions'), where('memberId', '==', client.id))).catch(() => null),
      ])
        .then(([w, txns, vSnap]) => {
          setInzanWallet(w);
          setInzanTxns(txns as any);
          if (vSnap) {
            const list = vSnap.docs.map((d) => ({ id: d.id, ...(d.data() as any) }));
            list.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
            setInzanVouchers(list);
          }
        })
        .finally(() => setLoading(false));
      return;
    }

    const loadAll = async () => {
      try {
        // Seed default rewards if empty
        const rewardsSnap = await getDocs(collection(db, 'rewards'));
        if (rewardsSnap.empty) {
          for (const r of DEFAULT_REWARDS) {
            await addDoc(collection(db, 'rewards'), r);
          }
        }

        const [rSnap, wallet] = await Promise.all([
          getDocs(collection(db, 'rewards')),
          getOrCreateCoinsWallet(client.id),
        ]);
        
        const rList = rSnap.docs.map(d => ({ id: d.id, ...d.data() } as Reward)).filter(r => r.active);
        rList.sort((a, b) => a.coinsPrice - b.coinsPrice);
        setRewards(rList);
        setCoinsWallet(wallet);

        // Load my redemptions
        const redemptionSnap = await getDocs(
          query(collection(db, 'rewardRedemptions'), where('memberId', '==', client.id))
        );
        const redemptions = redemptionSnap.docs.map(d => ({ id: d.id, ...d.data() } as Redemption));
        redemptions.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        setMyRedemptions(redemptions);
      } catch (err) {
        console.error('Failed to load rewards:', err);
      } finally {
        setLoading(false);
      }
    };
    loadAll();
  }, [client?.id]);

  const handleRedeem = async (reward: Reward) => {
    if (!client?.id || !coinsWallet) return;
    if (coinsWallet.balance < reward.coinsPrice) {
      setResult({ type: 'error', message: `You need ${reward.coinsPrice} coins for this one - you have ${coinsWallet.balance}.` });
      return;
    }

    setRedeemingId(reward.id);
    setResult(null);

    try {
      // Debit coins
      const walletRef = doc(db, 'coinsWallets', client.id);
      const newBalance = coinsWallet.balance - reward.coinsPrice;
      await updateDoc(walletRef, {
        balance: newBalance,
        totalSpent: coinsWallet.totalSpent + reward.coinsPrice,
        lastUpdated: new Date().toISOString(),
      });

      // Log transaction
      await addDoc(collection(db, 'coinsTransactions'), {
        memberId: client.id,
        type: 'debit',
        amount: reward.coinsPrice,
        reason: `Redeemed: ${reward.name}`,
        referenceId: reward.id,
        createdAt: new Date().toISOString(),
      });

      // Create redemption
      await addDoc(collection(db, 'rewardRedemptions'), {
        memberId: client.id,
        rewardId: reward.id,
        rewardName: reward.name,
        coinsSpent: reward.coinsPrice,
        status: 'pending',
        createdAt: new Date().toISOString(),
      });

      // Update claimed count
      const rewardRef = doc(db, 'rewards', reward.id);
      await updateDoc(rewardRef, { claimed: reward.claimed + 1 });

      // Refresh wallet
      setCoinsWallet({ ...coinsWallet, balance: newBalance, totalSpent: coinsWallet.totalSpent + reward.coinsPrice });
      setResult({ type: 'success', message: `"${reward.name}" is yours - show this screen to the front desk and they'll sort you out.` });

      // Refresh redemptions
      const redemptionSnap = await getDocs(
        query(collection(db, 'rewardRedemptions'), where('memberId', '==', client.id))
      );
      setMyRedemptions(redemptionSnap.docs.map(d => ({ id: d.id, ...d.data() } as Redemption)).sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
    } catch (err: any) {
      setResult({ type: 'error', message: err.message || 'Failed to redeem' });
    } finally {
      setRedeemingId(null);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary" />
      </div>
    );
  }

  if (isInzanMember) {
    const pts = Math.max(inzanWallet?.balance || 0, Number((client as any)?.points || 0));
    const tenure = computeMemberTenureYears(client);
    const ev = evaluateInzanLoyaltyStatus(tenure, pts);

    const INZAN_VOUCHER_CATALOG = [
      { key: 'kitchen_shake', name: "Earth's Kitchen Smoothie / Coffee", pointsCost: 50, desc: "Redeem at Earth's Kitchen counter" },
      { key: 'friend_day_pass', name: 'Friend Guest Day Pass', pointsCost: 100, desc: 'Valid for 1 guest visit at reception' },
      { key: 'towel_service', name: 'Monthly Locker Towel Pack', pointsCost: 75, desc: 'Complimentary fresh towel pass' },
      { key: 'inbody_recovery', name: 'InBody + Recovery Lounge Pass', pointsCost: 120, desc: 'Full body scan + recovery access' },
    ];

    const handleRedeemInzanVoucher = async (item: (typeof INZAN_VOUCHER_CATALOG)[number]) => {
      if (!client?.id) return;
      if (pts < item.pointsCost) {
        toast.error(`Need ${item.pointsCost} pts (you have ${pts} pts)`);
        return;
      }
      setRedeemingVoucherKey(item.key);
      try {
        await getOrCreateWallet(client.id);
        await debitPoints(
          client.id,
          item.pointsCost,
          'purchase',
          `Redeemed Voucher: ${item.name}`,
          client.name || client.id,
          item.key
        );
        const voucherCode = `INZ-${Math.random().toString(36).slice(2, 6).toUpperCase()}-${String(Date.now()).slice(-4)}`;
        const nowIso = new Date().toISOString();
        const payload = {
          memberId: client.id,
          memberName: client.name || 'Member',
          memberCode: getPreferredMemberCode(client, true) || client.id,
          tierKey: ev.tierKey || 'member',
          rewardKey: item.key,
          rewardName: item.name,
          pointsSpent: item.pointsCost,
          voucherCode,
          status: 'pending',
          createdAt: nowIso,
        };
        const ref = await addDoc(collection(db, 'loyaltyRedemptions'), payload);
        setInzanVouchers((prev) => [{ id: ref.id, ...payload }, ...prev]);
        setInzanWallet((prev) =>
          prev ? { ...prev, balance: Math.max(0, (prev.balance || pts) - item.pointsCost) } : prev
        );
        setActiveVoucherModal(payload);
        toast.success(`Voucher created! Show QR ${voucherCode} at reception.`);
      } catch (err: any) {
        toast.error(err?.message || 'Could not redeem loyalty points');
      } finally {
        setRedeemingVoucherKey(null);
      }
    };

    return (
      <div className="space-y-5 animate-in fade-in slide-in-from-bottom-4 duration-300">
        {/* Luxury Tier Hero */}
        <Card className="bg-zinc-950 text-white border-amber-500/30 shadow-lg overflow-hidden">
          <CardContent className="p-5 sm:p-6 space-y-5">
            <div className="flex items-start justify-between gap-3 flex-wrap">
              <div>
                <p className="text-[11px] uppercase tracking-[0.2em] text-amber-400 font-bold">
                  INZAN LOYALTY PROGRAM
                </p>
                <h2 className="text-2xl sm:text-3xl font-bold mt-1 tracking-tight">
                  {ev.tierSpec ? `${ev.tierSpec.name} Member` : 'Building Your Tier'}
                </h2>
                <p className="text-xs text-zinc-400 mt-1">
                  Auto-enrolled from day one · Rewarding consistency &amp; community
                </p>
              </div>
              <div className="text-right">
                <p className="text-3xl font-black text-amber-400 tabular-nums">{pts.toLocaleString()}</p>
                <p className="text-[11px] uppercase tracking-wider text-zinc-400">Loyalty Points</p>
              </div>
            </div>

            {/* Active Privileges */}
            <div className="grid grid-cols-3 gap-2.5">
              <div className="p-3 rounded-xl bg-white/5 border border-white/10 text-center">
                <p className="text-[11px] text-zinc-400">PT Discount</p>
                <p className="text-lg font-bold text-amber-400">{ev.discounts.ptPct}%</p>
              </div>
              <div className="p-3 rounded-xl bg-white/5 border border-white/10 text-center">
                <p className="text-[11px] text-zinc-400">Nutrition</p>
                <p className="text-lg font-bold text-amber-400">{ev.discounts.nutritionPct}%</p>
              </div>
              <div className="p-3 rounded-xl bg-white/5 border border-white/10 text-center">
                <p className="text-[11px] text-zinc-400">Physiotherapy</p>
                <p className="text-lg font-bold text-amber-400">{ev.discounts.physioPct}%</p>
              </div>
            </div>

            {/* Dual Goal Gradient Bars */}
            {ev.nextTierSpec ? (
              <div className="space-y-3 pt-1">
                <p className="text-xs font-semibold text-zinc-300">
                  Progress toward <span className="text-amber-400 font-bold">{ev.nextTierSpec.name}</span>
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <div className="flex justify-between text-xs text-zinc-400">
                      <span>Points ({ev.pointsRemaining.toLocaleString()} left)</span>
                      <span className="tabular-nums text-white">{pts.toLocaleString()} / {ev.nextTierSpec.minPoints.toLocaleString()}</span>
                    </div>
                    <div className="h-2.5 rounded-full bg-white/10 overflow-hidden">
                      <div className="h-full bg-amber-400 rounded-full" style={{ width: `${ev.pointsProgressPct}%` }} />
                    </div>
                  </div>
                  <div className="space-y-1">
                    <div className="flex justify-between text-xs text-zinc-400">
                      <span>Membership Time ({ev.monthsRemaining} mo left)</span>
                      <span className="tabular-nums text-white">{ev.tenureYears.toFixed(1)} / {ev.nextTierSpec.minYears} yrs</span>
                    </div>
                    <div className="h-2.5 rounded-full bg-white/10 overflow-hidden">
                      <div className="h-full bg-emerald-400 rounded-full" style={{ width: `${ev.tenureProgressPct}%` }} />
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <p className="text-xs text-amber-300 font-semibold">
                You hold Resident status — the highest tier at INZAN Athletics.
              </p>
            )}
          </CardContent>
        </Card>

        {/* Your Benefits Across All 3 Tiers */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {INZAN_LOYALTY_TIERS.map((tier) => {
            const isCurrent = ev.tierKey === tier.key;
            return (
              <Card key={tier.key} className={`p-4 space-y-2.5 ${isCurrent ? 'ring-2 ring-amber-500/60' : ''}`}>
                <div className="flex items-center justify-between">
                  <p className="font-bold uppercase tracking-wider text-sm" style={{ color: tier.accentHex }}>{tier.name}</p>
                  {isCurrent && <Badge className="bg-amber-500 text-black text-[10px]">Current</Badge>}
                </div>
                <p className="text-xs text-muted-foreground">{tier.minYears} Year{tier.minYears > 1 ? 's' : ''} + {tier.minPoints.toLocaleString()} Points</p>
                <ul className="space-y-1 text-xs">
                  {tier.perks.map((p) => (
                    <li key={p} className="flex items-start gap-1.5">
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500 shrink-0 mt-0.5" />
                      <span>{p}</span>
                    </li>
                  ))}
                </ul>
              </Card>
            );
          })}
        </div>

        {/* 12 Official Ways to Earn */}
        <Card className="p-4 sm:p-5 space-y-3">
          <div>
            <h3 className="font-bold text-base">12 Ways to Earn Points</h3>
            <p className="text-xs text-muted-foreground">Every class, milestone, session, and referral counts.</p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {INZAN_OFFICIAL_EARNING_ACTIONS.map((a) => (
              <div key={a.key} className="p-3 rounded-xl border bg-muted/25 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-xs font-semibold truncate">{a.label}</p>
                  <p className="text-[11px] text-muted-foreground truncate">{a.frequencyLabel}</p>
                </div>
                <Badge variant="outline" className="text-amber-600 dark:text-amber-300 border-amber-500/30 font-bold shrink-0">
                  +{a.points}
                </Badge>
              </div>
            ))}
          </div>
        </Card>

        {/* Recent Points Activity + FAQ */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <Card className="p-4 space-y-2.5">
            <h3 className="font-bold text-sm">Recent Points History</h3>
            {inzanTxns.length === 0 ? (
              <p className="text-xs text-muted-foreground py-3">Show up, attend classes, and refer friends — your points ledger starts right away.</p>
            ) : (
              inzanTxns.slice(0, 8).map((t, i) => (
                <div key={t.id || i} className="p-2.5 rounded-lg bg-muted/30 flex items-center justify-between text-xs">
                  <span className="truncate pr-2">{t.description}</span>
                  <span className="font-bold text-emerald-600 dark:text-emerald-400 shrink-0">
                    {t.type === 'credit' ? '+' : '-'}{t.amount} pts
                  </span>
                </div>
              ))
            )}
          </Card>

          <Card className="p-4 space-y-2.5">
            <h3 className="font-bold text-sm">Member FAQ</h3>
            {INZAN_LOYALTY_FAQ.map((f) => (
              <div key={f.q} className="text-xs space-y-0.5">
                <p className="font-semibold">{f.q}</p>
                <p className="text-muted-foreground">{f.a}</p>
              </div>
            ))}
          </Card>
        </div>

        {/* Redeem Loyalty Points -> Verifiable QR Vouchers */}
        <Card className="p-4 sm:p-5 space-y-3 border-amber-500/30">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div>
              <h3 className="font-bold text-base flex items-center gap-1.5">
                <QrCode className="h-4 w-4 text-amber-500" />
                Redeem Points for QR Vouchers
              </h3>
              <p className="text-xs text-muted-foreground">
                Swap your points for verified club vouchers — show the QR code at reception or Earth&apos;s Kitchen.
              </p>
            </div>
            <Badge variant="outline" className="font-bold text-amber-600 dark:text-amber-300 border-amber-500/40">
              {pts.toLocaleString()} pts available
            </Badge>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {INZAN_VOUCHER_CATALOG.map((item) => {
              const affordable = pts >= item.pointsCost;
              return (
                <div
                  key={item.key}
                  className="p-3.5 rounded-2xl border bg-muted/25 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <p className="font-bold text-xs sm:text-sm truncate">{item.name}</p>
                    <p className="text-[11px] text-muted-foreground truncate">{item.desc}</p>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    disabled={!affordable || redeemingVoucherKey === item.key}
                    onClick={() => void handleRedeemInzanVoucher(item)}
                    className="h-9 px-3 text-xs font-bold shrink-0"
                  >
                    {redeemingVoucherKey === item.key ? 'Creating...' : `${item.pointsCost} pts`}
                  </Button>
                </div>
              );
            })}
          </div>

          {inzanVouchers.length > 0 && (
            <div className="pt-2 border-t space-y-2">
              <p className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                My Active Vouchers ({inzanVouchers.length})
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {inzanVouchers.slice(0, 6).map((v) => (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => setActiveVoucherModal(v)}
                    className="p-3 rounded-xl border bg-card hover:border-amber-500/50 text-left flex items-center justify-between gap-2 transition cursor-pointer"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-bold truncate">{v.rewardName}</p>
                      <p className="text-[11px] font-mono text-amber-600 dark:text-amber-400">
                        {v.voucherCode} · {v.status === 'validated' ? 'Claimed ✓' : 'Show at Desk'}
                      </p>
                    </div>
                    <QrCode className="h-5 w-5 text-amber-500 shrink-0" />
                  </button>
                ))}
              </div>
            </div>
          )}
        </Card>

        {activeVoucherModal && client && (
          <Dialog open onOpenChange={(o) => !o && setActiveVoucherModal(null)}>
            <DialogContent className="max-w-sm rounded-3xl text-center">
              <DialogHeader>
                <DialogTitle>{activeVoucherModal.rewardName}</DialogTitle>
                <DialogDescription>
                  Show this QR code to INZAN reception or Earth&apos;s Kitchen to claim.
                </DialogDescription>
              </DialogHeader>
              <div className="flex flex-col items-center justify-center gap-3 py-3">
                <div className="p-4 bg-white rounded-2xl border shadow-sm">
                  <QRCodeSVG
                    value={`INZAN_LOYALTY_VOUCHER:${activeVoucherModal.voucherCode}:${client.id}:${activeVoucherModal.rewardName}`}
                    size={180}
                  />
                </div>
                <p className="text-lg font-black font-mono tracking-wider text-amber-600 dark:text-amber-400">
                  {activeVoucherModal.voucherCode}
                </p>
                <Badge variant={activeVoucherModal.status === 'validated' ? 'default' : 'outline'}>
                  {activeVoucherModal.status === 'validated' ? 'Verified & Claimed' : 'Ready to Claim (-' + activeVoucherModal.pointsSpent + ' pts)'}
                </Badge>
              </div>
            </DialogContent>
          </Dialog>
        )}
      </div>
    );
  }

  const statusConfig: Record<string, { bg: string; text: string; border: string; icon: React.ComponentType<{ className?: string }> }> = {
    pending: { bg: 'bg-strike-green/10', text: 'text-strike-green', border: 'border-strike-green/25', icon: Clock },
    validated: { bg: 'bg-emerald-500/10', text: 'text-emerald-600', border: 'border-emerald-200/50', icon: CheckCircle2 },
    expired: { bg: 'bg-zinc-500/10', text: 'text-zinc-500', border: 'border-zinc-200/50', icon: AlertCircle },
  };

  const formatDate = (dateStr: string) => {
    try { return format(parseISO(dateStr), 'dd MMM yyyy, h:mm a'); } catch { return ''; }
  };

  return (
    <div className="space-y-5 animate-in fade-in slide-in-from-bottom-4 duration-300">
      {/* ─── Coins Balance Header ─── */}
      <Card className="border-primary/20 bg-primary/5 shadow-sm">
        <CardContent className="p-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="w-12 h-12 rounded-xl bg-primary/10 flex items-center justify-center">
                <Coins className="h-6 w-6 text-primary" />
              </div>
              <div>
                <p className="text-xs font-bold uppercase tracking-wider text-primary">Your Coins</p>
                <div className="flex items-center baseline gap-1.5">
                  <span className="text-3xl font-black font-mono text-foreground">{coinsWallet?.balance || 0}</span>
                  <Coins className="h-5 w-5 text-primary" />
                </div>
              </div>
            </div>
            <div className="text-right">
              <p className="text-[11px] text-muted-foreground">Earn them by checking in, keeping your streak and grabbing badges</p>
              <p className="text-[10px] font-medium text-muted-foreground mt-0.5">
                Earned in total: <span className="font-mono text-foreground">{coinsWallet?.totalEarned || 0}</span>
              </p>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* ─── Tab Switcher ─── */}
      <div className="flex gap-1 bg-muted/50 rounded-xl p-1">
        {(['shop', 'my-rewards'] as const).map(tab => (
          <button
            key={tab}
            onClick={() => setActiveTab(tab)}
            className={`flex-1 py-2.5 rounded-lg text-xs font-bold capitalize transition-all flex items-center justify-center gap-1.5 ${
              activeTab === tab 
                ? 'bg-card shadow-sm text-foreground' 
                : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            {tab === 'shop' ? (
              <>
                <ShoppingCart className="h-3.5 w-3.5" />
                Shop
              </>
            ) : (
              <>
                <Gift className="h-3.5 w-3.5" />
                My Picks
              </>
            )}
          </button>
        ))}
      </div>

      {result && (
        <div className={`flex items-center gap-2 p-3 rounded-xl text-xs font-medium border ${
          result.type === 'success' 
            ? 'bg-strike-green/10 text-strike-green border-strike-green/25' 
            : 'bg-secondary text-muted-foreground border-border'
        }`}>
          {result.type === 'success' ? <CheckCircle2 className="h-4 w-4 shrink-0" /> : <AlertCircle className="h-4 w-4 shrink-0" />}
          {result.message}
        </div>
      )}

      {/* ─── Rewards Shop ─── */}
      {activeTab === 'shop' && (
        <div className="space-y-3">
          {rewards.map(reward => {
            const canAfford = (coinsWallet?.balance || 0) >= reward.coinsPrice;
            const isOutOfStock = reward.claimed >= reward.quantity;
            const IconComponent = getRewardIcon(reward.name, reward.type);
            
            return (
              <Card 
                key={reward.id} 
                className={`border overflow-hidden transition-all hover:shadow-md ${
                  !canAfford || isOutOfStock ? 'opacity-50' : ''
                }`}
              >
                <CardContent className="p-4">
                  <div className="flex items-start gap-4">
                    <RewardIconWrapper icon={IconComponent} />
                    
                    <div className="flex-1 min-w-0">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex-1 min-w-0">
                          <h3 className="text-sm font-bold text-foreground truncate">{reward.name}</h3>
                          <p className="text-[11px] text-muted-foreground mt-0.5 leading-relaxed">{reward.description}</p>
                        </div>
                        <Badge variant="outline" className="text-[9px] font-bold shrink-0 ml-2">
                          {reward.type === 'partner' ? reward.partnerName : 'At the gym'}
                        </Badge>
                      </div>

                      <div className="flex items-center justify-between mt-4 pt-3 border-t">
                        <div className="flex items-center gap-2 text-primary">
                          <Coins className="h-4 w-4" />
                          <span className="text-lg font-black font-mono">{reward.coinsPrice}</span>
                          <span className="text-[10px] text-muted-foreground">
                            {reward.quantity - reward.claimed} left
                          </span>
                        </div>
                        <Button
                          size="sm"
                          className="h-9 text-xs font-bold px-4"
                          disabled={!canAfford || isOutOfStock || redeemingId === reward.id}
                          onClick={() => handleRedeem(reward)}
                        >
                          {redeemingId === reward.id ? (
                            <> <span className="animate-spin mr-1">⏳</span> Redeeming... </>
                          ) : isOutOfStock ? (
                            'Sold Out'
                          ) : !canAfford ? (
                            'Not enough coins'
                          ) : (
                            'Redeem'
                          )}
                        </Button>
                      </div>
                    </div>
                  </div>
                </CardContent>
              </Card>
            );
          })}

          {rewards.length === 0 && (
            <Card className="border-dashed bg-muted/20">
              <CardContent className="py-10 text-center text-xs text-muted-foreground">
                <Gift className="h-8 w-8 mx-auto opacity-20 mb-2" />
                Nothing in the shop yet - check back soon.
              </CardContent>
            </Card>
          )}
        </div>
      )}

      {/* ─── My Picks ─── */}
      {activeTab === 'my-rewards' && (
        <div className="space-y-2">
          {myRedemptions.length === 0 ? (
            <Card className="border-dashed bg-muted/20">
              <CardContent className="py-10 text-center text-xs text-muted-foreground">
                <Gift className="h-8 w-8 mx-auto opacity-20 mb-2" />
                You haven't redeemed anything yet - your picks will show up here.
              </CardContent>
            </Card>
          ) : (
            myRedemptions.map(r => {
              const config = statusConfig[r.status] || statusConfig.pending || { bg: 'bg-zinc-500/10', text: 'text-zinc-500', border: 'border-zinc-200/50', icon: Clock };
              const StatusIcon = config.icon;
              
              return (
                <Card key={r.id} className="border overflow-hidden">
                  <CardContent className="p-3">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-3">
                        <div className={`w-10 h-10 rounded-xl ${config.bg} flex items-center justify-center`}>
                          <StatusIcon className={`h-5 w-5 ${config.text}`} />
                        </div>
                        <div>
                          <p className="text-sm font-bold text-foreground">{r.rewardName}</p>
                          <p className="text-[10px] text-muted-foreground font-mono mt-0.5">
                            {formatDate(r.createdAt)}
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <Badge className={`${config.bg} ${config.text} ${config.border} text-[9px] font-bold`}>
                          {r.status === 'validated' ? 'Done' : r.status === 'pending' ? 'Awaiting desk' : 'Expired'}
                        </Badge>
                        <span className="text-sm font-black text-muted-foreground font-mono">-{r.coinsSpent}</span>
                        <Coins className="h-4 w-4 text-muted-foreground" />
                      </div>
                    </div>
                  </CardContent>
                </Card>
              );
            })
          )}
        </div>
      )}

      {/* ─── Reward Detail Dialog ─── */}
      {selectedReward && (
        <Dialog open onOpenChange={(open) => !open && setSelectedReward(null)}>
          <DialogContent className="max-w-sm">
            <DialogHeader>
              <RewardIconWrapper icon={getRewardIcon(selectedReward.name, selectedReward.type)} className="mx-auto mb-3 w-14 h-14" />
              <DialogTitle className="text-center">{selectedReward.name}</DialogTitle>
              <DialogDescription className="text-center">
                {selectedReward.description}
              </DialogDescription>
            </DialogHeader>
            <div role="separator" className="my-4 border-t" />
            <div className="space-y-3 text-sm">
              <div className="flex justify-between">
                <span className="text-muted-foreground">Cost</span>
                <span className="font-bold flex items-center gap-1">
                  <Coins className="h-4 w-4" /> {selectedReward.coinsPrice}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">From</span>
                <span className="font-medium">{selectedReward.type === 'partner' ? selectedReward.partnerName : 'the gym'}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">In stock</span>
                <span className="font-medium">{selectedReward.quantity - selectedReward.claimed} left</span>
              </div>
            </div>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}