import "server-only";

import { AppError } from "@/core/errors";
import { NUTRIENTS, convertNutrientUnit, type Nutrients } from "@/core/nutrition/nutrients";
import type { ExternalFood, FoodSourcePort } from "@/core/nutrition/port";
import { toEnglishQuery } from "@/core/nutrition/search";

/**
 * Food sources (ADR-145). Provider shapes never leave this file: everything is mapped onto the
 * canonical catalog, per 100 g/ml. Errors carry no provider text.
 */

type Row = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
const num = (v: unknown) =>
  typeof v === "number" && Number.isFinite(v)
    ? v
    : typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))
      ? Number(v)
      : null;

const TIMEOUT_MS = 6000;
const UA = "ELISE/1.0 (personal nutrition tracker)";

async function getJson(url: string, init: RequestInit, signal?: AbortSignal): Promise<unknown> {
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  const res = await fetch(url, {
    ...init,
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    // Shared per URL across people: food data isn't personal.
    next: { revalidate: 86400 },
  } as RequestInit);
  if (res.status === 404) return null;
  if (res.status === 429)
    throw new AppError("RATE_LIMITED", "The food database is busy right now", {
      recovery: "retry",
    });
  if (!res.ok)
    throw new AppError("PROVIDER_UNAVAILABLE", "The food database isn't responding", {
      recovery: "retry",
      details: { providerStatus: res.status },
    });
  return res.json();
}

// ── USDA FoodData Central (public domain, CC0) ──────────────────────────────

const USDA = "https://api.nal.usda.gov/fdc/v1";
const USDA_TYPES = ["Foundation", "SR Legacy", "Survey (FNDDS)"];
const USDA_BY_ID = new Map<number, string>();
for (const d of NUTRIENTS) d.usda?.forEach((id) => USDA_BY_ID.set(id, d.key));

/** Maps USDA nutrients, keeping the first id in each key's preference order. */
export function usdaNutrients(
  list: { id: number; unit: string; value: number | null }[],
): Nutrients {
  const out: Nutrients = {};
  const rank: Record<string, number> = {};
  for (const { id, unit, value } of list) {
    const key = USDA_BY_ID.get(id);
    if (!key || value === null || value < 0) continue;
    const def = NUTRIENTS.find((d) => d.key === key)!;
    const order = def.usda!.indexOf(id);
    if (rank[key] !== undefined && rank[key] <= order) continue;
    const v = convertNutrientUnit(value, unit, def.unit);
    if (v === null) continue;
    out[key] = v;
    rank[key] = order;
  }
  return out;
}

function usdaFood(f: Row): ExternalFood | null {
  const id = num(f.fdcId);
  const name = str(f.description);
  if (!id || !name) return null;
  const raw = (Array.isArray(f.foodNutrients) ? f.foodNutrients : []) as Row[];
  const nutrients = usdaNutrients(
    raw.map((n) => {
      const nested = (n.nutrient ?? null) as Row | null;
      return {
        id: num(nested?.id ?? n.nutrientId) ?? 0,
        unit: str(nested?.unitName ?? n.unitName) ?? "",
        value: num(n.amount ?? n.value),
      };
    }),
  );
  const portions = ((f.foodPortions ?? f.foodMeasures ?? []) as Row[])
    .map((p) => {
      const grams = num(p.gramWeight);
      const unitObj = (p.measureUnit ?? null) as Row | null;
      const unitName = str(unitObj?.name);
      const label =
        str(p.disseminationText) ??
        str(p.portionDescription) ??
        [
          num(p.amount) ?? 1,
          unitName && unitName !== "undetermined" ? unitName : null,
          str(p.modifier),
        ]
          .filter(Boolean)
          .join(" ");
      return grams && label && !/quantity not specified/i.test(label)
        ? { label, amount: grams }
        : null;
    })
    .filter((p): p is { label: string; amount: number } => p !== null);
  return {
    source: "usda",
    sourceRef: String(id),
    name,
    brand: str(f.brandOwner),
    barcode: null,
    baseUnit: "g",
    nutrients,
    servings: portions,
    density: null,
    meta: {
      attribution: "USDA FoodData Central",
      url: `https://fdc.nal.usda.gov/food-details/${id}/nutrients`,
      dataType: str(f.dataType) ?? undefined,
      sourceUpdated: str(f.publicationDate ?? f.publishedDate) ?? undefined,
      carbsBasis: "total",
      country: "US",
    },
  };
}

export class UsdaSource implements FoodSourcePort {
  readonly key = "usda" as const;
  constructor(private readonly apiKey: string) {}

  private headers() {
    // The key travels in a header, never in a URL (logs, caches).
    return { "X-Api-Key": this.apiKey, Accept: "application/json" };
  }

  async search(query: string, { limit, signal }: { limit: number; signal?: AbortSignal }) {
    const q = toEnglishQuery(query) ?? query;
    const params = new URLSearchParams({ query: q, pageSize: String(limit) });
    for (const t of USDA_TYPES) params.append("dataType", t);
    const data = (await getJson(
      `${USDA}/foods/search?${params}`,
      { headers: this.headers() },
      signal,
    )) as Row | null;
    return ((data?.foods ?? []) as Row[])
      .map(usdaFood)
      .filter((f): f is ExternalFood => f !== null);
  }

