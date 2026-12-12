import { nutritionWorkspace } from "@/application/nutrition-service";

import type { RouteLoader } from "../../route-contract";

export const load = (async (auth, { search }) => ({
  // ?date=YYYY-MM-DD (ADR-145): one day's diary, computed by core/nutrition.
  data: await nutritionWorkspace(auth, search),
})) satisfies RouteLoader<unknown>;

export type NutritionProps = Awaited<ReturnType<typeof load>>;
