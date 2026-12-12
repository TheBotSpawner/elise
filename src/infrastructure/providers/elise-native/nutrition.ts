import { AppError } from "@/core/errors";
import type { Targets } from "@/core/nutrition/engine";
import { cleanNutrients } from "@/core/nutrition/nutrients";
import { DEFAULT_HIGHLIGHTS } from "@/core/nutrition/nutrients";
import {
  DEFAULT_CONTAINERS,
  DEFAULT_MEALS,
  type DayRecord,
  type DiaryEntry,
  type ExternalFood,
  type Food,
  type FoodMeta,
  type NewEntry,
  type NewFood,
  type NutritionSettings,
  type NutritionStore,
  type WaterEntry,
} from "@/core/nutrition/port";
import type {
  Json,
  NutritionEntryRow,
  NutritionFoodRow,
  NutritionWaterRow,
} from "@/infrastructure/supabase/database.types";
import type { ServerSupabase } from "@/infrastructure/supabase/server";

import { check, needsUpdate, notMigrated } from "./common";

/** Migration 072 not applied yet → a clear "needs the update" instead of a crash (ADR-145). */
function ok(error: { message: string; code?: string } | null, what: string) {
  if (error && notMigrated(error.code)) throw needsUpdate();
  check(error, what);
}

const SETTINGS_KEY = "nutrition.settings";

const servingsOf = (v: Json): Food["servings"] =>
  (Array.isArray(v) ? v : [])
    .map((s) => s as { label?: unknown; amount?: unknown })
    .filter((s) => typeof s.label === "string" && typeof s.amount === "number" && s.amount > 0)
    .map((s) => ({ label: s.label as string, amount: s.amount as number }));

const toFood = (r: NutritionFoodRow): Food => ({
  id: r.id,
  kind: r.kind,
  source: r.source,
  sourceRef: r.source_ref,
  name: r.name,
  brand: r.brand,
  barcode: r.barcode,
  baseUnit: r.base_unit,
  nutrients: cleanNutrients(r.nutrients),
  servings: servingsOf(r.servings),
  density: r.density === null ? null : Number(r.density),
  meta: (r.meta ?? {}) as FoodMeta,
  favorite: r.favorite,
});

const toEntry = (r: NutritionEntryRow): DiaryEntry => ({
  id: r.id,
  date: r.entry_date,
  time: r.logged_time?.slice(0, 5) ?? null,
  meal: r.meal,
  foodId: r.food_id,
  name: r.name,
  brand: r.brand,
  quantity: Number(r.quantity),
  unit: r.unit,
  amount: Number(r.amount),
  baseUnit: r.base_unit,
  nutrients: cleanNutrients(r.nutrients),
  estimated: r.estimated,
  foodSource: r.food_source,
  note: r.note,
  createdAt: r.created_at,
});

const toWater = (r: NutritionWaterRow): WaterEntry => ({
  id: r.id,
  date: r.entry_date,
  ml: Number(r.ml),
  createdAt: r.created_at,
});

const foodColumns = (f: Partial<Omit<NewFood, "source">>) => ({
  ...(f.name !== undefined ? { name: f.name.trim() } : {}),
  ...(f.brand !== undefined ? { brand: f.brand?.trim() || null } : {}),
  ...(f.barcode !== undefined ? { barcode: f.barcode || null } : {}),
  ...(f.baseUnit !== undefined ? { base_unit: f.baseUnit } : {}),
  ...(f.nutrients !== undefined ? { nutrients: cleanNutrients(f.nutrients) as Json } : {}),
  ...(f.servings !== undefined ? { servings: f.servings as unknown as Json } : {}),
  ...(f.density !== undefined ? { density: f.density } : {}),
  ...(f.meta !== undefined ? { meta: f.meta as Json } : {}),
});

/** ELISE Nutrition (ADR-145). Every query is scoped to the workspace explicitly. */
export class EliseNutritionStore implements NutritionStore {
  constructor(
    private readonly db: ServerSupabase,
    private readonly workspaceId: string,
    private readonly userId: string,
  ) {}

  private foodsQ() {
    return this.db.from("nutrition_foods").select("*").eq("workspace_id", this.workspaceId);
  }

