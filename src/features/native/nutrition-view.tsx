"use client";

import {
  ChevronLeft,
  ChevronRight,
  Copy,
  Droplet,
  Pencil,
  Plus,
  Search,
  Settings2,
  Star,
  Trash2,
  Undo2,
} from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { toast } from "sonner";

import type { NutritionWorkspace } from "@/application/nutrition-service";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm";
import { Dialog } from "@/components/ui/dialog";
import { Input, Label, Select } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import {
  ACTIVITY_FACTORS,
  coverageOf,
  estimateEnergy,
  macroEnergyGap,
  progressFor,
  scaleNutrients,
  toBaseAmount,
  type Targets,
} from "@/core/nutrition/engine";
import { NUTRIENTS, nutrientDef } from "@/core/nutrition/nutrients";
import type { DiaryEntry, Food, NutritionSettings } from "@/core/nutrition/port";
import type { DaySummary } from "@/core/nutrition/service";
import { addDays } from "@/core/time";
import { errorText } from "@/lib/i18n";
import { useI18n } from "@/lib/i18n/client";
import { cn } from "@/lib/utils";

import { nativeActionAction } from "./actions";
import { Bar } from "./native-ui";
import {
  deleteWaterAction,
  foodDetailAction,
  saveNutritionSettingsAction,
  searchFoodsAction,
  setFavoriteAction,
} from "./nutrition-actions";

type T = ReturnType<typeof useI18n>["t"]["native"]["nutrition"];

function useFmt() {
  const { locale } = useI18n();
  return useMemo(() => {
    const f0 = new Intl.NumberFormat(locale, { maximumFractionDigits: 0 });
    const f1 = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
    return (v: number | null | undefined, unit?: string) =>
      v === null || v === undefined
        ? "—"
        : `${(unit === "kcal" || unit === "ml" || Math.abs(v) >= 100 ? f0 : f1).format(v)}${unit ? ` ${unit}` : ""}`;
  }, [locale]);
}

const nutrientName = (key: string, locale: string) => {
  const d = nutrientDef(key);
  return d ? (locale === "es" ? d.es : d.en) : key;
};

/** One tool call from the page: same path as Chat (validation, audit). */
function useTool() {
  const { t } = useI18n();
  const router = useRouter();
  const [pending, start] = useTransition();
  const call = async (tool: string, args: unknown) => {
    const r = await nativeActionAction(tool, args, crypto.randomUUID());
    if (!r.ok) {
      toast.error(errorText(t, r.error));
      return false;
    }
    start(() => router.refresh());
    return true;
  };
  return { call, pending };
}

export function NutritionView({ data }: { data: NutritionWorkspace }) {
  const { t } = useI18n();
  const w = t.native.nutrition;
  if (!data.ready || !data.day || !data.settings)
    return (
      <div className="rounded-2xl border border-border bg-surface p-6 text-sm text-muted">
        {w.notReady}
      </div>
    );
  return <Workspace data={data} day={data.day} settings={data.settings} w={w} />;
}

