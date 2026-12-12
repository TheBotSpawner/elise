/**
 * Canonical nutrient catalog (ADR-145). Every food, entry and target speaks these keys; sources
 * map onto them here and nowhere else. An absent key means unknown, never zero.
 */

export type NutrientUnit = "kcal" | "g" | "mg" | "µg";
export type NutrientGroup =
  "energy" | "macros" | "carbs" | "fats" | "vitamins" | "minerals" | "aminos" | "other";

export interface NutrientDef {
  key: string;
  unit: NutrientUnit;
  group: NutrientGroup;
  es: string;
  en: string;
  /** USDA FoodData Central nutrient ids, in preference order. */
  usda?: readonly number[];
  /**
   * Open Food Facts `<key>_100g` field. OFF normalizes those to grams (kcal for energy), so the
   * value is converted to `unit` by the catalog's own factor.
   */
  off?: string;
}

const n = (
  key: string,
  unit: NutrientUnit,
  group: NutrientGroup,
  es: string,
  en: string,
  usda?: readonly number[],
  off?: string,
): NutrientDef => ({ key, unit, group, es, en, usda, off });

export const NUTRIENTS: readonly NutrientDef[] = [
  // Declared energy first; Atwater specific (2048) and general (2047) when USDA has no 1008.
  n("energy", "kcal", "energy", "Energía", "Energy", [1008, 2048, 2047], "energy-kcal"),
  n("protein", "g", "macros", "Proteínas", "Protein", [1003], "proteins"),
  // Total carbohydrate, fiber included (ADR-145).
  n("carbs", "g", "macros", "Carbohidratos", "Carbohydrates", [1005, 1050], "carbohydrates"),
  n("fat", "g", "macros", "Grasas", "Fat", [1004], "fat"),
  n("fiber", "g", "carbs", "Fibra", "Fiber", [1079], "fiber"),
  n("sugars", "g", "carbs", "Azúcares", "Sugars", [2000, 1063], "sugars"),
  n("addedSugars", "g", "carbs", "Azúcares añadidos", "Added sugars", [1235], "added-sugars"),
  n("starch", "g", "carbs", "Almidón", "Starch", [1009], "starch"),
  n("satFat", "g", "fats", "Grasas saturadas", "Saturated fat", [1258], "saturated-fat"),
  n(
    "monoFat",
    "g",
    "fats",
    "Grasas monoinsaturadas",
    "Monounsaturated fat",
    [1292],
    "monounsaturated-fat",
  ),
  n(
    "polyFat",
    "g",
    "fats",
    "Grasas poliinsaturadas",
    "Polyunsaturated fat",
    [1293],
    "polyunsaturated-fat",
  ),
  n("transFat", "g", "fats", "Grasas trans", "Trans fat", [1257], "trans-fat"),
  n("ala", "g", "fats", "Omega-3 ALA", "Omega-3 ALA", [1404], "alpha-linolenic-acid"),
  n("epa", "g", "fats", "Omega-3 EPA", "Omega-3 EPA", [1278], "eicosapentaenoic-acid"),
  n("dha", "g", "fats", "Omega-3 DHA", "Omega-3 DHA", [1272], "docosahexaenoic-acid"),
  n("linoleic", "g", "fats", "Omega-6 (linoleico)", "Omega-6 (linoleic)", [1269], "linoleic-acid"),
  n("cholesterol", "mg", "fats", "Colesterol", "Cholesterol", [1253], "cholesterol"),
  n("water", "g", "other", "Agua (alimentos)", "Water (foods)", [1051]),
  n("alcohol", "g", "other", "Alcohol", "Alcohol", [1018]),
  n("caffeine", "mg", "other", "Cafeína", "Caffeine", [1057], "caffeine"),
  n("vitA", "µg", "vitamins", "Vitamina A (RAE)", "Vitamin A (RAE)", [1106]),
  n("vitC", "mg", "vitamins", "Vitamina C", "Vitamin C", [1162], "vitamin-c"),
  n("vitD", "µg", "vitamins", "Vitamina D", "Vitamin D", [1114], "vitamin-d"),
  n("vitE", "mg", "vitamins", "Vitamina E", "Vitamin E", [1109], "vitamin-e"),
  n("vitK", "µg", "vitamins", "Vitamina K", "Vitamin K", [1185], "vitamin-k"),
  n("b1", "mg", "vitamins", "B1 (tiamina)", "B1 (thiamin)", [1165], "vitamin-b1"),
  n("b2", "mg", "vitamins", "B2 (riboflavina)", "B2 (riboflavin)", [1166], "vitamin-b2"),
  n("b3", "mg", "vitamins", "B3 (niacina)", "B3 (niacin)", [1167], "vitamin-pp"),
  n(
    "b5",
    "mg",
    "vitamins",
    "B5 (ác. pantoténico)",
    "B5 (pantothenic acid)",
    [1170],
    "pantothenic-acid",
  ),
  n("b6", "mg", "vitamins", "B6", "B6", [1175], "vitamin-b6"),
  n("b7", "µg", "vitamins", "B7 (biotina)", "B7 (biotin)", [1176], "biotin"),
  // Dietary folate equivalents: not interchangeable with folic acid alone.
  n("b9", "µg", "vitamins", "B9 (folato DFE)", "B9 (folate DFE)", [1190]),
  n("b12", "µg", "vitamins", "B12", "B12", [1178], "vitamin-b12"),
  n("choline", "mg", "vitamins", "Colina", "Choline", [1180]),
  n("calcium", "mg", "minerals", "Calcio", "Calcium", [1087], "calcium"),
  n("iron", "mg", "minerals", "Hierro", "Iron", [1089], "iron"),
  n("magnesium", "mg", "minerals", "Magnesio", "Magnesium", [1090], "magnesium"),
  n("phosphorus", "mg", "minerals", "Fósforo", "Phosphorus", [1091], "phosphorus"),
  n("potassium", "mg", "minerals", "Potasio", "Potassium", [1092], "potassium"),
  // Sodium, never salt: OFF's salt_100g is ignored.
  n("sodium", "mg", "minerals", "Sodio", "Sodium", [1093], "sodium"),
  n("zinc", "mg", "minerals", "Zinc", "Zinc", [1095], "zinc"),
  n("copper", "mg", "minerals", "Cobre", "Copper", [1098], "copper"),
  n("manganese", "mg", "minerals", "Manganeso", "Manganese", [1101], "manganese"),
  n("selenium", "µg", "minerals", "Selenio", "Selenium", [1103], "selenium"),
  n("iodine", "µg", "minerals", "Yodo", "Iodine", [1100], "iodine"),
  n("histidine", "g", "aminos", "Histidina", "Histidine", [1221]),
  n("isoleucine", "g", "aminos", "Isoleucina", "Isoleucine", [1212]),
  n("leucine", "g", "aminos", "Leucina", "Leucine", [1213]),
  n("lysine", "g", "aminos", "Lisina", "Lysine", [1214]),
  n("methionine", "g", "aminos", "Metionina", "Methionine", [1215]),
  n("phenylalanine", "g", "aminos", "Fenilalanina", "Phenylalanine", [1217]),
  n("threonine", "g", "aminos", "Treonina", "Threonine", [1211]),
  n("tryptophan", "g", "aminos", "Triptófano", "Tryptophan", [1210]),
  n("valine", "g", "aminos", "Valina", "Valine", [1219]),
];