  async foods(opts: { ids?: string[]; query?: string; favorites?: boolean; limit?: number } = {}) {
    let q = this.foodsQ().is("archived_at", null);
    if (opts.ids)
      q = q.in("id", opts.ids.length ? opts.ids : ["00000000-0000-0000-0000-000000000000"]);
    if (opts.favorites) q = q.eq("favorite", true);
    if (opts.query?.trim()) {
      // ilike on name/brand: the person's own foods, few enough for a plain scan.
      const term = opts.query.trim().replace(/[%_,()]/g, " ");
      q = q.or(`name.ilike.%${term}%,brand.ilike.%${term}%`);
    }
    const { data, error } = await q
      .order("updated_at", { ascending: false })
      .limit(opts.limit ?? 50);
    ok(error, "load foods");
    return (data ?? []).map(toFood);
  }

  async foodByRef(source: "usda" | "off", ref: string) {
    const { data, error } = await this.foodsQ()
      .eq("kind", "external")
      .eq("source", source)
      .eq("source_ref", ref)
      .maybeSingle();
    ok(error, "load food");
    return data ? toFood(data) : null;
  }

  async foodByBarcode(code: string) {
    const { data, error } = await this.foodsQ()
      .eq("barcode", code)
      .is("archived_at", null)
      .order("kind")
      .limit(1);
    ok(error, "load food");
    return data?.[0] ? toFood(data[0]) : null;
  }

  async saveExternal(f: ExternalFood) {
    const existing = await this.foodByRef(f.source, f.sourceRef ?? "");
    if (existing) return existing;
    const { data, error } = await this.db
      .from("nutrition_foods")
      .insert({
        workspace_id: this.workspaceId,
        kind: "external",
        source: f.source,
        source_ref: f.sourceRef,
        ...foodColumns(f),
        name: f.name.slice(0, 200),
        brand: f.brand?.slice(0, 120) ?? null,
      })
      .select("*")
      .single();
    // A concurrent save of the same food: read the winner instead of failing.
    if (error?.code === "23505") {
      const again = await this.foodByRef(f.source, f.sourceRef ?? "");
      if (again) return again;
    }
    ok(error, "save food");
    return toFood(data!);
  }

  async createFood(f: NewFood) {
    const { data, error } = await this.db
      .from("nutrition_foods")
      .insert({
        workspace_id: this.workspaceId,
        kind: "custom",
        source: f.source ?? "user",
        ...foodColumns(f),
        name: f.name.trim(),
      })
      .select("*")
      .single();
    ok(error, "create food");
    return toFood(data!);
  }

  async updateFood(
    id: string,
    patch: Partial<NewFood> & { favorite?: boolean; archived?: boolean },
  ) {
    const { data: current, error: e1 } = await this.foodsQ().eq("id", id).maybeSingle();
    ok(e1, "load food");
    if (!current)
      throw new AppError("NOT_FOUND", "That food doesn't exist", { recovery: "review" });
    // External foods keep their source numbers: only favorite/archive change on them.
    const columns = current.kind === "custom" ? foodColumns(patch) : {};
    const { data, error } = await this.db
      .from("nutrition_foods")
      .update({
        ...columns,
        ...(patch.favorite !== undefined ? { favorite: patch.favorite } : {}),
        ...(patch.archived !== undefined
          ? { archived_at: patch.archived ? new Date().toISOString() : null }
          : {}),
        updated_at: new Date().toISOString(),
      })
      .eq("id", id)
      .eq("workspace_id", this.workspaceId)
      .select("*")
      .single();
    ok(error, "update food");
    return toFood(data!);
  }

  async recentFoods(limit: number) {
    const { data, error } = await this.db
      .from("nutrition_entries")
      .select("food_id")
      .eq("workspace_id", this.workspaceId)
      .not("food_id", "is", null)
      .order("created_at", { ascending: false })
      .limit(200);
    ok(error, "load recent foods");
    const ids = [...new Set((data ?? []).map((r) => r.food_id as string))].slice(0, limit);
    const foods = await this.foods({ ids, limit });
    return ids.map((id) => foods.find((f) => f.id === id)).filter((f): f is Food => !!f);
  }