function Workspace({
  data,
  day,
  settings,
  w,
}: {
  data: NutritionWorkspace;
  day: DaySummary;
  settings: NutritionSettings;
  w: T;
}) {
  const { locale } = useI18n();
  const router = useRouter();
  const pathname = usePathname();
  const { call, pending } = useTool();
  const [adding, setAdding] = useState<string | null>(null);
  const [editing, setEditing] = useState<DiaryEntry | null>(null);
  const [targetsOpen, setTargetsOpen] = useState(false);

  const go = (date: string) =>
    router.push(date === data.today ? pathname : `${pathname}?date=${date}`);
  const mealLabel = (key: string) =>
    settings.meals.find((m) => m.key === key)?.label ??
    (w.meals as Record<string, string>)[key] ??
    key;
  const meals = [
    ...settings.meals.filter((m) => !m.hidden).map((m) => m.key),
    // Entries in a meal that was later hidden or renamed still show.
    ...day.meals
      .map((m) => m.meal)
      .filter((k) => !settings.meals.some((m) => m.key === k && !m.hidden)),
  ];
  const isFuture = day.date > data.today;
  const dateLabel = new Date(`${day.date}T12:00:00`).toLocaleDateString(locale, {
    weekday: "long",
    day: "numeric",
    month: "long",
  });

  return (
    <div className="flex flex-col gap-4">
      {/* Date */}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="ghost"
          size="icon"
          aria-label={w.prevDay}
          onClick={() => go(addDays(day.date, -1))}
        >
          <ChevronLeft />
        </Button>
        <h2 className="min-w-44 text-center text-lg font-semibold capitalize">{dateLabel}</h2>
        <Button
          variant="ghost"
          size="icon"
          aria-label={w.nextDay}
          disabled={day.date >= data.today}
          onClick={() => go(addDays(day.date, 1))}
        >
          <ChevronRight />
        </Button>
        {day.date !== data.today && (
          <Button variant="secondary" size="sm" onClick={() => go(data.today)}>
            {w.today}
          </Button>
        )}
        <Input
          type="date"
          aria-label={w.pickDate}
          className="h-9 w-auto"
          max={data.today}
          value={day.date}
          onChange={(e) => e.target.value && go(e.target.value)}
        />
        <span
          className={cn(
            "rounded-full px-2.5 py-1 type-label",
            day.status === "complete" ? "bg-accent-soft text-accent" : "bg-surface-2 text-muted",
          )}
        >
          {w.status[day.status]}
        </span>
        <div className="ml-auto flex gap-2">
          {day.status === "complete" ? (
            <Button
              variant="ghost"
              size="sm"
              disabled={pending}
              onClick={() => call("nutrition.setDay", { date: day.date, status: "reopen" })}
            >
              {w.reopen}
            </Button>
          ) : (
            !isFuture && (
              <Button
                variant="secondary"
                size="sm"
                disabled={pending}
                onClick={() => call("nutrition.setDay", { date: day.date, status: "complete" })}
              >
                {w.markComplete}
              </Button>
            )
          )}
          <Button variant="ghost" size="sm" onClick={() => setTargetsOpen(true)}>
            <Settings2 /> {w.targets}
          </Button>
        </div>
      </div>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="flex min-w-0 flex-col gap-4">
          <Summary day={day} settings={settings} w={w} onTargets={() => setTargetsOpen(true)} />
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              onClick={() => setAdding(meals[0] ?? "breakfast")}
              disabled={isFuture}
            >
              <Plus /> {w.addFood}
            </Button>
            {!day.meals.length && (
              <Button
                variant="secondary"
                size="sm"
                disabled={pending || isFuture}
                onClick={() =>
                  call("nutrition.copy", { fromDate: addDays(day.date, -1), toDate: day.date })
                }
              >
                <Copy /> {w.copyYesterday}
              </Button>
            )}
          </div>
          {meals.map((key) => {
            const m = day.meals.find((x) => x.meal === key);
            return (
              <MealCard
                key={key}
                label={mealLabel(key)}
                entries={m?.entries ?? []}
                totals={m?.totals.values ?? {}}
                hideEnergy={settings.hideEnergy}
                w={w}
                onAdd={isFuture ? null : () => setAdding(key)}
                onEdit={setEditing}
              />
            );
          })}
        </div>
        <aside className="flex flex-col gap-4 xl:sticky xl:top-24 xl:self-start">
          <WaterCard day={day} settings={settings} w={w} />
          <Highlights day={day} settings={settings} w={w} />
        </aside>
      </div>

      {adding !== null && (
        <AddFoodDialog
          date={day.date}
          meal={adding}
          meals={meals.map((k) => ({ key: k, label: mealLabel(k) }))}
          recent={data.recent}
          favorites={data.favorites}
          w={w}
          onClose={() => setAdding(null)}
        />
      )}
      {editing && (
        <EditEntryDialog
          entry={editing}
          meals={meals.map((k) => ({ key: k, label: mealLabel(k) }))}
          w={w}
          onClose={() => setEditing(null)}
        />
      )}
      {targetsOpen && (
        <TargetsDialog
          targets={day.targets}
          settings={settings}
          w={w}
          onClose={() => setTargetsOpen(false)}
        />
      )}
    </div>
  );
}

// ── Summary ─────────────────────────────────────────────────────────────────

function Ring({ ratio, over }: { ratio: number | null; over: boolean }) {
  const r = 52;
  const c = 2 * Math.PI * r;
  const v = Math.min(1, ratio ?? 0);
  return (
    <svg viewBox="0 0 120 120" className="size-32 -rotate-90" aria-hidden>
      <circle cx="60" cy="60" r={r} fill="none" strokeWidth="10" className="stroke-surface-2" />
      <circle
        cx="60"
        cy="60"
        r={r}
        fill="none"
        strokeWidth="10"
        strokeLinecap="round"
        strokeDasharray={c}
        strokeDashoffset={c * (1 - v)}
        className={cn(
          "transition-[stroke-dashoffset] duration-500",
          over ? "stroke-approval" : "stroke-accent",
        )}
      />
    </svg>
  );
}

