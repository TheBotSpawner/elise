"use client";

import { ArrowUpRight, Mic } from "lucide-react";
import { motion } from "motion/react";
import type { ReactNode } from "react";
import Markdown from "react-markdown";

import { stripCitationMarkers } from "@/core/agents/citation-markers";
import type { ToolDisplay } from "@/core/agents/tools";
import { stripSpokenTags } from "@/core/voice/speech-text";
import { isPlumbing } from "@/core/workspace/presentation";
import { DocumentLink } from "@/features/knowledge/document-viewer";
import { activityLabel } from "@/features/workspace/activity-labels";
import { useI18n } from "@/lib/i18n/client";
import { cn } from "@/lib/utils";

import { ApprovalCard, type ApprovalPhase } from "./approval-card";
import { SentAttachments } from "./attachments-ui";
import { DisplayCard } from "./result-cards";
import { ToolTrace } from "./trace";
import type { ChatMessage } from "./types";

const EASE = [0.22, 1, 0.36, 1] as const;

export interface ThreadHandlers {
  onApprovalResolved: (
    approvalId: string,
    decision: "approved" | "rejected",
    display?: ToolDisplay,
  ) => void;
  onApprovalPhase: (phase: ApprovalPhase) => void;
  /** An answer tapped under ELISE's question (ADR-148): sent as the user's own message. */
  onReply?: (text: string) => void;
  /** A result shown in the Live Workspace: bring it (back) into view. */
  onShowSurface?: (surfaceIds: string[], messageId: string | null, callId: string) => void;
}

/** Conversation thread (reference Chat): 720 px column, 15 / 1.6 body, mono labels. */
export function MessageThread({
  messages,
  timezone,
  handlers,
  column = false,
  after,
}: {
  messages: ChatMessage[];
  timezone: string;
  handlers: ThreadHandlers;
  /** Beside the Live Workspace: fills its column instead of the centered 720 px. */
  column?: boolean;
  /** Rendered after the last message (the workspace stack on small screens). */
  after?: ReactNode;
}) {
  const { t, locale } = useI18n();
  const time = new Intl.DateTimeFormat(locale, {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone: timezone,
  });
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: timezone });
  const longDay = new Intl.DateTimeFormat(locale, {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: timezone,
  });
  const today = day.format(new Date());

  return (
    <ol
      className={cn(
        "flex w-full flex-col gap-5 px-4 pt-5 md:gap-7 md:pt-6",
        column ? "pb-6 lg:px-0" : "mx-auto max-w-[720px] pb-32 md:px-0 md:pb-40",
      )}
    >
      {messages.map((m, i) => {
        const at = new Date(m.createdAt);
        const d = day.format(at);
        const showDivider = i === 0 || day.format(new Date(messages[i - 1]!.createdAt)) !== d;
        return (
          <li key={m.id} className="flex flex-col gap-5 md:gap-7">
            {showDivider && (
              <p className="text-center type-label text-faint">
                {d === today ? t.chat.today : longDay.format(at)} · {time.format(at)}
              </p>
            )}
            {m.role === "user" ? (
              <UserMessage
                content={m.content}
                attachments={m.attachments}
                animate={Boolean(m.fresh)}
                spoken={m.modality === "voice"}
              />
            ) : (
              <AssistantMessage
                message={m}
                last={i === messages.length - 1}
                time={time.format(at)}
                timezone={timezone}
                handlers={handlers}
              />
            )}
          </li>
        );
      })}
      {after && <li id="live-workspace">{after}</li>}
    </ol>
  );
}

function UserMessage({
  content,
  attachments,
  animate,
  spoken,
}: {
  content: string;
  attachments?: ChatMessage["attachments"];
  animate: boolean;
  spoken: boolean;
}) {
  const { t } = useI18n();
  return (
    <motion.div
      initial={animate ? { opacity: 0, y: 8 } : false}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2, ease: EASE }}
      className="flex flex-col items-end gap-1"
    >
      {spoken && (
        <span className="flex items-center gap-1 type-label text-faint">
          <Mic className="size-3" aria-hidden />
          {t.voice.spoken}
        </span>
      )}
      <p className="max-w-[75%] rounded-[18px_18px_6px_18px] bg-surface-2 px-4 py-[11px] text-[15px] leading-[1.5] whitespace-pre-wrap md:max-w-[520px] md:px-[18px] md:py-3 md:leading-[1.55]">
        {content}
      </p>
      {attachments?.length ? <SentAttachments files={attachments} /> : null}
    </motion.div>
  );
}

