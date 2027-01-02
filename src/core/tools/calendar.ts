import { z } from "zod";

import type { ToolDefinition, ToolRunEnv, ToolRunResult } from "../agents/tools";
import {
  createEventInput,
  eventIdInput,
  findAvailabilityInput,
  freeSlots,
  listCalendarsInput,
  listEventsInput,
  matchEvents,
  overlaps,
  relatedTerms,
  resolveEventTimes,
  resolveRange,
  toEventTime,
  updateEventInput,
  type BusyBlock,
  type CalendarEvent,
  type CalendarInfo,
  type CalendarProvider,
  type EventTime,
} from "../capabilities/calendar";
import { fold } from "../capabilities/music-match";
import { AppError, toPublicError } from "../errors";
import { planDay, type DayPlan } from "../planning/day-plan";
import { destinationField } from "../providers/destination";
import { parseExternalRef } from "../providers/refs";
import { toRRule } from "../tasks/recurrence";
import { sameTitle } from "../text";
import { addDays, toLocalDateTime, zonedDateTimeToUtc } from "../time";
import { pickOne } from "./native-common";
import { displayOf, invoke } from "./orchestration";

function provider(env: ToolRunEnv) {
  return env.providers.get("calendar", env.binding);
}

/** Deterministic date errors become validation errors the model can fix. */
function withRange<T>(fn: () => T): T {
  try {
    return fn();
  } catch (error) {
    if (error instanceof RangeError) {
      throw new AppError("VALIDATION_ERROR", error.message, { recovery: "review" });
    }
    throw error;
  }
}

function local(value: string, timezone: string): string {
  return value.length === 10 ? value : toLocalDateTime(new Date(value), timezone);
}

/** Compact, timezone-resolved event view for the model. */
function forModel(event: CalendarEvent, timezone: string) {
  const others = event.attendees.filter((a) => !a.self);
  return {
    id: event.id,
    title: event.title,
    start: local(event.start, timezone),
    end: local(event.end, timezone),
    allDay: event.allDay,
    calendar: event.calendarName,
    source: event.provenance.source,
    ...(event.location ? { location: event.location } : {}),
    ...(others.length ? { attendees: others.map((a) => a.name ?? a.email) } : {}),
    ...(event.status !== "confirmed" ? { status: event.status } : {}),
  };
}

function calendarForModel(c: CalendarInfo) {
  return {
    id: c.id,
    name: c.name,
    primary: c.primary,
    canWrite: c.canWrite,
    source: c.provenance.source,
  };
}

function eventTimeToUtc(t: EventTime, timezone: string): Date {
  return t.kind === "date"
    ? zonedDateTimeToUtc(`${t.date}T00:00`, timezone)
    : zonedDateTimeToUtc(t.local, timezone);
}

function sortEvents(events: CalendarEvent[]): CalendarEvent[] {
  return [...events].sort((a, b) => a.start.localeCompare(b.start));
}

/** Existing events and explicit calendars live in the account their id names. */
function routeByRef(ref: string | undefined) {
  if (!ref) return null;
  if (isCalendarName(ref)) return null; // a name: the destination (or default) account holds it
  const parsed = parseExternalRef(ref);
  if (!parsed)
    throw new AppError("VALIDATION_ERROR", "Unknown calendar or event id", { recovery: "review" });
  return { connectionId: parsed.connectionId };
}

function describeWhen(start: EventTime, end: EventTime, timezone: string, locale: string): string {
  if (start.kind === "date") {
    return new Intl.DateTimeFormat(locale, {
      weekday: "short",
      day: "numeric",
      month: "short",
      timeZone: "UTC",
    }).format(new Date(`${start.date}T00:00:00Z`));
  }
  const s = eventTimeToUtc(start, timezone);
  const e = eventTimeToUtc(end, timezone);
  const day = new Intl.DateTimeFormat(locale, {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: timezone,
  }).format(s);
  const time = new Intl.DateTimeFormat(locale, {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone: timezone,
  });
  return `${day} ${time.format(s)}–${time.format(e)}`;
}