  async entries(from: string, to: string) {
    const { data, error } = await this.db
      .from("nutrition_entries")
      .select("*")
      .eq("workspace_id", this.workspaceId)
      .gte("entry_date", from)
      .lte("entry_date", to)
      .order("entry_date")
      .order("created_at");
    ok(error, "load the diary");
    return (data ?? []).map(toEntry);
  }

  async entry(id: string) {
    const { data, error } = await this.db
      .from("nutrition_entries")
      .select("*")
      .eq("workspace_id", this.workspaceId)
      .eq("id", id)
      .maybeSingle();
    ok(error, "load entry");
    return data ? toEntry(data) : null;
  }

  async addEntries(list: NewEntry[], source: string) {
    if (!list.length) return [];
    const rows = list.map((e) => ({
      workspace_id: this.workspaceId,
      entry_date: e.date,
      logged_time: e.time ?? null,
      meal: e.meal,
      // Search results not saved as ELISE foods have no row to point to.
      food_id: /^[0-9a-f-]{36}$/.test(e.food.id) ? e.food.id : null,
      name: e.food.name.slice(0, 200),
      brand: e.food.brand?.slice(0, 120) ?? null,
      quantity: e.quantity,
      unit: e.unit.slice(0, 60),
      amount: e.amount,
      base_unit: e.food.baseUnit,
      nutrients: e.nutrients as Json,
      estimated: e.estimated ?? false,
      food_source: e.food.source,
      note: e.note ?? null,
      source: source as NutritionEntryRow["source"],
      client_key: e.clientKey ?? null,
    }));
    // Idempotent: a retry with the same client keys returns the rows it already wrote.
    const keys = rows.map((r) => r.client_key).filter((k): k is string => !!k);
    if (keys.length) {
      const { data: existing, error } = await this.db
        .from("nutrition_entries")
        .select("*")
        .eq("workspace_id", this.workspaceId)
        .in("client_key", keys);
      ok(error, "log food");
      if (existing?.length === rows.length) return existing.map(toEntry);
      const seen = new Set((existing ?? []).map((r) => r.client_key));
      const fresh = rows.filter((r) => !r.client_key || !seen.has(r.client_key));
      const { data, error: e2 } = await this.db.from("nutrition_entries").insert(fresh).select("*");
      ok(e2, "log food");
      return [...(existing ?? []), ...(data ?? [])].map(toEntry);
    }
    const { data, error } = await this.db.from("nutrition_entries").insert(rows).select("*");
    ok(error, "log food");
    return (data ?? []).map(toEntry);
  }

  async updateEntry(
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
  ) {
    const { data, error } = await this.db
      .from("nutrition_entries")
      .update({
        ...(patch.date !== undefined ? { entry_date: patch.date } : {}),
        ...(patch.time !== undefined ? { logged_time: patch.time } : {}),
        ...(patch.meal !== undefined ? { meal: patch.meal } : {}),
        ...(patch.quantity !== undefined ? { quantity: patch.quantity } : {}),
        ...(patch.unit !== undefined ? { unit: patch.unit } : {}),
        ...(patch.amount !== undefined ? { amount: patch.amount } : {}),
        ...(patch.nutrients !== undefined ? { nutrients: patch.nutrients as Json } : {}),
        ...(patch.note !== undefined ? { note: patch.note } : {}),
        ...(patch.estimated !== undefined ? { estimated: patch.estimated } : {}),
        updated_at: new Date().toISOString(),
      })
      .eq("id", id)
      .eq("workspace_id", this.workspaceId)
      .select("*")
      .maybeSingle();
    ok(error, "update entry");
    if (!data)
      throw new AppError("NOT_FOUND", "That diary entry doesn't exist", { recovery: "review" });
    return toEntry(data);
  }

  async deleteEntries(ids: string[]) {
    if (!ids.length) return 0;
    const { data, error } = await this.db
      .from("nutrition_entries")
      .delete()
      .eq("workspace_id", this.workspaceId)
      .in("id", ids)
      .select("id");
    ok(error, "delete entries");
    return data?.length ?? 0;
  }

  async water(from: string, to: string) {
    const { data, error } = await this.db
      .from("nutrition_water")
      .select("*")
      .eq("workspace_id", this.workspaceId)
      .gte("entry_date", from)
      .lte("entry_date", to)
      .order("created_at");
    ok(error, "load water");
    return (data ?? []).map(toWater);
  }

