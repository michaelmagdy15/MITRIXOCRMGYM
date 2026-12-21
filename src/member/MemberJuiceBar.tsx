import React, { useState, useEffect, useMemo } from 'react';
import { motion } from 'motion/react';
import { Client, JuiceBarOrder } from '../types';
import { db, getTenantId } from '../firebase';
import { collection, query, where, onSnapshot, addDoc, doc, updateDoc } from 'firebase/firestore';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  ShoppingCart,
  Plus,
  Minus,
  Clock,
  CheckCircle2,
  Trash2,
  ArrowRight,
  Search,
  Sparkles,
  Flame,
  Wallet,
  Coins,
  X,
  ChevronDown,
  ChevronUp,
  CupSoda,
} from 'lucide-react';
import { format } from 'date-fns';
import { toast } from 'sonner';
import { useLanguage } from '../contexts/LanguageContext';
import { triggerHaptic } from '../utils/haptics';
import {
  getOrCreateWallet,
  spendCashBalance,
  debitPoints,
  awardSpendLoyaltyForPayment,
  type PointsWallet,
} from '../services/pointsService';
import {
  EARTHS_KITCHEN_CATEGORIES,
  OAT_BAR_BUILDER_OPTIONS,
  EarthsKitchenCategory,
  type EarthsKitchenTag,
} from '../data/earthsKitchenMenu';
import {
  computeCartMacros,
  getSmartKitchenRecommendations,
  mergeEarthsKitchenMenu,
  type EarthsKitchenMenuConfig,
  type KitchenGoalMode,
} from '../utils/earthsKitchenConfig';

const STATUS_STYLES: Record<string, { badge: string; text: string }> = {
  Pending: { badge: 'bg-amber-500/10 text-amber-500 border-amber-500/25', text: 'Order Received' },
  Preparing: { badge: 'bg-blue-500/10 text-blue-500 border-blue-500/25', text: 'Preparing in Kitchen' },
  Ready: { badge: 'bg-emerald-500/10 text-emerald-500 border-emerald-500/25 animate-pulse', text: 'Ready for Pickup!' },
  Completed: { badge: 'bg-zinc-500/10 text-zinc-400 border-zinc-500/20', text: 'Picked Up / Done' },
  Cancelled: { badge: 'bg-secondary text-muted-foreground border-border', text: 'Cancelled' },
};

