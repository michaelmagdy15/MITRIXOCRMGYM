import {
  EARTHS_KITCHEN_ADDONS,
  EARTHS_KITCHEN_MENU,
  type EarthsKitchenAddon,
  type EarthsKitchenMenuItem,
} from '../data/earthsKitchenMenu';

export interface EarthsKitchenMenuConfig {
  priceOverrides?: Record<string, number>;
  outOfStockIds?: string[];
  customItems?: EarthsKitchenMenuItem[];
  addonPriceOverrides?: Record<string, number>;
  updatedAt?: string;
  updatedBy?: string;
}

export interface MergedEarthsKitchenMenuItem extends EarthsKitchenMenuItem {
  isOutOfStock: boolean;
  isCustom?: boolean;
  basePrice?: number;
}

export function mergeEarthsKitchenMenu(config?: EarthsKitchenMenuConfig | null): {
  items: MergedEarthsKitchenMenuItem[];
  addons: EarthsKitchenAddon[];
} {
  const priceOverrides = config?.priceOverrides || {};
  const outOfStockSet = new Set(Array.isArray(config?.outOfStockIds) ? config!.outOfStockIds! : []);
  const customItems = Array.isArray(config?.customItems) ? config!.customItems! : [];
  const addonPriceOverrides = config?.addonPriceOverrides || {};

  const items: MergedEarthsKitchenMenuItem[] = EARTHS_KITCHEN_MENU.map((item) => {
    const override = priceOverrides[item.id];
    const hasOverride = typeof override === 'number' && Number.isFinite(override) && override >= 0;
    return {
      ...item,
      basePrice: item.price,
      price: hasOverride ? override : item.price,
      isOutOfStock: outOfStockSet.has(item.id),
    };
  });

  const seenIds = new Set(items.map((i) => i.id));
  for (const ci of customItems) {
    if (!ci || !ci.id || seenIds.has(ci.id)) continue;
    seenIds.add(ci.id);
    const override = priceOverrides[ci.id];
    const hasOverride = typeof override === 'number' && Number.isFinite(override) && override >= 0;
    items.push({
      ...ci,
      basePrice: ci.price,
      price: hasOverride ? override : ci.price,
      isOutOfStock: outOfStockSet.has(ci.id),
      isCustom: true,
    });
  }

  const addons: EarthsKitchenAddon[] = EARTHS_KITCHEN_ADDONS.map((addon) => {
    const override = addonPriceOverrides[addon.id];
    const hasOverride = typeof override === 'number' && Number.isFinite(override) && override >= 0;
    return {
      ...addon,
      price: hasOverride ? override : addon.price,
    };
  });

  return { items, addons };
}

export function getKitchenOrderTimestamp(order: { createdAt?: string; orderedAt?: string }): string {
  return String(order.createdAt || order.orderedAt || '');
}

export function sortKitchenOrdersNewestFirst<T extends { createdAt?: string; orderedAt?: string }>(
  orders: T[]
): T[] {
  return [...orders].sort((a, b) =>
    getKitchenOrderTimestamp(b).localeCompare(getKitchenOrderTimestamp(a))
  );
}

/**
 * Returns true ONLY for payments belonging to Earth's Kitchen / Juice Bar.
 * Used to keep the Kitchen Admin portal strictly isolated from gym memberships, PT & corporate revenue.
 */
export function isKitchenOnlyPayment(p: {
  package_category_type?: unknown;
  packageType?: unknown;
  sales_rep_id?: unknown;
  salesName?: unknown;
} | null | undefined): boolean {
  if (!p) return false;
  const cat = String(p.package_category_type || '').trim().toLowerCase();
  if (cat === 'juice bar' || cat === 'kitchen' || cat === "earth's kitchen") return true;
  if (String(p.sales_rep_id || '').trim() === 'earths_kitchen_kiosk') return true;
  const pkg = String(p.packageType || '').trim().toLowerCase();
  if (
    pkg.includes('kitchen') ||
    pkg.includes('juice bar') ||
    pkg.includes('juicebar') ||
    pkg.includes("earth's") ||
    pkg.includes('smoothie') ||
    pkg.includes('shake')
  ) {
    return true;
  }
  const repName = String(p.salesName || '').trim().toLowerCase();
  if (repName.includes("earth's kitchen") || repName === 'kitchen') return true;
  return false;
}
