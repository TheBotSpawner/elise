import { z } from "zod";

import { sourceOf } from "./native-common";
import type { ToolDefinition, ToolRunEnv } from "../agents/tools";
import { AppError } from "../errors";
import { estimateEnergy, macroEnergyGap, progressFor, type Targets } from "../nutrition/engine";
import { NUTRIENTS, NUTRIENT_KEYS, nutrientDef, type Nutrients } from "../nutrition/nutrients";
import { targetsOn, type DiaryEntry, type Food } from "../nutrition/port";
import {
  copyEntries,
  daySummary,
  logFoods,
  periodSummary,
  resolveFood,
  searchFoods,
  updateEntry,
} from "../nutrition/service";
import { addDays, isIsoDate, todayIn } from "../time";

/** Nutrition tools (ADR-145). Every number comes from core/nutrition; the model never adds up. */

const port = (env: ToolRunEnv) => env.providers.get("nutrition", env.binding);
const today = (env: ToolRunEnv) => todayIn(env.ctx.timezone, env.ctx.now);

const r = (v: number, d = 1) => Math.round(v * 10 ** d) / 10 ** d;

/** Compact numbers for the model: rounded, unknown spelled out. */
function brief(n: Nutrients, keys = ["energy", "protein", "carbs", "fat", "fiber"]) {
  return Object.fromEntries(
    keys.map((k) => {
      const def = nutrientDef(k);
      return [
        k,
        n[k] === undefined
          ? "unknown"
          : `${r(n[k], def?.unit === "kcal" ? 0 : 1)} ${def?.unit ?? ""}`,
      ];
    }),
  );
}

const dateInput = {
  date: z.string().optional().describe("YYYY-MM-DD. Omit for today."),
  daysAgo: z.number().int().min(0).max(366).optional().describe('"ayer" → 1, "anoche" → 1.'),
};

function dateOf(env: ToolRunEnv, i: { date?: string; daysAgo?: number }, allowFuture = false) {
  const d = i.date && isIsoDate(i.date) ? i.date : addDays(today(env), -(i.daysAgo ?? 0));
  if (!allowFuture && d > today(env))
    throw new AppError(
      "VALIDATION_ERROR",
      "The diary records what was eaten: that day hasn't happened yet",
      {
        recovery: "review",
      },
    );
  return d;
}

/** Meal key from what the person said; default by the local hour. */
async function mealOf(env: ToolRunEnv, meal: string | undefined): Promise<string> {
  const settings = await port(env).store.settings();
  const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
  const NAMES: Record<string, string[]> = {
    breakfast: ["desayuno", "breakfast", "desayune"],
    lunch: ["almuerzo", "lunch", "almorce", "mediodia"],
    snack: ["merienda", "afternoon snack", "merende"],
    dinner: ["cena", "dinner", "cene"],
    snacks: ["snacks", "snack", "colacion", "picoteo"],
    supplements: ["suplementos", "supplements", "suplemento", "supplement"],
  };
  if (meal) {
    const want = fold(meal);
    const hit = settings.meals.find(
      (m) => m.key === meal || fold(m.label ?? "") === want || NAMES[m.key]?.includes(want),
    );
    if (hit) return hit.key;
    throw new AppError(
      "VALIDATION_ERROR",
      `No meal “${meal}”. Meals: ${settings.meals.map((m) => m.label ?? m.key).join(", ")}`,
      { recovery: "review" },
    );
  }
  const hour = Number(
    new Intl.DateTimeFormat("en-GB", {
      hour: "2-digit",
      hour12: false,
      timeZone: env.ctx.timezone,
    }).format(env.ctx.now),
  );
  return hour < 11 ? "breakfast" : hour < 16 ? "lunch" : hour < 20 ? "snack" : "dinner";
}