/** Inviting or notifying other people is external communication: always ask (docs/architecture/15 §14). */
const EXTERNAL = {
  kind: "external_communication",
  risk: "high",
  defaultApproval: "always_ask",
} as const;

export const listCalendarsTool: ToolDefinition = {
  name: "calendar.listCalendars",
  capability: "calendar",
  operation: "listCalendars",
  description:
    "List the user's calendars across connected accounts (name, account, whether ELISE can add events).",
  input: listCalendarsInput,
  async describe() {
    return { summary: "List calendars" };
  },
  async run(_input, env) {
    const calendars = await provider(env).listCalendars();
    return {
      output: { calendars: calendars.map(calendarForModel) },
      display: { kind: "calendars", calendars },
    };
  },
  merge(results) {
    const calendars = results.flatMap(({ result }) =>
      result.display?.kind === "calendars" ? result.display.calendars : [],
    );
    return {
      output: { calendars: calendars.map(calendarForModel) },
      display: { kind: "calendars", calendars },
    };
  },
};

export const listEventsTool: ToolDefinition = {
  name: "calendar.listEvents",
  capability: "calendar",
  operation: "listEvents",
  description:
    'List calendar events in a date/time range (user\'s local time) across the user\'s visible calendars, or one calendar. Use for agendas, "what do I have tomorrow", meetings and conflicts. `search` matches by similarity (any word of the title, people, place or notes) across every calendar of every account: pass the distinctive words ("Juan Acme") and omit `calendar` when looking for one event.',
  input: listEventsInput,
  route: (input) => routeByRef(listEventsInput.parse(input).calendar),
  async describe() {
    return { summary: "List events" };
  },
  async run(input, env) {
    const q = listEventsInput.parse(input);
    const range = withRange(() => resolveRange(q.from, q.to, env.ctx.timezone));
    const cal = provider(env);
    if (!q.search) {
      const events = await cal.listEvents({
        ...range,
        calendarIds: q.calendar ? [q.calendar] : undefined,
        limit: q.limit,
      });
      return eventsResult(events, range, env.ctx.timezone, q.limit);
    }
    // Search matches by similarity here, over every calendar of the account; a named calendar
    // with no match falls back to the others (the model often guesses the wrong one). Names the
    // user's Memory ties to the search join it ("Juan" → "Acme").
    const search = q.search;
    const related = await memoryTerms(env, search);
    const read = (window: typeof range, calendarIds?: string[]) =>
      cal.listEvents({ ...window, calendarIds, search, limit: SEARCH_READ });
    let all = await read(range, q.calendar ? [q.calendar] : undefined);
    let matches = matchEvents(all, search, related);
    if (!matches.length && q.calendar) {
      all = await read(range);
      matches = matchEvents(all, search, related);
    }
    // Not in the asked window: look around it before saying it doesn't exist.
    const nearbyWindow = {
      timeMin: new Date(range.timeMin.getTime() - 30 * 86_400_000),
      timeMax: new Date(range.timeMax.getTime() + 60 * 86_400_000),
    };
    const nearby = matches.length
      ? []
      : sortEvents(matchEvents(await read(nearbyWindow).catch(() => []), search, related))
          .slice(0, 5)
          .map((e) => forModel(e, env.ctx.timezone));
    return searchResult({
      all,
      matches,
      nearby,
      related,
      range,
      timezone: env.ctx.timezone,
      limit: q.limit,
    });
  },
  merge(results, input, ctx) {
    const q = listEventsInput.parse(input);
    const range = resolveRange(q.from, q.to, ctx.timezone);
    const events = results.flatMap(({ result }) =>
      result.display?.kind === "event_list" ? result.display.events : [],
    );
    if (!q.search) return eventsResult(events, range, ctx.timezone, q.limit);
    // Each account already searched: its matches (best first), nearby finds and Memory names.
    const lists = results.flatMap(({ result }) =>
      result.display?.kind === "event_list" ? [result.display] : [],
    );
    const outputs = results.map(({ result }) => (result.output ?? {}) as Partial<SearchOutput>);
    const ids = lists.flatMap((d) => d.matches ?? []);
    const byId = new Map(events.map((e) => [e.id, e]));
    return searchResult({
      all: events,
      matches: ids.flatMap((id) => byId.get(id) ?? []),
      nearby: outputs.flatMap((o) => o.nearby ?? []).slice(0, 5),
      related: [...new Set(outputs.flatMap((o) => o.relatedFromMemory ?? []))],
      range,
      timezone: ctx.timezone,
      limit: q.limit,
      complete: lists.every((d) => d.complete !== false),
    });
  },
};

