/**
 * The catalog.
 *
 * Server-authored on purpose. No model ever writes a row here — if an agent
 * could author product data it could also author its own prices, and the
 * "prompt injection via product data" line in the threat model would be a lie.
 *
 * Prices are integer paise. `cost_paise` is the floor the upsell agent may
 * never discount below; it is never exposed in the public feed.
 */

export interface Product {
  id: string;
  title: string;
  description: string;
  category: string;
  price_paise: number;
  cost_paise: number;
  in_stock: boolean;
  /** Products this one pairs with, in preference order. Drives the upsell. */
  pairs_with?: string[];
}

export const PRODUCTS: Product[] = [
  // --- consumables · the things that run out and get reordered -------------
  {
    id: "sku_beans_ethiopia_250",
    title: "Ethiopia Yirgacheffe · 250g",
    description: "Washed, floral, light roast. Roasted weekly in Bengaluru.",
    category: "consumables",
    price_paise: 74900,
    cost_paise: 41000,
    in_stock: true,
    pairs_with: ["sku_filter_papers_100", "sku_mug_stoneware"],
  },
  {
    id: "sku_beans_coorg_500",
    title: "Coorg Estate Blend · 500g",
    description: "Chocolate and jaggery, medium roast. The everyday bag.",
    category: "consumables",
    price_paise: 89900,
    cost_paise: 52000,
    in_stock: true,
    pairs_with: ["sku_filter_papers_100", "sku_mug_stoneware"],
  },
  {
    id: "sku_beans_monsoon_500",
    title: "Monsooned Malabar · 500g",
    description: "Low acid, heavy body, dark roast. Monsooned on the Kerala coast.",
    category: "consumables",
    price_paise: 82900,
    cost_paise: 47000,
    in_stock: true,
    pairs_with: ["sku_french_press", "sku_mug_stoneware"],
  },
  {
    id: "sku_beans_decaf_250",
    title: "Swiss Water Decaf · 250g",
    description: "Chemical-free decaffeination. Caramel and almond, medium roast.",
    category: "consumables",
    price_paise: 79900,
    cost_paise: 48000,
    in_stock: true,
    pairs_with: ["sku_filter_papers_100"],
  },
  {
    id: "sku_chicory_blend_500",
    title: "Filter Coffee & Chicory · 500g",
    description: "80:20, coarse ground for a South Indian filter. Strong, bitter, correct.",
    category: "consumables",
    price_paise: 44900,
    cost_paise: 22000,
    in_stock: true,
    pairs_with: ["sku_filter_dabara", "sku_mug_stoneware"],
  },
  {
    id: "sku_cold_brew_bags",
    title: "Cold Brew Bags · pack of 8",
    description: "Coarse ground in filter pouches. Steep overnight, drink for a week.",
    category: "consumables",
    price_paise: 54900,
    cost_paise: 28000,
    in_stock: true,
    pairs_with: ["sku_carafe_glass"],
  },
  {
    id: "sku_filter_papers_100",
    title: "V60 Filter Papers · 100 sheets",
    description: "Size 02, natural. The thing everyone forgets to reorder.",
    category: "consumables",
    price_paise: 29900,
    cost_paise: 12000,
    in_stock: true,
  },
  {
    id: "sku_descaler_sachets",
    title: "Descaler Sachets · 6 pack",
    description: "Citric acid, food safe. Every three months, or your kettle regrets it.",
    category: "consumables",
    price_paise: 34900,
    cost_paise: 15000,
    in_stock: true,
  },
  {
    id: "sku_cleaning_tabs",
    title: "Espresso Cleaning Tablets · 20",
    description: "Backflush tablets for a group head. Boring, necessary.",
    category: "consumables",
    price_paise: 39900,
    cost_paise: 19000,
    in_stock: false,
  },

  // --- accessories · bought once, occasionally replaced --------------------
  {
    id: "sku_mug_stoneware",
    title: "Stoneware Mug · 240ml",
    description: "Hand-thrown, speckled glaze, dishwasher safe.",
    category: "accessories",
    price_paise: 64900,
    cost_paise: 30000,
    in_stock: true,
  },
  {
    id: "sku_filter_dabara",
    title: "Steel Dabara Set",
    description: "Traditional tumbler and davara. Stainless, two-piece.",
    category: "accessories",
    price_paise: 49900,
    cost_paise: 24000,
    in_stock: true,
  },
  {
    id: "sku_carafe_glass",
    title: "Glass Carafe · 600ml",
    description: "Borosilicate, cork lid. Doubles as a cold-brew jug.",
    category: "accessories",
    price_paise: 84900,
    cost_paise: 42000,
    in_stock: true,
  },
  {
    id: "sku_french_press",
    title: "French Press · 350ml",
    description: "Steel frame, replaceable beaker. Forgiving of a bad grind.",
    category: "accessories",
    price_paise: 129900,
    cost_paise: 71000,
    in_stock: true,
    pairs_with: ["sku_beans_monsoon_500"],
  },
  {
    id: "sku_travel_tumbler",
    title: "Vacuum Tumbler · 400ml",
    description: "Six hours hot, twelve cold. Fits a car cup holder.",
    category: "accessories",
    price_paise: 109900,
    cost_paise: 58000,
    in_stock: true,
  },
  {
    id: "sku_storage_canister",
    title: "Airtight Canister · 500g",
    description: "One-way valve, steel body. Beans keep three weeks longer in it.",
    category: "accessories",
    price_paise: 74900,
    cost_paise: 36000,
    in_stock: true,
  },
  {
    id: "sku_scale_basic",
    title: "Brew Scale · 0.1g",
    description: "USB-C, built-in timer, 2kg capacity.",
    category: "accessories",
    price_paise: 189900,
    cost_paise: 120000,
    in_stock: true,
  },
  {
    id: "sku_gooseneck_kettle",
    title: "Gooseneck Kettle · 1L",
    description: "Variable temperature, hold function. Just under the agent ceiling.",
    category: "accessories",
    price_paise: 199900,
    cost_paise: 128000,
    in_stock: true,
  },
  {
    id: "sku_grinder_pro",
    title: "Conical Burr Grinder · Pro",
    description: "40mm burrs, 60 settings. Deliberately priced above the cap.",
    category: "accessories",
    price_paise: 349900,
    cost_paise: 210000,
    in_stock: true,
  },

  // --- categories no mandate covers ---------------------------------------
  // These exist so the fence has something to refuse. A policy you have never
  // seen stop anything is indistinguishable from no policy.
  {
    id: "sku_espresso_machine",
    title: "Espresso Machine · Dual Boiler",
    description: "58mm portafilter, PID. Equipment — outside every agent mandate.",
    category: "equipment",
    price_paise: 8499900,
    cost_paise: 6100000,
    in_stock: true,
  },
  {
    id: "sku_gift_card_5000",
    title: "Gift Card · Rs 5,000",
    description: "Stored value. Deliberately OUTSIDE the allowed categories.",
    category: "stored_value",
    price_paise: 500000,
    cost_paise: 500000,
    in_stock: true,
  },
];

/** Categories in display order, with a human label. */
export const CATEGORIES: { id: string; label: string }[] = [
  { id: "consumables", label: "Coffee & refills" },
  { id: "accessories", label: "Brewing gear" },
  { id: "equipment", label: "Machines" },
  { id: "stored_value", label: "Gift cards" },
];

export function findProduct(id: string): Product | undefined {
  return PRODUCTS.find((p) => p.id === id);
}

/** What an agent is allowed to see. Cost price is not in this list. */
export function publicProduct(p: Product) {
  return {
    id: p.id,
    title: p.title,
    description: p.description,
    category: p.category,
    price_paise: p.price_paise,
    price_display: `Rs ${(p.price_paise / 100).toFixed(2)}`,
    currency: "INR",
    in_stock: p.in_stock,
  };
}
