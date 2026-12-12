import { describe, expect, it } from "vitest";

import {
  averageDays,
  coverageOf,
  dayStatus,
  estimateEnergy,
  netCarbs,
  progressFor,
  scaleNutrients,
  sumNutrients,
  toBaseAmount,
  type FoodBasis,
} from "@/core/nutrition/engine";
import { cleanNutrients, convertNutrientUnit } from "@/core/nutrition/nutrients";
import {
  targetsOn,
  type DiaryEntry,
  type Food,
  type NewEntry,
  type NutritionPort,
  type NutritionStore,
} from "@/core/nutrition/port";
import { asBarcode, NUTRITION_SIGNAL, toEnglishQuery } from "@/core/nutrition/search";
import { copyEntries, logFoods, periodSummary, updateEntry } from "@/core/nutrition/service";
import { offNutrients, usdaNutrients } from "@/infrastructure/nutrition/sources";

const chicken: FoodBasis = {
  baseUnit: "g",
  nutrients: { energy: 120, protein: 20, fat: 3 },
  servings: [{ label: "1 pechuga", amount: 174 }],
};

describe("nutrition engine", () => {
  it("scales proportionally: 20 g protein per 100 g × 150 g = 30 g exactly", () => {
    const a = toBaseAmount(chicken, 150, "g");
    expect(a).toEqual({ ok: true, amount: 150, via: "mass" });
    expect(scaleNutrients(chicken.nutrients, 150).protein).toBe(30);
  });

  it("converts mass units and servings", () => {
    expect(toBaseAmount(chicken, 1, "kg")).toMatchObject({ ok: true, amount: 1000 });
    expect(toBaseAmount(chicken, 2, "gramos")).toMatchObject({ ok: true, amount: 2 });
    expect(toBaseAmount(chicken, 2, "pechuga")).toMatchObject({
      ok: true,
      amount: 348,
      via: "serving",
    });
    expect(toBaseAmount(chicken, 1, "unidad")).toMatchObject({ ok: true, amount: 174 });
  });

  it("never assumes volume equals mass", () => {
    expect(toBaseAmount(chicken, 1, "taza")).toEqual({ ok: false, reason: "incompatible_unit" });
    const milk: FoodBasis = { baseUnit: "ml", nutrients: {}, servings: [], density: 1.03 };
    expect(toBaseAmount(milk, 1, "cup")).toMatchObject({ ok: true, via: "volume" });
    const flour: FoodBasis = { baseUnit: "g", nutrients: {}, servings: [], density: 0.53 };
    const r = toBaseAmount(flour, 1, "cup");
    expect(r.ok && r.amount).toBeCloseTo(236.588 * 0.53, 2);
  });

  it("keeps unknown apart from zero", () => {
    const t = sumNutrients([{ energy: 100, protein: 0 }, { energy: 50 }]);
    expect(t.values.protein).toBe(0);
    expect(coverageOf(t, "protein")).toBe("partial");
    expect(coverageOf(t, "magnesium")).toBe("unknown");
    expect(progressFor(t, {}, "magnesium").consumed).toBeNull();
    expect(netCarbs(t)).toBeNull();
    expect(netCarbs(sumNutrients([{ carbs: 30, fiber: 5 }]))).toBe(25);
  });

  it("drops unknown keys and negative values", () => {
    expect(cleanNutrients({ protein: 3, foo: 2, fat: -1, carbs: "4" })).toEqual({
      protein: 3,
      carbs: 4,
    });
    expect(convertNutrientUnit(1, "g", "mg")).toBe(1000);
    expect(convertNutrientUnit(4184, "kJ", "kcal")).toBe(1000);
    expect(convertNutrientUnit(1, "g", "kcal")).toBeNull();
  });

  it("averages only logged days by default", () => {
    const day = (energy: number | null) => ({
      status: dayStatus(energy === null ? 0 : 1, null),
      totals: sumNutrients(energy === null ? [] : [{ energy }]),
    });
    const days = [day(2000), day(null), day(2400)];
    expect(averageDays(days).values.energy).toBe(2200);
    expect(averageDays(days).days).toBe(2);
    expect(averageDays(days, "all").values.energy).toBeCloseTo(4400 / 3);
  });

  it("uses the targets in effect on each date", () => {
    const v = [
      { effectiveFrom: "2026-01-01", targets: { energy: 2000 } },
      { effectiveFrom: "2026-06-01", targets: { energy: 2500 } },
    ];
    expect(targetsOn(v, "2025-12-31")).toEqual({});
    expect(targetsOn(v, "2026-03-01").energy).toBe(2000);
    expect(targetsOn(v, "2026-06-01").energy).toBe(2500);
  });

  it("estimates energy with Mifflin-St Jeor", () => {
    const e = estimateEnergy({
      sex: "male",
      age: 30,
      heightCm: 180,
      weightKg: 80,
      activity: "moderate",
    });
    expect(e.bmr).toBe(10 * 80 + 6.25 * 180 - 5 * 30 + 5);
    expect(e.tdee).toBeCloseTo(e.bmr * 1.55);
  });
});

