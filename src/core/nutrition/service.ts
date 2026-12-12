import { AppError } from "../errors";
import { addDays } from "../time";
import {
  averageDays,
  dayStatus,
  energySplit,
  netCarbs,
  progressFor,
  scaleNutrients,
  sumNutrients,
  toBaseAmount,
  type DayStatus,
  type Targets,
  type Totals,
} from "./engine";
import type { Nutrients } from "./nutrients";
import {
  targetsOn,
  type DiaryEntry,
  type ExternalFood,
  type Food,
  type NutritionPort,
  type WaterEntry,
} from "./port";
import { asBarcode, rankByName } from "./search";

/**
 * Nutrition use cases (ADR-145), shared by the UI's server actions, chat tools, REST and MCP.
 * Everything numeric goes through engine.ts; nothing here asks a model.
 */

// ── Foods ───────────────────────────────────────────────────────────────────

export interface FoodSearchResult {
  foods: Food[];
  /** Sources that failed this time (the rest still answered). */
  unavailable: string[];
}

const asSearchFood = (f: ExternalFood): Food => ({
  ...f,
  id: `${f.source}:${f.sourceRef}`,
  kind: "external",
  favorite: false,
});

/** The person's own foods first (always available), then each source, each fail-soft. */
export async function searchFoods(
  port: NutritionPort,
  query: string,
  opts: { limit?: number; source?: "all" | "mine" | "usda" | "off"; signal?: AbortSignal } = {},
): Promise<FoodSearchResult> {
  const limit = Math.min(opts.limit ?? 12, 25);
  const q = query.trim();
  const code = asBarcode(q);
  const want = opts.source ?? "all";
  if (code) {
    const found = await foodByBarcode(port, code);
    return { foods: found.food ? [found.food] : [], unavailable: found.unavailable };
  }
  const mine =
    want === "all" || want === "mine"
      ? rankByName(await port.store.foods({ query: q, limit }), q)
      : [];
  const unavailable: string[] = [];
  const external = await Promise.all(
    port.sources
      .filter((s) => want === "all" || want === s.key)
      .map(async (s) => {
        try {
          return await s.search(q, { limit, signal: opts.signal });
        } catch {
          unavailable.push(s.key);
          return [];
        }
      }),
  );
  // Foods already saved from a source show as the saved copy (favorites, history), once.
  const seen = new Set(mine.map((f) => `${f.source}:${f.sourceRef}`));
  const fresh = external
    .flat()
    .filter((f) => !seen.has(`${f.source}:${f.sourceRef}`))
    .map(asSearchFood);
  return { foods: [...mine, ...rankByName(fresh, q)].slice(0, limit * 2), unavailable };
}

export async function foodByBarcode(port: NutritionPort, raw: string) {
  const code = asBarcode(raw);
  if (!code) throw new AppError("VALIDATION_ERROR", "That isn't a barcode", { recovery: "review" });
  const saved = await port.store.foodByBarcode(code);
  if (saved) return { food: saved, unavailable: [] as string[] };
  const off = port.sources.find((s) => s.key === "off");
  try {
    const f = off ? await off.get(code) : null;
    return { food: f ? asSearchFood(f) : null, unavailable: [] as string[] };
  } catch {
    return { food: null, unavailable: ["off"] };
  }
}

/** A food by ELISE id or `usda:<id>` / `off:<code>`; external ones are saved on first use. */
export async function resolveFood(port: NutritionPort, id: string, save = true): Promise<Food> {
  const m = /^(usda|off):(\d{1,14})$/.exec(id);
  if (m) {
    const source = m[1] as "usda" | "off";
    const saved = await port.store.foodByRef(source, m[2]);
    if (saved) return saved;
    const port_ = port.sources.find((s) => s.key === source);
    let found: ExternalFood | null = null;
    try {
      found = port_ ? await port_.get(m[2]) : null;
    } catch (e) {
      throw e instanceof AppError
        ? e
        : new AppError("PROVIDER_UNAVAILABLE", "The food database isn't responding", {
            recovery: "retry",
          });
    }
    if (!found) throw new AppError("NOT_FOUND", "That food wasn't found", { recovery: "review" });
    return save ? port.store.saveExternal(found) : asSearchFood(found);
  }
  const [food] = await port.store.foods({ ids: [id], limit: 1 });
  if (!food) throw new AppError("NOT_FOUND", "That food wasn't found", { recovery: "review" });
  return food;
}

// ── Diary ───────────────────────────────────────────────────────────────────

export interface LogItem {
  foodId: string;
  quantity: number;
  unit: string;
  meal: string;
  date: string;
  time?: string | null;
  estimated?: boolean;
  note?: string | null;
}

export interface LogOutcome {
  logged: DiaryEntry[];
  /** Items that couldn't be logged, with why: nothing partial is ever reported as done. */
  failed: { index: number; foodId: string; reason: string }[];
}