const foodForModel = (f: Food) => ({
  foodId: f.id,
  name: f.name,
  ...(f.brand ? { brand: f.brand } : {}),
  source: f.source,
  per100: `${f.baseUnit === "ml" ? "100 ml" : "100 g"}: ${Object.entries(brief(f.nutrients))
    .map(([k, v]) => `${k} ${v}`)
    .join(", ")}`,
  ...(f.servings.length
    ? { servings: f.servings.slice(0, 4).map((s) => `${s.label} = ${r(s.amount)} ${f.baseUnit}`) }
    : {}),
  ...(f.meta.carbsBasis === "available"
    ? { note: "label carbs exclude fiber; fiber unknown" }
    : {}),
  ...(f.favorite ? { favorite: true } : {}),
});

const entryForModel = (e: DiaryEntry) => ({
  entryId: e.id,
  date: e.date,
  meal: e.meal,
  food: e.brand ? `${e.name} (${e.brand})` : e.name,
  quantity: `${e.quantity} ${e.unit}`,
  ...brief(e.nutrients, ["energy", "protein"]),
  ...(e.estimated ? { estimated: true } : {}),
});

// ── Foods ───────────────────────────────────────────────────────────────────

const searchInput = z.object({
  query: z
    .string()
    .min(1)
    .max(120)
    .describe(
      'Food name in the user\'s words ("pechuga de pollo cruda", "arroz blanco cocido") or a barcode.',
    ),
  source: z
    .enum(["all", "mine", "usda", "off"])
    .default("all")
    .describe("mine: the user's own and used foods; usda: generic foods; off: packaged products."),
  limit: z.number().int().min(1).max(20).default(8),
});

export const searchFoodsTool: ToolDefinition<z.infer<typeof searchInput>> = {
  name: "nutrition.searchFoods",
  capability: "nutrition",
  operation: "searchFoods",
  description:
    "Find foods to log: the user's own and previously used foods first, then USDA (generic foods) and Open Food Facts (packaged products, barcodes). Returns foodIds and per-100 values from the source. Raw vs cooked and dry vs cooked are different foods: pick the one the user meant, ask when it matters and isn't clear.",
  input: searchInput,
  async describe(i) {
    return { summary: `Search foods “${i.query}”` };
  },
  async run(raw, env) {
    const i = searchInput.parse(raw);
    const res = await searchFoods(port(env), i.query, { limit: i.limit, source: i.source });
    return {
      output: {
        foods: res.foods.slice(0, i.limit * 2).map(foodForModel),
        ...(res.unavailable.length ? { unavailableSources: res.unavailable } : {}),
        ...(res.foods.length
          ? {}
          : {
              hint: "Nothing found: ask for another name, a brand, or offer to create a custom food.",
            }),
      },
    };
  },
};

const getFoodInput = z.object({ foodId: z.string().min(1).max(80) });

export const getFoodTool: ToolDefinition<z.infer<typeof getFoodInput>> = {
  name: "nutrition.getFood",
  capability: "nutrition",
  operation: "getFood",
  description:
    "One food's full detail (all known nutrients per 100, servings, source, allergens) without logging it.",
  input: getFoodInput,
  async describe(i) {
    return { summary: `Food ${i.foodId}` };
  },
  async run(raw, env) {
    const f = await resolveFood(port(env), getFoodInput.parse(raw).foodId, false);
    return {
      output: {
        ...foodForModel(f),
        nutrientsPer100: brief(f.nutrients, Object.keys(f.nutrients)),
        unknown: NUTRIENT_KEYS.filter((k) => f.nutrients[k] === undefined).length,
        attribution: f.meta.attribution ?? null,
        allergens: f.meta.allergens ?? null,
      },
    };
  },
};

