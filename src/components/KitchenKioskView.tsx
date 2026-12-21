import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { collection, onSnapshot, updateDoc, doc, addDoc, getDocs, setDoc } from 'firebase/firestore';
import { db, getTenantId } from '../firebase';
import { JuiceBarOrder, Client, Payment } from '../types';
import { notifyClient } from '../services/pushService';
import { spendCashBalance, awardSpendLoyaltyForPayment } from '../services/pointsService';
import KitchenInventoryManager from './KitchenInventoryManager';
import { EARTHS_KITCHEN_CATEGORIES, type EarthsKitchenCategory, type EarthsKitchenMenuItem } from '../data/earthsKitchenMenu';
import {
  isKitchenOnlyPayment,
  mergeEarthsKitchenMenu,
  sortKitchenOrdersNewestFirst,
  type EarthsKitchenMenuConfig,
} from '../utils/earthsKitchenConfig';
import {
  Coffee,
  Clock,
  CheckCircle2,
  ChefHat,
  Phone,
  Hash,
  User as UserIcon,
  Bell,
  BellRing,
  LogOut,
  Search,
  Sparkles,
  Check,
  Copy,
  Volume2,
  Smartphone,
  Plus,
  Minus,
  ShoppingBag,
  Settings2,
  CreditCard,
  Banknote,
  Wallet,
  X,
  Download,
  Boxes,
  Receipt,
} from 'lucide-react';

function playKitchenAlertChime(): void {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const notes = [880, 1174.66, 1396.91];
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      const start = ctx.currentTime + idx * 0.14;
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.exponentialRampToValueAtTime(0.28, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.25);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.26);
    });
  } catch {
    // Browser autoplay guard
  }
}

interface KitchenKioskViewProps {
  onLogout?: () => void;
  isEmbedded?: boolean;
}

type KioskMode = 'orders' | 'pos' | 'payments' | 'menu' | 'inventory';
type PosTender = 'Cash' | 'Credit Card' | 'Instapay' | 'Wallet Balance';