export default function MemberJuiceBar({ client }: { client: Client | null }) {
  const { t } = useLanguage();

  // Declare all state hooks first to avoid TDZ issues on minified bundles
  const [activeView, setActiveView] = useState<'menu' | 'orders'>('menu');
  const [orders, setOrders] = useState<JuiceBarOrder[]>([]);
  const [cart, setCart] = useState<Record<string, number>>({});
  const [selectedAddonsByItem, setSelectedAddonsByItem] = useState<Record<string, string[]>>({});
  const [activeCategory, setActiveCategory] = useState<'All' | EarthsKitchenCategory>('All');
  const [searchTerm, setSearchTerm] = useState('');
  const [pickupTime, setPickupTime] = useState<string>('In 15 mins');
  const [paymentMethod, setPaymentMethod] = useState<'counter' | 'wallet_cash' | 'points'>('counter');
  const [memberWallet, setMemberWallet] = useState<PointsWallet | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitSuccess, setSubmitSuccess] = useState(false);
  const [loading, setLoading] = useState(true);
  const [isCartExpanded, setIsCartExpanded] = useState(true);
  const [menuConfig, setMenuConfig] = useState<EarthsKitchenMenuConfig | null>(null);
  const [goalMode, setGoalMode] = useState<KitchenGoalMode>('auto');
  const [macroFilter, setMacroFilter] = useState<'all' | EarthsKitchenTag>('all');
  const [selectedChoicesByItem, setSelectedChoicesByItem] = useState<Record<string, string>>({});
  const [orderNotes, setOrderNotes] = useState('');
  const [showOatBuilder, setShowOatBuilder] = useState(false);
  const [oatBase, setOatBase] = useState<string>(OAT_BAR_BUILDER_OPTIONS.base[0]);
  const [oatYogurt, setOatYogurt] = useState<string>(OAT_BAR_BUILDER_OPTIONS.yogurt[0]);
  const [oatFruits, setOatFruits] = useState<string[]>(['Banana', 'Strawberry']);
  const [oatCrispy, setOatCrispy] = useState<string>(OAT_BAR_BUILDER_OPTIONS.crispy[0]);
  const [oatSauce, setOatSauce] = useState<string>(OAT_BAR_BUILDER_OPTIONS.sauce[0]);
  const [oatSeeds, setOatSeeds] = useState<string>(OAT_BAR_BUILDER_OPTIONS.seeds[0]);
  const [oatSummaryLabel, setOatSummaryLabel] = useState<string>('');

  useEffect(() => {
    const unsubMenu = onSnapshot(
      doc(db, 'settings', 'earths_kitchen_menu'),
      (snap) => {
        if (snap.exists()) {
          setMenuConfig(snap.data() as EarthsKitchenMenuConfig);
        } else {
          setMenuConfig(null);
        }
      },
      () => {
        // Fallback smoothly to base static menu if settings doc is missing
      }
    );
    return unsubMenu;
  }, []);

  const { items: liveMenu, addons: liveAddons, oatBarAddons: liveOatBarAddons } = useMemo(
    () => mergeEarthsKitchenMenu(menuConfig),
    [menuConfig]
  );

  const smartRecs = useMemo(
    () =>
      getSmartKitchenRecommendations(liveMenu, {
        goal: goalMode,
        latestInBody: client?.latestInBody || null,
      }),
    [liveMenu, goalMode, client?.latestInBody]
  );

  const favoriteReorderItems = useMemo(() => {
    if (orders.length === 0) return [];
    const freq = new Map<string, number>();
    for (const o of orders) {
      for (const it of o.items || []) {
        const baseName = String(it.name || '').split(' (+')[0].split(' [')[0].trim().toLowerCase();
        if (!baseName) continue;
        freq.set(baseName, (freq.get(baseName) || 0) + (Number(it.quantity) || 1));
      }
    }
    return [...freq.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([name]) => liveMenu.find((m) => !m.isOutOfStock && m.name.toLowerCase() === name))
      .filter((x): x is NonNullable<typeof x> => Boolean(x))
      .slice(0, 3);
  }, [orders, liveMenu]);

  useEffect(() => {
    if (!client?.id) return;
    getOrCreateWallet(client.id).then(setMemberWallet).catch(() => {});
  }, [client?.id]);

  useEffect(() => {
    if (!client?.id) {
      setLoading(false);
      return;
    }

    const q = query(
      collection(db, 'juiceBarOrders'),
      where('clientId', '==', client.id)
    );

    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs.map((d) => ({
          id: d.id,
          ...d.data(),
        } as JuiceBarOrder));

        list.sort((a, b) => new Date(b.orderedAt).getTime() - new Date(a.orderedAt).getTime());
        setOrders(list);
        setLoading(false);
      },
      (err) => {
        console.error('Error loading juice bar orders:', err);
        setLoading(false);
      }
    );

    return unsub;
  }, [client?.id]);

  const updateCartQty = (id: string, delta: number) => {
    triggerHaptic('light');
    setCart((prev) => {
      const current = prev[id] || 0;
      const next = current + delta;
      if (next <= 0) {
        const copy = { ...prev };
        delete copy[id];
        return copy;
      }
      return { ...prev, [id]: next };
    });
  };

  const toggleItemAddon = (itemId: string, addonId: string) => {
    triggerHaptic('light');
    setSelectedAddonsByItem((prev) => {
      const cur = prev[itemId] || [];
      const next = cur.includes(addonId) ? cur.filter((a) => a !== addonId) : [...cur, addonId];
      return { ...prev, [itemId]: next };
    });
  };

  const clearCart = () => {
    setCart({});
    setSelectedAddonsByItem({});
    setSelectedChoicesByItem({});
    setOrderNotes('');
    setOatSummaryLabel('');
  };

  const cartItemsList = useMemo(() => {
    return Object.entries(cart)
      .map(([itemId, qty]) => {
        const item = liveMenu.find((m) => m.id === itemId);
        const addonPool = item?.addonGroup === 'oat_bar' ? liveOatBarAddons : liveAddons;
        const addonIds = selectedAddonsByItem[itemId] || [];
        const addons = addonIds
          .map((aid) => addonPool.find((a) => a.id === aid))
          .filter((a): a is NonNullable<typeof a> => Boolean(a));
        const addonsTotalPerUnit = addons.reduce((acc, a) => acc + a.price, 0);
        const unitPrice = (item?.price || 0) + addonsTotalPerUnit;
        const chosenOption = item?.choices ? selectedChoicesByItem[itemId] || item.choices.options[0] : undefined;
        return {
          item,
          qty,
          addons,
          unitPrice,
          subtotal: unitPrice * qty,
          chosenOption,
          customLabel: item?.isOatBarBuilder ? oatSummaryLabel : undefined,
        };
      })
      .filter((x) => x.item !== undefined);
  }, [cart, selectedAddonsByItem, selectedChoicesByItem, liveMenu, liveAddons, liveOatBarAddons, oatSummaryLabel]);

  const cartMacros = useMemo(() => computeCartMacros(cartItemsList), [cartItemsList]);

  const cartTotal = cartItemsList.reduce((sum, item) => sum + item.subtotal, 0);
  const cartTotalUnits = cartItemsList.reduce((sum, item) => sum + item.qty, 0);

  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = { All: liveMenu.length };
    EARTHS_KITCHEN_CATEGORIES.forEach((cat) => {
      counts[cat] = liveMenu.filter((m) => m.category === cat).length;
    });
    return counts;
  }, [liveMenu]);

  const visibleCategories = useMemo(() => {
    if (activeCategory === 'All') return EARTHS_KITCHEN_CATEGORIES;
    return [activeCategory];
  }, [activeCategory]);

  const itemMatchesSmartFilter = (m: (typeof liveMenu)[number]) => {
    if (macroFilter === 'all') return true;
    if (macroFilter === 'high_protein') return (m.macros?.protein || 0) >= 30 || Boolean(m.tags?.includes('high_protein'));
    if (macroFilter === 'low_cal') return (m.macros?.calories !== undefined && m.macros.calories <= 250) || Boolean(m.tags?.includes('low_cal'));
    return Boolean(m.tags?.includes(macroFilter));
  };

  const matchingMenuCount = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return liveMenu.filter((m) => {
      if (activeCategory !== 'All' && m.category !== activeCategory) return false;
      if (!itemMatchesSmartFilter(m)) return false;
      if (!q) return true;
      return (
        m.name.toLowerCase().includes(q) ||
        (m.description || '').toLowerCase().includes(q) ||
        m.category.toLowerCase().includes(q)
      );
    }).length;
  }, [activeCategory, searchTerm, liveMenu, macroFilter]);

  const activeOrdersCount = useMemo(
    () => orders.filter((o) => o.status === 'Pending' || o.status === 'Preparing' || o.status === 'Ready').length,
    [orders]
  );

  const hasActiveFilters = Boolean(searchTerm.trim()) || activeCategory !== 'All' || macroFilter !== 'all';

  const handlePlaceOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!client || cartTotal === 0 || isSubmitting) return;

    setIsSubmitting(true);
    setSubmitSuccess(false);

    try {
      const oosInCart = cartItemsList.find((c) => c.item?.isOutOfStock);
      if (oosInCart?.item) {
        toast.error(`${oosInCart.item.name} is currently out of stock. Please remove it from your cart.`);
        setIsSubmitting(false);
        return;
      }
      const nowIso = new Date().toISOString();
      const pointsCost = Math.ceil(cartTotal / 10);
      if (paymentMethod === 'wallet_cash') {
        const cashAvail = memberWallet?.cashBalance || 0;
        if (cashAvail < cartTotal) {
          toast.error(`Insufficient Wallet Cash Balance (${cashAvail.toLocaleString()} LE available, ${cartTotal.toLocaleString()} LE required).`);
          setIsSubmitting(false);
          return;
        }
        await spendCashBalance(
          client.id,
          cartTotal,
          'juice_bar',
          `Earth's Kitchen Order (${cartItemsList.map((c) => `${c.qty}x ${c.item?.name}`).join(', ')})`,
          client.name
        );
      } else if (paymentMethod === 'points') {
        const ptsAvail = memberWallet?.balance || 0;
        if (ptsAvail < pointsCost) {
          toast.error(`Insufficient Points Balance (${ptsAvail} PTS available, ${pointsCost} PTS required).`);
          setIsSubmitting(false);
          return;
        }
        await debitPoints(
          client.id,
          pointsCost,
          'juice_bar',
          `Earth's Kitchen Order (${cartItemsList.map((c) => `${c.qty}x ${c.item?.name}`).join(', ')})`,
          client.name
        );
      }

      const itemsToSubmit = cartItemsList.map((ci) => {
        const optionTag = ci.chosenOption ? ` [${ci.chosenOption}]` : '';
        const customTag = ci.customLabel ? ` [${ci.customLabel}]` : '';
        const addonLabel = ci.addons.length > 0 ? ` (+ ${ci.addons.map((a) => a.name).join(', ')})` : '';
        return {
          name: `${ci.item!.name}${optionTag}${customTag}${addonLabel}`,
          quantity: ci.qty,
          price: ci.unitPrice,
          ...(ci.addons.length > 0 ? { addons: ci.addons.map((a) => ({ name: a.name, price: a.price })) } : {}),
        };
      });

      const orderDocRef = await addDoc(collection(db, 'juiceBarOrders'), {
        clientId: client.id,
        clientName: client.name,
        memberId: client.memberId || client.id,
        clientPhone: client.phone || '',
        clientPhotoUrl: client.photoURL || '',
        items: itemsToSubmit,
        totalAmount: cartTotal,
        ...(orderNotes.trim() ? { notes: orderNotes.trim() } : {}),
        totalMacros: cartMacros,
        paymentMethod:
          paymentMethod === 'wallet_cash'
            ? 'Wallet Balance'
            : paymentMethod === 'points'
            ? `Points (${pointsCost} PTS)`
            : 'Pay at Counter',
        isPaid: paymentMethod !== 'counter',
        pickupTime,
        status: 'Pending',
        orderSource: 'member_app',
        orderedAt: nowIso,
        createdAt: nowIso,
      });

      if (paymentMethod === 'wallet_cash' && getTenantId() === 'inzanathletics' && cartTotal > 0) {
        await awardSpendLoyaltyForPayment({
          memberId: client.id,
          memberName: client.name,
          amountPaidEGP: cartTotal,
          category: 'kitchen',
          packageName: "Earth's Kitchen Order",
          referenceId: orderDocRef.id,
          createdBy: client.name,
        }).catch((err) => console.warn('[InzanLoyalty] kitchen spend award failed:', err));
      }

      if (paymentMethod !== 'counter') {
        const updatedW = await getOrCreateWallet(client.id);
        setMemberWallet(updatedW);
      }

      await addDoc(collection(db, 'auditLogs'), {
        action: 'CREATE',
        entityType: 'SYSTEM',
        entityId: client.id,
        details: `Member ${client.name} (${client.memberId || client.id}) ordered from Earth's Kitchen. Total: ${t('payments.currency_le')} ${cartTotal}. Pickup: ${pickupTime}`,
        timestamp: new Date().toISOString(),
        userId: client.portalUserId || client.id,
        userName: client.name,
      });

      clearCart();
      setSubmitSuccess(true);
      setActiveView('orders');
      toast.success("Order sent to Earth's Kitchen! You'll be notified when it's ready.");
      setTimeout(() => setSubmitSuccess(false), 5000);
    } catch (err) {
      console.error('Failed to place juice bar order:', err);
      toast.error('Failed to submit order. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCancelOrder = async (orderId: string) => {
    if (!window.confirm('Are you sure you want to cancel this pre-order?')) return;

    try {
      const orderRef = doc(db, 'juiceBarOrders', orderId);
      await updateDoc(orderRef, {
        status: 'Cancelled',
      });

      await addDoc(collection(db, 'auditLogs'), {
        action: 'UPDATE',
        entityType: 'SYSTEM',
        entityId: orderId,
        details: `Juice Bar Order ${orderId} cancelled by member ${client?.name}`,
        timestamp: new Date().toISOString(),
        userId: client?.portalUserId || client?.id || '',
        userName: client?.name || '',
      });
      toast.info('Pre-order cancelled.');
    } catch (err) {
      console.error('Failed to cancel order:', err);
      toast.error('Failed to cancel order. Please try again.');
    }
  };

  if (!client) return null;

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary" />
      </div>
    );
  }

  return (
    <div className="space-y-4 pb-28 sm:pb-6 animate-in fade-in duration-300">
      {/* Top Hero Header Card + Menu/Orders Switcher (Matching Mobile Workout Library Pattern) */}
      <div className="rounded-2xl border bg-gradient-to-br from-card via-card to-primary/5 p-4 sm:p-5 shadow-sm">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2.5 flex-wrap">
              <div className="h-9 w-9 rounded-xl bg-primary/10 border border-primary/20 flex items-center justify-center text-primary shrink-0">
                <CupSoda className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <h2 className="text-lg sm:text-2xl font-black tracking-tight text-foreground leading-tight">
                  Earth&apos;s Kitchen &amp; Juice Bar
                </h2>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-primary mt-0.5">
                  {liveMenu.length} Fresh Blends &bull; {EARTHS_KITCHEN_CATEGORIES.length} Categories
                </p>
              </div>
            </div>
            <p className="text-xs sm:text-sm text-muted-foreground leading-relaxed">
              Pre-order pre-workout shakes, protein blends, specialty coffee, matcha &amp; recovery drinks for counter pickup.
            </p>
          </div>

          <div className="grid grid-cols-2 sm:inline-flex gap-1.5 sm:gap-1 p-1.5 rounded-2xl bg-muted/60 border border-border/60 w-full sm:w-auto">
            <button
              type="button"
              data-compact="true"
              onClick={() => setActiveView('menu')}
              className={`h-10 px-3 rounded-xl text-xs font-bold transition-all flex items-center justify-center sm:justify-start gap-1.5 whitespace-nowrap ${
                activeView === 'menu'
                  ? 'bg-background text-foreground shadow-xs border border-border/60'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              <CupSoda className="h-3.5 w-3.5 shrink-0" />
              <span>Drinks Menu</span>
              <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-muted text-muted-foreground font-semibold">
                {liveMenu.length}
              </span>
            </button>
            <button
              type="button"
              data-compact="true"
              onClick={() => setActiveView('orders')}
              className={`h-10 px-3 rounded-xl text-xs font-bold transition-all flex items-center justify-center sm:justify-start gap-1.5 whitespace-nowrap ${
                activeView === 'orders'
                  ? 'bg-background text-foreground shadow-xs border border-border/60'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              <Clock className={`h-3.5 w-3.5 shrink-0 ${activeOrdersCount > 0 ? 'text-emerald-500' : ''}`} />
              <span>My Orders</span>
              <span
                className={`text-[10px] px-1.5 py-0.5 rounded-full font-semibold ${
                  activeOrdersCount > 0
                    ? 'bg-emerald-500/20 text-emerald-500'
                    : 'bg-muted text-muted-foreground'
                }`}
              >
                {activeOrdersCount > 0 ? `${activeOrdersCount} live` : orders.length}
              </span>
            </button>
          </div>
        </div>
      </div>

      {/* Success Banner */}
      {submitSuccess && (
        <div className="bg-emerald-500/10 border border-emerald-500/30 text-emerald-500 p-3.5 rounded-2xl flex items-center gap-2.5 text-xs font-semibold animate-in zoom-in-95">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>Order sent to Earth&apos;s Kitchen! We&apos;ll notify you as soon as it&apos;s ready for pickup.</span>
        </div>
      )}

      {/* MENU VIEW */}
      {activeView === 'menu' && (
        <div className="space-y-4">
          {/* Smart Picks For You (Visbody-Aware Recommendations) */}
          {smartRecs.items.length > 0 && !hasActiveFilters && (
            <Card className="rounded-2xl border-emerald-500/30 bg-gradient-to-br from-emerald-500/10 via-card to-card shadow-xs">
              <CardContent className="p-3.5 sm:p-4 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2 flex-wrap">
                      <Sparkles className="h-4 w-4 text-emerald-500" />
                      <h3 className="text-xs sm:text-sm font-black uppercase tracking-wider text-foreground">
                        Smart Picks For You
                      </h3>
                      {smartRecs.matchedFromVisbody && (
                        <Badge variant="outline" className="text-[10px] border-cyan-500/40 bg-cyan-500/10 text-cyan-600 dark:text-cyan-300 font-bold">
                          Matched to your Visbody-M60 scan
                        </Badge>
                      )}
                    </div>
                    <p className="text-[11px] text-muted-foreground">{smartRecs.reason}</p>
                  </div>
                  <div className="flex items-center gap-1 bg-muted/60 p-1 rounded-xl border border-border/60 overflow-x-auto no-scrollbar">
                    {([
                      { id: 'auto', label: 'For Me' },
                      { id: 'lean_cut', label: 'Lean Cut' },
                      { id: 'muscle_gain', label: 'Gainz' },
                      { id: 'pre_workout', label: 'Pre-Workout' },
                      { id: 'recovery', label: 'Recovery' },
                    ] as const).map((g) => (
                      <button
                        key={g.id}
                        type="button"
                        data-compact="true"
                        onClick={() => setGoalMode(g.id)}
                        className={`px-2.5 py-1 rounded-lg text-[10px] font-bold whitespace-nowrap transition-all ${
                          goalMode === g.id ? 'bg-background text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground'
                        }`}
                      >
                        {g.label}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
                  {smartRecs.items.map((rec) => (
                    <div key={rec.id} className="rounded-xl border border-border bg-background/80 p-2.5 flex flex-col justify-between gap-2">
                      <div>
                        <div className="text-xs font-extrabold text-foreground leading-tight">{rec.name}</div>
                        <div className="text-[10px] text-muted-foreground mt-0.5 font-mono">
                          {rec.macros?.protein ? `${rec.macros.protein}g P` : ''}
                          {rec.macros?.protein && rec.macros?.calories ? ' · ' : ''}
                          {rec.macros?.calories ? `${rec.macros.calories} cal` : ''}
                        </div>
                      </div>
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-xs font-mono font-black text-primary">{rec.price} LE</span>
                        <Button
                          type="button"
                          size="sm"
                          data-compact="true"
                          className="h-7 px-2.5 text-[10px] font-bold rounded-lg"
                          onClick={() => {
                            if (rec.isOatBarBuilder) setShowOatBuilder(true);
                            else updateCartQty(rec.id, 1);
                          }}
                        >
                          <Plus className="h-3 w-3 mr-0.5" /> Add
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          )}

          {/* 1-Tap Reorder Your Favorites */}
          {favoriteReorderItems.length > 0 && !hasActiveFilters && (
            <div className="flex items-center gap-2 overflow-x-auto no-scrollbar px-0.5">
              <span className="text-[10px] font-extrabold uppercase tracking-wider text-muted-foreground whitespace-nowrap shrink-0">
                Reorder Favorites:
              </span>
              {favoriteReorderItems.map((fav) => (
                <button
                  key={fav.id}
                  type="button"
                  data-compact="true"
                  onClick={() => updateCartQty(fav.id, 1)}
                  className="shrink-0 h-8 px-3 rounded-full border border-primary/30 bg-primary/5 hover:bg-primary/15 text-xs font-bold text-foreground flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Plus className="h-3 w-3 text-primary" />
                  <span>{fav.name}</span>
                  <span className="font-mono text-[10px] text-primary">{fav.price} LE</span>
                </button>
              ))}
            </div>
          )}

          {/* Search + Non-Overlapping Scrollable Category Pills */}
          <div className="rounded-2xl border bg-card p-3.5 sm:p-4 space-y-3 shadow-xs">
            <div className="relative">
              <Search className="h-4 w-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search shakes, oat bar, matcha, cold foam, sugar-free desserts..."
                className="pl-9 pr-9 h-10 rounded-xl text-sm"
              />
              {searchTerm && (
                <button
                  type="button"
                  onClick={() => setSearchTerm('')}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>

            {/* Smart Macro Filter Chips */}
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
              {([
                { id: 'all', label: 'All Macros' },
                { id: 'high_protein', label: '30g+ Protein' },
                { id: 'low_cal', label: 'Under 250 Cal' },
                { id: 'sugar_free', label: 'Sugar-Free' },
                { id: 'caffeine', label: 'Caffeine Boost' },
                { id: 'collagen_gut', label: 'Collagen & Gut' },
              ] as const).map((mf) => (
                <button
                  key={mf.id}
                  type="button"
                  data-compact="true"
                  onClick={() => setMacroFilter(mf.id)}
                  className={`shrink-0 h-7 px-2.5 rounded-full text-[11px] font-bold border whitespace-nowrap transition-colors ${
                    macroFilter === mf.id
                      ? 'bg-emerald-600 text-white border-emerald-600'
                      : 'bg-muted/40 text-muted-foreground border-border hover:text-foreground'
                  }`}
                >
                  {mf.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2 overflow-x-auto snap-x snap-mandatory touch-pan-x no-scrollbar scroll-touch py-0.5">
              <button
                type="button"
                data-compact="true"
                onClick={() => {
                  triggerHaptic('light');
                  setActiveCategory('All');
                }}
                className={`relative overflow-hidden snap-start shrink-0 h-9 px-3.5 rounded-full text-xs font-extrabold whitespace-nowrap touch-manipulation select-none active:scale-95 transition-[transform,color,border-color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] flex items-center gap-1.5 border ${
                  activeCategory === 'All'
                    ? 'text-primary-foreground border-primary shadow-sm'
                    : 'bg-background hover:bg-muted text-muted-foreground hover:text-foreground border-border/70'
                }`}
              >
                {activeCategory === 'All' && (
                  <motion.span
                    layoutId="kitchen-category-pill"
                    transition={{ type: 'spring', bounce: 0, duration: 0.3 }}
                    className="absolute inset-0 rounded-full bg-primary"
                  />
                )}
                <span className="relative z-10">All Menu</span>
                <span
                  className={`relative z-10 text-[10px] px-1.5 py-0.5 rounded-full ${
                    activeCategory === 'All'
                      ? 'bg-primary-foreground/20 text-primary-foreground'
                      : 'bg-muted text-muted-foreground'
                  }`}
                >
                  {categoryCounts.All}
                </span>
              </button>
              {EARTHS_KITCHEN_CATEGORIES.map((cat) => {
                const isActive = activeCategory === cat;
                return (
                  <button
                    key={cat}
                    type="button"
                    data-compact="true"
                    onClick={() => {
                      triggerHaptic('light');
                      setActiveCategory(cat);
                    }}
                    className={`relative overflow-hidden snap-start shrink-0 h-9 px-3.5 rounded-full text-xs font-extrabold whitespace-nowrap touch-manipulation select-none active:scale-95 transition-[transform,color,border-color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] flex items-center gap-1.5 border ${
                      isActive
                        ? 'text-primary-foreground border-primary shadow-sm'
                        : 'bg-background hover:bg-muted text-muted-foreground hover:text-foreground border-border/70'
                    }`}
                  >
                    {isActive && (
                      <motion.span
                        layoutId="kitchen-category-pill"
                        transition={{ type: 'spring', bounce: 0, duration: 0.3 }}
                        className="absolute inset-0 rounded-full bg-primary"
                      />
                    )}
                    <span className="relative z-10">{cat}</span>
                    <span
                      className={`relative z-10 text-[10px] px-1.5 py-0.5 rounded-full ${
                        isActive
                          ? 'bg-primary-foreground/20 text-primary-foreground'
                          : 'bg-muted text-muted-foreground'
                      }`}
                    >
                      {categoryCounts[cat] || 0}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex items-center justify-between px-1">
            <p className="text-xs font-semibold text-muted-foreground">
              Showing <span className="text-foreground font-bold">{matchingMenuCount}</span> of{' '}
              <span className="text-foreground font-bold">{liveMenu.length}</span> menu items
            </p>
            {hasActiveFilters && (
              <button
                type="button"
                data-compact="true"
                onClick={() => {
                  setSearchTerm('');
                  setActiveCategory('All');
                }}
                className="text-xs font-bold text-primary hover:underline whitespace-nowrap"
              >
                Clear filters
              </button>
            )}
          </div>

          {matchingMenuCount === 0 ? (
            <Card className="rounded-2xl border-dashed bg-muted/20">
              <CardContent className="py-10 text-center space-y-2.5">
                <CupSoda className="h-9 w-9 mx-auto text-muted-foreground/40" />
                <p className="text-sm font-bold text-foreground">No drinks match your search</p>
                <p className="text-xs text-muted-foreground">Try another keyword or clear your category filter.</p>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  data-compact="true"
                  onClick={() => {
                    setSearchTerm('');
                    setActiveCategory('All');
                  }}
                  className="h-9 rounded-xl text-xs font-bold"
                >
                  Show All Drinks
                </Button>
              </CardContent>
            </Card>
          ) : (
            <div className="space-y-5">
              {visibleCategories.map((cat) => {
                const itemsInCat = liveMenu.filter((m) => {
                  if (m.category !== cat) return false;
                  if (!itemMatchesSmartFilter(m)) return false;
                  if (!searchTerm.trim()) return true;
                  const q = searchTerm.toLowerCase();
                  return (
                    m.name.toLowerCase().includes(q) ||
                    (m.description || '').toLowerCase().includes(q)
                  );
                });

                if (itemsInCat.length === 0) return null;

                return (
                  <div key={cat} className="space-y-3">
                    <h3 className="text-xs font-extrabold uppercase tracking-widest text-primary border-b border-border/60 pb-1.5 flex items-center justify-between px-0.5">
                      <span>{cat}</span>
                      <span className="text-[11px] text-muted-foreground font-mono">{itemsInCat.length} items</span>
                    </h3>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {itemsInCat.map((item) => {
                        const qtyInCart = cart[item.id] || 0;
                        const itemAddons = selectedAddonsByItem[item.id] || [];
                        return (
                          <Card
                            key={item.id}
                            className={`rounded-2xl border transition-all shadow-xs ${
                              qtyInCart > 0
                                ? 'border-primary/50 bg-primary/[0.04]'
                                : 'bg-card hover:border-border'
                            }`}
                          >
                            <CardContent className="p-4 space-y-3">
                              <div className="flex justify-between items-start gap-3">
                                <div className="space-y-1.5 flex-1 min-w-0">
                                  <div className="flex items-start justify-between gap-2">
                                    <span className="text-sm font-bold text-foreground leading-snug">
                                      {item.name}
                                    </span>
                                    <span className="text-sm font-mono font-black text-primary shrink-0">
                                      {t('payments.currency_le')} {item.price}
                                    </span>
                                  </div>
                                  {item.description && (
                                    <p className="text-xs text-muted-foreground leading-relaxed">
                                      {item.description}
                                    </p>
                                  )}
                                  {item.macros && (
                                    <div className="flex flex-wrap items-center gap-1.5 pt-1">
                                      {item.macros.calories !== undefined && (
                                        <span className="inline-flex items-center gap-1 text-[10px] font-mono bg-amber-500/10 text-amber-500 border border-amber-500/20 px-2 py-0.5 rounded-md">
                                          <Flame className="h-3 w-3" /> {item.macros.calories} cal
                                        </span>
                                      )}
                                      {item.macros.protein !== undefined && (
                                        <span className="text-[10px] font-mono bg-emerald-500/10 text-emerald-500 border border-emerald-500/20 px-2 py-0.5 rounded-md font-bold">
                                          {item.macros.protein}g protein
                                        </span>
                                      )}
                                      {item.macros.fat !== undefined && (
                                        <span className="text-[10px] font-mono bg-zinc-500/10 text-muted-foreground border border-border px-2 py-0.5 rounded-md">
                                          {item.macros.fat}g fat
                                        </span>
                                      )}
                                      {item.macros.carbs !== undefined && (
                                        <span className="text-[10px] font-mono bg-blue-500/10 text-blue-500 border border-blue-500/20 px-2 py-0.5 rounded-md">
                                          {item.macros.carbs}g carb
                                        </span>
                                      )}
                                    </div>
                                  )}
                                </div>

                                {/* Compact Quantity Controls */}
                                <div className="flex items-center shrink-0 pt-0.5">
                                  {item.isOutOfStock ? (
                                    <Badge variant="outline" className="text-[10px] font-bold border-rose-500/40 bg-rose-500/10 text-rose-500 whitespace-nowrap">
                                      Out of Stock
                                    </Badge>
                                  ) : qtyInCart > 0 ? (
                                    <div className="flex items-center gap-1 border bg-muted/60 rounded-xl p-1">
                                      <Button
                                        type="button"
                                        size="icon"
                                        variant="ghost"
                                        data-compact="true"
                                        className="h-8 w-8 rounded-lg hover:bg-background shrink-0"
                                        onClick={() => updateCartQty(item.id, -1)}
                                        aria-label={`Decrease ${item.name}`}
                                      >
                                        <Minus className="h-3.5 w-3.5" />
                                      </Button>
                                      <span className="text-xs font-bold font-mono px-1.5 min-w-[20px] text-center">
                                        {qtyInCart}
                                      </span>
                                      <Button
                                        type="button"
                                        size="icon"
                                        variant="ghost"
                                        data-compact="true"
                                        className="h-8 w-8 rounded-lg hover:bg-background shrink-0"
                                        onClick={() => updateCartQty(item.id, 1)}
                                        aria-label={`Increase ${item.name}`}
                                      >
                                        <Plus className="h-3.5 w-3.5" />
                                      </Button>
                                    </div>
                                  ) : (
                                    <Button
                                      type="button"
                                      size="sm"
                                      variant="outline"
                                      data-compact="true"
                                      className="h-9 px-3.5 rounded-xl text-xs font-bold border-primary/40 hover:bg-primary hover:text-primary-foreground shrink-0 whitespace-nowrap"
                                      onClick={() => {
                                        if (item.isOatBarBuilder) setShowOatBuilder(true);
                                        else updateCartQty(item.id, 1);
                                      }}
                                    >
                                      <Plus className="h-3.5 w-3.5 mr-1" /> {item.isOatBarBuilder ? 'Customize' : 'Add'}
                                    </Button>
                                  )}
                                </div>
                              </div>

                              {/* Item Choice Pills (e.g. Mini Pancakes topping or Pre-Workout flavour) */}
                              {qtyInCart > 0 && item.choices && (
                                <div className="pt-2.5 border-t border-border/60 space-y-1.5">
                                  <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                                    Choose {item.choices.label}:
                                  </span>
                                  <div className="flex flex-wrap gap-1.5">
                                    {item.choices.options.map((opt) => {
                                      const activeOpt = (selectedChoicesByItem[item.id] || item.choices!.options[0]) === opt;
                                      return (
                                        <button
                                          key={opt}
                                          type="button"
                                          data-compact="true"
                                          onClick={() => setSelectedChoicesByItem((prev) => ({ ...prev, [item.id]: opt }))}
                                          className={`shrink-0 h-7 px-3 rounded-full border text-[11px] font-bold whitespace-nowrap ${
                                            activeOpt
                                              ? 'bg-emerald-600 text-white border-emerald-600'
                                              : 'bg-background text-muted-foreground border-border hover:text-foreground'
                                          }`}
                                        >
                                          {opt}
                                        </button>
                                      );
                                    })}
                                  </div>
                                </div>
                              )}

                              {/* Add-ons selector when item is in cart and supports add-ons */}
                              {qtyInCart > 0 && item.supportsAddons && (
                                <div className="pt-2.5 border-t border-border/60 space-y-2">
                                  <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1">
                                    <Sparkles className="h-3 w-3 text-primary" /> {item.addonGroup === 'oat_bar' ? 'Oat Bar Add-ons:' : 'Customize Add-ons:'}
                                  </span>
                                  <div className="flex flex-wrap gap-1.5">
                                    {(item.addonGroup === 'oat_bar' ? liveOatBarAddons : liveAddons).map((addon) => {
                                      const isSelected = itemAddons.includes(addon.id);
                                      return (
                                        <button
                                          key={addon.id}
                                          type="button"
                                          data-compact="true"
                                          onClick={() => toggleItemAddon(item.id, addon.id)}
                                          className={`shrink-0 h-8 px-3 rounded-full border text-[11px] font-semibold whitespace-nowrap transition-all ${
                                            isSelected
                                              ? 'bg-primary text-primary-foreground border-primary shadow-xs'
                                              : 'bg-background text-muted-foreground border-border hover:text-foreground'
                                          }`}
                                        >
                                          + {addon.name} ({addon.price} LE)
                                        </button>
                                      );
                                    })}
                                  </div>
                                </div>
                              )}
                            </CardContent>
                          </Card>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Sticky Shopping Cart Summary Card */}
          {cartTotal > 0 && (
            <Card className="border-2 border-primary/50 bg-card shadow-2xl overflow-hidden sticky bottom-[calc(4.75rem+var(--safe-bottom))] sm:bottom-3 z-30 rounded-2xl">
              <CardHeader className="p-3.5 bg-muted/40 border-b border-border/60">
                <CardTitle className="text-sm font-bold flex items-center justify-between gap-2">
                  <button
                    type="button"
                    data-compact="true"
                    onClick={() => setIsCartExpanded((v) => !v)}
                    className="flex items-center gap-2 text-left min-w-0"
                  >
                    <ShoppingCart className="h-4 w-4 text-primary shrink-0" />
                    <span className="truncate">
                      Cart ({cartTotalUnits} item{cartTotalUnits === 1 ? '' : 's'}) &bull; {t('payments.currency_le')} {cartTotal}
                    </span>
                    {isCartExpanded ? (
                      <ChevronDown className="h-4 w-4 text-muted-foreground shrink-0" />
                    ) : (
                      <ChevronUp className="h-4 w-4 text-muted-foreground shrink-0" />
                    )}
                  </button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    data-compact="true"
                    className="text-xs text-muted-foreground hover:text-destructive h-8 px-2.5 font-bold shrink-0"
                    onClick={clearCart}
                  >
                    <Trash2 className="h-3.5 w-3.5 mr-1" /> Clear
                  </Button>
                </CardTitle>
              </CardHeader>

              {isCartExpanded && (
                <CardContent className="p-4 space-y-4">
                  <div className="space-y-2 max-h-36 overflow-y-auto pr-1">
                    {cartItemsList.map(({ item, qty, addons, unitPrice, subtotal }) => (
                      <div key={item!.id} className="flex justify-between items-center text-xs border-b border-border/50 pb-2">
                        <div className="space-y-0.5 min-w-0 pr-2">
                          <span className="font-semibold block truncate">{item!.name}</span>
                          {addons.length > 0 && (
                            <span className="text-[11px] text-primary block truncate">
                              + {addons.map((a) => `${a.name} (${a.price} LE)`).join(', ')}
                            </span>
                          )}
                          <span className="text-[11px] text-muted-foreground font-mono block">
                            {qty} &times; {t('payments.currency_le')} {unitPrice}
                          </span>
                        </div>
                        <strong className="font-mono font-bold text-primary shrink-0">
                          {t('payments.currency_le')} {subtotal}
                        </strong>
                      </div>
                    ))}
                  </div>

                  {/* Live Cart Macro Summary Bar */}
                  {cartMacros.calories > 0 && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-500/25 bg-emerald-500/10 px-3 py-2 text-[11px] font-bold">
                      <span className="text-emerald-700 dark:text-emerald-300 flex items-center gap-1">
                        <Flame className="h-3.5 w-3.5" />
                        Order Total Macros:
                      </span>
                      <span className="font-mono text-foreground">
                        {cartMacros.calories} cal · {cartMacros.protein}g P · {cartMacros.carbs}g C · {cartMacros.fat}g F
                        {client.latestInBody?.bmr
                          ? ` (${Math.round((cartMacros.calories / client.latestInBody.bmr) * 100)}% BMR)`
                          : ''}
                      </span>
                    </div>
                  )}

                  <form onSubmit={handlePlaceOrder} className="space-y-3.5">
                    <div className="space-y-1">
                      <Label htmlFor="orderNotes" className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider">
                        Special Instructions (Optional)
                      </Label>
                      <Input
                        id="orderNotes"
                        value={orderNotes}
                        onChange={(e) => setOrderNotes(e.target.value)}
                        placeholder="e.g. No honey, extra ice, almond milk..."
                        className="h-9 text-xs rounded-xl"
                      />
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
                      <div className="space-y-1">
                        <Label htmlFor="pickupTime" className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider">
                          Pickup Timing
                        </Label>
                        <Select value={pickupTime} onValueChange={(val) => setPickupTime(val || '')} required>
                          <SelectTrigger id="pickupTime" className="bg-background h-10 text-xs font-bold border-border rounded-xl">
                            <SelectValue placeholder="Pickup schedule" />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="ASAP (Now)">ASAP (Now)</SelectItem>
                            <SelectItem value="In 15 mins">In 15 minutes</SelectItem>
                            <SelectItem value="In 30 mins">In 30 minutes</SelectItem>
                            <SelectItem value="After my session">After training</SelectItem>
                            <SelectItem value="In 45 mins">In 45 minutes</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="flex sm:block items-center justify-between sm:text-right pb-0.5">
                        <span className="text-[11px] text-muted-foreground font-bold uppercase tracking-wider block">
                          Total Amount
                        </span>
                        <strong className="text-lg font-mono font-black text-foreground">
                          {paymentMethod === 'points'
                            ? `${Math.ceil(cartTotal / 10)} PTS`
                            : `${t('payments.currency_le')} ${cartTotal}`}
                        </strong>
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <Label className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider">
                        Payment Method
                      </Label>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <button
                          type="button"
                          data-compact="true"
                          onClick={() => setPaymentMethod('counter')}
                          className={`p-2.5 rounded-xl border text-left transition-all ${
                            paymentMethod === 'counter'
                              ? 'bg-primary/15 border-primary text-foreground'
                              : 'bg-muted/40 border-border text-muted-foreground hover:text-foreground'
                          }`}
                        >
                          <p className="text-xs font-extrabold">Pay at Counter</p>
                          <p className="text-[11px] opacity-80 font-mono">{cartTotal} LE</p>
                        </button>
                        <button
                          type="button"
                          data-compact="true"
                          onClick={() => setPaymentMethod('wallet_cash')}
                          className={`p-2.5 rounded-xl border text-left transition-all ${
                            paymentMethod === 'wallet_cash'
                              ? 'bg-emerald-500/15 border-emerald-500 text-emerald-600 dark:text-emerald-300'
                              : 'bg-muted/40 border-border text-muted-foreground hover:text-foreground'
                          }`}
                        >
                          <p className="text-xs font-extrabold flex items-center gap-1">
                            <Wallet className="h-3.5 w-3.5" /> Wallet Cash
                          </p>
                          <p className="text-[11px] opacity-80 font-mono">
                            Bal: {(memberWallet?.cashBalance || 0).toLocaleString()} LE
                          </p>
                        </button>
                        <button
                          type="button"
                          data-compact="true"
                          onClick={() => setPaymentMethod('points')}
                          className={`p-2.5 rounded-xl border text-left transition-all ${
                            paymentMethod === 'points'
                              ? 'bg-amber-500/15 border-amber-500 text-amber-600 dark:text-amber-300'
                              : 'bg-muted/40 border-border text-muted-foreground hover:text-foreground'
                          }`}
                        >
                          <p className="text-xs font-extrabold flex items-center gap-1">
                            <Coins className="h-3.5 w-3.5" /> Gym Points
                          </p>
                          <p className="text-[11px] opacity-80 font-mono">
                            {Math.ceil(cartTotal / 10)} PTS (Bal: {memberWallet?.balance || 0})
                          </p>
                        </button>
                      </div>
                    </div>

                    <Button type="submit" disabled={isSubmitting} className="w-full font-bold h-11 rounded-xl text-sm">
                      {isSubmitting ? 'Sending Order to Kitchen...' : "Send Order to Earth's Kitchen"}
                      <ArrowRight className="h-4 w-4 ml-1.5" />
                    </Button>
                    <p className="text-[11px] text-center text-muted-foreground leading-tight">
                      You will receive a notification when Earth&apos;s Kitchen marks your order ready for pickup.
                    </p>
                  </form>
                </CardContent>
              )}
            </Card>
          )}

          {/* Official Menu Nutrition Note */}
          <p className="text-[11px] text-center text-muted-foreground italic pt-2">
            Nutritional information based on full fat milk with no alterations.
          </p>

          {/* Interactive Oat Bar Jar Builder Modal */}
          {showOatBuilder && (
            <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
              <div className="bg-card border border-border rounded-2xl shadow-2xl w-full max-w-lg max-h-[88vh] overflow-y-auto p-5 space-y-4">
                <div className="flex items-center justify-between border-b border-border pb-3">
                  <div>
                    <h3 className="text-base font-black text-foreground">Build Your Oat / Chia Jar</h3>
                    <p className="text-xs text-muted-foreground">Pick your base, yogurt, up to 2 fruits, crispy, sauce &amp; seeds.</p>
                  </div>
                  <button type="button" onClick={() => setShowOatBuilder(false)} className="text-muted-foreground hover:text-foreground">
                    <X className="h-5 w-5" />
                  </button>
                </div>

                {([
                  { label: '1. Base', options: OAT_BAR_BUILDER_OPTIONS.base, value: oatBase, setter: setOatBase },
                  { label: '2. Yogurt Topping', options: OAT_BAR_BUILDER_OPTIONS.yogurt, value: oatYogurt, setter: setOatYogurt },
                ]).map((grp) => (
                  <div key={grp.label} className="space-y-1.5">
                    <div className="text-xs font-bold uppercase tracking-wider text-muted-foreground">{grp.label}</div>
                    <div className="flex flex-wrap gap-1.5">
                      {grp.options.map((opt) => (
                        <button
                          key={opt}
                          type="button"
                          onClick={() => grp.setter(opt)}
                          className={`px-3 py-1.5 rounded-full text-xs font-bold border ${
                            grp.value === opt ? 'bg-primary text-primary-foreground border-primary' : 'bg-background text-muted-foreground border-border'
                          }`}
                        >
                          {opt}
                        </button>
                      ))}
                    </div>
                  </div>
                ))}

                <div className="space-y-1.5">
                  <div className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                    3. Fruit Topping (Pick up to 2 — {oatFruits.length}/2)
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {OAT_BAR_BUILDER_OPTIONS.fruits.map((fruit) => {
                      const active = oatFruits.includes(fruit);
                      return (
                        <button
                          key={fruit}
                          type="button"
                          onClick={() => {
                            if (active) setOatFruits((f) => f.filter((x) => x !== fruit));
                            else if (oatFruits.length < 2) setOatFruits((f) => [...f, fruit]);
                            else toast.info('Maximum 2 fruits included (add Extra Fruit below if needed).');
                          }}
                          className={`px-3 py-1.5 rounded-full text-xs font-bold border ${
                            active ? 'bg-emerald-600 text-white border-emerald-600' : 'bg-background text-muted-foreground border-border'
                          }`}
                        >
                          {fruit}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {([
                  { label: '4. Crispy Topping', options: OAT_BAR_BUILDER_OPTIONS.crispy, value: oatCrispy, setter: setOatCrispy },
                  { label: '5. Sauce Topping', options: OAT_BAR_BUILDER_OPTIONS.sauce, value: oatSauce, setter: setOatSauce },
                  { label: '6. Seed Topping', options: OAT_BAR_BUILDER_OPTIONS.seeds, value: oatSeeds, setter: setOatSeeds },
                ]).map((grp) => (
                  <div key={grp.label} className="space-y-1.5">
                    <div className="text-xs font-bold uppercase tracking-wider text-muted-foreground">{grp.label}</div>
                    <div className="flex flex-wrap gap-1.5">
                      {grp.options.map((opt) => (
                        <button
                          key={opt}
                          type="button"
                          onClick={() => grp.setter(opt)}
                          className={`px-3 py-1.5 rounded-full text-xs font-bold border ${
                            grp.value === opt ? 'bg-primary text-primary-foreground border-primary' : 'bg-background text-muted-foreground border-border'
                          }`}
                        >
                          {opt}
                        </button>
                      ))}
                    </div>
                  </div>
                ))}

                <Button
                  type="button"
                  className="w-full h-11 font-bold rounded-xl"
                  onClick={() => {
                    const parts = [
                      oatBase,
                      oatYogurt !== 'No Yogurt' ? oatYogurt : '',
                      oatFruits.length ? oatFruits.join(' + ') : '',
                      oatCrispy !== 'None' ? oatCrispy : '',
                      oatSauce !== 'None' ? oatSauce : '',
                      oatSeeds !== 'None' ? oatSeeds : '',
                    ].filter(Boolean);
                    setOatSummaryLabel(parts.join(', '));
                    updateCartQty('ek-custom-oat-jar', 1);
                    setShowOatBuilder(false);
                    toast.success('Custom Oat / Chia Jar added to cart!');
                  }}
                >
                  Add Custom Jar to Cart
                </Button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ORDERS VIEW */}
      {activeView === 'orders' && (
        <div className="space-y-3">
          <div className="flex items-center justify-between px-1">
            <h3 className="text-xs font-extrabold uppercase tracking-widest text-primary flex items-center gap-1.5">
              <Clock className="h-4 w-4 text-primary" /> My Earth&apos;s Kitchen Orders
            </h3>
            <Button
              type="button"
              size="sm"
              variant="outline"
              data-compact="true"
              onClick={() => setActiveView('menu')}
              className="h-8 rounded-xl text-xs font-bold"
            >
              + Order More
            </Button>
          </div>

          {orders.length > 0 ? (
            <div className="space-y-3">
              {orders.map((order) => {
                const style = STATUS_STYLES[order.status] || {
                  badge: 'bg-zinc-500/10 text-zinc-400 border-zinc-500/20',
                  text: order.status,
                };
                const dateObj = new Date(order.orderedAt);
                return (
                  <Card key={order.id} className="rounded-2xl border bg-card shadow-xs">
                    <CardContent className="p-4 space-y-3">
                      <div className="flex justify-between items-start border-b border-border/60 pb-2.5 gap-3">
                        <div className="space-y-1">
                          <Badge className={`border text-[11px] px-2.5 py-0.5 rounded-full font-bold ${style.badge}`} variant="outline">
                            {style.text}
                          </Badge>
                          <span className="text-[11px] font-mono text-muted-foreground block">
                            Ordered: {isNaN(dateObj.getTime()) ? order.orderedAt : format(dateObj, 'dd MMM, h:mm a')}
                          </span>
                        </div>
                        <div className="text-right shrink-0">
                          <strong className="text-sm font-mono font-black text-foreground block">
                            {t('payments.currency_le')} {order.totalAmount}
                          </strong>
                          <span className="text-[11px] text-muted-foreground font-medium block">
                            Pickup: {order.pickupTime}
                          </span>
                        </div>
                      </div>

                      <div className="space-y-1.5 text-xs">
                        {order.items.map((it: any, idx: number) => (
                          <div key={idx} className="flex justify-between gap-2 text-muted-foreground">
                            <span className="min-w-0">
                              <strong className="text-foreground">{it.quantity}x</strong> {it.name}
                            </span>
                            <span className="font-mono text-xs shrink-0">
                              {t('payments.currency_le')} {it.price * it.quantity}
                            </span>
                          </div>
                        ))}
                      </div>

                      {order.status === 'Pending' && (
                        <div className="flex justify-end pt-1">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            data-compact="true"
                            className="text-xs text-muted-foreground border-border hover:bg-secondary hover:text-foreground h-8 font-bold px-3.5 rounded-xl"
                            onClick={() => handleCancelOrder(order.id)}
                          >
                            Cancel Order
                          </Button>
                        </div>
                      )}
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          ) : (
            <Card className="rounded-2xl border-dashed bg-muted/20">
              <CardContent className="py-10 text-center space-y-2.5">
                <CupSoda className="h-9 w-9 mx-auto text-muted-foreground/40" />
                <p className="text-sm font-bold text-foreground">No pre-orders yet</p>
                <p className="text-xs text-muted-foreground">
                  Browse the Drinks Menu to order shakes, coffee, and recovery blends for pickup.
                </p>
                <Button
                  type="button"
                  size="sm"
                  data-compact="true"
                  onClick={() => setActiveView('menu')}
                  className="h-9 rounded-xl text-xs font-bold"
                >
                  Browse Drinks Menu
                </Button>
              </CardContent>
            </Card>
          )}

          {/* Official Menu Nutrition Note */}
          <p className="text-[11px] text-center text-muted-foreground italic pt-2">
            Nutritional information based on full fat milk with no alterations.
          </p>

          {/* Interactive Oat Bar Jar Builder Modal */}
          {showOatBuilder && (
            <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
              <div className="bg-card border border-border rounded-2xl shadow-2xl w-full max-w-lg max-h-[88vh] overflow-y-auto p-5 space-y-4">
                <div className="flex items-center justify-between border-b border-border pb-3">
                  <div>
                    <h3 className="text-base font-black text-foreground">Build Your Oat / Chia Jar</h3>
                    <p className="text-xs text-muted-foreground">Pick your base, yogurt, up to 2 fruits, crispy, sauce &amp; seeds.</p>
                  </div>
                  <button type="button" onClick={() => setShowOatBuilder(false)} className="text-muted-foreground hover:text-foreground">
                    <X className="h-5 w-5" />
                  </button>
                </div>

                {([
                  { label: '1. Base', options: OAT_BAR_BUILDER_OPTIONS.base, value: oatBase, setter: setOatBase },
                  { label: '2. Yogurt Topping', options: OAT_BAR_BUILDER_OPTIONS.yogurt, value: oatYogurt, setter: setOatYogurt },
                ]).map((grp) => (
                  <div key={grp.label} className="space-y-1.5">
                    <div className="text-xs font-bold uppercase tracking-wider text-muted-foreground">{grp.label}</div>
                    <div className="flex flex-wrap gap-1.5">
                      {grp.options.map((opt) => (
                        <button
                          key={opt}
                          type="button"
                          onClick={() => grp.setter(opt)}
                          className={`px-3 py-1.5 rounded-full text-xs font-bold border ${
                            grp.value === opt ? 'bg-primary text-primary-foreground border-primary' : 'bg-background text-muted-foreground border-border'
                          }`}
                        >
                          {opt}
                        </button>
                      ))}
                    </div>
                  </div>
                ))}

                <div className="space-y-1.5">
                  <div className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                    3. Fruit Topping (Pick up to 2 — {oatFruits.length}/2)
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {OAT_BAR_BUILDER_OPTIONS.fruits.map((fruit) => {
                      const active = oatFruits.includes(fruit);
                      return (
                        <button
                          key={fruit}
                          type="button"
                          onClick={() => {
                            if (active) setOatFruits((f) => f.filter((x) => x !== fruit));
                            else if (oatFruits.length < 2) setOatFruits((f) => [...f, fruit]);
                            else toast.info('Maximum 2 fruits included (add Extra Fruit below if needed).');
                          }}
                          className={`px-3 py-1.5 rounded-full text-xs font-bold border ${
                            active ? 'bg-emerald-600 text-white border-emerald-600' : 'bg-background text-muted-foreground border-border'
                          }`}
                        >
                          {fruit}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {([
                  { label: '4. Crispy Topping', options: OAT_BAR_BUILDER_OPTIONS.crispy, value: oatCrispy, setter: setOatCrispy },
                  { label: '5. Sauce Topping', options: OAT_BAR_BUILDER_OPTIONS.sauce, value: oatSauce, setter: setOatSauce },
                  { label: '6. Seed Topping', options: OAT_BAR_BUILDER_OPTIONS.seeds, value: oatSeeds, setter: setOatSeeds },
                ]).map((grp) => (
                  <div key={grp.label} className="space-y-1.5">
                    <div className="text-xs font-bold uppercase tracking-wider text-muted-foreground">{grp.label}</div>
                    <div className="flex flex-wrap gap-1.5">
                      {grp.options.map((opt) => (
                        <button
                          key={opt}
                          type="button"
                          onClick={() => grp.setter(opt)}
                          className={`px-3 py-1.5 rounded-full text-xs font-bold border ${
                            grp.value === opt ? 'bg-primary text-primary-foreground border-primary' : 'bg-background text-muted-foreground border-border'
                          }`}
                        >
                          {opt}
                        </button>
                      ))}
                    </div>
                  </div>
                ))}

                <Button
                  type="button"
                  className="w-full h-11 font-bold rounded-xl"
                  onClick={() => {
                    const parts = [
                      oatBase,
                      oatYogurt !== 'No Yogurt' ? oatYogurt : '',
                      oatFruits.length ? oatFruits.join(' + ') : '',
                      oatCrispy !== 'None' ? oatCrispy : '',
                      oatSauce !== 'None' ? oatSauce : '',
                      oatSeeds !== 'None' ? oatSeeds : '',
                    ].filter(Boolean);
                    setOatSummaryLabel(parts.join(', '));
                    updateCartQty('ek-custom-oat-jar', 1);
                    setShowOatBuilder(false);
                    toast.success('Custom Oat / Chia Jar added to cart!');
                  }}
                >
                  Add Custom Jar to Cart
                </Button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