/** Events read per account for a search, before matching (a range's events, not a page). */
const SEARCH_READ = 250;

/** The names Memory ties to a search; never fatal (Memory off or unreadable → none). */
async function memoryTerms(env: ToolRunEnv, search: string): Promise<string[]> {
  try {
    const m = await env.providers.get("settings", env.binding).memory();
    return m.enabled ? relatedTerms(search, m.facts) : [];
  } catch {
    return [];
  }
}

type ModelEvent = ReturnType<typeof forModel>;
type SearchOutput = { nearby: ModelEvent[]; relatedFromMemory: string[] };

/**
 * A search: the model gets the matching events, best first; the Surface gets the whole range
 * it was read from (complete, so the calendar on screen is the real one, not a filtered view).
 */
function searchResult(r: {
  all: CalendarEvent[];
  matches: CalendarEvent[];
  /** Matches just outside the range, already in the model's shape. */
  nearby: ModelEvent[];
  related: string[];
  range: { timeMin: Date; timeMax: Date };
  timezone: string;
  limit: number;
  complete?: boolean;
}): ToolRunResult<unknown> {
  const matches = r.matches.slice(0, r.limit);
  return {
    output: {
      from: toLocalDateTime(r.range.timeMin, r.timezone),
      to: toLocalDateTime(r.range.timeMax, r.timezone),
      count: matches.length,
      events: matches.map((e) => forModel(e, r.timezone)),
      ...(r.related.length
        ? {
            relatedFromMemory: r.related,
            relatedNote:
              "Also matched names the user's Memory ties to the search (e.g. a person's company): say why an event matched when it isn't literal.",
          }
        : {}),
      ...(r.nearby.length
        ? {
            nearby: r.nearby,
            nearbyNote:
              "Nothing matched in the asked range, but these matching events are close to it: answer with them (say when), don't say it doesn't exist.",
          }
        : {}),
    },
    display: {
      kind: "event_list",
      events: sortEvents(r.all),
      from: r.range.timeMin.toISOString(),
      to: r.range.timeMax.toISOString(),
      complete: r.complete ?? r.all.length < SEARCH_READ,
      matches: matches.map((e) => e.id),
    },
  };
}

function eventsResult(
  events: CalendarEvent[],
  range: { timeMin: Date; timeMax: Date },
  timezone: string,
  limit: number,
): ToolRunResult<unknown> {
  const sorted = sortEvents(events).slice(0, limit);
  return {
    output: {
      from: toLocalDateTime(range.timeMin, timezone),
      to: toLocalDateTime(range.timeMax, timezone),
      count: sorted.length,
      events: sorted.map((e) => forModel(e, timezone)),
    },
    display: {
      kind: "event_list",
      events: sorted,
      from: range.timeMin.toISOString(),
      to: range.timeMax.toISOString(),
      // A read that hit its limit may have left events out: never a complete range.
      complete: events.length < limit,
    },
  };
}

