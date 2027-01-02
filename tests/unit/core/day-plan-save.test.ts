import { describe, expect, it } from "vitest";

import { executeToolCall } from "@/core/agents/executor";
import { runElise, toolNotes, type RuntimeEvent } from "@/core/agents/runtime";
import type { ToolContext } from "@/core/agents/tools";
import { imageDetail, resolveImageContext } from "@/core/attachments/vision";
import type { CalendarEvent, NewEvent } from "@/core/capabilities/calendar";
import { planDay, planGoAhead, planHint } from "@/core/planning/day-plan";
import { zonedDateTimeToUtc } from "@/core/time";
import { savePlanTool } from "@/core/tools/calendar";

import { binding, makeCtx, makePorts, ScriptedAI } from "../../fixtures/core-fakes";

/** The day plan goes to the calendar whole (ADR-151), from a real conversation. */
const TZ = "America/Argentina/Buenos_Aires";
const DATE = "2027-01-02";
const CONN = "11111111-1111-4111-8111-111111111111";

const BLOCKS = [
  ["10:00", "11:30", "Grabar video de Whaticket"],
  ["11:30", "11:45", "Pausa"],
  ["11:45", "13:00", "BSFA Ref Add-In Fix"],
  ["13:00", "14:00", "Almuerzo"],
  ["14:00", "15:30", "Módulo IA Kineq + guion"],
  ["15:30", "15:45", "Pausa corta"],
  ["15:45", "16:30", "EuroTax Weincenter (si Michael inicia sesión)"],
  ["16:30", "17:00", "Transición"],
  ["17:00", "18:30", "Entrenamiento"],
  ["18:30", "19:00", "Prepararme y salir"],
].map(([start, end, label]) => ({ start: start!, end: end!, label: label!, given: false }));

class Calendar {
  events: CalendarEvent[] = [];
  failOn: string | null = null;
  failReads = false;
  async listCalendars() {
    return [];
  }
  async listEvents() {
    if (this.failReads) throw new Error("down");
    return this.events;
  }
  async busy() {
    return [];
  }
  async createEvent(e: NewEvent) {
    if (e.title === this.failOn) throw new Error("boom");
    const utc = (t: NewEvent["start"]) =>
      zonedDateTimeToUtc(t.kind === "date" ? `${t.date}T00:00` : t.local, TZ).toISOString();
    const event = {
      id: `ev-${this.events.length + 1}`,
      title: e.title,
      start: utc(e.start),
      end: utc(e.end),
      allDay: false,
      attendees: [],
      status: "confirmed",
      provenance: { source: "Personal" },
    } as unknown as CalendarEvent;
    this.events.push(event);
    return event;
  }
}

function setup(blocks = BLOCKS) {
  const calendar = new Calendar();
  const { ports, log } = makePorts(
    [
      binding({
        connectionId: CONN,
        capability: "calendar",
        providerKey: "google",
        label: "Personal",
        isDefault: true,
      }),
    ],
    { [CONN]: calendar } as never,
  );
  const r = planDay({ date: DATE, timezone: TZ, blocks, events: [] });
  if (!r.ok) throw new Error(r.reason);
  const ctx = makeCtx({
    workspace: {
      state: () => ({ surfaces: [{ type: "day_plan", payload: r.plan }] }),
      apply: () => 0,
      activity: () => {},
    } as unknown as ToolContext["workspace"],
  });
  const save = (args: unknown = {}, c = ctx) =>
    executeToolCall(ports, c, { name: "calendar.savePlan", args });
  return { calendar, ports, log, ctx, plan: r.plan, save };
}

async function collect(run: AsyncGenerator<RuntimeEvent>) {
  const out: RuntimeEvent[] = [];
  for await (const e of run) out.push(e);
  return out;
}
const completed = { type: "completed" as const, model: "test", usage: null };

