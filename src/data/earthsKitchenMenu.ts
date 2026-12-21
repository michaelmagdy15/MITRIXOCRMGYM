export type EarthsKitchenTag =
  | 'high_protein'
  | 'low_cal'
  | 'sugar_free'
  | 'caffeine'
  | 'collagen_gut'
  | 'recovery'
  | 'bulk'
  | 'oat_builder';

export interface EarthsKitchenMenuItem {
  id: string;
  name: string;
  category: EarthsKitchenCategory;
  price: number;
  description?: string;
  macros?: {
    calories?: number;
    protein?: number;
    fat?: number;
    carbs?: number;
  };
  supportsAddons?: boolean;
  addonGroup?: 'drink' | 'oat_bar' | 'none';
  tags?: EarthsKitchenTag[];
  choices?: {
    label: string;
    options: string[];
  };
  isOatBarBuilder?: boolean;
}

export type EarthsKitchenCategory =
  | 'Pre Workout'
  | 'Collagen Shakes'
  | 'Protein Shakes'
  | 'Coffee Based'
  | 'Matcha'
  | 'Protein Cold Foam'
  | 'Hot Beverages'
  | 'Mocktails'
  | 'Oat Bar'
  | 'Desserts'
  | 'Wellness Bites'
  | 'Water';

export interface EarthsKitchenAddon {
  id: string;
  name: string;
  price: number;
  description?: string;
  proteinBonus?: number;
  caloriesBonus?: number;
}

export const EARTHS_KITCHEN_CATEGORIES: EarthsKitchenCategory[] = [
  'Pre Workout',
  'Collagen Shakes',
  'Protein Shakes',
  'Coffee Based',
  'Matcha',
  'Protein Cold Foam',
  'Hot Beverages',
  'Mocktails',
  'Oat Bar',
  'Desserts',
  'Wellness Bites',
  'Water',
];

// Official Page 2 Drink Add-Ons
export const EARTHS_KITCHEN_ADDONS: EarthsKitchenAddon[] = [
  {
    id: 'addon-milk-alt',
    name: 'Milk Alternative',
    price: 40,
    description: 'Almond, Coconut, or Oat milk substitute',
  },
  {
    id: 'addon-creatine',
    name: 'Creatine',
    price: 60,
    description: '5g pure micronized creatine monohydrate',
  },
  {
    id: 'addon-protein-scoop',
    name: 'Protein Scoop',
    price: 80,
    description: '+24g protein boost',
    proteinBonus: 24,
    caloriesBonus: 110,
  },
  {
    id: 'addon-toppings',
    name: 'Toppings',
    price: 30,
    description: 'Chia / Flax / Shaved Coconut',
  },
];

// Official Page 3 Oat Bar Add-Ons
export const EARTHS_KITCHEN_OAT_BAR_ADDONS: EarthsKitchenAddon[] = [
  {
    id: 'oat-addon-half-protein',
    name: 'Half Scoop Protein',
    price: 70,
    description: '+12g protein boost',
    proteinBonus: 12,
    caloriesBonus: 55,
  },
  {
    id: 'oat-addon-creatine',
    name: 'Creatine',
    price: 60,
    description: '5g micronized creatine monohydrate',
  },
  {
    id: 'oat-addon-fruit',
    name: 'Extra Fruit Topping',
    price: 30,
    description: 'Additional seasonal fruit',
  },
  {
    id: 'oat-addon-crispy',
    name: 'Extra Crispy Topping',
    price: 25,
    description: 'Granola or sugar-free biscuit',
  },
  {
    id: 'oat-addon-sauce',
    name: 'Extra Sauce',
    price: 25,
    description: 'Peanut butter, SF chocolate, or honey',
  },
];

export const OAT_BAR_BUILDER_OPTIONS = {
  base: ['Overnight Oats', 'Chia Seed Pudding'],
  yogurt: ['Greek Yogurt', 'Plain Yogurt', 'No Yogurt'],
  fruits: ['Banana', 'Strawberry', 'Blueberry', 'Mango', 'Apple', 'Dates'],
  crispy: ['Granola', 'Sugar-Free Biscuit', 'None'],
  sauce: ['Peanut Butter', 'Sugar-Free Chocolate', 'Honey', 'None'],
  seeds: ['Sunflower Seeds', 'Flaxseed', 'Coconut Shavings', 'None'],
} as const;