const createFoodInput = z.object({
  name: z.string().min(1).max(200),
  brand: z.string().max(120).optional(),
  barcode: z
    .string()
    .regex(/^\d{6,14}$/)
    .optional(),
  baseUnit: z.enum(["g", "ml"]).default("g"),
  per: z
    .number()
    .positive()
    .max(10000)
    .default(100)
    .describe("The amount the values below are for (100 = per 100 g/ml; or a serving size)."),
  nutrients: z.record(z.string(), z.number().min(0)).describe(
    `Values for \`per\`. Keys: ${NUTRIENTS.slice(0, 20)
      .map((d) => `${d.key} (${d.unit})`)
      .join(", ")}…. Omit what the label doesn't say (never 0 for unknown).`,
  ),
  servings: z
    .array(z.object({ label: z.string().min(1).max(60), amount: z.number().positive() }))
    .max(10)
    .optional(),
  fromLabel: z.boolean().default(false).describe("Values read off a package label."),
});

export const createFoodTool: ToolDefinition<z.infer<typeof createFoodInput>> = {
  name: "nutrition.createFood",
  capability: "nutrition",
  operation: "createFood",
  description:
    "Create the user's own food when no source has it (homemade, a local product). Only with numbers the user gave or read off a label: never invent nutrition values.",
  input: createFoodInput,
  async describe(i) {
    return { summary: `Create food “${i.name}”` };
  },
  async run(raw, env) {
    const i = createFoodInput.parse(raw);
    const unknown = Object.keys(i.nutrients).filter((k) => !NUTRIENT_KEYS.includes(k));
    if (unknown.length)
      throw new AppError("VALIDATION_ERROR", `Unknown nutrients: ${unknown.join(", ")}`, {
        recovery: "review",
      });
    const per100 = Object.fromEntries(
      Object.entries(i.nutrients).map(([k, v]) => [k, (v * 100) / i.per]),
    );
    const food = await port(env).store.createFood({
      name: i.name,
      brand: i.brand ?? null,
      barcode: i.barcode ?? null,
      baseUnit: i.baseUnit,
      nutrients: per100,
      servings: i.servings ?? (i.per !== 100 ? [{ label: "1 porción", amount: i.per }] : []),
      density: null,
      meta: {},
      source: i.fromLabel ? "label" : "user",
    });
    return {
      output: { created: foodForModel(food) },
      target: { type: "nutrition_food", id: food.id },
    };
  },
};

// ── Diary ───────────────────────────────────────────────────────────────────

const logInput = z.object({
  items: z
    .array(
      z.object({
        foodId: z.string().min(1).max(80).describe("From nutrition.searchFoods."),
        quantity: z.number().positive().max(100000),
        unit: z
          .string()
          .min(1)
          .max(60)
          .describe(
            'g, kg, ml, l, oz, taza, cda, cdta, porción, unidad, or a serving label of the food ("1 scoop").',
          ),
        meal: z
          .string()
          .max(40)
          .optional()
          .describe(
            "desayuno, almuerzo, merienda, cena, snacks, suplementos… Omit to infer from the time.",
          ),
        ...dateInput,
        time: z
          .string()
          .regex(/^\d{2}:\d{2}$/)
          .optional(),
        estimated: z
          .boolean()
          .default(false)
          .describe('true when the quantity is a guess (photo, "un plato").'),
        note: z.string().max(500).optional(),
      }),
    )
    .min(1)
    .max(30),
});