describe("calendar.savePlan", () => {
  it("saves a ten-block day in one call and confirms it without another model step", async () => {
    const { calendar, ports, log, ctx } = setup();
    const ai = new ScriptedAI([
      () => [
        { type: "tool_call", callId: "c1", name: "calendar.savePlan", arguments: "{}" },
        completed,
      ],
    ]);
    const events = await collect(
      runElise({ ai, ports, ctx, instructions: "x", input: [], tools: [savePlanTool as never] }),
    );
    expect(calendar.events.map((e) => e.title)).toEqual(BLOCKS.map((b) => b.label));
    expect(calendar.events[0]).toMatchObject({
      start: "2027-01-02T13:00:00.000Z",
      end: "2027-01-02T14:30:00.000Z",
    });
    expect(log.actions).toHaveLength(1);
    const done = events.at(-1);
    expect(done).toMatchObject({
      type: "done",
      text: "Listo, subí 10 bloques al calendario. Ya está el plan completo.",
    });
    // A later change can name the event it moves.
    expect(done?.type === "done" && toolNotes(done.tools)[0]).toContain(
      '"Entrenamiento" 17:00–18:30 (id ev-9)',
    );
  });

  it("again, it only adds what is missing", async () => {
    const { calendar, save } = setup();
    calendar.failOn = "Entrenamiento";
    expect(await save()).toMatchObject({
      status: "succeeded",
      output: { notSaved: [{ title: "Entrenamiento" }], alreadyInCalendar: 0 },
    });
    expect(calendar.events).toHaveLength(9);
    calendar.failOn = null;
    expect(await save()).toMatchObject({
      output: { saved: [{ title: "Entrenamiento" }], alreadyInCalendar: 9, notSaved: [] },
    });
    expect(await save()).toMatchObject({ output: { saved: [], alreadyInCalendar: 10 } });
    expect(calendar.events).toHaveLength(10);
  });

  it("writes nothing when the calendar can't be read or no plan is on screen", async () => {
    const { calendar, save } = setup();
    expect(await save({ date: "2027-01-03" })).toMatchObject({ error: { code: "NOT_FOUND" } });
    expect(await save({}, makeCtx())).toMatchObject({ error: { code: "NOT_FOUND" } });
    calendar.failReads = true;
    expect(await save()).toMatchObject({ status: "failed" });
    expect(calendar.events).toHaveLength(0);
  });

  it("a block until midnight ends the next day", async () => {
    const { calendar, save } = setup([
      { start: "23:00", end: "24:00", label: "Leer", given: true },
    ]);
    await save();
    expect(calendar.events[0]!.end).toBe("2027-01-03T03:00:00.000Z");
  });

  it("a partial save is explained by the model, never confirmed as complete", () => {
    const output = { date: DATE, saved: [], alreadyInCalendar: 0 };
    const notSaved = [{ title: "x", time: "", error: "TIMEOUT" }];
    expect(savePlanTool.confirm!({ ...output, notSaved }, "es")).toBeNull();
    expect(savePlanTool.confirm!({ ...output, notSaved: [] }, "es")).toMatch(/ya estaba/);
  });
});