export const findAvailabilityTool: ToolDefinition = {
  name: "calendar.findAvailability",
  capability: "calendar",
  operation: "findAvailability",
  description:
    'Find free time and busy blocks in a window across all the user\'s calendars. Use to answer "am I free…" and before proposing times.',
  input: findAvailabilityInput,
  async describe() {
    return { summary: "Check availability" };
  },
  async run(input, env) {
    const q = findAvailabilityInput.parse(input);
    const range = withRange(() => resolveRange(q.from, q.to, env.ctx.timezone));
    const busy = await provider(env).busy(range);
    return availabilityResult(busy, range, q.minDurationMinutes, env.ctx.timezone);
  },
  merge(results, input, ctx) {
    const q = findAvailabilityInput.parse(input);
    const range = resolveRange(q.from, q.to, ctx.timezone);
    const busy = results.flatMap(({ result }) =>
      result.display?.kind === "availability"
        ? result.display.busy.map((b) => ({
            start: new Date(b.start),
            end: new Date(b.end),
            source: b.source,
          }))
        : [],
    );
    return availabilityResult(busy, range, q.minDurationMinutes, ctx.timezone);
  },
};

function availabilityResult(
  busy: BusyBlock[],
  range: { timeMin: Date; timeMax: Date },
  minDurationMinutes: number,
  timezone: string,
): ToolRunResult<unknown> {
  const free = freeSlots(busy, range, minDurationMinutes);
  const sortedBusy = [...busy].sort((a, b) => a.start.getTime() - b.start.getTime());
  return {
    output: {
      from: toLocalDateTime(range.timeMin, timezone),
      to: toLocalDateTime(range.timeMax, timezone),
      free: free.map((s) => ({
        start: toLocalDateTime(s.start, timezone),
        end: toLocalDateTime(s.end, timezone),
      })),
      busy: sortedBusy.map((b) => ({
        start: toLocalDateTime(b.start, timezone),
        end: toLocalDateTime(b.end, timezone),
        source: b.source,
      })),
    },
    display: {
      kind: "availability",
      from: range.timeMin.toISOString(),
      to: range.timeMax.toISOString(),
      free: free.map((s) => ({ start: s.start.toISOString(), end: s.end.toISOString() })),
      busy: sortedBusy.map((b) => ({
        start: b.start.toISOString(),
        end: b.end.toISOString(),
        source: b.source,
      })),
    },
  };
}

/** "Externo" rather than an id: the user said the calendar's name. */
const isCalendarName = (ref: string) => !parseExternalRef(ref);

/** The writable calendar the user named, in the account this call runs against. */
async function resolveCalendar(cal: CalendarProvider, ref: string | undefined) {
  if (!ref || !isCalendarName(ref)) return ref;
  const writable = (await cal.listCalendars()).filter((c) => c.canWrite);
  const wanted = fold(ref);
  const exact = writable.filter((c) => fold(c.name) === wanted);
  const matches = exact.length ? exact : writable.filter((c) => fold(c.name).includes(wanted));
  if (!matches.length)
    throw new AppError(
      "NOT_FOUND",
      `No writable calendar called "${ref}". Calendars here: ${writable.map((c) => c.name).join("; ")}.`,
      { recovery: "review" },
    );
  return pickOne(matches, ref, "calendar", (c) => c.name).id;
}

/** Creating: the event, plus the confirmation that a second identical one is really wanted. */
const createEventToolInput = createEventInput.extend({
  allowDuplicate: z
    .boolean()
    .optional()
    .describe("true only after the user confirmed they want a second event just like that one."),
});