  async get(ref: string, opts: { signal?: AbortSignal } = {}) {
    if (!/^\d{1,10}$/.test(ref)) return null;
    const data = (await getJson(
      `${USDA}/food/${ref}`,
      { headers: this.headers() },
      opts.signal,
    )) as Row | null;
    return data ? usdaFood(data) : null;
  }
}

// ── Open Food Facts (ODbL database, DbCL contents) ──────────────────────────

const OFF_FIELDS = [
  "code",
  "product_name",
  "product_name_es",
  "product_name_en",
  "brands",
  "nutriments",
  "serving_size",
  "serving_quantity",
  "serving_quantity_unit",
  "nutrition_data_per",
  "allergens_tags",
  "ingredients_text",
  "ingredients_text_es",
  "last_modified_t",
  "countries_tags",
  "image_front_small_url",
].join(",");

/** OFF `_100g` values are grams (kcal for energy); converted to each nutrient's unit. */
export function offNutrients(
  raw: Row | null,
  countries: string[],
): { nutrients: Nutrients; basis: "total" | "available" } {
  const out: Nutrients = {};
  if (!raw) return { nutrients: out, basis: "total" };
  for (const d of NUTRIENTS) {
    if (!d.off) continue;
    const v = num(raw[`${d.off}_100g`]);
    if (v === null || v < 0) continue;
    const c = convertNutrientUnit(v, d.unit === "kcal" ? "kcal" : "g", d.unit);
    if (c !== null) out[d.key] = c;
  }
  if (out.energy === undefined) {
    const kj = num(raw["energy-kj_100g"]) ?? num(raw["energy_100g"]);
    if (kj !== null) out.energy = kj / 4.184;
  }
  // US labels give total carbohydrate; elsewhere (EU, Argentina) available carbs, fiber apart.
  // ponytail: country heuristic; a per-product "carbs include fiber" flag if OFF ever adds one.
  const us = countries.includes("en:united-states") && countries.length === 1;
  if (us || out.carbs === undefined) return { nutrients: out, basis: "total" };
  if (out.fiber !== undefined)
    return { nutrients: { ...out, carbs: out.carbs + out.fiber }, basis: "total" };
  return { nutrients: out, basis: "available" };
}

function offFood(p: Row): ExternalFood | null {
  const code = str(p.code);
  const name = str(p.product_name_es) ?? str(p.product_name) ?? str(p.product_name_en);
  if (!code || !/^\d{6,14}$/.test(code) || !name) return null;
  const countries = (Array.isArray(p.countries_tags) ? p.countries_tags : []).filter(
    (c): c is string => typeof c === "string",
  );
  const { nutrients, basis } = offNutrients((p.nutriments ?? null) as Row | null, countries);
  const brands = Array.isArray(p.brands) ? p.brands.join(", ") : str(p.brands);
  const servingQty = num(p.serving_quantity);
  const servingUnit = (str(p.serving_quantity_unit) ?? "g").toLowerCase();
  const baseUnit = servingUnit === "ml" ? "ml" : "g";
  const servings =
    servingQty && servingQty > 0
      ? [
          {
            label: str(p.serving_size) ?? `1 porción (${servingQty} ${baseUnit})`,
            amount: servingQty,
          },
        ]
      : [];
  const modified = num(p.last_modified_t);
  return {
    source: "off",
    sourceRef: code,
    name,
    brand: brands?.replace(/^xx:/, "") ?? null,
    barcode: code,
    baseUnit,
    nutrients,
    servings,
    density: null,
    meta: {
      attribution: "Open Food Facts (ODbL)",
      url: `https://world.openfoodfacts.org/product/${code}`,
      allergens: (Array.isArray(p.allergens_tags) ? p.allergens_tags : [])
        .filter((a): a is string => typeof a === "string" && a !== "en:none")
        .map((a) => a.replace(/^\w+:/, "")),
      ingredients: str(p.ingredients_text_es) ?? str(p.ingredients_text) ?? undefined,
      image: str(p.image_front_small_url) ?? undefined,
      sourceUpdated: modified ? new Date(modified * 1000).toISOString().slice(0, 10) : undefined,
      carbsBasis: basis,
      country: countries[0]?.replace(/^\w+:/, ""),
    },
  };
}

export class OpenFoodFactsSource implements FoodSourcePort {
  readonly key = "off" as const;
  private readonly headers = { "User-Agent": UA, Accept: "application/json" };

  async search(query: string, { limit, signal }: { limit: number; signal?: AbortSignal }) {
    // search-a-licious: the legacy cgi/search.pl now requires an account.
    const params = new URLSearchParams({
      q: query,
      page_size: String(limit),
      fields: OFF_FIELDS,
      langs: "es,en",
    });
    const data = (await getJson(
      `https://search.openfoodfacts.org/search?${params}`,
      { headers: this.headers },
      signal,
    )) as Row | null;
    return ((data?.hits ?? []) as Row[]).map(offFood).filter((f): f is ExternalFood => f !== null);
  }

  async get(code: string, opts: { signal?: AbortSignal } = {}) {
    if (!/^\d{6,14}$/.test(code)) return null;
    const data = (await getJson(
      `https://world.openfoodfacts.org/api/v2/product/${code}?fields=${OFF_FIELDS}`,
      { headers: this.headers },
      opts.signal,
    )) as Row | null;
    const product = (data?.product ?? null) as Row | null;
    return product ? offFood(product) : null;
  }
}