function Summary({
  day,
  settings,
  w,
  onTargets,
}: {
  day: DaySummary;
  settings: NutritionSettings;
  w: T;
  onTargets: () => void;
}) {
  const fmt = useFmt();
  const { locale } = useI18n();
  const energy = progressFor(day.totals, day.targets, "energy");
  const macros = (["protein", "carbs", "fat"] as const).map((k) =>
    progressFor(day.totals, day.targets, k),
  );
  const noTargets =
    !day.targets.energy && !day.targets.protein && !day.targets.carbs && !day.targets.fat;
  return (
    <section className="rounded-2xl border border-border bg-surface p-4" aria-label={w.summary}>
      <div className="flex flex-col gap-5 sm:flex-row sm:items-center">
        {!settings.hideEnergy && (
          <div className="relative grid shrink-0 place-items-center self-center">
            <Ring
              ratio={energy.ratio}
              over={energy.max !== null && (energy.consumed ?? 0) > energy.max}
            />
            <div className="absolute flex flex-col items-center">
              <span className="font-mono text-2xl">{fmt(energy.consumed)}</span>
              <span className="type-label text-muted">
                {energy.target ? `/ ${fmt(energy.target)} kcal` : "kcal"}
              </span>
            </div>
          </div>
        )}
        <div className="flex min-w-0 flex-1 flex-col gap-3">
          {!settings.hideEnergy && energy.remaining !== null && (
            <p className="text-sm text-muted">
              {energy.remaining >= 0
                ? w.remaining(fmt(energy.remaining, "kcal"))
                : w.over(fmt(-energy.remaining, "kcal"))}
            </p>
          )}
          {macros.map((p) => (
            <div
              key={p.key}
              className="flex flex-col gap-1"
              title={day.contributors[p.key]
                ?.map((c) => `${c.name}: ${fmt(c.amount, "g")}`)
                .join("\n")}
            >
              <div className="flex items-baseline justify-between gap-2 text-sm">
                <span>{nutrientName(p.key, locale)}</span>
                <span className="font-mono text-xs text-muted">
                  {fmt(p.consumed, "g")}
                  {p.target
                    ? ` / ${fmt(p.target, "g")} · ${Math.round((p.ratio ?? 0) * 100)}%`
                    : ""}
                  {p.coverage === "partial" ? " *" : ""}
                </span>
              </div>
              <Bar value={p.ratio === null ? 0 : Math.min(1, p.ratio)} />
            </div>
          ))}
          {day.split && (
            <p className="type-label text-muted">
              {w.split(
                Math.round(day.split.protein * 100),
                Math.round(day.split.carbs * 100),
                Math.round(day.split.fat * 100),
              )}
              {day.split.alcohol > 0.005
                ? ` · ${w.alcohol} ${Math.round(day.split.alcohol * 100)}%`
                : ""}
            </p>
          )}
          {noTargets && (
            <button
              type="button"
              onClick={onTargets}
              className="self-start text-sm text-accent hover:underline"
            >
              {w.setTargets}
            </button>
          )}
        </div>
      </div>
      {macros.some((p) => p.coverage === "partial") && (
        <p className="mt-3 text-xs text-muted">* {w.partial}</p>
      )}
    </section>
  );
}