export const createEventTool: ToolDefinition = {
  name: "calendar.createEvent",
  capability: "calendar",
  operation: "createEvent",
  description:
    'Create a calendar event. The title says what it is, as the user meant it, written cleanly: from a voice transcript apply spelling and dictated punctuation instead of copying them, and leave out request words and what has its own field (the date, the place, the people invited). Times are local (YYYY-MM-DDTHH:mm) in the user\'s timezone; use a date for all-day events. Only add attendees the user explicitly named — inviting people requires the user\'s approval. Set `destination` (the account) and/or `calendar` (the calendar\'s name, e.g. "Externo") only when the user says which account or calendar. For a repeating event ("todos los miércoles") set `repeat` — recurrence is supported.',
  input: createEventToolInput,
  route: (input) => routeByRef(createEventToolInput.parse(input).calendar),
  async assess(input) {
    return createEventToolInput.parse(input).attendees?.length ? EXTERNAL : null;
  },
  async describe(input, env) {
    const e = createEventToolInput.parse(input);
    const times = withRange(() =>
      resolveEventTimes(e.start, e.end, e.durationMinutes, env.ctx.timezone),
    );
    const who = e.attendees?.length ? ` · ${e.attendees.join(", ")}` : "";
    return {
      summary: `Create “${e.title}” · ${describeWhen(times.start, times.end, env.ctx.timezone, env.ctx.locale)}${who} · ${env.binding.label}`,
    };
  },
  async run(input, env) {
    const { allowDuplicate, ...e } = createEventToolInput.parse(input);
    const tz = env.ctx.timezone;
    const times = withRange(() => resolveEventTimes(e.start, e.end, e.durationMinutes, tz));
    const cal = provider(env);
    const calendarId = await resolveCalendar(cal, e.calendar);
    const span = { start: eventTimeToUtc(times.start, tz), end: eventTimeToUtc(times.end, tz) };
    // The same event again (a repeated request, a retry): ask, never stack copies (ADR-139).
    if (!allowDuplicate) {
      const at = times.start.kind === "date" ? times.start.date : times.start.local.slice(0, 16);
      const same = (
        await cal
          .listEvents({ timeMin: span.start, timeMax: span.end, limit: 50 })
          .catch(() => [] as CalendarEvent[])
      ).find((x) => sameTitle(x.title, e.title) && local(x.start, tz).slice(0, 16) === at);
      if (same)
        return {
          output: {
            created: false,
            alreadyExists: forModel(same, tz),
            instructions:
              "That same event already exists at that time: nothing was created. Say so in one line and ask if they want another one (then call again with allowDuplicate).",
          },
        };
    }
    const event = await cal.createEvent(
      {
        title: e.title,
        ...times,
        timezone: tz,
        calendarId,
        attendees: e.attendees ?? [],
        location: e.location,
        description: e.description,
        recurrence: e.repeat ? toRRule(e.repeat) : undefined,
      },
      { idempotencyKey: env.actionId ?? null },
    );
    // Conflicts are reported, not blocked: the user decided to book this time.
    const conflicts =
      times.start.kind === "dateTime"
        ? (await cal.busy({ timeMin: span.start, timeMax: span.end }).catch(() => [])).filter(
            (b) =>
              overlaps(b, span) &&
              !(
                b.start.getTime() === span.start.getTime() && b.end.getTime() === span.end.getTime()
              ),
          )
        : [];
    return {
      output: {
        created: forModel(event, tz),
        ...(conflicts.length ? { overlapsWith: conflicts.length } : {}),
      },
      display: { kind: "event", event, change: "created" },
      target: { type: "calendar_event", id: event.id },
    };
  },
};

const savePlanInput = z
  .object({
    date: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional()
      .describe("The plan's day (YYYY-MM-DD). Omit for the only plan on screen."),
    calendar: z
      .string()
      .trim()
      .min(1)
      .max(1000)
      .optional()
      .describe("The calendar's name, only when the user says which one."),
    destination: destinationField,
  })
  .strict();

/** The plan the user is looking at: it is saved as shown, never as the model retells it. */
function shownPlan(env: ToolRunEnv, date: string | undefined): DayPlan {
  const plans = (env.ctx.workspace?.state().surfaces ?? [])
    .filter((s) => s.type === "day_plan")
    .map((s) => s.payload as DayPlan)
    .filter((p) => !date || p.date === date);
  if (!plans.length)
    throw new AppError(
      "NOT_FOUND",
      "There is no plan on screen for that day. Show it with planning.proposeDay (the whole day), then call calendar.savePlan again.",
      { recovery: "review" },
    );
  if (plans.length > 1)
    throw new AppError(
      "VALIDATION_ERROR",
      `Several plans are on screen (${plans.map((p) => p.date).join(", ")}): pass the date of the one the user means.`,
      { recovery: "review" },
    );
  return plans[0]!;
}