export const logFoodTool: ToolDefinition<z.infer<typeof logInput>> = {
  name: "nutrition.log",
  capability: "nutrition",
  operation: "log",
  description:
    'Log what the user ate, several items in ONE call ("desayuné tres huevos y dos tostadas" → two items). Corrections inside the sentence win ("200 g de pollo, no, 250" → 250). Nutrients are computed by ELISE from the chosen food and quantity. Volume units need a food with that portion; if a unit fails, the reason lists usable units. Retries never duplicate.',
  input: logInput,
  async describe(i) {
    return { summary: `Log ${i.items.length} food${i.items.length === 1 ? "" : "s"}` };
  },
  async run(raw, env) {
    const i = logInput.parse(raw);
    const items = [];
    for (const it of i.items)
      items.push({
        foodId: it.foodId,
        quantity: it.quantity,
        unit: it.unit,
        meal: await mealOf(env, it.meal),
        date: dateOf(env, it),
        time: it.time ?? null,
        estimated: it.estimated,
        note: it.note ?? null,
      });
    const out = await logFoods(port(env), items, sourceOf(env.ctx), env.actionId ?? null);
    const date = items[0].date;
    const day = await daySummary(port(env), date);
    return {
      output: {
        logged: out.logged.map(entryForModel),
        ...(out.failed.length ? { notLogged: out.failed } : {}),
        day: dayForModel(day),
      },
      ...(out.logged[0] ? { target: { type: "nutrition_entry", id: out.logged[0].id } } : {}),
    };
  },
};

const updateInput = z.object({
  entryId: z.string().uuid(),
  quantity: z.number().positive().max(100000).optional(),
  unit: z.string().min(1).max(60).optional(),
  meal: z.string().max(40).optional(),
  date: z.string().optional(),
  note: z.string().max(500).nullable().optional(),
});

export const updateEntryTool: ToolDefinition<z.infer<typeof updateInput>> = {
  name: "nutrition.updateEntry",
  capability: "nutrition",
  operation: "updateEntry",
  description:
    '"Cambiame el arroz del almuerzo a 200 gramos" → quantity 200, unit g. Move to another meal or day. Find entryId with nutrition.getDay.',
  input: updateInput,
  async describe(i) {
    return { summary: "Update diary entry", target: { type: "nutrition_entry", id: i.entryId } };
  },
  async run(raw, env) {
    const i = updateInput.parse(raw);
    const e = await updateEntry(port(env), i.entryId, {
      quantity: i.quantity,
      unit: i.unit,
      meal: i.meal ? await mealOf(env, i.meal) : undefined,
      date: i.date ? dateOf(env, { date: i.date }) : undefined,
      note: i.note,
    });
    return { output: { updated: entryForModel(e) }, target: { type: "nutrition_entry", id: e.id } };
  },
};

const deleteInput = z.object({ entryIds: z.array(z.string().uuid()).min(1).max(50) });

export const deleteEntriesTool: ToolDefinition<z.infer<typeof deleteInput>> = {
  name: "nutrition.deleteEntries",
  capability: "nutrition",
  operation: "deleteEntries",
  description:
    '"Borrá el último alimento que registré" → nutrition.getDay, then the newest entryId. Removes diary entries.',
  input: deleteInput,
  async describe(i, env) {
    const names = [];
    for (const id of i.entryIds.slice(0, 5)) {
      const e = await port(env).store.entry(id);
      if (e) names.push(`${e.name} (${e.quantity} ${e.unit})`);
    }
    return {
      summary: `Delete from the diary: ${names.join(", ") || `${i.entryIds.length} entries`}`,
    };
  },
  async run(raw, env) {
    const i = deleteInput.parse(raw);
    const deleted = await port(env).store.deleteEntries(i.entryIds);
    return { output: { deleted } };
  },
};

const copyInput = z.object({
  fromDate: z.string().optional().describe("YYYY-MM-DD; omit with fromDaysAgo."),
  fromDaysAgo: z.number().int().min(0).max(366).optional(),
  meal: z.string().max(40).optional().describe("Copy only this meal."),
  entryIds: z.array(z.string().uuid()).max(50).optional(),
  toDate: z.string().optional(),
  toDaysAgo: z.number().int().min(0).max(366).optional(),
  toMeal: z.string().max(40).optional(),
});

