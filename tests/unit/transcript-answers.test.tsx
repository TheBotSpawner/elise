// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ClientToolTrace } from "@/application/chat-protocol";
import { MessageThread, type ThreadHandlers } from "@/features/chat/message-thread";
import type { ChatMessage } from "@/features/chat/types";
import { I18nProvider } from "@/lib/i18n/client";

vi.mock("@/features/approvals/actions", () => ({ decideApproval: vi.fn() }));

beforeEach(() => {
  window.matchMedia = ((q: string) => ({
    matches: q.includes("min-width"),
    media: q,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
});

const AT = "2026-12-23T18:14:00Z";
const done = (callId: string, name: string, surface?: string): ClientToolTrace => ({
  callId,
  name,
  outcome: { status: "succeeded" },
  durationMs: 1000,
  ...(surface ? { surfaceIds: [surface] } : {}),
});
const reply = (tools: ClientToolTrace[], extra: Partial<ChatMessage> = {}): ChatMessage => ({
  id: "a",
  role: "assistant",
  content: "¿Uso ese día?",
  tools,
  createdAt: AT,
  ...extra,
});
const ask: ClientToolTrace = {
  callId: "ask",
  name: "ui.ask",
  outcome: {
    status: "succeeded",
    display: {
      kind: "choices",
      question: "¿Uso ese día?",
      options: [{ label: "Sí, usá el 17" }, { label: "No, usá hoy" }],
    },
  },
};
const approval = (decision?: "approved"): ClientToolTrace => ({
  callId: "ap",
  name: "tasks.delete",
  outcome: {
    status: "approval_required",
    approvalId: "x",
    summary: "Eliminar la tarea",
    reason: "destructive",
  } as ClientToolTrace["outcome"],
  surfaceIds: ["approval:x"],
  ...(decision ? { resolution: { decision } } : {}),
});

const tree = (messages: ChatMessage[], handlers: ThreadHandlers) => (
  <I18nProvider locale="es">
    <MessageThread messages={messages} timezone="UTC" column handlers={handlers} />
  </I18nProvider>
);
function show(messages: ChatMessage[]) {
  const handlers = {
    onApprovalResolved: vi.fn(),
    onApprovalPhase: vi.fn(),
    onReply: vi.fn(),
    onShowSurface: vi.fn(),
  };
  return { handlers, ...render(tree(messages, handlers)) };
}

describe("answers in the transcript (ADR-148)", () => {
  it("a tapped answer is sent as the user's message", () => {
    const { handlers } = show([reply([ask])]);
    fireEvent.click(screen.getByRole("button", { name: "Sí, usá el 17" }));
    expect(handlers.onReply).toHaveBeenCalledExactlyOnceWith("Sí, usá el 17");
  });

  it("answers wait for the reply to end and leave once the conversation moves on", () => {
    const { rerender, handlers } = show([reply([ask], { streaming: true })]);
    expect(screen.queryByRole("button", { name: "Sí, usá el 17" })).toBeNull();
    const user: ChatMessage = { id: "u", role: "user", content: "otra", tools: [], createdAt: AT };
    rerender(tree([reply([ask]), user], handlers));
    expect(screen.queryByRole("button", { name: "Sí, usá el 17" })).toBeNull();
  });

  it("an approval on the Canvas has its buttons here too, and follows a decision made there", async () => {
    const { rerender, handlers } = show([reply([approval()])]);
    expect(screen.getByRole("button", { name: "Aprobar" })).toBeTruthy();
    rerender(tree([reply([approval("approved")])], handlers));
    expect((await screen.findByRole("status")).textContent).toContain("Aprobado");
  });
});

describe("trace and shortcuts (ADR-148)", () => {
  const tools = [
    done("1", "finance.query", "f1"),
    done("2", "finance.query", "f2"),
    done("3", "finance.getSummary", "f3"),
    done("4", "calendar.listEvents", "c1"),
  ];

  it("starts closed, and opened groups the steps that read the same", () => {
    show([reply(tools)]);
    const toggle = screen.getByRole("button", { name: /4 pasos/ });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(toggle);
    expect(screen.getByText("×3")).toBeTruthy();
  });

  it("stays closed while it runs, saying what ELISE is doing", () => {
    show([reply([{ callId: "1", name: "calendar.listEvents" }], { streaming: true })]);
    const toggle = screen.getByRole("button", { name: /Revisando tu calendario/ });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
  });

  it("one shortcut per source, to its latest result", () => {
    const { handlers } = show([reply(tools)]);
    fireEvent.click(screen.getByRole("button", { name: "Finanzas" }));
    expect(handlers.onShowSurface).toHaveBeenCalledExactlyOnceWith(["f3"], "a", "3");
    expect(screen.getAllByRole("button", { name: "Calendario" })).toHaveLength(1);
  });
});
