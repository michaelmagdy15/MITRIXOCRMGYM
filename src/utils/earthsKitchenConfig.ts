import {
  EARTHS_KITCHEN_ADDONS,
  EARTHS_KITCHEN_MENU,
  EARTHS_KITCHEN_OAT_BAR_ADDONS,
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

export type KitchenGoalMode = 'auto' | 'lean_cut' | 'muscle_gain' | 'pre_workout' | 'recovery';

export interface KitchenRecommendationResult {
  resolvedGoal: Exclude<KitchenGoalMode, 'auto'>;
  reason: string;
  matchedFromVisbody: boolean;
  items: MergedEarthsKitchenMenuItem[];
}

export function mergeEarthsKitchenMenu(config?: EarthsKitchenMenuConfig | null): {
  items: MergedEarthsKitchenMenuItem[];
  addons: EarthsKitchenAddon[];
  oatBarAddons: EarthsKitchenAddon[];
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

  const mapAddons = (list: EarthsKitchenAddon[]) =>
    list.map((addon) => {
      const override = addonPriceOverrides[addon.id];
      const hasOverride = typeof override === 'number' && Number.isFinite(override) && override >= 0;
      return {
        ...addon,
        price: hasOverride ? override : addon.price,
      };
    });

  return {
    items,
    addons: mapAddons(EARTHS_KITCHEN_ADDONS),
    oatBarAddons: mapAddons(EARTHS_KITCHEN_OAT_BAR_ADDONS),
  };
}

/**
 * Recommends up to 4 in-stock items tailored to the member's goal or latest Visbody-M60 scan.
 */
export function getSmartKitchenRecommendations(
  items: MergedEarthsKitchenMenuItem[],
  opts: {
    goal: KitchenGoalMode;
    latestInBody?: { bodyFat?: number; visceralFatLevel?: number; muscleMass?: number; bmr?: number } | null;
    hour?: number;
  }
): KitchenRecommendationResult {
  const inStock = items.filter((i) => !i.isOutOfStock);
  const scan = opts.latestInBody;
  const hour = opts.hour ?? new Date().getHours();

  let resolvedGoal: Exclude<KitchenGoalMode, 'auto'>;
  let reason = '';
  let matchedFromVisbody = false;

  if (opts.goal === 'auto') {
    if (scan && ((scan.visceralFatLevel ?? 0) >= 10 || (scan.bodyFat ?? 0) >= 25)) {
      resolvedGoal = 'lean_cut';
      reason = 'Matched to your latest Visbody-M60 scan — lean, high-satiety & low-calorie picks.';
      matchedFromVisbody = true;
    } else if (scan && (scan.bodyFat ?? 99) < 16) {
      resolvedGoal = 'muscle_gain';
      reason = 'Matched to your lean Visbody-M60 scan — high-protein fuel for building mass.';
      matchedFromVisbody = true;
    } else if (hour >= 5 && hour <= 11) {
      resolvedGoal = 'pre_workout';
      reason = 'Morning training window — clean energy & caffeine-powered pumps.';
    } else {
      resolvedGoal = 'recovery';
      reason = 'Post-training recovery — 30g+ protein & hydration essentials.';
    }
  } else {
    resolvedGoal = opts.goal;
    if (resolvedGoal === 'lean_cut') reason = 'Low-calorie, sugar-free & high-protein options to stay lean.';
    else if (resolvedGoal === 'muscle_gain') reason = 'Calorie-dense shakes & 35g+ protein picks for clean gains.';
    else if (resolvedGoal === 'pre_workout') reason = 'Caffeine, focus & clean carbs before you train.';
    else reason = 'Balanced protein, collagen & electrolyte recovery blends.';
  }

  const pickByIds = (ids: string[]) =>
    ids
      .map((id) => inStock.find((i) => i.id === id))
      .filter((x): x is MergedEarthsKitchenMenuItem => Boolean(x));

  const priorityMap: Record<Exclude<KitchenGoalMode, 'auto'>, string[]> = {
    lean_cut: ['ek-acai-berry', 'ek-gut-healer', 'ek-hormone-harmony', 'ek-blueblast', 'ek-cloud-coconut-matcha', 'ek-diet-support-tea'],
    muscle_gain: ['ek-nutz-for-gainz', 'ek-tamr-tahini', 'ek-testosterone-booster', 'ek-tres-leches', 'ek-choconana'],
    pre_workout: ['ek-big-matcha-energy', 'ek-pre-pump', 'ek-pre-workout-scoop', 'ek-vanilla-protein-cold-foam-latte', 'ek-chocolate-protein-cold-foam-latte'],
    recovery: ['ek-berryland', 'ek-choconana', 'ek-skin-booster', 'ek-hydration-station', 'ek-custom-oat-jar', 'ek-immunity-shot'],
  };

  const picked = pickByIds(priorityMap[resolvedGoal]).slice(0, 4);
  return {
    resolvedGoal,
    reason,
    matchedFromVisbody,
    items: picked,
  };
}

/**
 * Sums total macros across cart items AND add-ons (e.g., Protein Scoop +24g P / +110 kcal).
 */
export function computeCartMacros(
  cartItems: Array<{
    item?: { macros?: { calories?: number; protein?: number; carbs?: number; fat?: number } };
    qty: number;
    addons?: Array<{ proteinBonus?: number; caloriesBonus?: number }>;
  }>
): { calories: number; protein: number; carbs: number; fat: number } {
  let calories = 0;
  let protein = 0;
  let carbs = 0;
  let fat = 0;

  for (const ci of cartItems) {
    const qty = Math.max(0, Number(ci.qty) || 0);
    if (!ci.item || qty <= 0) continue;
    calories += (Number(ci.item.macros?.calories) || 0) * qty;
    protein += (Number(ci.item.macros?.protein) || 0) * qty;
    carbs += (Number(ci.item.macros?.carbs) || 0) * qty;
    fat += (Number(ci.item.macros?.fat) || 0) * qty;
    for (const ad of ci.addons || []) {
      calories += (Number(ad.caloriesBonus) || 0) * qty;
      protein += (Number(ad.proteinBonus) || 0) * qty;
    }
  }

  return {
    calories: Math.round(calories),
    protein: Math.round(protein * 10) / 10,
    carbs: Math.round(carbs * 10) / 10,
    fat: Math.round(fat * 10) / 10,
  };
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