interface SavePlanOutput {
  date: string;
  saved: { event: string; title: string; time: string }[];
  alreadyInCalendar: number;
  notSaved: { title: string; time: string; error: string }[];
  instructions?: string;
}

/**
 * The day's plan, accepted (ADR-151): every block still proposed becomes an event in ONE call.
 * One event per call used up a turn's steps halfway through a normal day.
 */
export const savePlanTool: ToolDefinition<z.infer<typeof savePlanInput>, SavePlanOutput> = {
  name: "calendar.savePlan",
  capability: "calendar",
  operation: "savePlan",
  description:
    'Put the day plan on screen in the user\'s calendar, whole, in one call: "subilo", "subilo al calendario", "guardalo", "agendalo", or their go-ahead to the plan ("bien, adelante", "dale"). It saves the blocks exactly as shown and skips the ones already there, so calling it again only adds what is missing. Never use calendar.createEvent for a plan\'s blocks.',
  input: savePlanInput,
  async describe(input, env) {
    const plan = shownPlan(env, input.date);
    const count = plan.blocks.filter((b) => b.state === "proposed").length;
    return { summary: `Save the plan for ${plan.date} (${count} blocks) · ${env.binding.label}` };
  },
  async run(input, env) {
    const plan = shownPlan(env, input.date);
    const { date, timezone } = plan;
    const time = (b: { start: string; end: string }) => `${b.start}–${b.end}`;
    const own = plan.blocks.filter((b) => b.origin !== "calendar");
    const proposed = own.filter((b) => b.state === "proposed");
    // What the calendars hold right now: without it, a second save could stack copies.
    const read = await invoke(env, "calendar.listEvents", {
      from: date,
      to: addDays(date, 1),
      limit: 250,
    });
    const events = displayOf(read, "event_list")?.events;
    if (!events)
      throw read.status === "failed"
        ? new AppError(read.error.code, read.error.message, { recovery: read.error.recovery })
        : new AppError("PROVIDER_UNAVAILABLE", "The calendar couldn't be read: nothing was saved");
    const checked = planDay({ date, timezone, blocks: proposed, events });
    if (proposed.length && !checked.ok)
      throw new AppError("VALIDATION_ERROR", checked.reason, { recovery: "review" });
    const missing = checked.ok
      ? checked.plan.blocks.filter((b) => b.origin !== "calendar" && b.state === "proposed")
      : [];

    const cal = provider(env);
    const calendarId = missing.length ? await resolveCalendar(cal, input.calendar) : undefined;
    const saved: SavePlanOutput["saved"] = [];
    const notSaved: SavePlanOutput["notSaved"] = [];
    let problem: unknown = null;
    for (const b of missing) {
      try {
        const event = await cal.createEvent(
          {
            title: b.label,
            start: { kind: "dateTime", local: `${date}T${b.start}` },
            end: {
              kind: "dateTime",
              local: b.end === "24:00" ? `${addDays(date, 1)}T00:00` : `${date}T${b.end}`,
            },
            timezone,
            calendarId,
            attendees: [],
            description: b.notes ?? undefined,
          },
          { idempotencyKey: env.actionId ? `${env.actionId}:${b.id}` : null },
        );
        saved.push({ event: event.id, title: event.title, time: time(b) });
      } catch (error) {
        // One block that fails never stops the rest; the reply names it.
        problem ??= error;
        notSaved.push({ title: b.label, time: time(b), error: toPublicError(error).code });
      }
    }
    if (problem && !saved.length) throw problem;
    return {
      output: {
        date,
        saved,
        alreadyInCalendar: own.length - missing.length,
        notSaved,
        ...(notSaved.length
          ? {
              instructions:
                "Say which blocks were saved and name the ones that weren't. Offer to try those again: calendar.savePlan adds only what is missing.",
            }
          : {}),
      },
    };
  },
  confirm(output, locale) {
    if (output.notSaved.length) return null;
    const n = output.saved.length;
    if (locale === "en")
      return n
        ? `Done: I added ${n} ${n === 1 ? "block" : "blocks"} to your calendar. The whole plan is there.`
        : "The whole plan was already in your calendar.";
    return n
      ? `Listo, subí ${n} ${n === 1 ? "bloque" : "bloques"} al calendario. Ya está el plan completo.`
      : "El plan ya estaba completo en el calendario.";
  },
};