function amountOrThrow(food: Food, quantity: number, unit: string) {
  const r = toBaseAmount(food, quantity, unit);
  if (r.ok) return r.amount;
  const units = [food.baseUnit, ...food.servings.map((s) => s.label)].join(", ");
  throw new AppError(
    "VALIDATION_ERROR",
    r.reason === "incompatible_unit"
      ? `“${food.name}” is measured in ${food.baseUnit}; “${unit}” needs a portion this food doesn't have. Use: ${units}`
      : `Unknown unit “${unit}” for “${food.name}”. Use: ${units}`,
    { recovery: "review" },
  );
}

/** Logs every item it can; a failure never blocks the others (and is reported). */
export async function logFoods(
  port: NutritionPort,
  items: LogItem[],
  source: string,
  idempotencyKey?: string | null,
): Promise<LogOutcome> {
  const failed: LogOutcome["failed"] = [];
  const ready = [];
  for (const [index, item] of items.entries()) {
    try {
      const food = await resolveFood(port, item.foodId);
      const amount = amountOrThrow(food, item.quantity, item.unit);
      ready.push({
        date: item.date,
        time: item.time ?? null,
        meal: item.meal,
        food,
        quantity: item.quantity,
        unit: item.unit,
        amount,
        nutrients: scaleNutrients(food.nutrients, amount),
        estimated: item.estimated ?? false,
        note: item.note ?? null,
        clientKey: idempotencyKey ? `${idempotencyKey}:${index}` : null,
      });
    } catch (e) {
      failed.push({
        index,
        foodId: item.foodId,
        reason: e instanceof Error ? e.message : "failed",
      });
    }
  }
  const logged = await port.store.addEntries(ready, source);
  return { logged, failed };
}

/** Changing quantity or unit rescales from the entry's own per-unit values (history stays). */
export async function updateEntry(
  port: NutritionPort,
  id: string,
  patch: {
    quantity?: number;
    unit?: string;
    meal?: string;
    date?: string;
    time?: string | null;
    note?: string | null;
  },
) {
  const entry = await port.store.entry(id);
  if (!entry)
    throw new AppError("NOT_FOUND", "That diary entry doesn't exist", { recovery: "review" });
  const quantity = patch.quantity ?? entry.quantity;
  const unit = patch.unit ?? entry.unit;
  let amount = entry.amount;
  let nutrients = entry.nutrients;
  if (quantity !== entry.quantity || unit !== entry.unit) {
    if (unit === entry.unit) amount = (entry.amount * quantity) / entry.quantity;
    else {
      // A new unit needs the food's portions; the entry's snapshot can't convert by itself.
      const food = entry.foodId
        ? (await port.store.foods({ ids: [entry.foodId], limit: 1 }))[0]
        : null;
      if (!food)
        throw new AppError(
          "VALIDATION_ERROR",
          "This entry's food is gone: change the quantity, not the unit",
          {
            recovery: "review",
          },
        );
      amount = amountOrThrow(food, quantity, unit);
    }
    const factor = amount / entry.amount;
    nutrients = Object.fromEntries(
      Object.entries(entry.nutrients).map(([k, v]) => [k, v * factor]),
    );
  }
  return port.store.updateEntry(id, { ...patch, quantity, unit, amount, nutrients });
}

/** Copies a day (or one meal of it) onto another day as new entries. Never device imports. */
export async function copyEntries(
  port: NutritionPort,
  from: { date: string; meal?: string | null; ids?: string[] | null },
  to: { date: string; meal?: string | null },
  source: string,
  idempotencyKey?: string | null,
) {
  const all = await port.store.entries(from.date, from.date);
  const picked = all.filter(
    (e) => (!from.meal || e.meal === from.meal) && (!from.ids?.length || from.ids.includes(e.id)),
  );
  const copies = picked.map((e, i) => ({
    date: to.date,
    time: null,
    meal: to.meal ?? e.meal,
    food: {
      id: e.foodId ?? "",
      source: e.foodSource,
      name: e.name,
      brand: e.brand,
      baseUnit: e.baseUnit,
    } as Food,
    quantity: e.quantity,
    unit: e.unit,
    amount: e.amount,
    nutrients: e.nutrients,
    estimated: e.estimated,
    note: e.note,
    clientKey: idempotencyKey ? `${idempotencyKey}:${i}` : null,
  }));
  return port.store.addEntries(copies, source);
}

// ── Summaries ───────────────────────────────────────────────────────────────

export interface DaySummary {
  date: string;
  status: DayStatus;
  targets: Targets;
  totals: Totals;
  netCarbs: number | null;
  split: ReturnType<typeof energySplit>;
  meals: { meal: string; entries: DiaryEntry[]; totals: Totals }[];
  water: { ml: number; goal: number | null; entries: WaterEntry[] };
  notes: Record<string, string>;
  /** Top contributors for each macro, by amount. */
  contributors: Record<string, { name: string; amount: number }[]>;
}

const CONTRIB_KEYS = ["energy", "protein", "carbs", "fat", "fiber"];

