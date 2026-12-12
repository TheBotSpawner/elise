import type { BaseUnit, Serving, Targets } from "./engine";
import type { Nutrients } from "./nutrients";

/** Where a food's numbers come from (ADR-145). `label`: read off a package by the person. */
export type FoodSourceKey = "user" | "usda" | "off" | "label";

export interface FoodMeta {
  /** Attribution shown wherever the food is ("USDA FoodData Central", "Open Food Facts, ODbL"). */
  attribution?: string;
  url?: string;
  allergens?: string[];
  ingredients?: string;
  image?: string;
  /** When the source last changed it. */
  sourceUpdated?: string;
  /** "available": the label's carbs excluded fiber and fiber was unknown (net carbs unknown). */
  carbsBasis?: "total" | "available";
  dataType?: string;
  country?: string;
}

export interface Food {
  /**
   * ELISE id for saved foods; `usda:<fdcId>` / `off:<barcode>` for search results not yet used.
   * Both log the same way.
   */
  id: string;
  kind: "custom" | "external";
  source: FoodSourceKey;
  sourceRef: string | null;
  name: string;
  brand: string | null;
  barcode: string | null;
  baseUnit: BaseUnit;
  nutrients: Nutrients;
  servings: Serving[];
  density: number | null;
  meta: FoodMeta;
  favorite: boolean;
}

/** A food as an external source returns it, before ELISE saves a copy. */
export type ExternalFood = Omit<Food, "id" | "kind" | "favorite"> & { source: "usda" | "off" };

export interface FoodSourcePort {
  key: "usda" | "off";
  search(query: string, opts: { limit: number; signal?: AbortSignal }): Promise<ExternalFood[]>;
  get(ref: string, opts?: { signal?: AbortSignal }): Promise<ExternalFood | null>;
}

export interface DiaryEntry {
  id: string;
  date: string;
  time: string | null;
  meal: string;
  foodId: string | null;
  name: string;
  brand: string | null;
  quantity: number;
  unit: string;
  amount: number;
  baseUnit: BaseUnit;
  nutrients: Nutrients;
  estimated: boolean;
  foodSource: FoodSourceKey;
  note: string | null;
  createdAt: string;
}

export interface NewEntry {
  date: string;
  time?: string | null;
  meal: string;
  food: Food;
  quantity: number;
  unit: string;
  amount: number;
  nutrients: Nutrients;
  estimated?: boolean;
  note?: string | null;
  clientKey?: string | null;
}

export interface WaterEntry {
  id: string;
  date: string;
  ml: number;
  createdAt: string;
}

export interface DayRecord {
  status: "complete" | "reopened" | null;
  notes: Record<string, string>;
}

export interface NutritionProfile {
  sex?: "male" | "female" | null;
  birthYear?: number | null;
  heightCm?: number | null;
  weightKg?: number | null;
  activity?: "sedentary" | "light" | "moderate" | "active" | "very_active" | null;
}

export interface NutritionSettings {
  /** Built-in keys get their localized name; label is the person's own name for it. */
  meals: { key: string; label?: string; hidden?: boolean }[];
  highlights: string[];
  containers: { label: string; ml: number }[];
  profile: NutritionProfile;
  /** Hide energy numbers (nutrient-focused tracking). */
  hideEnergy: boolean;
}

export type NewFood = Omit<Food, "id" | "kind" | "favorite" | "source" | "sourceRef"> & {
  source?: "user" | "label";
};

/** The person's nutrition data (ADR-145). Every call is scoped to their workspace. */
export interface NutritionStore {
  foods(opts?: {
    ids?: string[];
    query?: string;
    favorites?: boolean;
    limit?: number;
  }): Promise<Food[]>;
  foodByRef(source: "usda" | "off", ref: string): Promise<Food | null>;
  foodByBarcode(code: string): Promise<Food | null>;
  /** Saves a private copy of an external food (idempotent per source + ref). */
  saveExternal(food: ExternalFood): Promise<Food>;
  createFood(food: NewFood): Promise<Food>;
  updateFood(
    id: string,
    patch: Partial<NewFood> & { favorite?: boolean; archived?: boolean },
  ): Promise<Food>;
  /** Foods most recently logged, newest first, each once. */
  recentFoods(limit: number): Promise<Food[]>;

  entries(from: string, to: string): Promise<DiaryEntry[]>;
  entry(id: string): Promise<DiaryEntry | null>;
  addEntries(list: NewEntry[], source: string): Promise<DiaryEntry[]>;
  updateEntry(
    id: string,
    patch: Partial<
      Pick<
        DiaryEntry,
        | "date"
        | "time"
        | "meal"
        | "quantity"
        | "unit"
        | "amount"
        | "nutrients"
        | "note"
        | "estimated"
      >
    >,
  ): Promise<DiaryEntry>;
  deleteEntries(ids: string[]): Promise<number>;

  water(from: string, to: string): Promise<WaterEntry[]>;
  addWater(
    date: string,
    ml: number,
    source: string,
    clientKey?: string | null,
  ): Promise<WaterEntry>;
  deleteWater(id: string): Promise<void>;

  days(from: string, to: string): Promise<Record<string, DayRecord>>;
  setDay(date: string, patch: Partial<DayRecord>): Promise<void>;

  /** Every version, oldest first. */
  targetVersions(): Promise<{ effectiveFrom: string; targets: Targets }[]>;
  setTargets(effectiveFrom: string, targets: Targets): Promise<void>;

  settings(): Promise<NutritionSettings>;
  saveSettings(patch: Partial<NutritionSettings>): Promise<NutritionSettings>;
}

export interface NutritionPort {
  store: NutritionStore;
  sources: FoodSourcePort[];
}

/** The version effective on `date`: the latest one starting on or before it. */
export function targetsOn(
  versions: { effectiveFrom: string; targets: Targets }[],
  date: string,
): Targets {
  let found: Targets = {};
  for (const v of versions) if (v.effectiveFrom <= date) found = v.targets;
  return found;
}

export const DEFAULT_MEALS: NutritionSettings["meals"] = [
  { key: "breakfast" },
  { key: "lunch" },
  { key: "snack" },
  { key: "dinner" },
  { key: "snacks" },
  { key: "supplements" },
];

export const DEFAULT_CONTAINERS: NutritionSettings["containers"] = [
  { label: "Vaso", ml: 250 },
  { label: "Botella", ml: 500 },
];