export const copyTool: ToolDefinition<z.infer<typeof copyInput>> = {
  name: "nutrition.copy",
  capability: "nutrition",
  operation: "copy",
  description:
    '"Merendé lo mismo que ayer" → fromDaysAgo 1, meal merienda. Copies a day, a meal or some entries to another day (as new entries).',
  input: copyInput,
  async describe() {
    return { summary: "Copy diary entries" };
  },
  async run(raw, env) {
    const i = copyInput.parse(raw);
    const from = dateOf(env, { date: i.fromDate, daysAgo: i.fromDaysAgo });
    const to = dateOf(env, { date: i.toDate, daysAgo: i.toDaysAgo });
    const copied = await copyEntries(
      port(env),
      { date: from, meal: i.meal ? await mealOf(env, i.meal) : null, ids: i.entryIds },
      { date: to, meal: i.toMeal ? await mealOf(env, i.toMeal) : null },
      sourceOf(env.ctx),
      env.actionId ?? null,
    );
    if (!copied.length)
      return {
        output: { copied: 0, hint: `Nothing logged on ${from}${i.meal ? ` for ${i.meal}` : ""}.` },
      };
    return {
      output: {
        copied: copied.map(entryForModel),
        day: dayForModel(await daySummary(port(env), to)),
      },
    };
  },
};

function dayForModel(d: Awaited<ReturnType<typeof daySummary>>) {
  const p = (k: string) => {
    const x = progressFor(d.totals, d.targets, k);
    const unit = nutrientDef(k)?.unit ?? "";
    if (x.consumed === null) return "unknown";
    const c = `${r(x.consumed, k === "energy" ? 0 : 1)} ${unit}`;
    return x.target === null
      ? c
      : `${c} of ${r(x.target, 0)} ${unit}${x.coverage === "partial" ? " (some foods don't report it)" : ""}`;
  };
  return {
    date: d.date,
    status: d.status,
    energy: p("energy"),
    protein: p("protein"),
    carbs: p("carbs"),
    fat: p("fat"),
    fiber: p("fiber"),
    water: `${r(d.water.ml, 0)} ml${d.water.goal ? ` of ${d.water.goal} ml` : ""}`,
  };
}

const dayInput = z.object(dateInput);

export const getDayTool: ToolDefinition<z.infer<typeof dayInput>> = {
  name: "nutrition.getDay",
  capability: "nutrition",
  operation: "getDay",
  description:
    'A day\'s diary: every entry (with entryId), totals vs targets, water and whether the day is complete. A day with no entries is "not logged", never zero calories.',
  input: dayInput,
  async describe() {
    return { summary: "Nutrition day" };
  },
  async run(raw, env) {
    const d = await daySummary(port(env), dateOf(env, dayInput.parse(raw), true));
    return {
      output: {
        ...dayForModel(d),
        entries: d.meals.flatMap((m) => m.entries).map(entryForModel),
        topProtein: d.contributors.protein,
        ...(Object.keys(d.notes).length ? { notes: d.notes } : {}),
      },
    };
  },
};

const periodInput = z.object({
  from: z.string().optional().describe("YYYY-MM-DD"),
  to: z.string().optional().describe("YYYY-MM-DD; default today."),
  lastDays: z
    .number()
    .int()
    .min(1)
    .max(366)
    .optional()
    .describe('"esta semana" → from Monday; "últimos 7 días" → 7.'),
  include: z
    .enum(["logged", "complete", "all"])
    .default("logged")
    .describe("Which days averages use. Default logged: unlogged days never count as zero."),
});

export const getPeriodTool: ToolDefinition<z.infer<typeof periodInput>> = {
  name: "nutrition.getPeriod",
  capability: "nutrition",
  operation: "getPeriod",
  description:
    "Nutrition over a period in one call (weekly reviews): days logged and complete, averages of energy, macros and nutrients with how many days had data, water, days meeting targets, per-day totals and top contributors. Observations, not diagnoses.",
  input: periodInput,
  async describe() {
    return { summary: "Nutrition period" };
  },
  async run(raw, env) {
    const i = periodInput.parse(raw);
    const to = i.to && isIsoDate(i.to) ? i.to : today(env);
    const from = i.from && isIsoDate(i.from) ? i.from : addDays(to, -((i.lastDays ?? 7) - 1));
    const s = await periodSummary(port(env), from, to, i.include);
    return {
      output: {
        ...s,
        timezone: env.ctx.timezone,
        averages: brief(s.averages, Object.keys(s.averages)),
        perDay: s.perDay.map((d) => ({
          ...d,
          energy: d.energy === null ? null : r(d.energy, 0),
          protein: d.protein === null ? null : r(d.protein),
        })),
      },
    };
  },
};

