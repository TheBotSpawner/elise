"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { requireAuthContext } from "@/application/auth-context";
import { nutritionPortFor } from "@/application/nutrition-service";
import { toPublicError, type PublicError } from "@/core/errors";
import type { Food, NutritionSettings } from "@/core/nutrition/port";
import { resolveFood, searchFoods, type FoodSearchResult } from "@/core/nutrition/service";

/**
 * Nutrition page actions (ADR-145) that aren't chat tools: reading search results into the UI,
 * favorites and display preferences. Diary writes go through the tools (nativeActionAction).
 */

type Result<T> = { ok: true; value: T } | { ok: false; error: PublicError };

async function run<T>(fn: () => Promise<T>, revalidate = true): Promise<Result<T>> {
  try {
    const value = await fn();
    if (revalidate) revalidatePath("/my-elise/nutrition");
    return { ok: true, value };
  } catch (error) {
    return { ok: false, error: toPublicError(error) };
  }
}

const sourceSchema = z.enum(["all", "mine", "usda", "off"]);

export async function searchFoodsAction(
  query: string,
  source: string,
): Promise<Result<FoodSearchResult>> {
  return run(async () => {
    const q = z.string().trim().min(2).max(120).parse(query);
    const auth = await requireAuthContext();
    return searchFoods(nutritionPortFor(auth), q, {
      source: sourceSchema.parse(source),
      limit: 12,
    });
  }, false);
}

/** Full detail (all servings and nutrients) before logging; external foods aren't saved yet. */
export async function foodDetailAction(foodId: string): Promise<Result<Food>> {
  return run(async () => {
    const auth = await requireAuthContext();
    return resolveFood(nutritionPortFor(auth), z.string().min(1).max(80).parse(foodId), false);
  }, false);
}

export async function setFavoriteAction(foodId: string, favorite: boolean): Promise<Result<Food>> {
  return run(async () => {
    const auth = await requireAuthContext();
    const port = nutritionPortFor(auth);
    const food = await resolveFood(port, z.string().min(1).max(80).parse(foodId));
    return port.store.updateFood(food.id, { favorite: z.boolean().parse(favorite) });
  });
}

export async function archiveFoodAction(foodId: string): Promise<Result<Food>> {
  return run(async () => {
    const auth = await requireAuthContext();
    return nutritionPortFor(auth).store.updateFood(z.string().uuid().parse(foodId), {
      archived: true,
    });
  });
}

export async function deleteWaterAction(id: string): Promise<Result<void>> {
  return run(async () => {
    const auth = await requireAuthContext();
    await nutritionPortFor(auth).store.deleteWater(z.string().uuid().parse(id));
  });
}

const settingsSchema = z.object({
  meals: z
    .array(
      z.object({
        key: z.string().min(1).max(40),
        label: z.string().max(40).optional(),
        hidden: z.boolean().optional(),
      }),
    )
    .max(12)
    .optional(),
  highlights: z.array(z.string().max(30)).max(20).optional(),
  containers: z
    .array(z.object({ label: z.string().min(1).max(30), ml: z.number().positive().max(5000) }))
    .max(8)
    .optional(),
  profile: z
    .object({
      sex: z.enum(["male", "female"]).nullable().optional(),
      birthYear: z.number().int().min(1900).max(2100).nullable().optional(),
      heightCm: z.number().min(50).max(260).nullable().optional(),
      weightKg: z.number().min(20).max(400).nullable().optional(),
      activity: z
        .enum(["sedentary", "light", "moderate", "active", "very_active"])
        .nullable()
        .optional(),
    })
    .optional(),
  hideEnergy: z.boolean().optional(),
});

export async function saveNutritionSettingsAction(
  patch: Partial<NutritionSettings>,
): Promise<Result<NutritionSettings>> {
  return run(async () => {
    const auth = await requireAuthContext();
    return nutritionPortFor(auth).store.saveSettings(
      settingsSchema.parse(patch) as Partial<NutritionSettings>,
    );
  });
}