  async addWater(date: string, ml: number, source: string, clientKey?: string | null) {
    if (clientKey) {
      const { data } = await this.db
        .from("nutrition_water")
        .select("*")
        .eq("workspace_id", this.workspaceId)
        .eq("client_key", clientKey)
        .maybeSingle();
      if (data) return toWater(data);
    }
    const { data, error } = await this.db
      .from("nutrition_water")
      .insert({
        workspace_id: this.workspaceId,
        entry_date: date,
        ml,
        source: source as NutritionWaterRow["source"],
        client_key: clientKey ?? null,
      })
      .select("*")
      .single();
    ok(error, "log water");
    return toWater(data!);
  }

  async deleteWater(id: string) {
    const { error } = await this.db
      .from("nutrition_water")
      .delete()
      .eq("workspace_id", this.workspaceId)
      .eq("id", id);
    ok(error, "delete water");
  }

  async days(from: string, to: string) {
    const { data, error } = await this.db
      .from("nutrition_days")
      .select("*")
      .eq("workspace_id", this.workspaceId)
      .gte("day", from)
      .lte("day", to);
    ok(error, "load days");
    const out: Record<string, DayRecord> = {};
    for (const r of data ?? [])
      out[r.day] = { status: r.status, notes: (r.notes ?? {}) as Record<string, string> };
    return out;
  }

  async setDay(date: string, patch: Partial<DayRecord>) {
    const current = (await this.days(date, date))[date];
    const status = patch.status !== undefined ? patch.status : (current?.status ?? null);
    const notes = { ...(current?.notes ?? {}), ...(patch.notes ?? {}) };
    if (!status && !Object.values(notes).some(Boolean)) {
      const { error } = await this.db
        .from("nutrition_days")
        .delete()
        .eq("workspace_id", this.workspaceId)
        .eq("day", date);
      ok(error, "update day");
      return;
    }
    const { error } = await this.db.from("nutrition_days").upsert(
      {
        workspace_id: this.workspaceId,
        day: date,
        // A day with only notes is still "not marked": reopened reads as partial.
        status: status ?? "reopened",
        notes: notes as Json,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "workspace_id,day" },
    );
    ok(error, "update day");
  }

  async targetVersions() {
    const { data, error } = await this.db
      .from("nutrition_targets")
      .select("effective_from, targets")
      .eq("workspace_id", this.workspaceId)
      .order("effective_from");
    ok(error, "load targets");
    return (data ?? []).map((r) => ({
      effectiveFrom: r.effective_from,
      targets: r.targets as Targets,
    }));
  }

  async setTargets(effectiveFrom: string, targets: Targets) {
    const { error } = await this.db
      .from("nutrition_targets")
      .upsert(
        { workspace_id: this.workspaceId, effective_from: effectiveFrom, targets: targets as Json },
        { onConflict: "workspace_id,effective_from" },
      );
    ok(error, "save targets");
  }

  async settings(): Promise<NutritionSettings> {
    const { data, error } = await this.db
      .from("user_preferences")
      .select("value_json")
      .eq("workspace_id", this.workspaceId)
      .eq("user_id", this.userId)
      .eq("key", SETTINGS_KEY)
      .maybeSingle();
    check(error, "load nutrition settings");
    const v = (data?.value_json ?? {}) as Partial<NutritionSettings>;
    return {
      meals: v.meals?.length ? v.meals : DEFAULT_MEALS,
      highlights: v.highlights ?? [...DEFAULT_HIGHLIGHTS],
      containers: v.containers?.length ? v.containers : DEFAULT_CONTAINERS,
      profile: v.profile ?? {},
      hideEnergy: v.hideEnergy ?? false,
    };
  }

  async saveSettings(patch: Partial<NutritionSettings>) {
    const next = { ...(await this.settings()), ...patch };
    const { error } = await this.db.from("user_preferences").upsert(
      {
        workspace_id: this.workspaceId,
        user_id: this.userId,
        key: SETTINGS_KEY,
        value_json: next as unknown as Json,
      },
      { onConflict: "workspace_id,user_id,key" },
    );
    check(error, "save nutrition settings");
    return next;
  }
}