export function KitchenKioskView({ onLogout, isEmbedded = false }: KitchenKioskViewProps) {
  const [mode, setMode] = useState<KioskMode>('orders');
  const [orders, setOrders] = useState<JuiceBarOrder[]>([]);
  const [kitchenPayments, setKitchenPayments] = useState<Payment[]>([]);
  const [payRange, setPayRange] = useState<'today' | '7d' | '30d' | 'all'>('today');
  const [paySearch, setPaySearch] = useState('');
  const [clientsMap, setClientsMap] = useState<Record<string, Client>>({});
  const [filterStatus, setFilterStatus] = useState<'active' | 'Pending' | 'Preparing' | 'Ready' | 'Completed'>('active');
  const [searchQuery, setSearchQuery] = useState('');
  const [processingOrderId, setProcessingOrderId] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [onShift, setOnShift] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  // Live Menu & Stock State
  const [menuConfig, setMenuConfig] = useState<EarthsKitchenMenuConfig | null>(null);
  const [menuSearch, setMenuSearch] = useState('');
  const [editingPriceId, setEditingPriceId] = useState<string | null>(null);
  const [editingPriceValue, setEditingPriceValue] = useState('');
  const [newItemName, setNewItemName] = useState('');
  const [newItemPrice, setNewItemPrice] = useState('');
  const [newItemCategory, setNewItemCategory] = useState<EarthsKitchenCategory>('Protein Shakes');
  const [savingMenu, setSavingMenu] = useState(false);

  // Counter Walk-in POS State
  const [posClientSearch, setPosClientSearch] = useState('');
  const [posSelectedClient, setPosSelectedClient] = useState<Client | null>(null);
  const [posGuestName, setPosGuestName] = useState('');
  const [posCart, setPosCart] = useState<Record<string, number>>({});
  const [posTender, setPosTender] = useState<PosTender>('Cash');
  const [posSearch, setPosSearch] = useState('');
  const [posSubmitting, setPosSubmitting] = useState(false);

  const knownOrderIdsRef = useRef<Set<string>>(new Set());
  const hasLoadedInitialRef = useRef(false);
  const onShiftRef = useRef(false);
  const wakeLockRef = useRef<{ release: () => Promise<void> } | null>(null);

  useEffect(() => {
    onShiftRef.current = onShift;
  }, [onShift]);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    setTimeout(() => {
      setToastMessage((prev) => (prev === msg ? null : prev));
    }, 3500);
  }, []);

  const triggerShiftPing = useCallback((title: string, body: string) => {
    playKitchenAlertChime();
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate([220, 100, 220, 100, 320]);
      }
    } catch {
      // Ignore vibrate error
    }
    try {
      if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        new Notification(title, { body, tag: 'earths-kitchen-new-order', requireInteraction: true });
      }
    } catch {
      // Ignore Notification error
    }
    showToast(`${title} — ${body}`);
  }, [showToast]);

  useEffect(() => {
    let released = false;
    const syncWakeLock = async () => {
      if (!onShift) {
        if (wakeLockRef.current) {
          await wakeLockRef.current.release().catch(() => {});
          wakeLockRef.current = null;
        }
        return;
      }
      try {
        const nav = navigator as Navigator & { wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> } };
        if (nav.wakeLock && !released) {
          wakeLockRef.current = await nav.wakeLock.request('screen');
        }
      } catch {
        // Ignore wake lock error
      }
    };
    syncWakeLock();
    return () => {
      released = true;
      if (wakeLockRef.current) {
        wakeLockRef.current.release().catch(() => {});
        wakeLockRef.current = null;
      }
    };
  }, [onShift]);

  useEffect(() => {
    // Query whole collection and sort in-memory by createdAt || orderedAt so legacy docs without createdAt are NEVER dropped!
    const unsubOrders = onSnapshot(
      collection(db, 'juiceBarOrders'),
      (snap) => {
        const rawList = snap.docs.map((d) => ({ id: d.id, ...d.data() } as JuiceBarOrder));
        const list = sortKitchenOrdersNewestFirst(rawList);
        if (!hasLoadedInitialRef.current) {
          list.forEach((o) => knownOrderIdsRef.current.add(o.id));
          hasLoadedInitialRef.current = true;
        } else {
          const brandNewPending = list.filter(
            (o) => !knownOrderIdsRef.current.has(o.id) && o.status === 'Pending'
          );
          list.forEach((o) => knownOrderIdsRef.current.add(o.id));
          if (brandNewPending.length > 0 && onShiftRef.current) {
            const first = brandNewPending[0]!;
            const itemsPreview = (first.items || []).map((i) => `${i.quantity}x ${i.name}`).join(', ');
            triggerShiftPing(
              `New Earth's Kitchen Order (${brandNewPending.length})`,
              `${first.clientName || 'Member'}: ${itemsPreview || 'View queue'}`
            );
          }
        }
        setOrders(list);
      },
      (err) => console.error('[KitchenKioskView] Failed to load juiceBarOrders:', err)
    );

    const unsubClients = onSnapshot(
      collection(db, 'clients'),
      (snap) => {
        const map: Record<string, Client> = {};
        snap.docs.forEach((d) => {
          map[d.id] = { id: d.id, ...d.data() } as Client;
        });
        setClientsMap(map);
      },
      (err) => console.error('[KitchenKioskView] Failed to load clients:', err)
    );

    const unsubMenu = onSnapshot(
      doc(db, 'settings', 'earths_kitchen_menu'),
      (snap) => {
        setMenuConfig(snap.exists() ? (snap.data() as EarthsKitchenMenuConfig) : null);
      },
      () => {}
    );

    const unsubPayments = onSnapshot(
      collection(db, 'payments'),
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Record<string, any>) } as Payment))
          .filter((p) => !p.deleted_at && isKitchenOnlyPayment(p))
          .sort((a, b) => String(b.date || b.created_at || '').localeCompare(String(a.date || a.created_at || '')));
        setKitchenPayments(list);
      },
      (err) => console.error('[KitchenKioskView] Failed to load kitchen payments:', err)
    );

    return () => {
      unsubOrders();
      unsubClients();
      unsubMenu();
      unsubPayments();
    };
  }, [triggerShiftPing]);

  const { items: liveMenu } = useMemo(() => mergeEarthsKitchenMenu(menuConfig), [menuConfig]);

  // Helper: record canonical payment in `payments` ledger so daily revenue matches to the pound
  const createKitchenPaymentLedgerEntry = async (params: {
    clientId: string;
    clientName: string;
    memberId?: string;
    amount: number;
    method: 'Cash' | 'Credit Card' | 'Instapay';
    itemSummary: string;
    branch?: string;
    nowIso: string;
  }): Promise<string> => {
    const payRef = await addDoc(collection(db, 'payments'), {
      clientId: params.clientId,
      client_name: params.clientName,
      clientName: params.clientName,
      memberId: params.memberId || params.clientId,
      amount: params.amount,
      amount_paid: params.amount,
      originalAmount: params.amount,
      date: params.nowIso,
      created_at: params.nowIso,
      issueDate: params.nowIso,
      method: params.method,
      status: 'paid',
      packageType: "Earth's Kitchen POS",
      package_category_type: 'Juice Bar',
      sales_rep_id: 'earths_kitchen_kiosk',
      salesName: "Earth's Kitchen",
      branch: params.branch || 'Garden 8',
      notes: params.itemSummary,
      recordedBy: "Earth's Kitchen Kiosk",
      currency: 'EGP',
    });
    return payRef.id;
  };

  // Best-effort inventory deduction on order completion
  const deductKitchenInventoryBestEffort = async (order: JuiceBarOrder, nowIso: string) => {
    if ((order as any).inventoryDeducted) return;
    try {
      const invSnap = await getDocs(collection(db, 'inventoryProducts'));
      const invItems = invSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Record<string, any>) }));
      let anyDeducted = false;
      for (const ordItem of order.items || []) {
        const ordNameNorm = String(ordItem.name || '').split(' (+')[0].trim().toLowerCase();
        if (!ordNameNorm) continue;
        const match = invItems.find(
          (p) => String(p.name || '').trim().toLowerCase() === ordNameNorm && Number(p.currentStock) > 0
        );
        if (match) {
          const qty = Math.max(1, Number(ordItem.quantity) || 1);
          const nextStock = Math.max(0, Number(match.currentStock) - qty);
          await updateDoc(doc(db, 'inventoryProducts', match.id), {
            currentStock: nextStock,
            updatedAt: nowIso,
          });
          await addDoc(collection(db, 'inventoryMovements'), {
            productId: match.id,
            productName: match.name,
            type: 'OUT',
            quantity: qty,
            previousStock: Number(match.currentStock),
            newStock: nextStock,
            reason: `Earth's Kitchen Order #${order.id.slice(-4).toUpperCase()}`,
            createdAt: nowIso,
            performedBy: "Earth's Kitchen Kiosk",
          });
          anyDeducted = true;
        }
      }
      if (anyDeducted) {
        await updateDoc(doc(db, 'juiceBarOrders', order.id), { inventoryDeducted: true });
      }
    } catch (invErr) {
      console.warn('[KitchenKioskView] Non-fatal inventory deduction warning:', invErr);
    }
  };

  const handleMarkOrderPaid = async (
    order: JuiceBarOrder,
    method: 'Cash' | 'Credit Card' | 'Instapay'
  ) => {
    if ((order as any).paymentId || order.isPaid) {
      showToast('Order is already marked paid.');
      return;
    }
    setProcessingOrderId(order.id);
    try {
      const nowIso = new Date().toISOString();
      const itemSummary = (order.items || []).map((i) => `${i.quantity}x ${i.name}`).join(', ');
      const paymentId = await createKitchenPaymentLedgerEntry({
        clientId: order.clientId || 'walkin_guest',
        clientName: order.clientName || 'Walk-in Guest',
        memberId: order.memberId,
        amount: Number(order.totalAmount || 0),
        method,
        itemSummary,
        branch: clientsMap[order.clientId || '']?.branch,
        nowIso,
      });
      await updateDoc(doc(db, 'juiceBarOrders', order.id), {
        isPaid: true,
        paymentMethod: method,
        paidAt: nowIso,
        paymentId,
      });
      if (order.clientId && order.clientId !== 'walkin_guest' && getTenantId() === 'inzanathletics' && Number(order.totalAmount) > 0) {
        await awardSpendLoyaltyForPayment({
          memberId: order.clientId,
          memberName: order.clientName,
          amountPaidEGP: Number(order.totalAmount),
          category: 'kitchen',
          packageName: "Earth's Kitchen Order",
          referenceId: order.id,
          createdBy: "Earth's Kitchen Kiosk",
        }).catch(() => {});
      }
      showToast(`Paid ${order.totalAmount} LE (${method}) — logged to Payments Ledger!`);
    } catch (err) {
      console.error('[KitchenKioskView] Failed to mark order paid:', err);
      showToast('Failed to record payment.');
    } finally {
      setProcessingOrderId(null);
    }
  };

  const handleUpdateOrderStatus = async (
    order: JuiceBarOrder,
    newStatus: JuiceBarOrder['status']
  ) => {
    setProcessingOrderId(order.id);
    try {
      const nowIso = new Date().toISOString();
      const updates: Record<string, any> = { status: newStatus };
      if (newStatus === 'Ready') updates.readyAt = nowIso;
      else if (newStatus === 'Completed') updates.completedAt = nowIso;

      await updateDoc(doc(db, 'juiceBarOrders', order.id), updates);

      if (newStatus === 'Completed') {
        await deductKitchenInventoryBestEffort(order, nowIso);
      }

      if (newStatus === 'Ready' || newStatus === 'Completed') {
        const itemSummary = (order.items || []).map((i) => `${i.quantity}x ${i.name}`).join(', ');
        const notifTitle =
          newStatus === 'Ready'
            ? "Earth's Kitchen: Your Order is Ready! 🥤"
            : "Earth's Kitchen: Order Completed ✅";
        const notifBody =
          newStatus === 'Ready'
            ? `Hi ${order.clientName}, your order (${itemSummary}) is ready for pickup at Earth's Kitchen!`
            : `Hi ${order.clientName}, your Earth's Kitchen order (${itemSummary}) has been completed. Enjoy!`;

        if (order.clientId && order.clientId !== 'walkin_guest') {
          try {
            await addDoc(collection(db, 'notifications'), {
              recipientUid: order.clientId,
              clientId: order.clientId,
              title: notifTitle,
              body: notifBody,
              type: 'juice_bar_order',
              orderId: order.id,
              read: false,
              createdAt: nowIso,
            });
          } catch {}
          try {
            await notifyClient(order.clientId, notifTitle, notifBody, {
              type: 'juice_bar_order',
              orderId: order.id,
              status: newStatus,
            });
          } catch {}
        }
        showToast(`Order marked ${newStatus}${order.clientId !== 'walkin_guest' ? ` & ${order.clientName} notified!` : '!'}`);
      } else {
        showToast(`Order #${order.id.slice(-4).toUpperCase()} marked as ${newStatus}`);
      }
    } catch (err) {
      console.error('[KitchenKioskView] Failed to update order status:', err);
      showToast('Failed to update order status. Please try again.');
    } finally {
      setProcessingOrderId(null);
    }
  };

  // Counter POS actions
  const posCartItems = useMemo(
    () =>
      Object.entries(posCart)
        .filter(([, q]) => q > 0)
        .map(([id, qty]) => {
          const item = liveMenu.find((m) => m.id === id);
          return item ? { item, qty, subtotal: item.price * qty } : null;
        })
        .filter((x): x is NonNullable<typeof x> => Boolean(x)),
    [posCart, liveMenu]
  );
  const posTotal = posCartItems.reduce((s, x) => s + x.subtotal, 0);

  const posClientMatches = useMemo(() => {
    const q = posClientSearch.trim().toLowerCase();
    if (q.length < 2) return [];
    return Object.values(clientsMap)
      .filter((c) => {
        if (!c || c.status === 'Merged') return false;
        return (
          (c.name || '').toLowerCase().includes(q) ||
          (c.phone || '').toLowerCase().includes(q) ||
          (c.memberId || '').toLowerCase().includes(q)
        );
      })
      .slice(0, 6);
  }, [clientsMap, posClientSearch]);

  const handleSubmitPosOrder = async () => {
    if (posTotal <= 0 || posSubmitting) return;
    if (posTender === 'Wallet Balance' && !posSelectedClient) {
      showToast('Select a member to pay using Wallet Balance.');
      return;
    }
    setPosSubmitting(true);
    try {
      const nowIso = new Date().toISOString();
      const clientId = posSelectedClient?.id || 'walkin_guest';
      const clientName = posSelectedClient?.name || posGuestName.trim() || 'Walk-in Guest';
      const itemSummary = posCartItems.map((ci) => `${ci.qty}x ${ci.item.name}`).join(', ');
      let paymentId: string | undefined;

      if (posTender === 'Wallet Balance' && posSelectedClient) {
        await spendCashBalance(
          posSelectedClient.id,
          posTotal,
          'juice_bar',
          `Earth's Kitchen POS (${itemSummary})`,
          clientName
        );
      } else if (posTender !== 'Wallet Balance') {
        paymentId = await createKitchenPaymentLedgerEntry({
          clientId,
          clientName,
          memberId: posSelectedClient?.memberId,
          amount: posTotal,
          method: posTender,
          itemSummary,
          branch: posSelectedClient?.branch,
          nowIso,
        });
      }

      const orderRef = await addDoc(collection(db, 'juiceBarOrders'), {
        clientId,
        clientName,
        memberId: posSelectedClient?.memberId || 'WALK-IN',
        clientPhone: posSelectedClient?.phone || '',
        clientPhotoUrl: posSelectedClient?.photoURL || '',
        items: posCartItems.map((ci) => ({
          name: ci.item.name,
          quantity: ci.qty,
          price: ci.item.price,
        })),
        totalAmount: posTotal,
        paymentMethod: posTender,
        isPaid: true,
        paidAt: nowIso,
        ...(paymentId ? { paymentId } : {}),
        pickupTime: 'Counter POS',
        orderSource: 'counter_pos',
        status: 'Preparing',
        orderedAt: nowIso,
        createdAt: nowIso,
      });

      if (posSelectedClient && getTenantId() === 'inzanathletics' && posTotal > 0) {
        await awardSpendLoyaltyForPayment({
          memberId: posSelectedClient.id,
          memberName: clientName,
          amountPaidEGP: posTotal,
          category: 'kitchen',
          packageName: "Earth's Kitchen POS",
          referenceId: orderRef.id,
          createdBy: "Earth's Kitchen Kiosk",
        }).catch(() => {});
      }

      setPosCart({});
      setPosSelectedClient(null);
      setPosClientSearch('');
      setPosGuestName('');
      setMode('orders');
      showToast(`POS Order #${orderRef.id.slice(-4).toUpperCase()} logged (${posTotal} LE · ${posTender})!`);
    } catch (err: any) {
      console.error('[KitchenKioskView] POS order failed:', err);
      showToast(err?.message || 'Failed to place POS order.');
    } finally {
      setPosSubmitting(false);
    }
  };

  // Live Menu Editor actions
  const persistMenuConfig = async (next: EarthsKitchenMenuConfig) => {
    setSavingMenu(true);
    try {
      await setDoc(doc(db, 'settings', 'earths_kitchen_menu'), {
        ...next,
        updatedAt: new Date().toISOString(),
        updatedBy: "Earth's Kitchen Kiosk",
      });
      setMenuConfig(next);
    } catch (err) {
      console.error('[KitchenKioskView] Menu update failed:', err);
      showToast('Failed to save menu change.');
    } finally {
      setSavingMenu(false);
    }
  };

  const handleToggleStock = async (itemId: string) => {
    const cur = new Set(menuConfig?.outOfStockIds || []);
    if (cur.has(itemId)) cur.delete(itemId);
    else cur.add(itemId);
    await persistMenuConfig({
      ...(menuConfig || {}),
      outOfStockIds: Array.from(cur),
    });
    showToast(cur.has(itemId) ? 'Marked Out of Stock (live on Member App)' : 'Marked Back In Stock!');
  };

  const handleSavePrice = async (itemId: string) => {
    const parsed = Number(editingPriceValue);
    if (!Number.isFinite(parsed) || parsed < 0) {
      showToast('Enter a valid price in LE.');
      return;
    }
    await persistMenuConfig({
      ...(menuConfig || {}),
      priceOverrides: {
        ...(menuConfig?.priceOverrides || {}),
        [itemId]: parsed,
      },
    });
    setEditingPriceId(null);
    showToast(`Price updated to ${parsed} LE (live everywhere)!`);
  };

  const handleAddCustomItem = async () => {
    const name = newItemName.trim();
    const price = Number(newItemPrice);
    if (!name || !Number.isFinite(price) || price <= 0) {
      showToast('Enter a valid item name and price.');
      return;
    }
    const newItem: EarthsKitchenMenuItem = {
      id: `ek-custom-${Date.now()}`,
      name,
      category: newItemCategory,
      price,
      supportsAddons: true,
    };
    await persistMenuConfig({
      ...(menuConfig || {}),
      customItems: [...(menuConfig?.customItems || []), newItem],
    });
    setNewItemName('');
    setNewItemPrice('');
    showToast(`Added "${name}" (${price} LE) to live menu!`);
  };

  const enrichedOrders = useMemo(() => {
    return orders.map((order) => {
      const c = order.clientId ? clientsMap[order.clientId] : undefined;
      return {
        ...order,
        clientName: order.clientName || c?.name || 'Member',
        memberId: order.memberId || c?.memberId || order.clientId || 'N/A',
        clientPhone: order.clientPhone || c?.phone || 'N/A',
        clientPhotoUrl: order.clientPhotoUrl || c?.photoURL || '',
      };
    });
  }, [orders, clientsMap]);

  const filteredOrders = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return enrichedOrders.filter((order) => {
      if (filterStatus === 'active') {
        if (!['Pending', 'Preparing', 'Ready'].includes(order.status)) return false;
      } else if (order.status !== filterStatus) return false;
      if (!q) return true;
      return (
        order.clientName.toLowerCase().includes(q) ||
        order.memberId.toLowerCase().includes(q) ||
        order.clientPhone.toLowerCase().includes(q) ||
        order.id.toLowerCase().includes(q) ||
        (order.items || []).some((i) => i.name.toLowerCase().includes(q))
      );
    });
  }, [enrichedOrders, filterStatus, searchQuery]);

  const counts = useMemo(
    () => ({
      active: enrichedOrders.filter((o) => ['Pending', 'Preparing', 'Ready'].includes(o.status)).length,
      Pending: enrichedOrders.filter((o) => o.status === 'Pending').length,
      Preparing: enrichedOrders.filter((o) => o.status === 'Preparing').length,
      Ready: enrichedOrders.filter((o) => o.status === 'Ready').length,
      Completed: enrichedOrders.filter((o) => o.status === 'Completed').length,
    }),
    [enrichedOrders]
  );

  return (
    <div className={`${isEmbedded ? '' : 'min-h-screen bg-[#0a0a0a] text-white p-4 md:p-8'}`}>
      {toastMessage && (
        <div className="fixed top-5 right-5 z-50 flex items-center gap-3 bg-emerald-500 text-black font-black px-5 py-3.5 rounded-2xl shadow-2xl border border-emerald-300">
          <Bell className="w-5 h-5" />
          <span className="text-sm uppercase tracking-wider">{toastMessage}</span>
        </div>
      )}

      {/* Header */}
      <div className="flex flex-col xl:flex-row justify-between items-start xl:items-center gap-4 mb-5 pb-5 border-b border-[#222]">
        <div className="flex items-center gap-4">
          <div className="w-12 h-12 rounded-2xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
            <Coffee className="w-6 h-6" />
          </div>
          <div>
            <div className="flex items-center gap-2.5 flex-wrap">
              <h1 className="text-2xl font-black uppercase tracking-tight text-white">
                Earth&apos;s Kitchen Kiosk
              </h1>
              <span className="px-2.5 py-0.5 text-[10px] font-black uppercase tracking-widest rounded-full bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 flex items-center gap-1">
                <Sparkles className="w-3 h-3" /> Live
              </span>
            </div>
            <p className="text-xs text-gray-400 mt-0.5">
              Mobile App Orders • Counter Walk-in POS (Payments Synced) • Live Menu &amp; Stock Control
            </p>
          </div>
        </div>

        {/* Mode Switcher + Controls */}
        <div className="flex flex-wrap items-center gap-2 w-full xl:w-auto">
          <div className="flex items-center bg-[#141414] border border-[#2a2a2a] rounded-xl p-1 gap-1">
            {([
              { id: 'orders', label: `Live Orders (${counts.active})`, icon: Coffee },
              { id: 'pos', label: '+ Counter POS', icon: ShoppingBag },
              { id: 'payments', label: 'Payments', icon: Receipt },
              { id: 'menu', label: 'Menu & Stock', icon: Settings2 },
              { id: 'inventory', label: 'Inventory', icon: Boxes },
            ] as const).map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => setMode(m.id)}
                className={`flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-black transition-all ${
                  mode === m.id ? 'bg-emerald-500 text-black' : 'text-gray-300 hover:bg-[#222]'
                }`}
              >
                <m.icon className="w-3.5 h-3.5" />
                <span>{m.label}</span>
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={async () => {
              const next = !onShift;
              setOnShift(next);
              if (next) {
                playKitchenAlertChime();
                if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
                  await Notification.requestPermission().catch(() => {});
                }
                showToast('Shift alerts ON — chime, vibrate & wake active');
              } else showToast('Shift alerts muted');
            }}
            className={`flex items-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-black uppercase tracking-wider ${
              onShift ? 'bg-emerald-500 text-black border-emerald-400' : 'bg-amber-500/15 text-amber-300 border-amber-500/40'
            }`}
          >
            {onShift ? <BellRing className="w-4 h-4 animate-pulse" /> : <Smartphone className="w-4 h-4" />}
            <span>{onShift ? 'Alerts ON' : 'Alerts'}</span>
          </button>

          {onShift && (
            <button
              type="button"
              onClick={() => triggerShiftPing("Earth's Kitchen Test", 'Chime + vibrate OK')}
              className="flex items-center gap-1 px-2.5 py-2 rounded-xl bg-[#161616] text-gray-200 border border-[#2a2a2a] text-xs font-bold"
            >
              <Volume2 className="w-4 h-4 text-emerald-400" />
            </button>
          )}

          <button
            type="button"
            onClick={async () => {
              const url = `${window.location.origin}/kitchen`;
              try {
                await navigator.clipboard.writeText(url);
                setCopiedLink(true);
                showToast(`Copied: ${url}`);
                setTimeout(() => setCopiedLink(false), 2500);
              } catch {
                showToast(url);
              }
            }}
            className="flex items-center gap-1 px-3 py-2 rounded-xl bg-[#161616] text-gray-200 border border-[#2a2a2a] text-xs font-bold"
          >
            {copiedLink ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copiedLink ? 'Copied' : 'Link'}</span>
          </button>

          {onLogout && (
            <button
              onClick={onLogout}
              className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#161616] hover:bg-red-500/20 text-gray-300 hover:text-red-400 border border-[#2a2a2a] text-xs font-bold uppercase"
            >
              <LogOut className="w-3.5 h-3.5" /> Exit
            </button>
          )}
        </div>
      </div>

      {/* ─── MODE 1: LIVE ORDERS QUEUE ─── */}
      {mode === 'orders' && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
            <div className="flex flex-wrap gap-2">
              {([
                { key: 'active', label: 'Active Queue', count: counts.active },
                { key: 'Pending', label: 'New / Pending', count: counts.Pending },
                { key: 'Preparing', label: 'Preparing', count: counts.Preparing },
                { key: 'Ready', label: 'Ready', count: counts.Ready },
                { key: 'Completed', label: 'Completed', count: counts.Completed },
              ] as const).map((tab) => (
                <button
                  key={tab.key}
                  onClick={() => setFilterStatus(tab.key)}
                  className={`px-3.5 py-2 rounded-xl text-xs font-black uppercase tracking-wider border transition-all flex items-center gap-2 ${
                    filterStatus === tab.key
                      ? 'bg-emerald-500 text-black border-emerald-400'
                      : 'bg-[#141414] text-gray-300 border-[#262626] hover:bg-[#1e1e1e]'
                  }`}
                >
                  <span>{tab.label}</span>
                  <span className={`px-1.5 py-0.5 rounded-full text-[10px] ${filterStatus === tab.key ? 'bg-black/20' : 'bg-[#222]'}`}>
                    {tab.count}
                  </span>
                </button>
              ))}
            </div>
            <div className="relative w-full sm:w-64">
              <Search className="w-4 h-4 text-gray-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search ID, Name, Item..."
                className="w-full bg-[#141414] border border-[#2a2a2a] rounded-xl pl-9 pr-3 py-2 text-xs text-white placeholder-gray-500 focus:outline-none focus:border-emerald-500"
              />
            </div>
          </div>

          {filteredOrders.length === 0 ? (
            <div className="bg-[#111] border border-[#222] rounded-2xl p-12 text-center space-y-2">
              <Coffee className="w-10 h-10 mx-auto text-gray-600" />
              <h3 className="text-base font-black text-white">No orders in this queue</h3>
              <p className="text-xs text-gray-400">Mobile app orders appear here live, or tap <strong>+ Counter POS</strong> for walk-ins.</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {filteredOrders.map((order) => {
                const isPending = order.status === 'Pending';
                const isPreparing = order.status === 'Preparing';
                const isReady = order.status === 'Ready';
                const isCompleted = order.status === 'Completed';
                const isBusy = processingOrderId === order.id;

                return (
                  <div
                    key={order.id}
                    className={`rounded-2xl border p-4 flex flex-col justify-between bg-[#121212] ${
                      isPending
                        ? 'border-amber-500/50'
                        : isPreparing
                        ? 'border-blue-500/50'
                        : isReady
                        ? 'border-emerald-500/60'
                        : 'border-[#252525]'
                    }`}
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2 mb-3">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-xs font-mono font-black text-white bg-[#1e1e1e] px-2 py-0.5 rounded">
                            #{order.id.slice(-4).toUpperCase()}
                          </span>
                          <span className={`text-[10px] font-black uppercase px-2 py-0.5 rounded-full ${
                            isPending ? 'bg-amber-500/20 text-amber-300' : isPreparing ? 'bg-blue-500/20 text-blue-300' : isReady ? 'bg-emerald-500/20 text-emerald-300' : 'bg-zinc-700/40 text-gray-300'
                          }`}>
                            {order.status}
                          </span>
                          <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                            order.isPaid ? 'bg-emerald-500/15 text-emerald-400' : 'bg-rose-500/20 text-rose-300'
                          }`}>
                            {order.isPaid ? `PAID · ${order.paymentMethod || 'Done'}` : 'UNPAID'}
                          </span>
                        </div>
                        <span className="flex items-center gap-1 text-[11px] font-bold text-gray-300">
                          <Clock className="w-3 h-3 text-emerald-400" />
                          {order.pickupTime || 'ASAP'}
                        </span>
                      </div>

                      <div className="flex items-center gap-3 bg-black/30 p-3 rounded-xl border border-white/10 mb-3">
                        {order.clientPhotoUrl ? (
                          <img src={order.clientPhotoUrl} alt={order.clientName} className="w-11 h-11 rounded-xl object-cover border border-emerald-500/40 shrink-0" />
                        ) : (
                          <div className="w-11 h-11 rounded-xl bg-[#222] flex items-center justify-center text-emerald-400 font-black shrink-0">
                            {order.clientName ? order.clientName.charAt(0).toUpperCase() : <UserIcon className="w-5 h-5" />}
                          </div>
                        )}
                        <div className="min-w-0 flex-1">
                          <h3 className="text-sm font-black text-white truncate">{order.clientName}</h3>
                          <div className="flex items-center gap-2 text-[11px] text-gray-400">
                            <span className="text-emerald-400 font-bold flex items-center gap-0.5"><Hash className="w-3 h-3" />{order.memberId}</span>
                            {order.clientPhone && order.clientPhone !== 'N/A' && (
                              <span className="flex items-center gap-0.5"><Phone className="w-3 h-3" />{order.clientPhone}</span>
                            )}
                          </div>
                        </div>
                        <div className="text-right font-mono font-black text-emerald-400 text-sm shrink-0">
                          {order.totalAmount} LE
                        </div>
                      </div>

                      <div className="bg-black/40 rounded-xl p-3 border border-white/10 space-y-1.5 mb-3">
                        {(order.items || []).map((item, idx) => (
                          <div key={idx} className="flex items-start justify-between gap-2 text-xs">
                            <div className="flex items-center gap-2">
                              <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 font-black text-[11px]">{item.quantity}x</span>
                              <span className="font-bold text-white">{item.name}</span>
                            </div>
                          </div>
                        ))}
                      </div>
                      {(order as any).notes && (
                        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 mb-3 text-xs text-amber-200 font-semibold">
                          <span className="uppercase text-[10px] font-black text-amber-400 mr-1.5">Note:</span>
                          {String((order as any).notes)}
                        </div>
                      )}
                    </div>

                    <div className="space-y-2 pt-2 border-t border-white/10">
                      {/* Quick Settlement for Pay-at-Counter Mobile Orders */}
                      {!order.isPaid && !(order as any).paymentId && (
                        <div className="flex items-center gap-1.5 bg-rose-500/10 border border-rose-500/30 rounded-xl p-2">
                          <span className="text-[10px] font-black uppercase text-rose-300 mr-auto">Mark Paid:</span>
                          {(['Cash', 'Credit Card', 'Instapay'] as const).map((m) => (
                            <button
                              key={m}
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleMarkOrderPaid(order, m)}
                              className="px-2 py-1 rounded-lg bg-[#1d1d1d] hover:bg-emerald-500 hover:text-black text-[10px] font-black text-white border border-white/15"
                            >
                              {m === 'Credit Card' ? 'Card' : m}
                            </button>
                          ))}
                        </div>
                      )}

                      {isPending && (
                        <div className="grid grid-cols-2 gap-2">
                          <button disabled={isBusy} onClick={() => handleUpdateOrderStatus(order, 'Preparing')} className="flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-black text-xs uppercase disabled:opacity-50">
                            <ChefHat className="w-4 h-4" /> Preparing
                          </button>
                          <button disabled={isBusy} onClick={() => handleUpdateOrderStatus(order, 'Ready')} className="flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-black font-black text-xs uppercase disabled:opacity-50">
                            <Bell className="w-4 h-4" /> Ready
                          </button>
                        </div>
                      )}
                      {isPreparing && (
                        <button disabled={isBusy} onClick={() => handleUpdateOrderStatus(order, 'Ready')} className="w-full flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-black font-black text-xs uppercase disabled:opacity-50">
                          <Bell className="w-4 h-4" /> Order Ready — Notify Member
                        </button>
                      )}
                      {isReady && (
                        <button disabled={isBusy} onClick={() => handleUpdateOrderStatus(order, 'Completed')} className="w-full flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-[#222] hover:bg-emerald-500 hover:text-black text-emerald-400 border border-emerald-500/40 font-black text-xs uppercase disabled:opacity-50">
                          <CheckCircle2 className="w-4 h-4" /> Picked Up / Complete
                        </button>
                      )}
                      {isCompleted && (
                        <div className="flex items-center justify-center gap-1 py-1 text-xs font-bold text-emerald-400">
                          <Check className="w-4 h-4" /> Completed
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}

      {/* ─── MODE 2: COUNTER WALK-IN POS ─── */}
      {mode === 'pos' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          <div className="lg:col-span-2 space-y-3">
            <div className="relative">
              <Search className="w-4 h-4 text-gray-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={posSearch}
                onChange={(e) => setPosSearch(e.target.value)}
                placeholder="Search drinks, shakes, coffee..."
                className="w-full bg-[#141414] border border-[#2a2a2a] rounded-xl pl-9 pr-3 py-2.5 text-sm text-white placeholder-gray-500 focus:outline-none focus:border-emerald-500"
              />
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 max-h-[65vh] overflow-y-auto pr-1">
              {liveMenu
                .filter((item) => !posSearch.trim() || item.name.toLowerCase().includes(posSearch.toLowerCase()) || item.category.toLowerCase().includes(posSearch.toLowerCase()))
                .map((item) => {
                  const qty = posCart[item.id] || 0;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      disabled={item.isOutOfStock}
                      onClick={() => setPosCart((prev) => ({ ...prev, [item.id]: (prev[item.id] || 0) + 1 }))}
                      className={`text-left p-3 rounded-xl border transition-all ${
                        item.isOutOfStock
                          ? 'bg-[#101010] border-rose-500/30 opacity-50 cursor-not-allowed'
                          : qty > 0
                          ? 'bg-emerald-500/15 border-emerald-500 text-white'
                          : 'bg-[#141414] border-[#262626] hover:border-emerald-500/50 text-white'
                      }`}
                    >
                      <div className="text-[10px] font-bold uppercase text-gray-400 truncate">{item.category}</div>
                      <div className="text-sm font-black mt-0.5 leading-snug">{item.name}</div>
                      <div className="flex items-center justify-between mt-2">
                        <span className="font-mono font-black text-emerald-400 text-xs">{item.price} LE</span>
                        {item.isOutOfStock ? (
                          <span className="text-[10px] font-bold text-rose-400">OOS</span>
                        ) : qty > 0 ? (
                          <span className="px-2 py-0.5 rounded-full bg-emerald-500 text-black text-[10px] font-black">{qty}x</span>
                        ) : null}
                      </div>
                    </button>
                  );
                })}
            </div>
          </div>

          <div className="bg-[#121212] border border-[#2a2a2a] rounded-2xl p-4 space-y-4 h-fit">
            <h2 className="text-sm font-black uppercase tracking-wider text-emerald-400 flex items-center gap-2">
              <ShoppingBag className="w-4 h-4" /> Counter POS Checkout
            </h2>

            {/* Member / Walk-in picker */}
            <div className="space-y-2">
              <label className="text-[11px] font-bold uppercase text-gray-400">Customer (Optional)</label>
              {posSelectedClient ? (
                <div className="flex items-center justify-between bg-emerald-500/10 border border-emerald-500/40 rounded-xl p-2.5 text-xs">
                  <div>
                    <div className="font-black text-white">{posSelectedClient.name}</div>
                    <div className="text-emerald-300 font-mono">{posSelectedClient.memberId || posSelectedClient.phone}</div>
                  </div>
                  <button type="button" onClick={() => setPosSelectedClient(null)} className="text-gray-300 hover:text-white">
                    <X className="w-4 h-4" />
                  </button>
                </div>
              ) : (
                <>
                  <input
                    value={posClientSearch}
                    onChange={(e) => setPosClientSearch(e.target.value)}
                    placeholder="Search member name, phone, ID..."
                    className="w-full bg-black/50 border border-[#2a2a2a] rounded-lg px-3 py-2 text-xs text-white"
                  />
                  {posClientMatches.length > 0 && (
                    <div className="space-y-1 max-h-32 overflow-y-auto">
                      {posClientMatches.map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => { setPosSelectedClient(c); setPosClientSearch(''); }}
                          className="w-full text-left px-2.5 py-1.5 rounded-lg bg-[#1c1c1c] hover:bg-emerald-500/20 text-xs text-white flex justify-between"
                        >
                          <span className="font-bold truncate">{c.name}</span>
                          <span className="text-gray-400 font-mono ml-2">{c.memberId || c.phone}</span>
                        </button>
                      ))}
                    </div>
                  )}
                  <input
                    value={posGuestName}
                    onChange={(e) => setPosGuestName(e.target.value)}
                    placeholder="Or Walk-in Guest name"
                    className="w-full bg-black/50 border border-[#2a2a2a] rounded-lg px-3 py-1.5 text-xs text-white"
                  />
                </>
              )}
            </div>

            {/* Cart Items */}
            <div className="space-y-1.5 border-y border-[#262626] py-3 max-h-56 overflow-y-auto">
              {posCartItems.length === 0 ? (
                <p className="text-xs text-gray-500 text-center py-4">Tap items on the left to build order</p>
              ) : (
                posCartItems.map(({ item, qty, subtotal }) => (
                  <div key={item.id} className="flex items-center justify-between text-xs gap-2">
                    <span className="font-bold text-white truncate flex-1">{item.name}</span>
                    <div className="flex items-center gap-1">
                      <button type="button" onClick={() => setPosCart((p) => ({ ...p, [item.id]: Math.max(0, (p[item.id] || 0) - 1) }))} className="w-6 h-6 rounded bg-[#222] flex items-center justify-center"><Minus className="w-3 h-3" /></button>
                      <span className="w-5 text-center font-mono font-bold">{qty}</span>
                      <button type="button" onClick={() => setPosCart((p) => ({ ...p, [item.id]: (p[item.id] || 0) + 1 }))} className="w-6 h-6 rounded bg-[#222] flex items-center justify-center"><Plus className="w-3 h-3" /></button>
                    </div>
                    <span className="font-mono text-emerald-400 font-bold w-14 text-right">{subtotal}</span>
                  </div>
                ))
              )}
            </div>

            {/* Tender Selection */}
            <div className="grid grid-cols-2 gap-1.5">
              {([
                { id: 'Cash', label: 'Cash', icon: Banknote },
                { id: 'Credit Card', label: 'Card', icon: CreditCard },
                { id: 'Instapay', label: 'Instapay', icon: Smartphone },
                { id: 'Wallet Balance', label: 'Wallet', icon: Wallet },
              ] as const).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setPosTender(t.id)}
                  className={`flex items-center justify-center gap-1.5 py-2 rounded-lg border text-xs font-black ${
                    posTender === t.id ? 'bg-emerald-500 text-black border-emerald-400' : 'bg-[#1a1a1a] text-gray-300 border-[#2a2a2a]'
                  }`}
                >
                  <t.icon className="w-3.5 h-3.5" /> {t.label}
                </button>
              ))}
            </div>

            <div className="flex items-center justify-between text-base font-black">
              <span>Total</span>
              <span className="font-mono text-emerald-400">{posTotal} LE</span>
            </div>

            <button
              type="button"
              disabled={posTotal <= 0 || posSubmitting}
              onClick={handleSubmitPosOrder}
              className="w-full py-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-black font-black text-xs uppercase tracking-wider disabled:opacity-40"
            >
              {posSubmitting ? 'Processing...' : `Charge ${posTotal} LE & Send to Queue`}
            </button>
          </div>
        </div>
      )}

      {/* ─── MODE 3: KITCHEN PAYMENTS & REVENUE (STRICTLY KITCHEN ONLY) ─── */}
      {mode === 'payments' && (() => {
        const now = new Date();
        const todayStr = now.toISOString().slice(0, 10);
        const start7 = new Date(now.getTime() - 6 * 86400_000).toISOString().slice(0, 10);
        const start30 = new Date(now.getTime() - 29 * 86400_000).toISOString().slice(0, 10);
        const monthPrefix = todayStr.slice(0, 7);

        const activePaid = kitchenPayments.filter((p) => p.status !== 'refunded');
        const payAmt = (p: Payment) => Number(p.amount_paid ?? p.amount ?? 0);
        const payDate = (p: Payment) => String(p.date || p.created_at || '').slice(0, 10);

        const todayRev = activePaid.filter((p) => payDate(p) === todayStr).reduce((s, p) => s + payAmt(p), 0);
        const weekRev = activePaid.filter((p) => payDate(p) >= start7).reduce((s, p) => s + payAmt(p), 0);
        const monthRev = activePaid.filter((p) => payDate(p).startsWith(monthPrefix)).reduce((s, p) => s + payAmt(p), 0);
        const unpaidOrders = orders.filter((o) => !o.isPaid && o.status !== 'Cancelled');
        const unpaidTotal = unpaidOrders.reduce((s, o) => s + Number(o.totalAmount || 0), 0);

        const q = paySearch.trim().toLowerCase();
        const filteredPays = kitchenPayments.filter((p) => {
          const d = payDate(p);
          if (payRange === 'today' && d !== todayStr) return false;
          if (payRange === '7d' && d < start7) return false;
          if (payRange === '30d' && d < start30) return false;
          if (!q) return true;
          return (
            String(p.clientName || p.client_name || '').toLowerCase().includes(q) ||
            String(p.notes || '').toLowerCase().includes(q) ||
            String(p.method || '').toLowerCase().includes(q) ||
            String(p.memberId || '').toLowerCase().includes(q)
          );
        });

        const byTender = filteredPays
          .filter((p) => p.status !== 'refunded')
          .reduce<Record<string, number>>((acc, p) => {
            const k = String(p.method || 'Cash');
            acc[k] = (acc[k] || 0) + payAmt(p);
            return acc;
          }, {});

        const handleExportCsv = () => {
          const rows = [
            ['Date', 'Customer', 'Member ID', 'Method', 'Amount (EGP)', 'Status', 'Items / Notes'],
            ...filteredPays.map((p) => [
              String(p.date || p.created_at || ''),
              String(p.clientName || p.client_name || 'Guest').replace(/,/g, ' '),
              String(p.memberId || ''),
              String(p.method || ''),
              String(payAmt(p)),
              String(p.status || 'paid'),
              String(p.notes || '').replace(/,/g, ';'),
            ]),
          ];
          const csv = rows.map((r) => r.map((v) => `"${v}"`).join(',')).join('\n');
          const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = `earths-kitchen-payments-${todayStr}.csv`;
          a.click();
          URL.revokeObjectURL(url);
        };

        return (
          <div className="space-y-5">
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-4">
                <div className="text-[10px] font-black uppercase tracking-wider text-emerald-300">Today&apos;s Revenue</div>
                <div className="text-2xl font-black font-mono text-white mt-1">{todayRev.toLocaleString()} <span className="text-xs text-emerald-300">LE</span></div>
              </div>
              <div className="rounded-2xl border border-[#2a2a2a] bg-[#121212] p-4">
                <div className="text-[10px] font-black uppercase tracking-wider text-gray-400">Last 7 Days</div>
                <div className="text-2xl font-black font-mono text-white mt-1">{weekRev.toLocaleString()} <span className="text-xs text-gray-400">LE</span></div>
              </div>
              <div className="rounded-2xl border border-[#2a2a2a] bg-[#121212] p-4">
                <div className="text-[10px] font-black uppercase tracking-wider text-gray-400">This Month</div>
                <div className="text-2xl font-black font-mono text-white mt-1">{monthRev.toLocaleString()} <span className="text-xs text-gray-400">LE</span></div>
              </div>
              <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4">
                <div className="text-[10px] font-black uppercase tracking-wider text-amber-300">Unpaid Counter Orders ({unpaidOrders.length})</div>
                <div className="text-2xl font-black font-mono text-white mt-1">{unpaidTotal.toLocaleString()} <span className="text-xs text-amber-300">LE</span></div>
              </div>
            </div>

            {Object.keys(byTender).length > 0 && (
              <div className="flex flex-wrap gap-2">
                {Object.entries(byTender).map(([method, sum]) => (
                  <div key={method} className="px-3 py-1.5 rounded-xl border border-[#2a2a2a] bg-[#141414] text-xs font-bold text-gray-200 flex items-center gap-2">
                    <span className="text-gray-400">{method}:</span>
                    <span className="font-mono text-emerald-400">{sum.toLocaleString()} LE</span>
                  </div>
                ))}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex gap-1.5 flex-wrap">
                {([
                  { id: 'today', label: 'Today' },
                  { id: '7d', label: '7 Days' },
                  { id: '30d', label: '30 Days' },
                  { id: 'all', label: 'All Kitchen' },
                ] as const).map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => setPayRange(r.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-black border ${
                      payRange === r.id ? 'bg-emerald-500 text-black border-emerald-400' : 'bg-[#141414] text-gray-300 border-[#262626]'
                    }`}
                  >
                    {r.label}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-2">
                <input
                  value={paySearch}
                  onChange={(e) => setPaySearch(e.target.value)}
                  placeholder="Search customer, item, tender..."
                  className="bg-[#141414] border border-[#2a2a2a] rounded-xl px-3 py-1.5 text-xs text-white w-56"
                />
                <button
                  type="button"
                  onClick={handleExportCsv}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#161616] hover:bg-[#222] text-emerald-400 border border-emerald-500/30 text-xs font-bold"
                >
                  <Download className="w-3.5 h-3.5" /> CSV
                </button>
              </div>
            </div>

            <div className="bg-[#121212] border border-[#2a2a2a] rounded-2xl overflow-hidden overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-[#1a1a1a] text-gray-400 uppercase text-[10px]">
                  <tr>
                    <th className="py-2.5 px-4">Date</th>
                    <th className="py-2.5 px-4">Customer</th>
                    <th className="py-2.5 px-4">Items / Notes</th>
                    <th className="py-2.5 px-4">Method</th>
                    <th className="py-2.5 px-4 text-right">Amount</th>
                    <th className="py-2.5 px-4 text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#222]">
                  {filteredPays.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-10 text-center text-gray-500">
                        No Earth&apos;s Kitchen payments recorded for this period yet.
                      </td>
                    </tr>
                  ) : (
                    filteredPays.map((p) => (
                      <tr key={p.id} className="hover:bg-[#181818]">
                        <td className="py-2.5 px-4 text-gray-400 whitespace-nowrap font-mono">
                          {String(p.date || p.created_at || '').slice(0, 16).replace('T', ' ')}
                        </td>
                        <td className="py-2.5 px-4 font-bold text-white">
                          {p.clientName || p.client_name || 'Walk-in Guest'}
                        </td>
                        <td className="py-2.5 px-4 text-gray-300 max-w-xs truncate">{p.notes || p.packageType || "Earth's Kitchen"}</td>
                        <td className="py-2.5 px-4 text-gray-300">{p.method}</td>
                        <td className="py-2.5 px-4 text-right font-mono font-black text-emerald-400">
                          {payAmt(p).toLocaleString()} LE
                        </td>
                        <td className="py-2.5 px-4 text-right">
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                            p.status === 'refunded' ? 'bg-rose-500/20 text-rose-300' : 'bg-emerald-500/15 text-emerald-400'
                          }`}>
                            {p.status || 'paid'}
                          </span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        );
      })()}

      {/* ─── MODE 4: LIVE MENU & OUT-OF-STOCK MANAGER ─── */}
      {mode === 'menu' && (
        <div className="space-y-4">
          <div className="bg-[#121212] border border-[#2a2a2a] rounded-2xl p-4 grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
            <div>
              <label className="text-[10px] font-bold uppercase text-gray-400 block mb-1">New Item Name</label>
              <input value={newItemName} onChange={(e) => setNewItemName(e.target.value)} placeholder="e.g. Iced Matcha Protein" className="w-full bg-black/50 border border-[#2a2a2a] rounded-lg px-3 py-2 text-xs text-white" />
            </div>
            <div>
              <label className="text-[10px] font-bold uppercase text-gray-400 block mb-1">Category</label>
              <select value={newItemCategory} onChange={(e) => setNewItemCategory(e.target.value as EarthsKitchenCategory)} className="w-full bg-black/50 border border-[#2a2a2a] rounded-lg px-3 py-2 text-xs text-white">
                {EARTHS_KITCHEN_CATEGORIES.map((cat) => <option key={cat} value={cat}>{cat}</option>)}
              </select>
            </div>
            <div>
              <label className="text-[10px] font-bold uppercase text-gray-400 block mb-1">Price (LE)</label>
              <input type="number" value={newItemPrice} onChange={(e) => setNewItemPrice(e.target.value)} placeholder="180" className="w-full bg-black/50 border border-[#2a2a2a] rounded-lg px-3 py-2 text-xs text-white" />
            </div>
            <button type="button" disabled={savingMenu} onClick={handleAddCustomItem} className="py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-black font-black text-xs uppercase flex items-center justify-center gap-1.5">
              <Plus className="w-4 h-4" /> Add Menu Item
            </button>
          </div>

          <div className="relative max-w-md">
            <Search className="w-4 h-4 text-gray-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input value={menuSearch} onChange={(e) => setMenuSearch(e.target.value)} placeholder="Filter menu items..." className="w-full bg-[#141414] border border-[#2a2a2a] rounded-xl pl-9 pr-3 py-2 text-xs text-white" />
          </div>

          <div className="bg-[#121212] border border-[#2a2a2a] rounded-2xl overflow-hidden overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-[#1a1a1a] text-gray-400 uppercase text-[10px]">
                <tr>
                  <th className="py-2.5 px-4">Item</th>
                  <th className="py-2.5 px-4">Category</th>
                  <th className="py-2.5 px-4 text-right">Price (LE)</th>
                  <th className="py-2.5 px-4 text-right">Availability</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#222]">
                {liveMenu
                  .filter((i) => !menuSearch.trim() || i.name.toLowerCase().includes(menuSearch.toLowerCase()) || i.category.toLowerCase().includes(menuSearch.toLowerCase()))
                  .map((item) => (
                    <tr key={item.id} className="hover:bg-[#181818]">
                      <td className="py-2.5 px-4 font-bold text-white">{item.name}</td>
                      <td className="py-2.5 px-4 text-gray-400">{item.category}</td>
                      <td className="py-2.5 px-4 text-right">
                        {editingPriceId === item.id ? (
                          <div className="inline-flex items-center gap-1">
                            <input
                              type="number"
                              value={editingPriceValue}
                              onChange={(e) => setEditingPriceValue(e.target.value)}
                              className="w-20 bg-black border border-emerald-500 rounded px-2 py-1 text-right text-xs text-white"
                            />
                            <button type="button" onClick={() => handleSavePrice(item.id)} className="px-2 py-1 rounded bg-emerald-500 text-black font-black text-[10px]">Save</button>
                            <button type="button" onClick={() => setEditingPriceId(null)} className="px-1.5 py-1 text-gray-400 text-[10px]">✕</button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => { setEditingPriceId(item.id); setEditingPriceValue(String(item.price)); }}
                            className="font-mono font-black text-emerald-400 hover:underline"
                          >
                            {item.price} LE
                          </button>
                        )}
                      </td>
                      <td className="py-2.5 px-4 text-right">
                        <button
                          type="button"
                          disabled={savingMenu}
                          onClick={() => handleToggleStock(item.id)}
                          className={`px-3 py-1 rounded-full text-[10px] font-black uppercase border ${
                            item.isOutOfStock
                              ? 'bg-rose-500/20 text-rose-300 border-rose-500/40'
                              : 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
                          }`}
                        >
                          {item.isOutOfStock ? 'Out of Stock' : 'In Stock'}
                        </button>
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ─── MODE 5: KITCHEN INVENTORY & STOCK ─── */}
      {mode === 'inventory' && (
        <div className="bg-background text-foreground rounded-2xl border border-[#2a2a2a] p-4 sm:p-5">
          <KitchenInventoryManager />
        </div>
      )}
    </div>
  );
}

export default KitchenKioskView;
