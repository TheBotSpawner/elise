import { NUTRIENTS, type Nutrients } from "./nutrients";

/**
 * The one nutrition calculator (ADR-145): UI, chat, API and MCP all go through here. Values keep
 * full precision; rounding is the presentation's job. Unknown is never zero.
 */

export type BaseUnit = "g" | "ml";

export interface Serving {
  /** "1 taza", "1 unidad", "1 scoop". */
  label: string;
  /** How many base units (g or ml) one of it is. */
  amount: number;
}

export interface FoodBasis {
  baseUnit: BaseUnit;
  /** Per 100 base units. */
  nutrients: Nutrients;
  servings: Serving[];
  /** g per ml, only when the source gives it. */
  density?: number | null;
}

/** Mass units in grams, volume units in millilitres. Volume ≠ mass without a density. */
export const MASS_UNITS: Record<string, number> = {
  g: 1,
  kg: 1000,
  mg: 0.001,
  oz: 28.349523125,
  lb: 453.59237,
};
export const VOLUME_UNITS: Record<string, number> = {
  ml: 1,
  l: 1000,
  cl: 10,
  // US customary: what USDA portions use.
  cup: 236.5882365,
  tbsp: 14.78676478125,
  tsp: 4.92892159375,
  floz: 29.5735295625,
};

const ALIASES: Record<string, string> = {
  gr: "g",
  grs: "g",
  gramo: "g",
  gramos: "g",
  gram: "g",
  grams: "g",
  kilo: "kg",
  kilos: "kg",
  kilogramo: "kg",
  kilogramos: "kg",
  onza: "oz",
  onzas: "oz",
  ounce: "oz",
  ounces: "oz",
  libra: "lb",
  libras: "lb",
  mililitro: "ml",
  mililitros: "ml",
  cc: "ml",
  litro: "l",
  litros: "l",
  liter: "l",
  liters: "l",
  taza: "cup",
  tazas: "cup",
  cups: "cup",
  cucharada: "tbsp",
  cucharadas: "tbsp",
  tablespoon: "tbsp",
  tablespoons: "tbsp",
  cucharadita: "tsp",
  cucharaditas: "tsp",
  teaspoon: "tsp",
  teaspoons: "tsp",
};

export const normalizeUnit = (unit: string) => {
  const u = unit.trim().toLowerCase().replace(/\.$/, "");
  return ALIASES[u] ?? u;
};

export type AmountResult =
  | { ok: true; amount: number; via: "mass" | "volume" | "density" | "serving" }
  | { ok: false; reason: "incompatible_unit" | "unknown_unit" | "unknown_serving" };

const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();

/**
 * A quantity in the food's base unit. Mass↔volume only through the food's own density or one of
 * its servings: a cup of flour and a cup of milk don't weigh the same.
 */
export function toBaseAmount(food: FoodBasis, quantity: number, unit: string): AmountResult {
  if (!(quantity > 0) || !Number.isFinite(quantity)) return { ok: false, reason: "unknown_unit" };
  const u = normalizeUnit(unit);
  const sameKind = food.baseUnit === "g" ? MASS_UNITS : VOLUME_UNITS;
  const otherKind = food.baseUnit === "g" ? VOLUME_UNITS : MASS_UNITS;
  if (sameKind[u] !== undefined)
    return {
      ok: true,
      amount: quantity * sameKind[u],
      via: food.baseUnit === "g" ? "mass" : "volume",
    };
  // A serving named like the unit ("taza", "unidad", "scoop") beats a generic conversion.
  const serving = findServing(food.servings, unit);
  if (serving) return { ok: true, amount: quantity * serving.amount, via: "serving" };
  if (otherKind[u] !== undefined) {
    if (!food.density) return { ok: false, reason: "incompatible_unit" };
    const other = quantity * otherKind[u];
    // base g, unit volume: ml × g/ml; base ml, unit mass: g ÷ g/ml.
    const amount = food.baseUnit === "g" ? other * food.density : other / food.density;
    return { ok: true, amount, via: "density" };
  }
  if (/^(porci[oó]n|porciones|serving|servings|unidad|unidades|unit|units|u)$/i.test(unit.trim()))
    return food.servings[0]
      ? { ok: true, amount: quantity * food.servings[0].amount, via: "serving" }
      : { ok: false, reason: "unknown_serving" };
  return { ok: false, reason: "unknown_unit" };
}

export function findServing(servings: Serving[], unit: string): Serving | null {
  const want = fold(unit);
  if (!want) return null;
  const head = (label: string) =>
    fold(label)
      .replace(/^[\d.,/\s]+/, "")
      .replace(/\s*\(.*\)$/, "");
  return (
    servings.find((s) => fold(s.label) === want) ??
    servings.find((s) => head(s.label) === want) ??
    servings.find((s) => head(s.label).startsWith(want)) ??
    null
  );
}

/** Nutrients for `amount` base units of a food described per 100. */
export function scaleNutrients(per100: Nutrients, amount: number): Nutrients {
  const out: Nutrients = {};
  for (const [k, v] of Object.entries(per100)) out[k] = (v * amount) / 100;
  return out;
}

export interface Totals {
  /** Sum of the entries that reported each nutrient. */
  values: Nutrients;
  /** How many entries reported each nutrient (missing key = none did). */
  known: Record<string, number>;
  entries: number;
}

/** Sums only what's known and counts coverage, so "no data" never reads as "zero". */
export function sumNutrients(list: readonly Nutrients[]): Totals {
  const values: Nutrients = {};
  const known: Record<string, number> = {};
  for (const item of list)
    for (const [k, v] of Object.entries(item)) {
      if (!Number.isFinite(v)) continue;
      values[k] = (values[k] ?? 0) + v;
      known[k] = (known[k] ?? 0) + 1;
    }
  return { values, known, entries: list.length };
}