export const EARTHS_KITCHEN_MENU: EarthsKitchenMenuItem[] = [
  // 1. Pre Workout (Page 1)
  {
    id: 'ek-big-matcha-energy',
    name: 'Big Matcha',
    category: 'Pre Workout',
    price: 200,
    description: 'Matcha, banana, protein powder, honey and milk.',
    macros: { calories: 334, protein: 32, fat: 8, carbs: 36 },
    supportsAddons: true,
    addonGroup: 'drink',
    tags: ['high_protein', 'caffeine'],
  },
  {
    id: 'ek-pre-pump',
    name: 'Pre Pump',
    category: 'Pre Workout',
    price: 210,
    description: 'Espresso shot, raw cocoa powder, banana, protein powder, milk & honey.',
    macros: { calories: 330, protein: 31, fat: 8, carbs: 35 },
    supportsAddons: true,
    addonGroup: 'drink',
    tags: ['high_protein', 'caffeine'],
  },
  {
    id: 'ek-pre-workout-scoop',
    name: 'Pre-Workout',
    category: 'Pre Workout',
    price: 100,
    description: 'Scoop of your flavour of choice of pre-workout.',
    supportsAddons: true,
    addonGroup: 'drink',
    tags: ['caffeine', 'low_cal', 'sugar_free'],
    choices: {
      label: 'Flavour',
      options: ['Fruit Punch', 'Blue Raspberry', 'Watermelon', 'Ask Counter'],
    },
  },

  // 2. Collagen Shakes (Page 1)
  {
    id: 'ek-hormone-harmony',
    name: 'Hormone Harmony',
    category: 'Collagen Shakes',
    price: 230,
    description: 'Banana, collagen powder, almond milk, cinnamon and honey.',
    macros: { calories: 223, protein: 13, fat: 4, carbs: 39 },
    supportsAddons: true,
    addonGroup: 'drink',
    tags: ['collagen_gut', 'low_cal', 'recovery'],
  },
  {
    id: 'ek-skin-booster',
    name: 'Skin Booster',
    category: 'Collagen Shakes',
    price: 230,
    description: 'Banana, pineapple, coconut milk, honey, beetroot powder and collagen powder.',
    macros: { calories: 255, protein: 12.2, fat: 5, carbs: 49 },
    supportsAddons: true,
    addonGroup: 'drink',
    tags: ['collagen_gut', 'recovery'],
  },
  {
    id: 'ek-gut-healer',
    name: 'Gut Healer',
    category: 'Collagen Shakes',
    price: 230,
    description: 'Sea moss powder, blueberry, strawberry, coconut milk, flaxseed, shaved coconut, honey.',
    macros: { calories: 166, protein: 2, fat: 6.5, carbs: 28 },
    supportsAddons: true,
    addonGroup: 'drink',
    tags: ['collagen_gut', 'low_cal', 'recovery'],
  },

  // 3. Protein Shakes (Page 1)
  {
    id: 'ek-berryland',
    name: 'Berryland',
    category: 'Protein Shakes',
    price: 200,
    description: 'Strawberry, banana, protein powder and milk.',
    macros: { calories: 310, protein: 30, fat: 6, carbs: 30 },
    supportsAddons: true,
    addonGroup: 'drink',
    tags: ['high_protein', 'recovery'],
  },
  {
    id: 'ek-choconana',
    name: 'Choconana',
    category: 'Protein Shakes',
    price: 200,
    description: 'Raw cocoa powder, banana, protein powder, milk and honey.',
    macros: { calories: 360, protein: 34, fat: 9, carbs: 39 },
    supportsAddons: true,
    addonGroup: 'drink',
    tags: ['high_protein', 'recovery'],
  },
  {
    id: 'ek-acai-berry',
    name: 'Acaiberry',
    category: 'Protein Shakes',
    price: 210,
    description: 'Acai, strawberry, protein powder, honey, milk.',
    macros: { calories: 290, protein: 30, fat: 9, carbs: 18 },
    supportsAddons: true,
    addonGroup: 'drink',
    tags: ['high_protein', 'recovery'],
  },
  {
    id: 'ek-nutz-for-gainz',
    name: 'Nutz for Gainz',
    category: 'Protein Shakes',
    price: 220,
    description: 'Peanut butter, banana, oats, protein powder, honey & milk.',
    macros: { calories: 716, protein: 48, fat: 36, carbs: 73 },
    supportsAddons: true,
    addonGroup: 'drink',
    tags: ['high_protein', 'bulk'],
  },
  {
    id: 'ek-testosterone-booster',
    name: 'Testosterone Booster',
    category: 'Protein Shakes',
    price: 210,
    description: 'Maca root, ginseng, cinnamon, banana, protein powder, honey & milk.',
    macros: { calories: 441, protein: 35, fat: 9.5, carbs: 60 },
    supportsAddons: true,
    addonGroup: 'drink',
    tags: ['high_protein', 'bulk'],
  },
  {
    id: 'ek-dark-glow',
    name: 'Dark Glow',
    category: 'Protein Shakes',
    price: 210,
    description: 'Activated charcoal, coconut cream, banana, protein powder, honey, milk and coconut shavings.',
    macros: { calories: 424, protein: 33, fat: 16, carbs: 36 },
    supportsAddons: true,
    addonGroup: 'drink',
    tags: ['high_protein', 'recovery'],
  },
  {
    id: 'ek-tamr-tahini',
    name: 'Tamr & Tahini',
    category: 'Protein Shakes',
    price: 220,
    description: 'Protein powder, dates, banana, tahini, milk, cinnamon.',
    macros: { calories: 541, protein: 38, fat: 24, carbs: 46 },
    supportsAddons: true,
    addonGroup: 'drink',
    tags: ['high_protein', 'bulk'],
  },
  {
    id: 'ek-blueblast',
    name: 'Blueblast',
    category: 'Protein Shakes',
    price: 220,
    description: 'Blueberry, strawberry, protein powder, honey and milk.',
    macros: { calories: 300, protein: 30, fat: 6, carbs: 22 },
    supportsAddons: true,
    addonGroup: 'drink',
    tags: ['high_protein', 'recovery'],
  },

  // 4. Coffee Based (Page 2)
  {
    id: 'ek-espresso-single',
    name: 'Espresso (Single)',
    category: 'Coffee Based',
    price: 55,
    description: 'Choice of single or double espresso.',
    tags: ['caffeine', 'low_cal', 'sugar_free'],
  },
  {
    id: 'ek-espresso-double',
    name: 'Espresso (Double)',
    category: 'Coffee Based',
    price: 75,
    description: 'Rich double shot espresso.',
    tags: ['caffeine', 'low_cal', 'sugar_free'],
  },
  {
    id: 'ek-turkish-single',
    name: 'Turkish (Single)',
    category: 'Coffee Based',
    price: 45,
    description: 'Choice of single or double shot.',
    tags: ['caffeine', 'low_cal', 'sugar_free'],
  },
  {
    id: 'ek-turkish-double',
    name: 'Turkish (Double)',
    category: 'Coffee Based',
    price: 55,
    description: 'Double shot Turkish coffee.',
    tags: ['caffeine', 'low_cal', 'sugar_free'],
  },
  {
    id: 'ek-americano',
    name: 'Americano',
    category: 'Coffee Based',
    price: 80,
    description: 'Rich double espresso, hot water.',
    tags: ['caffeine', 'low_cal', 'sugar_free'],
  },
  {
    id: 'ek-latte',
    name: 'Latte',
    category: 'Coffee Based',
    price: 110,
    description: 'Double shot espresso topped with smooth silky milk.',
    macros: { calories: 162, protein: 8.3, fat: 8.5, carbs: 13.4 },
    supportsAddons: true,
    addonGroup: 'drink',
    tags: ['caffeine', 'low_cal'],
  },
  {
    id: 'ek-cappuccino',
    name: 'Cappuccino',
    category: 'Coffee Based',
    price: 100,
    description: 'Double shot espresso topped with frothy silky milk.',
    macros: { calories: 162, protein: 8.3, fat: 8.5, carbs: 13.4 },
    supportsAddons: true,
    addonGroup: 'drink',
    tags: ['caffeine', 'low_cal'],
  },
  {
    id: 'ek-white-mocha',
    name: 'White Mocha',
    category: 'Coffee Based',
    price: 120,
    description: 'Double shot espresso topped with smooth silky milk, sweetened with condensed milk.',
    macros: { calories: 264, protein: 9.1, fat: 11.5, carbs: 31.4 },
    supportsAddons: true,
    addonGroup: 'drink',
    tags: ['caffeine'],
  },
  {
    id: 'ek-spanish-latte',
    name: 'Spanish Latte',
    category: 'Coffee Based',
    price: 120,
    description: 'Double shot espresso topped with smooth silky milk, sweetened with condensed milk.',
    macros: { calories: 258, protein: 10.7, fat: 11.1, carbs: 29.7 },
    supportsAddons: true,
    addonGroup: 'drink',
    tags: ['caffeine'],
  },
  {
    id: 'ek-flat-white',
    name: 'Flat White',
    category: 'Coffee Based',
    price: 90,
    description: 'A double shot of rich espresso topped with silky, lightly steamed milk.',
    macros: { calories: 80, protein: 4, fat: 4.1, carbs: 6.9 },
    supportsAddons: true,
    addonGroup: 'drink',
    tags: ['caffeine', 'low_cal'],
  },
  {
    id: 'ek-cortado',
    name: 'Cortado',
    category: 'Coffee Based',
    price: 80,
    description: 'Equal parts rich double espresso and warm, lightly steamed milk for a smooth finish.',
    macros: { calories: 43, protein: 2, fat: 2.1, carbs: 4 },
    supportsAddons: true,
    addonGroup: 'drink',
    tags: ['caffeine', 'low_cal'],
  },

  // 5. Matcha (Page 2)
  {
    id: 'ek-honey-matcha',
    name: 'Honey Matcha',
    category: 'Matcha',
    price: 160,
    description: 'Whisked matcha. Silky milk. Sweetened with pure honey.',
    macros: { calories: 254, protein: 8.9, fat: 8.5, carbs: 37.9 },
    supportsAddons: true,
    addonGroup: 'drink',
    tags: ['caffeine'],
  },
  {
    id: 'ek-spanish-matcha',
    name: 'Spanish Matcha',
    category: 'Matcha',
    price: 160,
    description: 'Vibrant green tea mellowed with velvety milk and a luscious, sweet finish of condensed milk.',
    macros: { calories: 259, protein: 11.2, fat: 11.1, carbs: 29.5 },
    supportsAddons: true,
    addonGroup: 'drink',
    tags: ['caffeine'],
  },
  {
    id: 'ek-cloud-coconut-matcha',
    name: 'Cloud Coconut Matcha',
    category: 'Matcha',
    price: 180,
    description: 'Vibrant whisked matcha over chilled water, crowned with a fluffy coconut and condensed milk cream cloud.',
    macros: { calories: 198, protein: 2.6, fat: 12.2, carbs: 20.3 },
    supportsAddons: true,
    addonGroup: 'drink',
    tags: ['caffeine', 'low_cal'],
  },
  {
    id: 'ek-spiced-banana-matcha',
    name: 'Spiced Banana Matcha',
    category: 'Matcha',
    price: 160,
    description: 'Like warm banana bread in a cup — smooth matcha and velvety milk spiced with cinnamon and sweet condensed milk.',
    macros: { calories: 263, protein: 10.2, fat: 9.8, carbs: 35 },
    supportsAddons: true,
    addonGroup: 'drink',
    tags: ['caffeine'],
  },

  // 6. Protein Cold Foam (Page 2)
  {
    id: 'ek-vanilla-protein-cold-foam-latte',
    name: 'Vanilla Protein Cold Foam Latte',
    category: 'Protein Cold Foam',
    price: 180,
    description: 'Classic iced latte upgraded — bold espresso and creamy milk topped with protein-packed cold foam.',
    macros: { calories: 324, protein: 21.2, fat: 19.8, carbs: 15 },
    supportsAddons: true,
    addonGroup: 'drink',
    tags: ['high_protein', 'caffeine'],
  },
  {
    id: 'ek-chocolate-protein-cold-foam-latte',
    name: 'Chocolate Protein Cold Foam Latte',
    category: 'Protein Cold Foam',
    price: 180,
    description: 'Classic iced latte upgraded — bold espresso and creamy milk topped with chocolatey protein cold foam.',
    macros: { calories: 336, protein: 22.1, fat: 20.5, carbs: 17.8 },
    supportsAddons: true,
    addonGroup: 'drink',
    tags: ['high_protein', 'caffeine'],
  },
  {
    id: 'ek-banana-protein-cold-foam-latte',
    name: 'Banana Protein Cold Foam Latte',
    category: 'Protein Cold Foam',
    price: 180,
    description: 'Classic iced latte upgraded — bold espresso and creamy milk topped with banana protein cold foam.',
    macros: { calories: 336, protein: 22.1, fat: 20.5, carbs: 17.8 },
    supportsAddons: true,
    addonGroup: 'drink',
    tags: ['high_protein', 'caffeine'],
  },

  // 7. Hot Beverages (Page 2)
  {
    id: 'ek-green-tea',
    name: 'Green Tea',
    category: 'Hot Beverages',
    price: 80,
    description: 'Pure green tea. Light, earthy, and refreshing.',
    tags: ['low_cal', 'sugar_free', 'caffeine'],
  },
  {
    id: 'ek-chai-cinnamon-tea',
    name: 'Chai Cinnamon Tea',
    category: 'Hot Beverages',
    price: 80,
    description: 'Aromatic spiced tea infused with warm cinnamon for a bold, cozy, and naturally sweet finish.',
    tags: ['low_cal', 'sugar_free'],
  },
  {
    id: 'ek-diet-support-tea',
    name: 'Diet Support Tea',
    category: 'Hot Beverages',
    price: 90,
    description: 'A light, revitalizing herbal blend crafted to complement your daily wellness and fitness routine.',
    tags: ['low_cal', 'sugar_free'],
  },
  {
    id: 'ek-digest-aid-tea',
    name: 'Digest Aid Tea',
    category: 'Hot Beverages',
    price: 90,
    description: 'A soothing herbal blend crafted to comfort the stomach and support healthy digestion.',
    tags: ['low_cal', 'sugar_free', 'collagen_gut'],
  },

  // 8. Mocktails (Page 3)
  {
    id: 'ek-hydration-station',
    name: 'Hydration Station',
    category: 'Mocktails',
    price: 110,
    description: 'Coconut water, lemon, cucumber & apple.',
    macros: { calories: 185 },
    tags: ['low_cal', 'recovery'],
  },
  {
    id: 'ek-blood-orange',
    name: 'Blood Orange',
    category: 'Mocktails',
    price: 110,
    description: 'Carrot, orange, beetroot & apple.',
    macros: { calories: 210 },
    tags: ['low_cal', 'recovery'],
  },
  {
    id: 'ek-pink-banana',
    name: 'Pink Banana',
    category: 'Mocktails',
    price: 110,
    description: 'Banana, strawberry and milk.',
    macros: { calories: 258 },
    supportsAddons: true,
    addonGroup: 'drink',
    tags: ['recovery'],
  },
  {
    id: 'ek-orange-juice',
    name: 'Orange',
    category: 'Mocktails',
    price: 110,
    description: 'Fresh orange juice.',
    macros: { calories: 153 },
    tags: ['low_cal'],
  },
  {
    id: 'ek-go-green',
    name: 'Go Green',
    category: 'Mocktails',
    price: 110,
    description: 'Kiwi, celery, cucumber & apple.',
    macros: { calories: 190 },
    tags: ['low_cal', 'recovery'],
  },
  {
    id: 'ek-black-lemonade',
    name: 'Black Lemonade',
    category: 'Mocktails',
    price: 110,
    description: 'Activated charcoal, lemon & honey.',
    macros: { calories: 110 },
    tags: ['low_cal'],
  },
  {
    id: 'ek-apple-juice',
    name: 'Apple',
    category: 'Mocktails',
    price: 170,
    description: 'Freshly squeezed apple juice.',
    macros: { calories: 156 },
    tags: ['low_cal'],
  },
  {
    id: 'ek-whats-up-doc',
    name: 'Whats Up Doc',
    category: 'Mocktails',
    price: 120,
    description: 'Fresh orange juice blend.',
    macros: { calories: 153 },
    tags: ['low_cal'],
  },
  {
    id: 'ek-ice-spice',
    name: 'Ice Spice',
    category: 'Mocktails',
    price: 60,
    description: 'Ginger, carrot, black pepper & apple.',
    macros: { calories: 70 },
    tags: ['low_cal', 'recovery'],
  },
  {
    id: 'ek-immunity-shot',
    name: 'Immunity Shot',
    category: 'Mocktails',
    price: 60,
    description: 'Ginger, lemon & apple.',
    macros: { calories: 80 },
    tags: ['low_cal', 'recovery'],
  },

  // 9. Oat Bar (Page 3)
  {
    id: 'ek-custom-oat-jar',
    name: 'Build Your Oat / Chia Jar',
    category: 'Oat Bar',
    price: 190,
    description: 'Overnight oats or chia pudding + yogurt + 2 fruits + crispy + sauce + seed topping.',
    macros: { calories: 380, protein: 16, fat: 11, carbs: 52 },
    supportsAddons: true,
    addonGroup: 'oat_bar',
    isOatBarBuilder: true,
    tags: ['oat_builder', 'recovery'],
  },

  // 10. Desserts (Page 3 — Sugar-Free High-Protein)
  {
    id: 'ek-molten-lava',
    name: 'Molten Lava',
    category: 'Desserts',
    price: 140,
    description: 'A sugar free alternative high in protein.',
    macros: { calories: 290, protein: 11, carbs: 28, fat: 14 },
    tags: ['sugar_free'],
  },
  {
    id: 'ek-tres-leches',
    name: 'Tres Leches',
    category: 'Desserts',
    price: 160,
    description: 'A sugar free alternative high in protein.',
    macros: { calories: 550, protein: 25, carbs: 42, fat: 30 },
    tags: ['sugar_free', 'high_protein', 'bulk'],
  },
  {
    id: 'ek-mini-pancakes',
    name: 'Mini Pancakes',
    category: 'Desserts',
    price: 150,
    description: 'Sugar free protein pancakes with your choice of SF chocolate spread or honey.',
    macros: { calories: 426, protein: 22, carbs: 42, fat: 18 },
    tags: ['sugar_free', 'high_protein'],
    choices: {
      label: 'Topping',
      options: ['SF Chocolate Spread', 'Honey'],
    },
  },
  {
    id: 'ek-date-cake',
    name: 'Date Cake',
    category: 'Desserts',
    price: 130,
    description: 'A sugar free alternative high in protein.',
    tags: ['sugar_free'],
  },

  // 11. Wellness Bites (Page 3)
  {
    id: 'ek-protein-bar',
    name: 'Protein Bar',
    category: 'Wellness Bites',
    price: 95,
    description: 'Selection of available protein bars.',
    tags: ['high_protein'],
  },
  {
    id: 'ek-seasonal-fruit-salad',
    name: 'Seasonal Fruit Salad',
    category: 'Wellness Bites',
    price: 90,
    description: 'Fruit selection availability depends on season.',
    tags: ['low_cal'],
  },
  {
    id: 'ek-chocolate-rice-cake',
    name: 'Chocolate Rice Cake',
    category: 'Wellness Bites',
    price: 65,
    description: 'Sugar free chocolate rice cakes — a selection of chocolate flavours.',
    tags: ['sugar_free', 'low_cal'],
  },
  {
    id: 'ek-rice-cake',
    name: 'Rice Cake',
    category: 'Wellness Bites',
    price: 45,
    description: 'A selection of flavours available.',
    tags: ['low_cal'],
  },
  {
    id: 'ek-protein-puffs',
    name: 'Protein Puffs',
    category: 'Wellness Bites',
    price: 85,
    description: 'A selection of flavours available.',
    tags: ['high_protein', 'low_cal'],
  },
  {
    id: 'ek-whole-fruits',
    name: 'Whole Fruits',
    category: 'Wellness Bites',
    price: 40,
    description: 'Fruit selection availability depends on season.',
    tags: ['low_cal'],
  },

  // 12. Water
  {
    id: 'ek-small-water',
    name: 'Small Water',
    category: 'Water',
    price: 15,
    description: 'Chilled mineral water (Small).',
    tags: ['low_cal', 'sugar_free'],
  },
  {
    id: 'ek-large-water',
    name: 'Large Water',
    category: 'Water',
    price: 25,
    description: 'Chilled mineral water (Large).',
    tags: ['low_cal', 'sugar_free'],
  },
];