describe("the go-ahead to a plan", () => {
  it.each([
    ["Subilo", "save"],
    ["Subilo al calendario imbecil", "save"],
    ["pasalo al calendario", "save"],
    ["¿Podés subirlo al calendario?", "save"],
    ["Guardá en mi calendario el plan del sábado 2 de enero.", "save"],
    ["Poné el plan en el calendario", "save"],
    ["Save the plan for Saturday to my calendar.", "save"],
    ["Bien, adelante", "accept"],
    ["Dale", "accept"],
    ["Segui", "accept"],
    ["Sí, está perfecto", "accept"],
    ["No, todavía no lo subas", null],
    ["Subilo al calendario pero sacá la pausa", null],
    ["Agregá una pausa al plan", null],
    ["Agregá la pastilla al calendario", null],
    ["Poneme un subtítulo", null],
    ["Pasalo a vista mensual", null],
    ["Genial, gracias", null],
    ["Kineq, no Kineo", null],
    ["Bien, ¿y mañana qué tengo?", null],
  ])("%s → %s", (said, expected) => {
    expect(planGoAhead(said)).toBe(expected);
  });

  it("only counts with an unsaved plan on screen, and a bare yes only right after it", () => {
    const { plan } = setup();
    const notes = ["planning.proposeDay succeeded (ref day_plan:2027-01-02 by x)"];
    const hint = (message: string, lastNotes: string[], plans = [plan]) =>
      planHint({ message, plans, lastNotes });
    expect(hint("Bien, adelante", notes)).toContain("calendar.savePlan");
    expect(hint("Bien, adelante", ["web.search succeeded"])).toBeNull();
    expect(hint("Subilo", [])).toContain(DATE);
    expect(hint("Subilo", [], [])).toBeNull();
    const saved = { ...plan, blocks: plan.blocks.map((b) => ({ ...b, state: "saved" as const })) };
    expect(hint("Subilo", notes, [saved])).toBeNull();
  });
});

describe("a plan made from a photo", () => {
  const photo = {
    role: "user" as const,
    content: "Replanifica",
    attachments: [{ id: "p1", name: "image.jpg", mimeType: "image/jpeg", size: 1 }],
  };
  const proposed = {
    role: "assistant" as const,
    content: "Listo",
    toolNotes: ["planning.proposeDay succeeded"],
  };
  const fix = { role: "user" as const, content: "Primero el video" };

  it("is read in high detail", () => {
    expect(imageDetail({ name: "image.jpg", message: "Veo que no te llegó. Replanifica" })).toBe(
      "high",
    );
  });

  it("keeps the photo in view while the plan is corrected, not when it is accepted", () => {
    const h = [photo, proposed, fix, proposed];
    expect(resolveImageContext(h, "Whaticket se escribe", false)).toEqual({
      kind: "resend",
      reason: "plan",
      byMessage: new Map([[0, ["p1"]]]),
    });
    expect(resolveImageContext(h, "Bien, adelante", false)).toEqual({ kind: "none" });
    const moved = [...h, fix, { role: "assistant" as const, content: "ok", toolNotes: [] }];
    expect(resolveImageContext(moved, "Primero el gimnasio", false)).toEqual({ kind: "none" });
  });
});

describe("no turn ends blank", () => {
  const run = (ai: ScriptedAI, limits?: { answerAfterMs: number }) => {
    const { ports, ctx } = setup();
    return collect(
      runElise({
        ai,
        ports,
        ctx,
        instructions: "x",
        input: [],
        tools: [savePlanTool as never],
        ...(limits ? { limits: { maxModelTurns: 10, maxToolCalls: 40, ...limits } } : {}),
      }),
    );
  };

  it("asks once more after an empty answer, then fails visibly", async () => {
    const recovered = await run(
      new ScriptedAI([() => [completed], () => [{ type: "text_delta", delta: "Hola" }, completed]]),
    );
    expect(recovered.at(-1)).toMatchObject({ type: "done", text: "Hola" });
    const blank = await run(new ScriptedAI([() => [completed], () => [completed]]));
    expect(blank.at(-1)).toMatchObject({ type: "error", error: { code: "AI_PROVIDER_ERROR" } });
  });

  it("answers with what it has once its time is up", async () => {
    const ai = new ScriptedAI([
      () => [
        {
          type: "tool_call",
          callId: "c1",
          name: "calendar.savePlan",
          arguments: '{"date":"2027-01-09"}',
        },
        completed,
      ],
      (req) => {
        expect(req.tools).toEqual([]);
        return [{ type: "text_delta", delta: "Hasta acá llegué" }, completed];
      },
    ]);
    expect((await run(ai, { answerAfterMs: 0 })).at(-1)).toMatchObject({ type: "done" });
  });
});