// ── Water, day status ───────────────────────────────────────────────────────

const waterInput = z.object({
  ml: z
    .number()
    .positive()
    .max(10000)
    .describe('"medio litro" → 500; "un vaso" → the user\'s glass (default 250).'),
  ...dateInput,
});

export const logWaterTool: ToolDefinition<
  z.infer<typeof waterInput>,
  { ml: number; total: number; goal: number | null }
> = {
  name: "nutrition.logWater",
  capability: "nutrition",
  operation: "logWater",
  description: "Log water the user drank (water in foods is counted apart, never twice).",
  input: waterInput,
  async describe(i) {
    return { summary: `Log ${i.ml} ml of water` };
  },
  confirm(o, locale) {
    const l = (ml: number) => (ml >= 1000 ? `${r(ml / 1000, 2)} l` : `${r(ml, 0)} ml`);
    const goal = o.goal ? (locale === "es" ? ` de ${l(o.goal)}` : ` of ${l(o.goal)}`) : "";
    return locale === "es"
      ? `Listo: ${l(o.ml)} de agua. Llevás ${l(o.total)}${goal} hoy.`
      : `Done: ${l(o.ml)} of water. ${l(o.total)}${goal} today.`;
  },
  async run(raw, env) {
    const i = waterInput.parse(raw);
    const date = dateOf(env, i);
    await port(env).store.addWater(date, i.ml, sourceOf(env.ctx), env.actionId ?? null);
    const d = await daySummary(port(env), date);
    return { output: { ml: i.ml, total: d.water.ml, goal: d.water.goal } };
  },
};

const setDayInput = z.object({
  ...dateInput,
  status: z
    .enum(["complete", "reopen"])
    .optional()
    .describe('"terminé de registrar hoy" → complete.'),
  notes: z
    .record(
      z.enum([
        "hunger",
        "fullness",
        "energy",
        "mood",
        "digestion",
        "symptoms",
        "training",
        "social",
        "other",
      ]),
      z.string().max(500),
    )
    .optional(),
});

export const setDayTool: ToolDefinition<z.infer<typeof setDayInput>> = {
  name: "nutrition.setDay",
  capability: "nutrition",
  operation: "setDay",
  description:
    "Mark a day's diary complete (or reopen it) and add context notes (hunger, energy, mood, training, social events…).",
  input: setDayInput,
  async describe(i) {
    return { summary: i.status === "complete" ? "Mark the day complete" : "Update the day" };
  },
  async run(raw, env) {
    const i = setDayInput.parse(raw);
    const date = dateOf(env, i);
    await port(env).store.setDay(date, {
      ...(i.status ? { status: i.status === "complete" ? "complete" : "reopened" } : {}),
      ...(i.notes ? { notes: i.notes } : {}),
    });
    return { output: dayForModel(await daySummary(port(env), date)) };
  },
};

// ── Targets ─────────────────────────────────────────────────────────────────

export const getTargetsTool: ToolDefinition<Record<string, never>> = {
  name: "nutrition.getTargets",
  capability: "nutrition",
  operation: "getTargets",
  description:
    "The user's nutrition targets in effect today, their history, and the energy estimate if a profile is set.",
  input: z.object({}).strict() as unknown as z.ZodType<Record<string, never>>,
  async describe() {
    return { summary: "Nutrition targets" };
  },
  async run(_raw, env) {
    const p = port(env);
    const [versions, settings] = await Promise.all([p.store.targetVersions(), p.store.settings()]);
    return {
      output: {
        current: targetsOn(versions, today(env)),
        versions: versions.length,
        estimate: estimateFrom(settings.profile, env),
      },
    };
  },
};