export const updateEventTool: ToolDefinition = {
  name: "calendar.updateEvent",
  capability: "calendar",
  operation: "updateEvent",
  description:
    "Change an existing event (title, local start/end, location, description, attendees). Pass only what changes: everything else stays as it is. For an event just written, use the id from this conversation's notes; otherwise find it with calendar.listEvents first. Changing an event with other people needs approval.",
  input: updateEventInput,
  route: (input) => routeByRef(updateEventInput.parse(input).eventId),
  async assess(input, env) {
    const u = updateEventInput.parse(input);
    if (u.attendees?.length) return EXTERNAL;
    const existing = await provider(env).getEvent(u.eventId);
    return existing?.attendees.some((a) => !a.self) ? EXTERNAL : null;
  },
  async describe(input, env) {
    const u = updateEventInput.parse(input);
    const existing = await provider(env).getEvent(u.eventId);
    if (!existing) throw new AppError("NOT_FOUND", "Event not found", { recovery: "review" });
    return {
      summary: `Update “${existing.title}” (${existing.provenance.source})`,
      target: { type: "calendar_event", id: u.eventId },
    };
  },
  async run(input, env) {
    const u = updateEventInput.parse(input);
    const tz = env.ctx.timezone;
    if (u.start && u.end) withRange(() => resolveEventTimes(u.start!, u.end, undefined, tz));
    const event = await provider(env).updateEvent(u.eventId, {
      title: u.title,
      start: u.start ? toEventTime(u.start) : undefined,
      end: u.end ? toEventTime(u.end) : undefined,
      timezone: tz,
      attendees: u.attendees,
      location: u.location,
      description: u.description,
    });
    return {
      output: { updated: forModel(event, tz) },
      display: { kind: "event", event, change: "updated" },
      target: { type: "calendar_event", id: event.id },
    };
  },
};

export const deleteEventTool: ToolDefinition = {
  name: "calendar.deleteEvent",
  capability: "calendar",
  operation: "deleteEvent",
  description:
    "Delete a calendar event. Always requires the user's approval; say it is waiting for approval and never claim it was deleted before confirmation.",
  input: eventIdInput,
  route: (input) => routeByRef(eventIdInput.parse(input).eventId),
  async describe(input, env) {
    const { eventId } = eventIdInput.parse(input);
    const existing = await provider(env).getEvent(eventId);
    if (!existing) throw new AppError("NOT_FOUND", "Event not found", { recovery: "review" });
    const when = describeWhen(
      toEventTime(local(existing.start, env.ctx.timezone)),
      toEventTime(local(existing.end, env.ctx.timezone)),
      env.ctx.timezone,
      env.ctx.locale,
    );
    return {
      summary: `Delete “${existing.title}” · ${when} (${existing.provenance.source})`,
      target: { type: "calendar_event", id: eventId },
    };
  },
  async run(input, env) {
    const { eventId } = eventIdInput.parse(input);
    const event = await provider(env).deleteEvent(eventId);
    return {
      output: { deleted: { id: event.id, title: event.title } },
      display: { kind: "event", event, change: "deleted" },
      target: { type: "calendar_event", id: event.id },
    };
  },
};

export const CALENDAR_TOOLS = [
  listCalendarsTool,
  listEventsTool,
  findAvailabilityTool,
  createEventTool,
  savePlanTool,
  updateEventTool,
  deleteEventTool,
];