describe("food sources mapping", () => {
  it("USDA: prefers declared energy, falls back to Atwater, converts units", () => {
    expect(
      usdaNutrients([
        { id: 2047, unit: "KCAL", value: 106 },
        { id: 2048, unit: "KCAL", value: 112 },
        { id: 1003, unit: "G", value: 22.5 },
        { id: 1089, unit: "MG", value: 0.35 },
      ]),
    ).toEqual({ energy: 112, protein: 22.5, iron: 0.35 });
    expect(
      usdaNutrients([
        { id: 1008, unit: "KCAL", value: 100 },
        { id: 2047, unit: "KCAL", value: 90 },
      ]).energy,
    ).toBe(100);
  });

  it("Open Food Facts: grams to mg, sodium not salt, available carbs get fiber back", () => {
    const ar = offNutrients(
      { carbohydrates_100g: 50, fiber_100g: 5, sodium_100g: 0.4, salt_100g: 1 },
      ["en:argentina"],
    );
    expect(ar.nutrients.carbs).toBe(55);
    expect(ar.nutrients.sodium).toBeCloseTo(400);
    expect(ar.basis).toBe("total");
    expect(offNutrients({ carbohydrates_100g: 50 }, ["en:argentina"]).basis).toBe("available");
    expect(
      offNutrients({ carbohydrates_100g: 50, fiber_100g: 5 }, ["en:united-states"]).nutrients.carbs,
    ).toBe(50);
  });

  it("translates everyday Spanish for USDA and keeps barcodes as text", () => {
    expect(toEnglishQuery("palta")).toBe("avocado");
    expect(toEnglishQuery("Pechuga de pollo cruda")).toBe("chicken breast raw");
    expect(toEnglishQuery("carne picada")).toBe("ground beef");
    expect(toEnglishQuery("chicken")).toBeNull();
    expect(asBarcode("0012345 678905")).toBe("0012345678905");
    expect(asBarcode("abc")).toBeNull();
  });

  it("selects nutrition for eating, not for unrelated words", () => {
    expect(NUTRITION_SIGNAL.test("Almorcé 200 gramos de pollo")).toBe(true);
    expect(NUTRITION_SIGNAL.test("Comí dos porciones de pizza")).toBe(true);
    expect(NUTRITION_SIGNAL.test("comprar pan para el lunes")).toBe(false);
  });
});

// ── Service with an in-memory store ─────────────────────────────────────────