function estimateFrom(
  pr: {
    sex?: "male" | "female" | null;
    birthYear?: number | null;
    heightCm?: number | null;
    weightKg?: number | null;
    activity?: string | null;
  },
  env: ToolRunEnv,
) {
  if (!pr.sex || !pr.birthYear || !pr.heightCm || !pr.weightKg || !pr.activity) return null;
  const age = Number(today(env).slice(0, 4)) - pr.birthYear;
  const e = estimateEnergy({
    sex: pr.sex,
    age,
    heightCm: pr.heightCm,
    weightKg: pr.weightKg,
    activity: pr.activity as never,
  });
  return {
    method: "Mifflin-St Jeor × activity factor (estimate)",
    bmr: r(e.bmr, 0),
    tdee: r(e.tdee, 0),
  };
}

const setTargetsInput = z.object({
  energy: z
    .number()
    .min(0)
    .max(10000)
    .nullable()
    .optional()
    .describe("kcal/day; null removes the energy target."),
  protein: z.number().min(0).max(1000).nullable().optional(),
  carbs: z.number().min(0).max(2000).nullable().optional(),
  fat: z.number().min(0).max(1000).nullable().optional(),
  fiber: z.number().min(0).max(300).nullable().optional(),
  water: z.number().min(0).max(10000).nullable().optional().describe("ml/day"),
  nutrients: z
    .record(
      z.string(),
      z.object({
        min: z.number().min(0).nullable().optional(),
        max: z.number().min(0).nullable().optional(),
      }),
    )
    .optional()
    .describe("Other nutrients by catalog key, in their catalog unit (sodium: { max: 2300 } mg)."),
  from: z
    .string()
    .optional()
    .describe("YYYY-MM-DD the targets start; default today. Earlier days keep their targets."),
});

export const setTargetsTool: ToolDefinition<z.infer<typeof setTargetsInput>> = {
  name: "nutrition.setTargets",
  capability: "nutrition",
  operation: "setTargets",
  description:
    "Set the user's own targets (only values they chose or a professional gave them). Never propose extreme deficits. Past days keep the targets they had.",
  input: setTargetsInput,
  async describe() {
    return { summary: "Update nutrition targets" };
  },
  async run(raw, env) {
    const { from, ...i } = setTargetsInput.parse(raw);
    const unknown = Object.keys(i.nutrients ?? {}).filter((k) => !NUTRIENT_KEYS.includes(k));
    if (unknown.length)
      throw new AppError("VALIDATION_ERROR", `Unknown nutrients: ${unknown.join(", ")}`, {
        recovery: "review",
      });
    const p = port(env);
    const effective = from && isIsoDate(from) ? from : today(env);
    const current = targetsOn(await p.store.targetVersions(), effective);
    const next: Targets = { ...current, ...i, nutrients: { ...current.nutrients, ...i.nutrients } };
    await p.store.setTargets(effective, next);
    const gap = macroEnergyGap(next);
    return {
      output: {
        targets: next,
        from: effective,
        ...(gap !== null && Math.abs(gap) > 0.1
          ? { warning: `Macros add up to ${r(gap * 100, 0)}% vs the energy target` }
          : {}),
      },
    };
  },
};

export const NUTRITION_TOOLS = [
  searchFoodsTool,
  getFoodTool,
  createFoodTool,
  logFoodTool,
  updateEntryTool,
  deleteEntriesTool,
  copyTool,
  getDayTool,
  getPeriodTool,
  logWaterTool,
  setDayTool,
  getTargetsTool,
  setTargetsTool,
] as ToolDefinition[];