export function contributorsOf(entries: DiaryEntry[], keys: string[] = CONTRIB_KEYS, top = 3) {
  const out: DaySummary["contributors"] = {};
  for (const k of keys) {
    // The same food logged several times counts once, summed.
    const byName = new Map<string, number>();
    for (const e of entries)
      if ((e.nutrients[k] ?? 0) > 0) byName.set(e.name, (byName.get(e.name) ?? 0) + e.nutrients[k]);
    out[k] = [...byName]
      .map(([name, amount]) => ({ name, amount }))
      .sort((a, b) => b.amount - a.amount)
      .slice(0, top);
  }
  return out;
}

export async function daySummary(port: NutritionPort, date: string): Promise<DaySummary> {
  const [entries, water, days, versions] = await Promise.all([
    port.store.entries(date, date),
    port.store.water(date, date),
    port.store.days(date, date),
    port.store.targetVersions(),
  ]);
  const targets = targetsOn(versions, date);
  const totals = sumNutrients(entries.map((e) => e.nutrients));
  const byMeal = new Map<string, DiaryEntry[]>();
  for (const e of entries) byMeal.set(e.meal, [...(byMeal.get(e.meal) ?? []), e]);
  return {
    date,
    status: dayStatus(entries.length, days[date]?.status ?? null),
    targets,
    totals,
    netCarbs: netCarbs(totals),
    split: energySplit(totals.values),
    meals: [...byMeal].map(([meal, list]) => ({
      meal,
      entries: list,
      totals: sumNutrients(list.map((e) => e.nutrients)),
    })),
    water: { ml: water.reduce((s, w) => s + w.ml, 0), goal: targets.water ?? null, entries: water },
    notes: days[date]?.notes ?? {},
    contributors: contributorsOf(entries),
  };
}

/**
 * A period in one call (ADR-145 §24.3): what a weekly review needs without dozens of reads.
 * Averages use logged days by default, so unlogged days never count as zero.
 */
export async function periodSummary(
  port: NutritionPort,
  from: string,
  to: string,
  include: "logged" | "complete" | "all" = "logged",
) {
  if (to < from)
    throw new AppError("VALIDATION_ERROR", "The period ends before it starts", {
      recovery: "review",
    });
  const [entries, water, days, versions] = await Promise.all([
    port.store.entries(from, to),
    port.store.water(from, to),
    port.store.days(from, to),
    port.store.targetVersions(),
  ]);
  const dates: string[] = [];
  for (let d = from; d <= to && dates.length < 370; d = addDays(d, 1)) dates.push(d);
  const perDay = dates.map((date) => {
    const list = entries.filter((e) => e.date === date);
    const totals = sumNutrients(list.map((e) => e.nutrients));
    const targets = targetsOn(versions, date);
    const status = dayStatus(list.length, days[date]?.status ?? null);
    const ml = water.filter((w) => w.date === date).reduce((s, w) => s + w.ml, 0);
    const hits = (["energy", "protein", "fiber"] as const).map((k) => {
      const p = progressFor(totals, targets, k);
      return p.target === null || p.consumed === null
        ? null
        : k === "energy"
          ? Math.abs(p.consumed - p.target) <= p.target * 0.1
          : p.consumed >= p.target;
    });
    return {
      date,
      status,
      totals,
      water: ml,
      waterGoal: targets.water ?? null,
      hits,
      entries: list.length,
    };
  });
  const avg = averageDays(perDay, include);
  const logged = perDay.filter((d) => d.status !== "empty");
  const pick = (v: Nutrients) => Object.fromEntries(Object.entries(v).map(([k, x]) => [k, x]));
  return {
    from,
    to,
    days: dates.length,
    daysLogged: logged.length,
    daysComplete: perDay.filter((d) => d.status === "complete").length,
    averagedOver: { include, days: avg.days },
    averages: pick(avg.values),
    /** Days each average had data for (a nutrient with fewer days is less reliable). */
    daysWithData: avg.daysWith,
    water: {
      averageMl: logged.length ? logged.reduce((s, d) => s + d.water, 0) / logged.length : null,
      daysAtGoal: perDay.filter((d) => d.waterGoal && d.water >= d.waterGoal).length,
    },
    targetsMet: {
      energyWithin10pct: perDay.filter((d) => d.hits[0] === true).length,
      protein: perDay.filter((d) => d.hits[1] === true).length,
      fiber: perDay.filter((d) => d.hits[2] === true).length,
      daysWithTargets: perDay.filter((d) => d.hits.some((h) => h !== null)).length,
    },
    perDay: perDay.map((d) => ({
      date: d.date,
      status: d.status,
      entries: d.entries,
      energy: d.totals.known.energy ? d.totals.values.energy : null,
      protein: d.totals.known.protein ? d.totals.values.protein : null,
      water: d.water,
    })),
    contributors: contributorsOf(entries, ["energy", "protein", "fiber"], 5),
  };
}