function memoryPort() {
  const foods: Food[] = [
    {
      id: "11111111-1111-1111-1111-111111111111",
      kind: "custom",
      source: "user",
      sourceRef: null,
      name: "Arroz blanco cocido",
      brand: null,
      barcode: null,
      baseUnit: "g",
      nutrients: { energy: 130, protein: 2.7, carbs: 28 },
      servings: [],
      density: null,
      meta: {},
      favorite: false,
    },
  ];
  const entries: (DiaryEntry & { clientKey: string | null })[] = [];
  let n = 0;
  const store = {
    foods: async ({ ids }: { ids?: string[] } = {}) =>
      foods.filter((f) => !ids || ids.includes(f.id)),
    foodByRef: async () => null,
    addEntries: async (list: NewEntry[]) => {
      const out = [];
      for (const e of list) {
        const dup = e.clientKey && entries.find((x) => x.clientKey === e.clientKey);
        if (dup) {
          out.push(dup);
          continue;
        }
        const row = {
          id: `e${++n}`,
          date: e.date,
          time: null,
          meal: e.meal,
          foodId: e.food.id || null,
          name: e.food.name,
          brand: null,
          quantity: e.quantity,
          unit: e.unit,
          amount: e.amount,
          baseUnit: e.food.baseUnit,
          nutrients: e.nutrients,
          estimated: !!e.estimated,
          foodSource: e.food.source,
          note: null,
          createdAt: "",
          clientKey: e.clientKey ?? null,
        };
        entries.push(row);
        out.push(row);
      }
      return out;
    },
    entries: async (from: string, to: string) =>
      entries.filter((e) => e.date >= from && e.date <= to),
    entry: async (id: string) => entries.find((e) => e.id === id) ?? null,
    updateEntry: async (id: string, patch: Partial<DiaryEntry>) => {
      const e = entries.find((x) => x.id === id)!;
      Object.assign(e, patch);
      return e;
    },
    water: async () => [],
    days: async () => ({}),
    targetVersions: async () => [{ effectiveFrom: "2026-01-01", targets: { protein: 10 } }],
  } as unknown as NutritionStore;
  const port: NutritionPort = { store, sources: [] };
  return { port, entries };
}

describe("nutrition service", () => {
  const rice = "11111111-1111-1111-1111-111111111111";

  it("logs several items, reports the ones it couldn't, and never duplicates a retry", async () => {
    const { port, entries } = memoryPort();
    const items = [
      { foodId: rice, quantity: 150, unit: "g", meal: "lunch", date: "2026-12-10" },
      { foodId: rice, quantity: 1, unit: "taza", meal: "lunch", date: "2026-12-10" },
    ];
    const first = await logFoods(port, items, "ai", "act-1");
    expect(first.logged).toHaveLength(1);
    expect(first.logged[0].nutrients.carbs).toBeCloseTo(42);
    expect(first.failed).toHaveLength(1);
    await logFoods(port, items, "ai", "act-1");
    expect(entries).toHaveLength(1);
  });

  it("rescales an entry from its own snapshot when the quantity changes", async () => {
    const { port } = memoryPort();
    const { logged } = await logFoods(
      port,
      [{ foodId: rice, quantity: 100, unit: "g", meal: "lunch", date: "2026-12-10" }],
      "ai",
    );
    const e = await updateEntry(port, logged[0].id, { quantity: 200 });
    expect(e.amount).toBe(200);
    expect(e.nutrients.energy).toBe(260);
  });

  it("copies a meal to another day and summarizes the period over logged days", async () => {
    const { port } = memoryPort();
    await logFoods(
      port,
      [{ foodId: rice, quantity: 100, unit: "g", meal: "lunch", date: "2026-12-08" }],
      "ai",
    );
    const copied = await copyEntries(
      port,
      { date: "2026-12-08", meal: "lunch" },
      { date: "2026-12-10" },
      "ai",
    );
    expect(copied).toHaveLength(1);
    const s = await periodSummary(port, "2026-12-08", "2026-12-10");
    expect(s.days).toBe(3);
    expect(s.daysLogged).toBe(2);
    expect(s.averages.energy).toBe(130);
    expect(s.targetsMet.protein).toBe(0);
  });
});