function AssistantMessage({
  message,
  last,
  time,
  timezone,
  handlers,
}: {
  message: ChatMessage;
  /** Nothing was said after it: its question can still be answered. */
  last: boolean;
  time: string;
  timezone: string;
  handlers: ThreadHandlers;
}) {
  const { t } = useI18n();
  const running = Boolean(message.streaming);
  const thinking = running && !message.content && message.tools.length === 0;

  return (
    <article aria-label={t.chat.responseLabel} className="flex gap-4">
      <div
        aria-hidden
        className="mt-px hidden size-6 shrink-0 place-items-center rounded-full border border-accent-line md:grid"
      >
        <span className="size-1.5 rounded-full bg-accent" />
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-3 md:gap-3.5">
        <p className="flex items-baseline gap-2.5 type-label text-faint">
          <span className="text-muted">ELISE</span>
          <span>{time}</span>
        </p>

        {thinking && (
          <p className="animate-pulse type-status text-[11px] text-faint">
            {t.home.status.thinking}
          </p>
        )}

        {message.content && (
          <div className="prose-elise">
            <Markdown
              components={{
                a: ({ href, children }) => (
                  <a
                    href={href}
                    target="_blank"
                    rel="noopener noreferrer nofollow"
                    className="text-accent-text underline"
                  >
                    {children}
                  </a>
                ),
              }}
            >
              {/* Replies saved before a tag was recognized still show without it. */}
              {stripCitationMarkers(stripSpokenTags(message.content))}
            </Markdown>
          </div>
        )}

        {last && !running && handlers.onReply && (
          <Choices tools={message.tools} onReply={handlers.onReply} />
        )}

        <ToolTrace tools={message.tools} running={running} />

        <SurfaceChips message={message} handlers={handlers} />

        {message.tools.map((tool) => {
          const o = tool.outcome;
          // Lead with what was found (ADR-099): an email search that found nothing shows no card
          // (the reply says it, with what ELISE can do), and when the turn found the mail,
          // document matches don't crowd it.
          if (emptyEmailSearch(o)) return null;
          // Resolution lookups (which databases exist, a schema) aren't an answer (ADR-114).
          if (isPlumbing(tool.name)) return null;
          if (
            o?.status === "succeeded" &&
            o.display?.kind === "knowledge_evidence" &&
            message.tools.some((x) => foundEmail(x.outcome))
          )
            return null;
          // Shown in the Live Workspace (a chip above), or a step inside an orchestration.
          // An approval always keeps its buttons here too (ADR-148).
          const onCanvas = Boolean(tool.surfaceIds?.length && handlers.onShowSurface);
          if (!o || tool.parentId || (onCanvas && o.status !== "approval_required")) return null;
          if (o.status === "approval_required") {
            return (
              <div key={tool.callId} className="flex flex-col gap-3 md:gap-3.5">
                <ApprovalCard
                  approvalId={o.approvalId}
                  summary={o.summary}
                  reason={o.reason}
                  tool={tool.name}
                  preview={o.preview}
                  timezone={timezone}
                  // On the Canvas, the focus goes to that copy.
                  autoFocus={running && !onCanvas}
                  initialResolution={tool.resolution?.decision ?? null}
                  onResolved={handlers.onApprovalResolved}
                  onPhase={handlers.onApprovalPhase}
                />
                {!onCanvas && tool.resolution?.display && (
                  <DisplayCard display={tool.resolution.display} timezone={timezone} animate />
                )}
              </div>
            );
          }
          if (o.status === "succeeded" && o.display && o.display.kind !== "choices") {
            return (
              <DisplayCard
                key={tool.callId}
                display={o.display}
                timezone={timezone}
                animate={Boolean(message.fresh)}
              />
            );
          }
          return null;
        })}

        {message.error && (
          <p role="alert" className="text-[14px] text-danger-text">
            {message.error.code === "AI_NOT_CONFIGURED"
              ? t.chat.aiNotConfigured
              : t.errors.codes[message.error.code]}
            {message.error.referenceId && (
              <span className="ml-2 font-mono text-[11.5px] text-faint">{`${t.chat.reference}: ${message.error.referenceId}`}</span>
            )}
          </p>
        )}
      </div>
    </article>
  );
}

/** Retrieval: where an answer came from (ADR-071), grouped as one "Sources · N" chip. */
const EVIDENCE_TOOL =
  /^(knowledge\.search|history\.search|web\.(search|searchNews|research|open))$/;

type ShownTool = ChatMessage["tools"][number];

/** The documents behind the evidence, by name — never a generic "Knowledge" twice. */
export function evidenceSources(tools: ShownTool[]) {
  const docs = new Map<string, { title: string; space: string }>();
  const other: ShownTool[] = [];
  for (const tool of tools) {
    const d = tool.outcome?.status === "succeeded" ? tool.outcome.display : undefined;
    if (d?.kind === "knowledge_evidence")
      for (const e of d.evidence)
        if (!docs.has(e.itemId)) docs.set(e.itemId, { title: e.title, space: e.spaceName });
    if (d?.kind !== "knowledge_evidence") other.push(tool);
  }
  return { docs: [...docs], other };
}