function MealCard({
  label,
  entries,
  totals,
  hideEnergy,
  w,
  onAdd,
  onEdit,
}: {
  label: string;
  entries: DiaryEntry[];
  totals: Record<string, number>;
  hideEnergy: boolean;
  w: T;
  onAdd: (() => void) | null;
  onEdit: (e: DiaryEntry) => void;
}) {
  const fmt = useFmt();
  return (
    <section className="rounded-2xl border border-border bg-surface" aria-label={label}>
      <header className="flex items-center gap-2 px-4 py-3">
        <h3 className="font-semibold">{label}</h3>
        {entries.length > 0 && (
          <span className="font-mono text-xs text-muted">
            {hideEnergy ? "" : `${fmt(totals.energy, "kcal")} · `}P {fmt(totals.protein, "g")} · C{" "}
            {fmt(totals.carbs, "g")} · G {fmt(totals.fat, "g")}
          </span>
        )}
        {onAdd && (
          <Button
            variant="ghost"
            size="sm"
            className="ml-auto"
            onClick={onAdd}
            aria-label={`${w.addFood}: ${label}`}
          >
            <Plus />
          </Button>
        )}
      </header>
      {entries.length > 0 && (
        <ul className="divide-y divide-border border-t border-border">
          {entries.map((e) => (
            <li key={e.id}>
              <button
                type="button"
                onClick={() => onEdit(e)}
                className="flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-active"
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm">
                    {e.name}
                    {e.estimated && (
                      <span className="ml-2 type-label text-approval">{w.estimated}</span>
                    )}
                  </span>
                  <span className="block truncate text-xs text-muted">
                    {[e.brand, `${fmt(e.quantity)} ${e.unit}`].filter(Boolean).join(" · ")}
                  </span>
                </span>
                <span className="shrink-0 text-right font-mono text-xs text-muted">
                  {!hideEnergy && (
                    <span className="block text-fg">{fmt(e.nutrients.energy, "kcal")}</span>
                  )}
                  P {fmt(e.nutrients.protein, "g")}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// ── Water ───────────────────────────────────────────────────────────────────

function WaterCard({ day, settings, w }: { day: DaySummary; settings: NutritionSettings; w: T }) {
  const fmt = useFmt();
  const { call, pending } = useTool();
  const router = useRouter();
  const { t } = useI18n();
  const [custom, setCustom] = useState("");
  const last = day.water.entries.at(-1);
  const add = (ml: number) => ml > 0 && call("nutrition.logWater", { ml, date: day.date });
  const fromFood = day.totals.known.water ? day.totals.values.water : null;
  return (
    <section
      className="flex flex-col gap-3 rounded-2xl border border-border bg-surface p-4"
      aria-label={w.water}
    >
      <div className="flex items-center gap-2">
        <Droplet className="size-4 text-accent" />
        <h3 className="font-semibold">{w.water}</h3>
        <span className="ml-auto font-mono text-sm">
          {fmt(day.water.ml, "ml")}
          {day.water.goal ? (
            <span className="text-muted"> / {fmt(day.water.goal, "ml")}</span>
          ) : null}
        </span>
      </div>
      <Bar value={day.water.goal ? Math.min(1, day.water.ml / day.water.goal) : 0} />
      <div className="flex flex-wrap gap-2">
        {settings.containers.map((c) => (
          <Button
            key={c.label}
            variant="secondary"
            size="sm"
            disabled={pending}
            onClick={() => add(c.ml)}
          >
            + {c.label} ({fmt(c.ml, "ml")})
          </Button>
        ))}
      </div>
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (add(Number(custom))) setCustom("");
        }}
      >
        <Input
          type="number"
          inputMode="numeric"
          min={1}
          max={5000}
          placeholder="ml"
          aria-label={w.customWater}
          value={custom}
          onChange={(e) => setCustom(e.target.value)}
        />
        <Button
          type="submit"
          variant="secondary"
          size="sm"
          disabled={pending || !(Number(custom) > 0)}
        >
          {w.add}
        </Button>
        {last && (
          <Button
            variant="ghost"
            size="sm"
            aria-label={w.undoWater}
            title={w.undoWater}
            onClick={async () => {
              const r = await deleteWaterAction(last.id);
              if (!r.ok) toast.error(errorText(t, r.error));
              else router.refresh();
            }}
          >
            <Undo2 />
          </Button>
        )}
      </form>
      {fromFood !== null && (
        <p className="text-xs text-muted">{w.waterFromFood(fmt(fromFood, "ml"))}</p>
      )}
    </section>
  );
}

// ── Highlighted nutrients ───────────────────────────────────────────────────

function Highlights({ day, settings, w }: { day: DaySummary; settings: NutritionSettings; w: T }) {
  const fmt = useFmt();
  const { locale } = useI18n();
  if (!settings.highlights.length) return null;
  return (
    <section
      className="flex flex-col gap-3 rounded-2xl border border-border bg-surface p-4"
      aria-label={w.highlights}
    >
      <h3 className="font-semibold">{w.highlights}</h3>
      {settings.highlights.map((key) => {
        const def = nutrientDef(key);
        if (!def) return null;
        const p = progressFor(day.totals, day.targets, key);
        const cov = coverageOf(day.totals, key);
        const over = p.max !== null && p.consumed !== null && p.consumed > p.max;
        return (
          <div key={key} className="flex flex-col gap-1">
            <div className="flex items-baseline justify-between gap-2 text-sm">
              <span>{nutrientName(key, locale)}</span>
              <span className="font-mono text-xs text-muted">
                {cov === "unknown" ? w.unknown : fmt(p.consumed, def.unit)}
                {p.target
                  ? ` / ${fmt(p.target, def.unit)}`
                  : p.max
                    ? ` · máx ${fmt(p.max, def.unit)}`
                    : ""}
                {cov === "partial" ? " *" : ""}
              </span>
            </div>
            {(p.target || p.max) && cov !== "unknown" ? (
              <Bar value={Math.min(1, (p.consumed ?? 0) / (p.target ?? p.max ?? 1))} flag={over} />
            ) : null}
          </div>
        );
      })}
      {settings.highlights.some((k) => coverageOf(day.totals, k) === "partial") && (
        <p className="text-xs text-muted">* {w.partial}</p>
      )}
    </section>
  );
}

// ── Add food ────────────────────────────────────────────────────────────────

const UNITS_G = ["g", "kg", "oz", "lb"];
const UNITS_ML = ["ml", "l", "cup", "tbsp", "tsp", "floz"];

function unitOptions(food: Food) {
  const base = food.baseUnit === "g" ? UNITS_G : UNITS_ML;
  const other = food.density ? (food.baseUnit === "g" ? UNITS_ML : UNITS_G) : [];
  return [...base, ...food.servings.map((s) => s.label), ...other];
}

function AddFoodDialog({
  date,
  meal,
  meals,
  recent,
  favorites,
  w,
  onClose,
}: {
  date: string;
  meal: string;
  meals: { key: string; label: string }[];
  recent: Food[];
  favorites: Food[];
  w: T;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const [source, setSource] = useState("all");
  const [results, setResults] = useState<Food[] | null>(null);
  const [unavailable, setUnavailable] = useState<string[]>([]);
  const [searching, setSearching] = useState(false);
  const [picked, setPicked] = useState<Food | null>(null);
  const [creating, setCreating] = useState(false);
  const seq = useRef(0);

  // Debounced, and only the latest answer counts: no request per keystroke, no stale results.
  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) return;
    const id = ++seq.current;
    const timer = setTimeout(async () => {
      setSearching(true);
      const r = await searchFoodsAction(q, source);
      if (id !== seq.current) return;
      setSearching(false);
      if (!r.ok) {
        toast.error(errorText(t, r.error));
        return;
      }
      setResults(r.value.foods);
      setUnavailable(r.value.unavailable);
    }, 350);
    return () => clearTimeout(timer);
  }, [query, source, t]);

  const list = query.trim().length >= 2 ? (results ?? []) : null;
  return (
    <Dialog
      open
      onClose={onClose}
      title={picked ? picked.name : creating ? w.newFood : w.addFood}
      size="form"
    >
      {picked ? (
        <PortionForm
          food={picked}
          date={date}
          meal={meal}
          meals={meals}
          w={w}
          onBack={() => setPicked(null)}
          onDone={onClose}
        />
      ) : creating ? (
        <CustomFoodForm
          initialName={query}
          w={w}
          onCancel={() => setCreating(false)}
          onCreated={(f) => {
            setCreating(false);
            setPicked(f);
          }}
        />
      ) : (
        <div className="flex flex-col gap-3">
          <div className="flex gap-2">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" />
              <Input
                data-autofocus
                className="pl-9"
                placeholder={w.searchPlaceholder}
                aria-label={w.searchPlaceholder}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
            <Select
              aria-label={w.source}
              className="w-36"
              value={source}
              onChange={(e) => setSource(e.target.value)}
            >
              {(["all", "mine", "usda", "off"] as const).map((s) => (
                <option key={s} value={s}>
                  {w.sources[s]}
                </option>
              ))}
            </Select>
          </div>
          {searching && <p className="text-xs text-muted">{w.searching}</p>}
          {unavailable.length > 0 && (
            <p className="text-xs text-approval">
              {w.sourceDown(unavailable.map((s) => w.sources[s as "usda"]).join(", "))}
            </p>
          )}
          {list === null ? (
            <>
              <FoodList title={w.favorites} foods={favorites} w={w} onPick={setPicked} />
              <FoodList title={w.recent} foods={recent} w={w} onPick={setPicked} />
              {!favorites.length && !recent.length && (
                <p className="text-sm text-muted">{w.searchHint}</p>
              )}
            </>
          ) : (
            <FoodList
              foods={list}
              w={w}
              onPick={setPicked}
              empty={searching ? undefined : w.noResults}
            />
          )}
          <button
            type="button"
            className="self-start text-sm text-accent hover:underline"
            onClick={() => setCreating(true)}
          >
            {w.createFood}
          </button>
        </div>
      )}
    </Dialog>
  );
}

function FoodList({
  title,
  foods,
  w,
  onPick,
  empty,
}: {
  title?: string;
  foods: Food[];
  w: T;
  onPick: (f: Food) => void;
  empty?: string;
}) {
  const fmt = useFmt();
  if (!foods.length) return empty ? <p className="text-sm text-muted">{empty}</p> : null;
  return (
    <div className="flex flex-col gap-1">
      {title && <h4 className="type-label text-muted">{title}</h4>}
      <ul className="flex flex-col">
        {foods.map((f) => (
          <li key={f.id}>
            <button
              type="button"
              onClick={() => onPick(f)}
              className="flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left hover:bg-active"
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm">
                  {f.favorite && <Star className="mr-1 inline size-3 fill-current text-accent" />}
                  {f.name}
                </span>
                <span className="block truncate text-xs text-muted">
                  {[
                    f.brand,
                    w.sources[f.source === "user" || f.source === "label" ? "mine" : f.source],
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </span>
              <span className="shrink-0 font-mono text-xs text-muted">
                {fmt(f.nutrients.energy, "kcal")} / 100 {f.baseUnit}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function PortionForm({
  food: initial,
  date,
  meal: initialMeal,
  meals,
  w,
  onBack,
  onDone,
}: {
  food: Food;
  date: string;
  meal: string;
  meals: { key: string; label: string }[];
  w: T;
  onBack: () => void;
  onDone: () => void;
}) {
  const fmt = useFmt();
  const { t, locale } = useI18n();
  const router = useRouter();
  const { call, pending } = useTool();
  const [food, setFood] = useState(initial);
  const [quantity, setQuantity] = useState(String(initial.servings[0] ? 1 : 100));
  const [unit, setUnit] = useState(initial.servings[0]?.label ?? initial.baseUnit);
  const [meal, setMeal] = useState(initialMeal);
  const [estimated, setEstimated] = useState(false);

  // Search results carry what the list needs; the detail has every portion and nutrient.
  useEffect(() => {
    void foodDetailAction(initial.id).then(
      (r) => r.ok && setFood({ ...r.value, id: initial.id, favorite: initial.favorite }),
    );
  }, [initial.id, initial.favorite]);

  const q = Number(quantity.replace(",", "."));
  const amount = toBaseAmount(food, q, unit);
  const n = amount.ok ? scaleNutrients(food.nutrients, amount.amount) : null;
  const shown = ["energy", "protein", "carbs", "fat", "fiber"];
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!amount.ok) return;
        const ok = await call("nutrition.log", {
          items: [{ foodId: food.id, quantity: q, unit, meal, date, estimated }],
        });
        if (ok) onDone();
      }}
    >
      <p className="text-xs text-muted">
        {[food.brand, food.meta.attribution].filter(Boolean).join(" · ")}
        {food.meta.carbsBasis === "available" ? ` · ${w.carbsAvailable}` : ""}
      </p>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <div className="flex flex-col gap-1">
          <Label htmlFor="nq">{w.quantity}</Label>
          <Input
            id="nq"
            inputMode="decimal"
            value={quantity}
            onChange={(e) => setQuantity(e.target.value)}
          />
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="nu">{w.unit}</Label>
          <Select id="nu" value={unit} onChange={(e) => setUnit(e.target.value)}>
            {unitOptions(food).map((u) => (
              <option key={u} value={u}>
                {(w.units as Record<string, string>)[u] ?? u}
              </option>
            ))}
          </Select>
        </div>
        <div className="col-span-2 flex flex-col gap-1 sm:col-span-1">
          <Label htmlFor="nm">{w.meal}</Label>
          <Select id="nm" value={meal} onChange={(e) => setMeal(e.target.value)}>
            {meals.map((m) => (
              <option key={m.key} value={m.key}>
                {m.label}
              </option>
            ))}
          </Select>
        </div>
      </div>
      {!amount.ok && q > 0 && <p className="text-sm text-danger">{w.unitProblem}</p>}
      {n && (
        <dl className="grid grid-cols-5 gap-2 rounded-xl bg-surface-2 p-3 text-center">
          {shown.map((k) => (
            <div key={k}>
              <dt className="type-label text-muted">{nutrientName(k, locale).split(" ")[0]}</dt>
              <dd className="font-mono text-sm">
                {n[k] === undefined ? "—" : fmt(n[k], nutrientDef(k)?.unit)}
              </dd>
            </div>
          ))}
        </dl>
      )}
      <label className="flex items-center gap-2 text-sm">
        <Switch checked={estimated} onCheckedChange={setEstimated} aria-label={w.estimatedToggle} />
        {w.estimatedToggle}
      </label>
      <div className="flex flex-wrap gap-2" data-sheet-actions>
        <Button variant="ghost" onClick={onBack}>
          {w.back}
        </Button>
        <Button
          variant="ghost"
          aria-pressed={food.favorite}
          onClick={async () => {
            const r = await setFavoriteAction(food.id, !food.favorite);
            if (!r.ok) return toast.error(errorText(t, r.error));
            setFood({ ...food, id: r.value.id, favorite: r.value.favorite });
            router.refresh();
          }}
        >
          <Star className={cn(food.favorite && "fill-current text-accent")} />{" "}
          {food.favorite ? w.unfavorite : w.favorite}
        </Button>
        <Button type="submit" className="ml-auto" disabled={pending || !amount.ok}>
          {w.add}
        </Button>
      </div>
    </form>
  );
}

// ── Custom food ─────────────────────────────────────────────────────────────

const BASIC_FIELDS = ["energy", "protein", "carbs", "fat", "fiber", "sugars", "satFat", "sodium"];

function CustomFoodForm({
  initialName,
  w,
  onCancel,
  onCreated,
}: {
  initialName: string;
  w: T;
  onCancel: () => void;
  onCreated: (f: Food) => void;
}) {
  const { locale } = useI18n();
  const { call, pending } = useTool();
  const [name, setName] = useState(initialName);
  const [brand, setBrand] = useState("");
  const [barcode, setBarcode] = useState("");
  const [baseUnit, setBaseUnit] = useState<"g" | "ml">("g");
  const [per, setPer] = useState("100");
  const [values, setValues] = useState<Record<string, string>>({});
  const [advanced, setAdvanced] = useState(false);
  const [serving, setServing] = useState({ label: "", amount: "" });
  const fields = advanced ? NUTRIENTS.map((d) => d.key) : BASIC_FIELDS;
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={async (e) => {
        e.preventDefault();
        const nutrients = Object.fromEntries(
          Object.entries(values)
            .filter(([, v]) => v.trim() !== "")
            .map(([k, v]) => [k, Number(v.replace(",", "."))])
            .filter(([, v]) => Number.isFinite(v as number) && (v as number) >= 0),
        );
        const ok = await call("nutrition.createFood", {
          name,
          brand: brand || undefined,
          barcode: barcode || undefined,
          baseUnit,
          per: Number(per.replace(",", ".")) || 100,
          nutrients,
          servings:
            serving.label && Number(serving.amount) > 0
              ? [{ label: serving.label, amount: Number(serving.amount) }]
              : undefined,
        });
        // The new food shows up in "Mine" search; go back to search it there.
        if (ok) {
          toast.success(w.foodCreated);
          onCreated({
            id: "",
            kind: "custom",
            source: "user",
            sourceRef: null,
            name,
            brand: brand || null,
            barcode: barcode || null,
            baseUnit,
            nutrients: {},
            servings: [],
            density: null,
            meta: {},
            favorite: false,
          });
        }
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1 sm:col-span-2">
          <Label htmlFor="cf-name">{w.name}</Label>
          <Input
            id="cf-name"
            required
            maxLength={200}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="cf-brand">{w.brand}</Label>
          <Input
            id="cf-brand"
            maxLength={120}
            value={brand}
            onChange={(e) => setBrand(e.target.value)}
          />
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="cf-code">{w.barcode}</Label>
          <Input
            id="cf-code"
            inputMode="numeric"
            pattern="\d{6,14}"
            value={barcode}
            onChange={(e) => setBarcode(e.target.value.replace(/\D/g, ""))}
          />
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="cf-per">{w.valuesPer}</Label>
          <div className="flex gap-2">
            <Input
              id="cf-per"
              inputMode="decimal"
              value={per}
              onChange={(e) => setPer(e.target.value)}
            />
            <Select
              aria-label={w.unit}
              className="w-20"
              value={baseUnit}
              onChange={(e) => setBaseUnit(e.target.value as "g" | "ml")}
            >
              <option value="g">g</option>
              <option value="ml">ml</option>
            </Select>
          </div>
        </div>
        <div className="flex flex-col gap-1">
          <Label>{w.serving}</Label>
          <div className="flex gap-2">
            <Input
              aria-label={w.servingLabel}
              placeholder={w.servingLabel}
              value={serving.label}
              onChange={(e) => setServing({ ...serving, label: e.target.value })}
            />
            <Input
              aria-label={baseUnit}
              placeholder={baseUnit}
              className="w-24"
              inputMode="decimal"
              value={serving.amount}
              onChange={(e) => setServing({ ...serving, amount: e.target.value })}
            />
          </div>
        </div>
      </div>
      <p className="text-xs text-muted">{w.unknownHint}</p>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {fields.map((k) => (
          <div key={k} className="flex flex-col gap-1">
            <Label htmlFor={`cf-${k}`}>
              {nutrientName(k, locale)} ({nutrientDef(k)?.unit})
            </Label>
            <Input
              id={`cf-${k}`}
              inputMode="decimal"
              value={values[k] ?? ""}
              onChange={(e) => setValues({ ...values, [k]: e.target.value })}
            />
          </div>
        ))}
      </div>
      <button
        type="button"
        className="self-start text-sm text-accent hover:underline"
        onClick={() => setAdvanced(!advanced)}
      >
        {advanced ? w.fewerNutrients : w.moreNutrients}
      </button>
      <div className="flex gap-2" data-sheet-actions>
        <Button variant="ghost" onClick={onCancel}>
          {w.back}
        </Button>
        <Button type="submit" className="ml-auto" disabled={pending || !name.trim()}>
          {w.save}
        </Button>
      </div>
    </form>
  );
}

// ── Edit entry ──────────────────────────────────────────────────────────────

function EditEntryDialog({
  entry,
  meals,
  w,
  onClose,
}: {
  entry: DiaryEntry;
  meals: { key: string; label: string }[];
  w: T;
  onClose: () => void;
}) {
  const { call, pending } = useTool();
  const confirm = useConfirm();
  const [quantity, setQuantity] = useState(String(entry.quantity));
  const [meal, setMeal] = useState(entry.meal);
  const [date, setDate] = useState(entry.date);
  return (
    <Dialog
      open
      onClose={onClose}
      title={entry.name}
      description={`${entry.quantity} ${entry.unit}`}
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={async (e) => {
          e.preventDefault();
          const q = Number(quantity.replace(",", "."));
          if (!(q > 0)) return;
          if (await call("nutrition.updateEntry", { entryId: entry.id, quantity: q, meal, date }))
            onClose();
        }}
      >
        <div className="grid grid-cols-2 gap-3">
          <div className="flex flex-col gap-1">
            <Label htmlFor="eq">
              {w.quantity} ({entry.unit})
            </Label>
            <Input
              id="eq"
              data-autofocus
              inputMode="decimal"
              value={quantity}
              onChange={(e) => setQuantity(e.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="em">{w.meal}</Label>
            <Select id="em" value={meal} onChange={(e) => setMeal(e.target.value)}>
              {meals.map((m) => (
                <option key={m.key} value={m.key}>
                  {m.label}
                </option>
              ))}
            </Select>
          </div>
          <div className="col-span-2 flex flex-col gap-1">
            <Label htmlFor="ed">{w.date}</Label>
            <Input id="ed" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </div>
        </div>
        <div className="flex flex-wrap gap-2" data-sheet-actions>
          <Button
            variant="ghost"
            className="text-danger"
            disabled={pending}
            onClick={async () => {
              if (
                !(await confirm({
                  title: w.deleteEntry(entry.name),
                  destructive: true,
                  confirmLabel: w.delete,
                }))
              )
                return;
              if (await call("nutrition.deleteEntries", { entryIds: [entry.id] })) onClose();
            }}
          >
            <Trash2 /> {w.delete}
          </Button>
          <Button
            variant="ghost"
            disabled={pending}
            onClick={async () => {
              if (
                await call("nutrition.copy", {
                  fromDate: entry.date,
                  entryIds: [entry.id],
                  toDate: date,
                })
              )
                onClose();
            }}
          >
            <Copy /> {w.duplicate}
          </Button>
          <Button type="submit" className="ml-auto" disabled={pending}>
            <Pencil /> {w.save}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

// ── Targets ─────────────────────────────────────────────────────────────────

const TARGET_FIELDS = [
  ["energy", "kcal"],
  ["protein", "g"],
  ["carbs", "g"],
  ["fat", "g"],
  ["fiber", "g"],
  ["water", "ml"],
] as const;

function TargetsDialog({
  targets,
  settings,
  w,
  onClose,
}: {
  targets: Targets;
  settings: NutritionSettings;
  w: T;
  onClose: () => void;
}) {
  const { t, locale } = useI18n();
  const fmt = useFmt();
  const { call, pending } = useTool();
  const router = useRouter();
  const num = (v: number | null | undefined) =>
    v === null || v === undefined ? "" : String(Math.round(v));
  const [values, setValues] = useState<Record<string, string>>(
    Object.fromEntries(
      TARGET_FIELDS.map(([k]) => [
        k,
        num((targets as Record<string, number | null | undefined>)[k]),
      ]),
    ),
  );
  const [profile, setProfile] = useState(settings.profile);
  const [highlights, setHighlights] = useState(settings.highlights);
  const [hideEnergy, setHideEnergy] = useState(settings.hideEnergy);
  const read = (k: string) => (values[k]?.trim() ? Number(values[k].replace(",", ".")) : null);
  const draft: Targets = Object.fromEntries(TARGET_FIELDS.map(([k]) => [k, read(k)]));
  const gap = macroEnergyGap(draft);
  const age = profile.birthYear ? new Date().getFullYear() - profile.birthYear : null;
  const estimate =
    profile.sex && age && profile.heightCm && profile.weightKg && profile.activity
      ? estimateEnergy({
          sex: profile.sex,
          age,
          heightCm: profile.heightCm,
          weightKg: profile.weightKg,
          activity: profile.activity,
        })
      : null;
  const setP = (k: keyof typeof profile, v: string) =>
    setProfile({
      ...profile,
      [k]: v === "" ? null : k === "sex" || k === "activity" ? v : Number(v),
    });
  return (
    <Dialog open onClose={onClose} title={w.targetsTitle} description={w.targetsHint} size="form">
      <form
        className="flex flex-col gap-5"
        onSubmit={async (e) => {
          e.preventDefault();
          const s = await saveNutritionSettingsAction({ profile, highlights, hideEnergy });
          if (!s.ok) return toast.error(errorText(t, s.error));
          if (await call("nutrition.setTargets", draft)) {
            router.refresh();
            onClose();
          }
        }}
      >
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {TARGET_FIELDS.map(([k, unit]) => (
            <div key={k} className="flex flex-col gap-1">
              <Label htmlFor={`t-${k}`}>
                {k === "water" ? w.water : nutrientName(k, locale)} ({unit})
              </Label>
              <Input
                id={`t-${k}`}
                inputMode="decimal"
                value={values[k]}
                onChange={(e) => setValues({ ...values, [k]: e.target.value })}
              />
            </div>
          ))}
        </div>
        {gap !== null && Math.abs(gap) > 0.1 && (
          <p className="text-sm text-approval">{w.macroGap(Math.round(gap * 100))}</p>
        )}

        <fieldset className="flex flex-col gap-3 rounded-xl border border-border p-3">
          <legend className="px-1 text-sm font-medium">{w.estimateTitle}</legend>
          <p className="text-xs text-muted">{w.estimateHint}</p>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <Select
              aria-label={w.sex}
              value={profile.sex ?? ""}
              onChange={(e) => setP("sex", e.target.value)}
            >
              <option value="">{w.sex}</option>
              <option value="female">{w.female}</option>
              <option value="male">{w.male}</option>
            </Select>
            <Input
              aria-label={w.birthYear}
              placeholder={w.birthYear}
              inputMode="numeric"
              value={profile.birthYear ?? ""}
              onChange={(e) => setP("birthYear", e.target.value)}
            />
            <Input
              aria-label={w.height}
              placeholder={w.height}
              inputMode="numeric"
              value={profile.heightCm ?? ""}
              onChange={(e) => setP("heightCm", e.target.value)}
            />
            <Input
              aria-label={w.weight}
              placeholder={w.weight}
              inputMode="decimal"
              value={profile.weightKg ?? ""}
              onChange={(e) => setP("weightKg", e.target.value)}
            />
            <Select
              aria-label={w.activity}
              className="col-span-2"
              value={profile.activity ?? ""}
              onChange={(e) => setP("activity", e.target.value)}
            >
              <option value="">{w.activity}</option>
              {(Object.keys(ACTIVITY_FACTORS) as (keyof typeof ACTIVITY_FACTORS)[]).map((a) => (
                <option key={a} value={a}>
                  {w.activities[a]}
                </option>
              ))}
            </Select>
          </div>
          {estimate && (
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <span className="font-mono">
                {w.bmr} {fmt(estimate.bmr, "kcal")} · {w.tdee} {fmt(estimate.tdee, "kcal")}
              </span>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setValues({ ...values, energy: String(Math.round(estimate.tdee)) })}
              >
                {w.useEstimate}
              </Button>
            </div>
          )}
        </fieldset>

        <fieldset className="flex flex-col gap-2">
          <legend className="text-sm font-medium">{w.highlights}</legend>
          <div className="flex flex-wrap gap-2">
            {NUTRIENTS.filter((d) => !["energy", "protein", "carbs", "fat"].includes(d.key)).map(
              (d) => {
                const on = highlights.includes(d.key);
                return (
                  <button
                    key={d.key}
                    type="button"
                    aria-pressed={on}
                    onClick={() =>
                      setHighlights(
                        on ? highlights.filter((k) => k !== d.key) : [...highlights, d.key],
                      )
                    }
                    className={cn(
                      "rounded-full border px-3 py-1 text-xs",
                      on
                        ? "border-accent bg-accent-soft text-accent"
                        : "border-border text-muted hover:bg-active",
                    )}
                  >
                    {locale === "es" ? d.es : d.en}
                  </button>
                );
              },
            )}
          </div>
        </fieldset>
        <label className="flex items-center gap-2 text-sm">
          <Switch checked={hideEnergy} onCheckedChange={setHideEnergy} aria-label={w.hideEnergy} />
          {w.hideEnergy}
        </label>
        <div className="flex gap-2" data-sheet-actions>
          <Button variant="ghost" onClick={onClose}>
            {w.cancel}
          </Button>
          <Button type="submit" className="ml-auto" disabled={pending}>
            {w.save}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