export type Coverage = "complete" | "partial" | "unknown";
export function coverageOf(t: Totals, key: string): Coverage {
  const k = t.known[key] ?? 0;
  return k === 0 ? "unknown" : k === t.entries ? "complete" : "partial";
}

/** Net carbs = total − fiber, only when both are known for every entry. */
export function netCarbs(t: Totals): number | null {
  if (coverageOf(t, "carbs") !== "complete" || coverageOf(t, "fiber") !== "complete") return null;
  return Math.max(0, (t.values.carbs ?? 0) - (t.values.fiber ?? 0));
}

/** Share of energy from each macro (Atwater general factors), over the macros' own energy. */
export function energySplit(v: Nutrients) {
  const kcal = {
    protein: (v.protein ?? 0) * 4,
    carbs: Math.max(0, (v.carbs ?? 0) - (v.fiber ?? 0)) * 4,
    fat: (v.fat ?? 0) * 9,
    alcohol: (v.alcohol ?? 0) * 7,
  };
  const total = kcal.protein + kcal.carbs + kcal.fat + kcal.alcohol;
  if (!total) return null;
  return {
    protein: kcal.protein / total,
    carbs: kcal.carbs / total,
    fat: kcal.fat / total,
    alcohol: kcal.alcohol / total,
  };
}

// ── Targets ─────────────────────────────────────────────────────────────────

export interface NutrientRange {
  min?: number | null;
  max?: number | null;
}

export interface Targets {
  /** kcal/day; null = no energy target (nutrient-focused mode). */
  energy?: number | null;
  protein?: number | null;
  carbs?: number | null;
  fat?: number | null;
  fiber?: number | null;
  /** Water to drink, ml/day. */
  water?: number | null;
  /** Any other catalog nutrient. */
  nutrients?: Record<string, NutrientRange>;
}

export interface Progress {
  key: string;
  consumed: number | null;
  coverage: Coverage;
  target: number | null;
  max: number | null;
  remaining: number | null;
  /** consumed / target, unrounded. */
  ratio: number | null;
}

export function targetFor(t: Targets, key: string): NutrientRange {
  const top = (t as Record<string, unknown>)[key];
  if (typeof top === "number") return { min: top };
  return t.nutrients?.[key] ?? {};
}

export function progressFor(totals: Totals, targets: Targets, key: string): Progress {
  const coverage = coverageOf(totals, key);
  const consumed = coverage === "unknown" ? null : (totals.values[key] ?? 0);
  const { min = null, max = null } = targetFor(targets, key);
  const target = min ?? null;
  return {
    key,
    consumed,
    coverage,
    target,
    max,
    remaining: target !== null && consumed !== null ? target - consumed : null,
    ratio: target && consumed !== null ? consumed / target : null,
  };
}

/** Coherence check: macro energy vs the energy target (more than 10 % apart is flagged). */
export function macroEnergyGap(t: Targets): number | null {
  if (!t.energy || t.protein == null || t.carbs == null || t.fat == null) return null;
  const kcal = t.protein * 4 + t.carbs * 4 + t.fat * 9;
  return (kcal - t.energy) / t.energy;
}

// ── Energy estimate ─────────────────────────────────────────────────────────

export const ACTIVITY_FACTORS = {
  sedentary: 1.2,
  light: 1.375,
  moderate: 1.55,
  active: 1.725,
  very_active: 1.9,
} as const;
export type ActivityLevel = keyof typeof ACTIVITY_FACTORS;

export interface EnergyProfile {
  sex: "male" | "female";
  age: number;
  heightCm: number;
  weightKg: number;
  activity: ActivityLevel;
}

/** Mifflin-St Jeor (1990). An estimate, always shown with its method. */
export function estimateEnergy(p: EnergyProfile) {
  const bmr = 10 * p.weightKg + 6.25 * p.heightCm - 5 * p.age + (p.sex === "male" ? 5 : -161);
  return { method: "mifflin_st_jeor" as const, bmr, tdee: bmr * ACTIVITY_FACTORS[p.activity] };
}

// ── Days ────────────────────────────────────────────────────────────────────

export type DayStatus = "empty" | "partial" | "complete" | "reopened";

export function dayStatus(entries: number, stored: "complete" | "reopened" | null): DayStatus {
  if (stored === "complete") return "complete";
  if (stored === "reopened") return "reopened";
  return entries ? "partial" : "empty";
}

/**
 * Averages over the days that count: by default those with entries, so an unlogged day never
 * drags the mean down as if it were zero calories.
 */
export function averageDays(
  days: readonly { status: DayStatus; totals: Totals }[],
  include: "logged" | "complete" | "all" = "logged",
) {
  const used = days.filter((d) =>
    include === "all"
      ? true
      : include === "complete"
        ? d.status === "complete"
        : d.status !== "empty",
  );
  const avg: Nutrients = {};
  const daysWith: Record<string, number> = {};
  for (const d of used)
    for (const [k, v] of Object.entries(d.totals.values)) {
      avg[k] = (avg[k] ?? 0) + v;
      daysWith[k] = (daysWith[k] ?? 0) + 1;
    }
  for (const k of Object.keys(avg)) avg[k] /= include === "all" ? used.length : daysWith[k];
  return { days: used.length, values: avg, daysWith };
}

export const MACRO_KEYS = ["protein", "carbs", "fat"] as const;
export const isNutrientKey = (k: string) => NUTRIENTS.some((d) => d.key === k);