/** The likely answers to ELISE's question (ADR-148). Writing something else always works. */
function Choices({ tools, onReply }: { tools: ShownTool[]; onReply: (text: string) => void }) {
  const o = tools.findLast(
    (x) => x.outcome?.status === "succeeded" && x.outcome.display?.kind === "choices",
  )?.outcome;
  const asked = o?.status === "succeeded" && o.display?.kind === "choices" ? o.display : null;
  if (!asked) return null;
  return (
    <div role="group" aria-label={asked.question} className="flex flex-col gap-1.5">
      {asked.options.map((option) => (
        <button
          key={option.label}
          type="button"
          onClick={() => onReply(option.label)}
          className="flex min-h-11 flex-col justify-center rounded-[14px] border border-border-strong px-4 py-2 text-left text-[14px] text-fg transition-colors hover:border-accent-line hover:bg-accent-soft"
        >
          {option.label}
          {option.detail && <span className="text-[12.5px] text-muted">{option.detail}</span>}
        </button>
      ))}
    </div>
  );
}

/** Results presented as Surfaces: one quiet chip per source, which brings its latest into view. */
function SurfaceChips({ message, handlers }: { message: ChatMessage; handlers: ThreadHandlers }) {
  const { t } = useI18n();
  // One chip per Surface: several writes into the same one (a saved plan's events) are one result.
  const seen = new Set<string>();
  const shown = message.tools.filter((tool) => {
    const id = tool.surfaceIds?.[0];
    if (!id || !tool.outcome || seen.has(id)) return false;
    // A pending approval is its own card below.
    if (tool.outcome.status === "approval_required" && !tool.resolution) return false;
    seen.add(id);
    return true;
  });
  if (!shown.length || !handlers.onShowSurface) return null;
  const storedId = message.serverId ?? (message.fresh ? null : message.id);
  const show = (tool: ShownTool) =>
    handlers.onShowSurface?.(tool.surfaceIds ?? [], storedId, tool.callId);
  const evidence = shown.filter((tool) => EVIDENCE_TOOL.test(tool.name));
  const { docs, other } = evidenceSources(evidence);
  // Three reads of Finance are one way back to Finance (ADR-148).
  const latest = new Map(
    shown
      .filter((tool) => !evidence.includes(tool))
      .map((tool) => [activityLabel(t, tool.name, false), tool]),
  );
  const chip =
    "inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-[12.5px] transition-colors";
  return (
    <ul className="flex flex-wrap items-start gap-2">
      {evidence.length > 0 && (
        <li>
          <details className="group">
            <summary
              className={cn(
                chip,
                "cursor-pointer list-none border-border text-muted hover:border-accent-line hover:text-fg [&::-webkit-details-marker]:hidden",
              )}
            >
              {t.workspace.answer.sources(docs.length + other.length)}
            </summary>
            <ul className="mt-1.5 flex flex-col gap-1 pl-3 text-[12.5px]">
              {docs.map(([id, d]) => (
                <li key={id}>
                  <DocumentLink itemId={id} title={d.title} className="hover:text-accent-text">
                    {d.title}
                  </DocumentLink>
                  <span className="text-faint"> · {d.space}</span>
                </li>
              ))}
              {other.map((tool) => (
                <li key={tool.callId}>
                  <button
                    type="button"
                    onClick={() => show(tool)}
                    className="hover:text-accent-text"
                  >
                    {activityLabel(t, tool.name, false)}
                  </button>
                </li>
              ))}
              <li>
                <button
                  type="button"
                  onClick={() => show(evidence.at(-1)!)}
                  className="inline-flex items-center gap-1 text-faint hover:text-accent-text"
                >
                  {t.workspace.focus}
                  <ArrowUpRight className="size-3.5" aria-hidden />
                </button>
              </li>
            </ul>
          </details>
        </li>
      )}
      {[...latest].map(([label, tool]) => (
        <li key={label}>
          <button
            type="button"
            onClick={() => show(tool)}
            title={t.workspace.focus}
            className={cn(chip, "border-border text-muted hover:border-accent-line hover:text-fg")}
          >
            {label}
            <ArrowUpRight className="size-3.5" aria-hidden />
          </button>
        </li>
      ))}
    </ul>
  );
}

type Outcome = ChatMessage["tools"][number]["outcome"];
const emptyEmailSearch = (o: Outcome) =>
  o?.status === "succeeded" && o.display?.kind === "email_list" && !o.display.messages.length;
const foundEmail = (o: Outcome) =>
  o?.status === "succeeded" &&
  (o.display?.kind === "email_thread" ||
    (o.display?.kind === "email_list" && o.display.messages.length > 0));
