"use client";

import { AnimatePresence, motion } from "motion/react";
import { useState } from "react";

import type { ClientToolTrace } from "@/application/chat-protocol";
import {
  AlertIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  PauseIcon,
  RunningIcon,
} from "@/components/elise/icons";
import {
  activityLabel,
  isPresentationTool,
  visibleSteps,
} from "@/features/workspace/activity-labels";
import { useIsDesktop } from "@/hooks/use-is-desktop";
import { useI18n } from "@/lib/i18n/client";
import type { Dictionary } from "@/lib/i18n/dictionaries/en";
import { cn } from "@/lib/utils";

const EASE = [0.22, 1, 0.36, 1] as const;

function formatSeconds(ms: number | undefined): string {
  return ms === undefined ? "" : `${(ms / 1000).toFixed(1)} s`;
}

/**
 * Tool execution trace (reference Chat). Live while running: rows enter with an 80 ms stagger,
 * the running icon turns once per 900 ms. One closed line by default (ADR-148): while it runs, the
 * line says what ELISE is doing; the steps open only when the person asks for them.
 */
export function ToolTrace({ tools: all, running }: { tools: ClientToolTrace[]; running: boolean }) {
  // Presentation steps arrange the workspace; the trace lists the work and its sources.
  const tools = visibleSteps(all.filter((s) => !isPresentationTool(s.name)));
  const { t } = useI18n();
  const desktop = useIsDesktop();
  const [open, setOpen] = useState(false);

  if (tools.length === 0) return null;
  const waiting = tools.filter((s) => s.outcome?.status === "approval_required").length;
  const done = tools.length - waiting;
  const current = running ? tools.findLast((s) => !s.outcome) : undefined;
  const rows = groupSteps(t, tools);
  const total = tools.reduce((sum, s) => sum + (s.durationMs ?? 0), 0);

  return (
    <section
      aria-label={t.chat.traceLabel}
      className="overflow-hidden rounded-[14px] border border-border bg-surface"
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="flex h-11 w-full items-center gap-2.5 px-4 text-left text-[13px] text-muted"
      >
        {open ? <ChevronDownIcon /> : <ChevronRightIcon />}
        {current ? (
          <span role="status" className="min-w-0 truncate text-fg">
            {activityLabel(t, current.name, true)}…
          </span>
        ) : desktop || waiting === 0 ? (
          <span className="text-fg">{t.chat.steps(tools.length)}</span>
        ) : (
          <>
            <span className="text-fg">{t.chat.stepsDone(done)}</span>
            <span aria-hidden>·</span>
            <span className="text-approval-text">{t.chat.waitingCount(waiting)}</span>
          </>
        )}
        {total > 0 && <span className="font-mono text-[11.5px]">{formatSeconds(total)}</span>}
        <span className="ml-auto text-[12.5px]">{open ? t.chat.hide : t.chat.show}</span>
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.ol
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.2, ease: EASE }}
            className="flex flex-col pb-2"
          >
            {rows.map((row, i) => (
              <TraceRow key={row.step.callId} {...row} index={i} />
            ))}
          </motion.ol>
        )}
      </AnimatePresence>
    </section>
  );
}

type StepKind = "running" | "waiting" | "done" | "failed";

interface Row {
  step: ClientToolTrace;
  kind: StepKind;
  label: string;
  detail: string;
  /** How many identical steps this row stands for. */
  count: number;
  durationMs: number | undefined;
}

/** Steps that read the same ("Finance" four times) are one row with its count (ADR-148). */
function groupSteps(t: Dictionary, steps: ClientToolTrace[]): Row[] {
  const rows = new Map<string, Row>();
  for (const step of steps) {
    const { kind, label, detail } = describeStep(t, step);
    const key = [kind, label, detail, step.parentId ?? ""].join("|");
    const row = rows.get(key);
    if (!row) rows.set(key, { step, kind, label, detail, count: 1, durationMs: step.durationMs });
    else {
      row.count += 1;
      if (step.durationMs !== undefined) row.durationMs = (row.durationMs ?? 0) + step.durationMs;
    }
  }
  return [...rows.values()];
}

