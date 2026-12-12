import "server-only";

import { serverEnv } from "@/config/server-env";
import { AppError } from "@/core/errors";
import type { NutritionPort, NutritionSettings, Food } from "@/core/nutrition/port";
import { targetsOn } from "@/core/nutrition/port";
import { daySummary, searchFoods, type DaySummary } from "@/core/nutrition/service";
import { isIsoDate, todayIn } from "@/core/time";
import { OpenFoodFactsSource, UsdaSource } from "@/infrastructure/nutrition/sources";
import { EliseNutritionStore } from "@/infrastructure/providers/elise-native/nutrition";

import type { AuthContext } from "./auth-context";

/** The person's nutrition port (ADR-145): their store plus the public food sources. */
export function nutritionPortFor(
  auth: Pick<AuthContext, "db" | "workspaceId" | "userId">,
): NutritionPort {
  return {
    store: new EliseNutritionStore(auth.db, auth.workspaceId, auth.userId),
    sources: [
      new UsdaSource(serverEnv().USDA_FDC_API_KEY ?? "DEMO_KEY"),
      new OpenFoodFactsSource(),
    ],
  };
}

export interface NutritionWorkspace {
  /** False until migration 072 is applied: the page explains instead of failing. */
  ready: boolean;
  date: string;
  today: string;
  day: DaySummary | null;
  settings: NutritionSettings | null;
  favorites: Food[];
  recent: Food[];
}

/** Everything the Nutrition page shows for one day, computed by core/nutrition. */
export async function nutritionWorkspace(
  auth: AuthContext,
  search: { date?: string | string[] },
): Promise<NutritionWorkspace> {
  const today = todayIn(auth.profile.timezone);
  const asked = typeof search.date === "string" && isIsoDate(search.date) ? search.date : today;
  const port = nutritionPortFor(auth);
  try {
    const [day, settings, favorites, recent] = await Promise.all([
      daySummary(port, asked),
      port.store.settings(),
      port.store.foods({ favorites: true, limit: 20 }),
      port.store.recentFoods(12),
    ]);
    return { ready: true, date: asked, today, day, settings, favorites, recent };
  } catch (e) {
    if (e instanceof AppError && e.code === "CAPABILITY_UNAVAILABLE")
      return {
        ready: false,
        date: asked,
        today,
        day: null,
        settings: null,
        favorites: [],
        recent: [],
      };
    throw e;
  }
}

export { searchFoods, targetsOn };