export const NUTRIENT_KEYS = NUTRIENTS.map((d) => d.key);
const BY_KEY = new Map(NUTRIENTS.map((d) => [d.key, d]));
export const nutrientDef = (key: string) => BY_KEY.get(key) ?? null;

/** What a value of `from` is worth in `to` (both mass units; kcal only to itself). */
const MASS: Record<string, number> = { g: 1, mg: 1e-3, µg: 1e-6, ug: 1e-6, mcg: 1e-6 };
export function convertNutrientUnit(value: number, from: string, to: NutrientUnit): number | null {
  const f = from.toLowerCase();
  if (to === "kcal") return f === "kcal" ? value : f === "kj" ? value / 4.184 : null;
  const a = MASS[f];
  const b = MASS[to];
  return a && b ? (value * a) / b : null;
}

/** A per-100 nutrient map: canonical key → amount in the catalog unit. */
export type Nutrients = Record<string, number>;

/** Keeps known catalog keys with finite, non-negative values. Anything else is dropped. */
export function cleanNutrients(raw: unknown): Nutrients {
  const out: Nutrients = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const num = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
    if (BY_KEY.has(k) && Number.isFinite(num) && num >= 0) out[k] = num;
  }
  return out;
}

/** Default highlighted nutrients on the dashboard (the person can change them). */
export const DEFAULT_HIGHLIGHTS = [
  "fiber",
  "sodium",
  "potassium",
  "calcium",
  "iron",
  "magnesium",
  "vitC",
  "vitD",
  "b12",
] as const;