function describeStep(t: Dictionary, step: ClientToolTrace) {
  const o = step.outcome;
  const kind: StepKind = !o
    ? "running"
    : o.status === "approval_required"
      ? "waiting"
      : o.status === "succeeded"
        ? "done"
        : "failed";

  let detail = "";
  if (!o) detail = "…";
  else if (o.status === "approval_required") detail = t.approvals.waitingDetail;
  // A capability that exists but is set up wrong is not "not connected" (ADR-023).
  else if (o.status === "failed")
    detail = o.error.recovery === "configure" ? t.errors.setup : t.errors.codes[o.error.code];
  else if (o.status === "rejected" || o.status === "clarification_required")
    detail = t.errors.codes.PERMISSION_DENIED;
  else if (o.display?.kind === "task") detail = o.display.task.title;
  else if (o.display?.kind === "task_list") detail = t.home.pending(o.display.tasks.length);
  else if (o.display?.kind === "event") detail = o.display.event.title;
  else if (o.display?.kind === "event_list")
    detail = `${t.calendar.agenda} · ${o.display.events.length}`;
  else if (o.display?.kind === "knowledge_evidence")
    detail = o.display.enough
      ? `${t.knowledge.sourcesCard} · ${o.display.evidence.length}`
      : t.knowledge.notEnough;
  else if (o.display?.kind === "email_list") detail = t.email.results(o.display.messages.length);
  else if (o.display?.kind === "email_thread") detail = o.display.thread.subject;
  else if (o.display?.kind === "email_draft") detail = o.display.draft.subject;
  else if (o.display?.kind === "email_followups") detail = String(o.display.items.length);
  else if (o.display?.kind === "availability")
    detail = `${t.calendar.free} · ${o.display.free.length}`;

  const label =
    o?.status === "failed" && o.error.code === "CAPABILITY_UNAVAILABLE"
      ? (o.error.recovery === "configure"
          ? t.chat.activity.misconfigured
          : t.chat.activity.unavailable)(activityLabel(t, step.name, false))
      : activityLabel(t, step.name, !o);
  return { kind, label, detail };
}

function TraceRow({
  step,
  kind,
  label,
  detail,
  count,
  durationMs,
  index,
}: Row & { index: number }) {
  return (
    <motion.li
      initial={{ opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2, ease: EASE, delay: index * 0.08 }}
      className="grid h-9 grid-cols-[22px_minmax(0,auto)_minmax(0,1fr)_48px] items-center gap-x-2.5 px-4 text-[13px] md:grid-cols-[22px_200px_minmax(0,1fr)_64px]"
    >
      <span className="relative flex size-[15px] items-center">
        <AnimatePresence mode="wait" initial={false}>
          <motion.span
            key={kind}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            className={cn(
              "absolute inset-0 flex items-center",
              kind === "done" && "text-muted",
              kind === "waiting" && "text-approval",
              kind === "running" && "text-accent",
              kind === "failed" && "text-danger",
            )}
          >
            {kind === "done" && <CheckIcon />}
            {kind === "waiting" && <PauseIcon />}
            {kind === "failed" && <AlertIcon />}
            {kind === "running" && (
              <motion.span
                className="flex"
                animate={{ rotate: 360 }}
                transition={{ duration: 0.9, repeat: Infinity, ease: "linear" }}
              >
                <RunningIcon />
              </motion.span>
            )}
          </motion.span>
        </AnimatePresence>
      </span>
      <span className={cn("truncate text-[13px] text-fg", step.parentId && "pl-4 text-muted")}>
        {label}
        {count > 1 && <span className="ml-1.5 font-mono text-[11.5px] text-muted">×{count}</span>}
      </span>
      <span className={cn("truncate", kind === "waiting" ? "text-approval-text" : "text-muted")}>
        {detail}
      </span>
      <span className="text-right font-mono text-[11.5px] text-faint">
        {kind === "waiting" ? "—" : formatSeconds(durationMs)}
      </span>
    </motion.li>
  );
}
