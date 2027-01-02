import "server-only";

import { isEnabled } from "@/config/flags";
import { serverEnv } from "@/config/server-env";
import { buildContextPackage } from "@/core/agents/context";
import { executeToolCall, type ToolCallOutcome } from "@/core/agents/executor";
import { escalateAfter, MODEL_POLICY, routeTurn } from "@/core/agents/model-policy";
import { quickRead } from "@/core/agents/quick-reads";
import {
  canonicalHint,
  detectRepair,
  repairHint,
  repairTool,
  resolveRepairTarget,
} from "@/core/agents/repair";
import {
  DEFAULT_LIMITS,
  methodNote,
  recentMethodId,
  runElise,
  toolNotes,
} from "@/core/agents/runtime";
import {
  ECONOMY_SIGNAL,
  SHOPPING_SIGNAL,
  explicitEmail,
  HOLIDAY_WORDS,
  HOME_SIGNAL,
  selectTools,
  toolsInNotes,
  wantsPracticalCard,
  wantsToRemember,
  wantsWebSearch,
} from "@/core/agents/tool-selection";
import type { ToolContext } from "@/core/agents/tools";
import { isImage, resolveImageContext } from "@/core/attachments/vision";
import type { ClientPlayback } from "@/core/capabilities/music";
import { getOperation } from "@/core/capabilities/registry";
import {
  activeContextOf,
  contextLabel,
  describeActiveContext,
  resolveContext,
  type ContextProfile,
  type Entity,
} from "@/core/contexts/model";
import { AppError, toPublicError } from "@/core/errors";
import { knowledgeMap, resolveMentioned } from "@/core/history/links";
import type { ThreadRef, TurnModality, VoiceTurnMeta } from "@/core/interaction";
import { generalContextApplies } from "@/core/knowledge/model";
import { findCanonicalReferences, isLiteralRequest } from "@/core/lexicon";
import { coarse, type LatLng } from "@/core/location/model";
import { TurnPerf } from "@/core/perf";
import { planFromReply, planHint } from "@/core/planning/day-plan";
import { recallIntent, type RecallResult } from "@/core/recall/model";
import { matchShortcut } from "@/core/shortcuts/match";
import { stepsToCalls } from "@/core/shortcuts/model";
import { planTurnMethods, scopeOf } from "@/core/skills/model";
import { todayIn } from "@/core/time";
import { loadMethod, scopeLabel } from "@/core/tools/methods";
import { teamDisplayForStorage } from "@/core/tools/team-messaging";
import { bindVoiceApproval } from "@/core/voice/approval";
import { SpokenSplitter, stripSpokenTags } from "@/core/voice/speech-text";
import { approvalDecidedOps, citedKnowledge, intentForTool } from "@/core/workspace/from-results";
import { changeOf } from "@/core/workspace/lifecycle";
import { beforePresenting, overBudget, type TurnPresentation } from "@/core/workspace/presentation";
import { describeWorkspace, type SurfacePayloads } from "@/core/workspace/registry";
import { availableVoiceKeys, getAIProvider } from "@/infrastructure/ai";
import { trackEvent } from "@/infrastructure/observability/analytics";
import { logger } from "@/infrastructure/observability/logger";
import { withUsageScope } from "@/infrastructure/observability/usage";
import type { Json } from "@/infrastructure/supabase/database.types";

import { pendingForInteraction, resolveApproval } from "./approvals-service";
import { loadThreadImages, loadTurnAttachments, markSent } from "./attachments-service";
import type { AuthContext } from "./auth-context";
import { clearSpend } from "./budget-service";
import type {
  AssistantMessageMetadata,
  ChatStreamEvent,
  ClientToolOutcome,
  ClientToolTrace,
} from "./chat-protocol";
import { associateInteraction, listContextProfiles, listEntities } from "./contexts-service";
import {
  accountSummaries,
  availableCapabilities,
  createExecutorPorts,
  toolContext,
  toolRegistry,
} from "./elise";
import { autoLinkThread, historyLinks } from "./history-links-service";
import { openThread } from "./interaction-thread";
import { syncDueSources } from "./knowledge-background";
import { locationConfigured } from "./location-service";
import { marketsConfigured } from "./markets-service";
import { memoryForContext } from "./memory-service";
import { methodStore, methodsForTurn, recordMethodUse } from "./methods-service";
import { queueRecallIndex, searchRecall } from "./recall-service";
import { presentBriefing } from "./scheduled-conversation";
import { enabledShortcuts, shortcutStore } from "./shortcuts-service";
import { structuredSourcesForChat } from "./structured-service";
import { studyStore } from "./study-service";
import { webSearchConfigured } from "./web-service";
import {
  isReadTool,
  openWorkspaceSession,
  readRunner,
  toClientOutcome,
  type WorkspaceSession,
} from "./workspace-service";

export interface ChatTurnInput {
  conversationId?: string;
  /** A voice session in progress (ADR-014). */
  sessionId?: string;
  message: string;
  /** Draft attachment ids sent with this message (ADR-031). */
  attachments?: string[];
  requestId: string;
  spaceId?: string;
  /** Spoken turns run the same ELISE; only how the reply is shaped differs. */
  modality?: TurnModality;
  voice?: VoiceTurnMeta;
  /** The position the user shared for this session (ADR-023): never stored or logged. */
  here?: LatLng;
  /** The page's embedded music player state (ADR-042): never stored or logged. */
  music?: ClientPlayback;
  /**
   * A GPT-Live delegation (ADR-026): the voice model already acknowledged; the reply is a
   * compact verified result, and false starts in the transcript are expected.
   */
  live?: { delegationId: string };
  /** When the request arrived and how long auth took (performance telemetry). */
  receivedAt?: number;
  authMs?: number;
}

/**
 * The routes that run a turn are cut at 60 s (their `maxDuration`), and a cut turn says nothing
 * and saves nothing. Past this point the turn stops calling tools and answers (ADR-150).
 */
const CHAT_LIMITS = { ...DEFAULT_LIMITS, answerAfterMs: 40_000 };

/** Where a turn's events go: an HTTP stream, a GPT-Live delegation, a test… */
export type TurnEventSink = (event: ChatStreamEvent) => void;

/**
 * A turn ready to run (ADR-026): setup done (auth checks, rate limit, thread, history, run row,
 * context), nothing streamed yet. Errors before this point are request errors.
 */
export interface PreparedTurn {
  thread: ThreadRef;
  runId: string;
  /** Runs the turn, emitting its events in order; resolves when the turn is fully persisted. */
  run(emit: TurnEventSink, opts?: { signal?: AbortSignal }): Promise<void>;
}

/**
 * HTTP adapter: one chat turn as newline-delimited JSON (POST /api/chat). Typed and spoken
 * turns of the legacy voice pipeline both come through here.
 */
export async function startChatTurn(
  auth: AuthContext,
  input: ChatTurnInput,
  signal?: AbortSignal,
): Promise<ReadableStream<Uint8Array>> {
  const turn = await prepareTurn(auth, input);
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    async start(controller) {
      await turn.run((event) => controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`)), {
        signal,
      });
      controller.close();
    },
  });
}

/**
 * ELISE's turn engine (ADR-026): one turn through the single ELISE Core runtime, independent
 * of transport. Persists the conversation or voice session, messages and AI run; the model
 * never touches the database. Every adapter (HTTP chat, GPT-Live delegation) runs this.
 */
export async function prepareTurn(auth: AuthContext, input: ChatTurnInput): Promise<PreparedTurn> {
  const perf = new TurnPerf(input.receivedAt ?? Date.now(), input.modality ?? "text");
  if (input.authMs != null) {
    perf.span("auth", input.authMs);
    perf.mark("auth", input.authMs);
  }
  const ai = getAIProvider();
  const ports = createExecutorPorts(auth);
  const env = serverEnv();
  const adaptive = env.ELISE_AI_ROUTING === "adaptive";
  const modality: TurnModality = input.modality ?? "text";
  const web = webSearchConfigured() && isEnabled("research", auth);
  const location = locationConfigured();
  const markets = marketsConfigured();
  const here = input.here ? coarse(input.here) : null;

  // Setup in dependency phases (ADR-025): independent reads share one round trip. Nothing is
  // written before the rate limit passes; history is read before this turn's message is saved.
  const [spend, , { bindings }, contexts, shortcuts, nodes, methods, listNames] = await perf.time(
    "setup.reads",
    Promise.all([
      // ADR-138: before anything is spent. The key is the server's own: x-request-id comes from
      // the client, and repeating one must never replay an old approval.
      perf.time(
        "budget",
        clearSpend({
          workspaceId: auth.workspaceId,
          userId: auth.userId,
          feature: modality === "voice" ? "voice_turn" : "chat",
        }),
      ),
      perf.time("rate_limit", enforceRateLimit(auth)),
      perf.time("bindings", ports.bindings()),
      perf.time("preload.contexts", loadContexts(auth)),
      perf.time("preload.shortcuts", enabledShortcuts(auth)),
      perf.time(
        "knowledge_nodes",
        historyLinks(auth)
          .nodes()
          .catch(() => []),
      ),
      // Methods (ADR-040): the lightweight index only; one Method may load below.
      perf.time("preload.methods", methodsForTurn(auth)),
      // List names only (for tool selection): naming a list brings the Lists tools.
      perf.time(
        "preload.lists",
        Promise.resolve(
          auth.db
            .from("lists")
            .select("name")
            .eq("workspace_id", auth.workspaceId)
            .is("archived_at", null)
            .limit(100),
        ).then(
          (r) => (r.data ?? []).map((l) => l.name),
          () => [] as string[],
        ),
      ),
    ]),
  );
  // Hiding a module from Mi ELISE never removes its tools or context (ADR-070).
  const capabilities = availableCapabilities(bindings);
  // Attachments are verified before anything is written: a turn never goes out without a file
  // the user saw in the draft (ADR-031).
  const attached = input.attachments?.length
    ? await perf.time("attachments", loadTurnAttachments(auth, input.attachments, input.message))
    : null;
  // Safe telemetry only: counts, types, sizes — never the image, its URL or what it shows.
  if (attached?.sent.length)
    logger.info("chat.attachment.received", {
      count: attached.sent.length,
      images: attached.images.length,
      mime_types: [...new Set(attached.sent.map((a) => a.mimeType))],
      bytes: attached.sent.reduce((n, a) => n + a.size, 0),
      dimensions: attached.sent
        .filter(isImage)
        .map((a) => (a.width ? `${a.width}x${a.height}` : null)),
      modality: input.modality ?? "text",
    });
  const thread = await perf.time(
    "thread",
    openThread(auth, {
      conversationId: input.conversationId,
      sessionId: input.sessionId,
      modality,
      firstMessage: input.message,
      spaceId: input.spaceId,
    }),
  );
  const [
    history,
    activeSpace,
    structuredSources,
    recallEvidence,
    studySession,
    pendingApprovals,
    workspace,
  ] = await perf.time(
    "preload",
    Promise.all([
      perf.time("history", thread.history()),
      thread.activeSpace(),
      capabilities.has("structured")
        ? perf.time("preload.structured", structuredSourcesForChat(auth))
        : [],
      // Legacy only: an adaptive turn searches Recall with its tool when it needs it, so a
      // blocking prefetch would only delay the first byte (ADR-025).
      !adaptive && recallIntent(input.message)
        ? perf.time("preload.recall", prefetchRecall(auth, input.message, thread.ref))
        : null,
      thread.isNew
        ? null
        : perf.time(
            "preload.study",
            studyStore(auth)
              .activeSession(thread.ref)
              .catch(() => null),
          ),
      // Read now, before this turn's run exists: only earlier runs can have asked.
      modality === "voice" && !thread.isNew
        ? perf.time(
            "preload.approvals",
            pendingForInteraction(auth, thread.ref).catch(() => []),
          )
        : [],
      // The interaction's Live Workspace: untouched Surfaces decay at the start of each turn.
      perf.time("workspace", openWorkspaceSession(auth, thread.ref, thread.isNew)),
    ]),
  );

  // Earlier replies saved with leaked tag markup (<speak>…</speak>) are given back clean: the
  // model imitates what it sees, and one leaked tag otherwise repeats on every next turn.
  for (const [i, m] of history.entries())
    if (m.role === "assistant" && /[<[]/.test(m.content))
      history[i] = { ...m, content: stripSpokenTags(m.content) };

  // Earlier images this turn refers to ("los de la imagen", "agregalos"), shown again on their
  // own turn — bounded, never every image of the conversation (ADR-060).
  const imageRefs = resolveImageContext(history, input.message, Boolean(attached?.images.length));
  let imageContext: { resent?: string[]; ambiguous?: string[]; unavailable?: string[] } | null =
    null;
  if (imageRefs.kind === "ambiguous") imageContext = { ambiguous: imageRefs.candidates };
  if (imageRefs.kind === "resend") {
    const ids = [...imageRefs.byMessage.values()].flat();
    const loaded = await perf.time(
      "history_images",
      loadThreadImages(
        auth,
        thread.ref,
        ids,
        input.message,
        imageRefs.reason === "plan" ? "high" : undefined,
      ),
    );
    const nameOf = (id: string) =>
      history.flatMap((m) => m.attachments ?? []).find((a) => a.id === id)?.name ?? id;
    for (const [index, refs] of imageRefs.byMessage) {
      const images = refs.flatMap((id) => {
        const image = loaded.images.get(id);
        return image ? [image] : [];
      });
      if (images.length) history[index] = { ...history[index]!, images };
    }
    imageContext = {
      resent: ids.filter((id) => loaded.images.has(id)).map(nameOf),
      ...(loaded.unavailable.length ? { unavailable: loaded.unavailable.map(nameOf) } : {}),
    };
  }
  const visionImages = [
    ...(attached?.images ?? []).map((i) => i.detail),
    ...history.flatMap((m) => m.images ?? []).map((i) => i.detail),
  ];
  if (visionImages.length || imageContext)
    logger.info("chat.vision.requested", {
      images: visionImages.length,
      current: attached?.images.length ?? 0,
      earlier: visionImages.length - (attached?.images.length ?? 0),
      detail: visionImages,
      reference: imageRefs.kind === "resend" ? imageRefs.reason : imageRefs.kind,
      modality: input.modality ?? "text",
    });

  const [, { data: run, error: runError }] = await Promise.all([
    perf.time(
      "user_turn",
      thread
        .addUserTurn(input.message, modality, input.voice, attached?.sent)
        .then(() => (attached ? markSent(auth, input.attachments!, thread.ref) : undefined)),
    ),
    perf.time("run_insert", () =>
      auth.db
        .from("ai_runs")
        .insert({
          workspace_id: auth.workspaceId,
          user_id: auth.userId,
          conversation_id: thread.ref.kind === "conversation" ? thread.ref.id : null,
          interaction_session_id: thread.ref.kind === "session" ? thread.ref.id : null,
          ai_provider: ai.id,
          // The model actually used replaces this when the run finishes.
          model_key: "pending",
          request_id: input.requestId,
        })
        .select("id, started_at")
        .single()
        .then((r) => r),
    ),
  ]);
  if (runError || !run)
    throw new AppError("INTERNAL_ERROR", "Could not start the run", { cause: runError });
  const runId = run.id;

  workspace.apply([{ op: "turn", at: new Date().toISOString() }]);
  // "Ask ELISE" from a Section starts the conversation in that Section's context (ADR-018).
  const sectionContext =
    thread.isNew && activeSpace
      ? contexts.profiles.find((p) => p.section?.spaceId === activeSpace.id)
      : undefined;
  if (sectionContext) {
    workspace.apply([
      { op: "context", context: activeContextOf(sectionContext), at: new Date().toISOString() },
    ]);
    await associateInteraction(auth, sectionContext.id, thread.ref, "activated").catch(
      () => undefined,
    );
  }
  // Which area of the user's world this message is about (ADR-016 §5), after the turn's decay.
  const contextHint = await perf.time("turn_context", () =>
    resolveTurnContext(auth, workspace, thread.ref, input.message, contexts),
  );
  const activeProfile = contexts.profiles.find((p) => p.id === workspace.state().context?.id);

  // A spoken "sí" / "no" may answer exactly one pending approval of this interaction
  // (ADR-017 §16); anything less certain stays conversation.
  const approval =
    modality === "voice"
      ? bindVoiceApproval({
          text: input.message,
          modality,
          pending: pendingApprovals,
          now: new Date(),
        })
      : ({ kind: "none" } as const);
  // A Shortcut phrase runs its steps without planning (ADR-017 §12); everything else is
  // normal reasoning.
  const shortcut =
    approval.kind === "none"
      ? matchShortcut(input.message, shortcuts)
      : ({ kind: "none" } as const);
  const ranShortcut =
    shortcut.kind === "match" && !shortcut.shortcut.requiresConfirmation ? shortcut.shortcut : null;
  const preset = ranShortcut
    ? stepsToCalls(ranShortcut.steps, {
        contextId: ranShortcut.contextId,
        today: todayIn(auth.profile.timezone),
      })
    : null;
  // Conversational repair (ADR-065): a correction of what ELISE just wrote fixes that same
  // object; which object is decided here, from the previous turn's references.
  const repairIntent = shortcut.kind === "none" ? detectRepair(input.message) : null;
  // A plain question about the user's own ELISE data is answered without the model (ADR-123).
  const quick =
    shortcut.kind === "none" && approval.kind === "none" && !repairIntent && !attached
      ? quickRead(input.message)
      : null;
  const repairTarget = repairIntent
    ? resolveRepairTarget(history, input.message)
    : ({ kind: "none" } as const);
  if (repairIntent)
    logger.info(repairTarget.kind === "ambiguous" ? "repair.ambiguous" : "repair.detected", {
      run_id: runId,
      intent: repairIntent.kind,
      target: repairTarget.kind,
      target_type: repairTarget.kind === "one" ? repairTarget.ref.type : null,
      candidates: repairTarget.kind === "ambiguous" ? repairTarget.refs.length : undefined,
    });
  if (repairTarget.kind === "one")
    logger.info("repair.target_resolved", {
      run_id: runId,
      target_type: repairTarget.ref.type,
      source_action: repairTarget.ref.sourceAction,
      tool: repairTool(repairTarget.ref.type),
    });
  // Known names heard wrong ("Mielist" → "Mi ELISE"): the user's own names, and ELISE's. A name
  // resolved earlier in the conversation stays resolved; this message can add more.
  const vocabulary = [
    ...nodes.map((n) => n.name),
    ...listNames,
    ...contexts.profiles.map((p) => p.name),
  ];
  const canonical = findCanonicalReferences(input.message, vocabulary);
  // "Escribí exactamente…": the user's words stay, also for names resolved earlier (ADR-139).
  const aliases = isLiteralRequest(input.message)
    ? []
    : [
        ...new Map(
          [
            ...history
              .filter((m) => m.role === "user")
              .slice(-10)
              .flatMap((m) => findCanonicalReferences(m.content, vocabulary)),
            ...canonical,
          ]
            .flatMap((m) => (m.kind === "resolved" ? [m.ref] : []))
            .map((r) => [r.raw.toLowerCase(), { from: r.raw, to: r.resolved }]),
        ).values(),
      ];
  for (const m of canonical)
    logger.info(
      m.kind === "ambiguous" ? "canonical_reference.unresolved" : "canonical_reference.resolved",
      {
        run_id: runId,
        kind: m.kind,
        source: m.kind === "ambiguous" ? null : m.ref.source,
        confidence: m.kind === "ambiguous" ? null : Math.floor(m.ref.confidence * 10) / 10,
        candidates: m.kind === "ambiguous" ? m.candidates.length : 1,
      },
    );
  const turnHints = [
    contextHint,
    // "Subilo", "bien, adelante" with a day's plan on screen: saving it is the next step (ADR-150).
    planHint({
      message: input.message,
      plans: workspace
        .state()
        .surfaces.filter((s) => s.type === "day_plan")
        .map((s) => s.payload as SurfacePayloads["day_plan"]),
      lastNotes: history.findLast((m) => m.role === "assistant")?.toolNotes ?? [],
    }),
    // "Mostrame los hábitos de hoy" right after talking about tasks: habits are their own
    // module (a day plan, a task list or a method on screen must not pull it into tasks).
    /(?<!\p{L})h[aá]bitos?(?!\p{L})|(?<!\p{L})habits?(?!\p{L})/iu.test(input.message)
      ? "The user asks about their Habits (ELISE's habits module): use habits.list / habits.getProgress / habits.getStats — never tasks tools for this. Report only what those tools return; never say a query failed unless a tool result says so."
      : null,
    // "Investigá…", "buscá en internet…": the user wants the answer from the web, not memory.
    wantsWebSearch(input.message)
      ? 'The user explicitly asked to search the web for this ("investigá" / "buscá en internet"): answer ONLY from web tools called in this turn (web.search; web.research for a broad topic), citing the sources — never from your general knowledge, even if you think you know.'
      : null,
    // "Recordá que Ana es mi socia": a fact to keep, never turned into a task (ADR-107).
    wantsToRemember(input.message)
      ? 'The user asked you to REMEMBER something ("recordá que…", "acordate que…"): save it with memory.remember (stated: true) and confirm in one short line. It is not a reminder: never create a task, list item, event or alarm for it. ("Recordame…" / "acordame…" / "avisame…" — remind ME — would be a reminder; this is not.)'
      : null,
    // "¿Cómo hago un pollo al verdeo?": the steps go on screen, to follow while doing them.
    wantsPracticalCard(input.message)
      ? 'This is a recipe or instructions to follow. Answer it from your own knowledge — a well-known dish or a common task needs no web search (search only if the user asked to, or names a specific source, brand, model or product manual), and never reply that you found nothing: give the recipe or the steps. In this same response call ui.present {type:"summary"} with "recipe" (ingredients with amounts, steps, times, servings, a tip) or "guide" (materials, steps as title + detail, duration, difficulty, a tip), and keep your spoken answer to the gist and the first step. If ui.present answers with an error, fix what it says and call it again once. This needs no Method lookup. Never say the recipe or the steps are on screen unless ui.present succeeded in this turn.'
      : null,
    repairIntent ? repairHint(repairIntent, repairTarget, auth.profile.locale) : null,
    canonicalHint(canonical),
    approval.kind === "ask"
      ? `The user answered "${input.message.slice(0, 40)}" but ${approval.count} approvals are pending in this interaction. Approve nothing: ask which one (by what it does).`
      : null,
    shortcut.kind === "match" && shortcut.shortcut.requiresConfirmation
      ? `The message matches the user's Shortcut "${shortcut.shortcut.name}", which asks for confirmation first: ask whether to run it; if they confirm, call shortcuts.run.`
      : null,
    shortcut.kind === "ambiguous"
      ? `The message matches several Shortcuts (${shortcut.shortcuts.map((x) => x.name).join(", ")}): ask which one.`
      : null,
    ranShortcut
      ? `This turn is the user's Shortcut "${ranShortcut.name}": its steps already ran (results above, as tool results). Answer from them — briefly, the details are on screen — and don't call those tools again unless the user asks for more.`
      : null,
  ]
    .filter(Boolean)
    .join("\n");

  // Object first (what is the user talking about?), tool second: a Section the message clearly
  // names is resolved here, from the user's own names for it, before the model picks a tool.
  const mentioned = activeSpace ? null : resolveMentioned(input.message, nodes);
  const resolvedPath = mentioned
    ? mentioned.parentName
      ? `${mentioned.parentName} › ${mentioned.name}`
      : mentioned.name
    : null;
  logger.info("chat.routing", {
    request_id: input.requestId,
    modality,
    active_space: activeSpace?.id ?? null,
    resolved_space: mentioned?.id ?? null,
    knowledge_nodes: nodes.length,
    web,
    location: location ? "configured" : "not_configured",
    location_shared: Boolean(here),
  });

  // Methods (ADR-040), progressive disclosure: the scope chain decides which Methods may apply
  // (the active Section, the conversation's Space, a Space the message names, and their
  // parents, plus global ones); at most one clear match is loaded in full, the rest are
  // index lines the model can load.
  const recentNotes = history.slice(-4).flatMap((m) => ("toolNotes" in m && m.toolNotes) || []);
  const methodPlan = planTurnMethods({
    index: methods.index,
    spaces: methods.spaces,
    message: input.message,
    spaceIds: [activeProfile?.section?.spaceId, activeSpace?.id, mentioned?.id],
    recentId: recentMethodId(recentNotes),
    repair: repairTarget.kind !== "none",
  });
  const methodParents = new Map(methods.spaces.map((s) => [s.id, s.parentId]));
  const loadedMethod = methodPlan.load
    ? await perf.time(
        "method",
        loadMethod(methodStore(auth), methodPlan.load.method.id, methods.spaces).catch(() => null),
      )
    : null;
  if (loadedMethod)
    logger.info("method.selected", {
      run_id: runId,
      scope: scopeOf(loadedMethod.method.spaceId, methodParents),
      version: loadedMethod.method.version,
      candidates: methodPlan.index.length + methodPlan.more + 1,
    });

  const context = buildContextPackage({
    personality: auth.profile.personality,
    user: auth.profile,
    now: new Date(),
    availableCapabilities: [...capabilities],
    accounts: accountSummaries(bindings),
    memory: await perf.time("memory", memoryForContext(auth, input.message)),
    history,
    userMessage: input.message,
    attachments: attached,
    imageContext,
    activeSpace: activeSpace?.path ?? null,
    knowledgeMap: knowledgeMap(nodes),
    resolvedSpace: resolvedPath,
    spaceNotes: await perf.time(
      "space_notes",
      spaceNotes(
        auth,
        [
          activeSpace?.id ?? null,
          mentioned?.id ?? null,
          mentioned?.parentId ?? null,
          activeProfile?.section?.spaceId ?? null,
          activeProfile?.section?.parentId ?? null,
        ],
        input.message,
      ).catch(() => []),
    ),
    structuredSources,
    recallEvidence,
    workspace: describeWorkspace(workspace.state(), auth.profile.timezone),
    modality,
    voiceDelivery: input.live ? "live" : "speech",
    web,
    markets,
    home: HOME_SIGNAL.test(input.message),
    economy: ECONOMY_SIGNAL.test(input.message) || HOLIDAY_WORDS.test(input.message),
    shopping: SHOPPING_SIGNAL.test(input.message),
    location: location ? { here: Boolean(here) } : null,
    activeContext: activeProfile ? describeActiveContext(activeProfile) : null,
    contexts: contexts.profiles
      .filter((p) => p.id !== activeProfile?.id)
      .map((p) => ({ name: p.name, kind: p.kind })),
    contextHint: turnHints || null,
    studySession: describeStudy(studySession, contexts.profiles),
    voice: { current: auth.profile.voice.voice, available: availableVoiceKeys() },
    methods:
      loadedMethod || methodPlan.index.length || methodPlan.hint
        ? {
            loaded: loadedMethod
              ? {
                  name: loadedMethod.method.name,
                  reason: methodPlan.reason ?? "it fits this request",
                  content: loadedMethod.output,
                }
              : null,
            index: methodPlan.index.map((c) => ({
              id: c.method.id,
              name: c.method.name,
              description: c.method.description,
              scope: scopeLabel(c.method.spaceId, methods.spaces),
            })),
            more: methodPlan.more,
            hint: methodPlan.hint,
          }
        : null,
  });
  // Model profile and tool exposure (ADR-025): legacy sends every tool to the standard
  // profile; adaptive routes by request and exposes the relevant tool groups (rest on demand).
  const routed = adaptive
    ? routeTurn(input.message)
    : modality === "voice"
      ? MODEL_POLICY.voice_turn
      : MODEL_POLICY.chat;
  // Work that follows a Method is real work (a proposal, a review): not the quick profile.
  const route = loadedMethod && routed.tier === "fast" ? { tier: "standard" as const } : routed;
  perf.profile = route.tier;
  const allTools = toolRegistry
    .available(capabilities)
    .filter(
      (t) =>
        (web || t.capability !== "web_search") &&
        (location || t.capability !== "location") &&
        (markets || t.capability !== "markets"),
    );
  const selection =
    env.ELISE_TOOL_SELECTION === "selected"
      ? selectTools(allTools, {
          // A loaded Method's preferred capabilities come with it — only among the tools this
          // user has; a Method never makes a tool available.
          message: loadedMethod
            ? `${input.message}\n${loadedMethod.method.instructions}`
            : input.message,
          surfaceTypes: workspace.state().surfaces.map((s) => s.type),
          recentTools: [
            ...toolsInNotes(recentNotes),
            ...(loadedMethod || methodPlan.hint ? ["methods.get"] : []),
            // A repair needs its update tool, whatever the message's words select.
            ...(repairTarget.kind === "one" ? [repairTool(repairTarget.ref.type) ?? ""] : []),
            // A spreadsheet attached: importing it to Finance must be possible (ADR-075).
            ...(attached?.documents.some((d) => d.spreadsheet) ? ["finance.importFile"] : []),
          ],
          contextKind: activeProfile?.kind ?? null,
          listNames,
        })
      : { tools: allTools, rest: [] };
  perf.mark("context_built");
  // Every model, Web and speech call made by this turn is attributed to it.
  const usageScope = { ...spend.scope, aiRunId: runId };

  return {
    thread: thread.ref,
    runId,
    run: (emit, opts = {}) =>
      withUsageScope(usageScope, async () => {
        const signal = opts.signal;
        const send = (event: ChatStreamEvent) => {
          if (event.type === "text" || event.type === "spoken") perf.mark("first_text");
          if (event.type === "workspace" && event.ops.some((o) => o.op === "present"))
            perf.mark("first_surface");
          if (event.type !== "conversation") perf.mark("first_event");
          emit(event);
        };
        perf.mark("stream_start");
        send({ type: "conversation", thread: thread.ref, runId });
        workspace.attach(
          (ops, version) => send({ type: "workspace", ops, version }),
          (step, parent) => {
            // Orchestration steps show in the activity trace, nested under their tool.
            const nest = parent ? { parentId: parent } : {};
            if (step.status === "running") {
              traces.set(step.id, { callId: step.id, name: step.tool, ...nest });
              stepStarted.set(step.id, Date.now());
              send({ type: "tool_started", callId: step.id, name: step.tool, ...nest });
              return;
            }
            const outcome: ClientToolOutcome =
              step.status === "done"
                ? { status: "succeeded" }
                : {
                    status: "failed",
                    error: toPublicError(
                      new AppError(
                        step.status === "unavailable"
                          ? "CAPABILITY_UNAVAILABLE"
                          : "PROVIDER_UNAVAILABLE",
                        "Source unavailable",
                      ),
                    ),
                  };
            const durationMs = Date.now() - (stepStarted.get(step.id) ?? Date.now());
            traces.set(step.id, {
              callId: step.id,
              name: step.tool,
              outcome,
              durationMs,
              ...nest,
            });
            send({
              type: "tool_finished",
              callId: step.id,
              name: step.tool,
              outcome,
              durationMs,
            });
          },
        );

        const contextAtStart = workspace.state().context?.id ?? null;
        const traces = new Map<string, ClientToolTrace>();
        /** Methods this turn followed: preloaded, or loaded by the model (methods.get). */
        const usedMethods = new Map<
          string,
          { method: { id: string; version: number; spaceId: string | null }; reason: string }
        >();
        const methodNotes: string[] = [];
        const stepStarted = new Map<string, number>();
        /** What this turn put on the Canvas, by tool (presentation discipline, ADR-048). */
        const presented: TurnPresentation[] = [];
        const started = Date.now();
        let finalText = "";
        let failure: ReturnType<typeof toPublicError> | null = null;
        let usage: { inputTokens: number; outputTokens: number } | null = null;
        // Every turn goes through it: a typed turn can imitate a spoken one's tags too (the
        // history has them), and nothing of that markup may reach the screen.
        const splitter = new SpokenSplitter();
        const speaks = modality === "voice";
        let displayStarted = false;
        let model: string | null = null;
        // The turn's tool context, kept so a Surface's own read can be replayed (ADR-029).
        let toolCtx: ToolContext | null = null;
        // "Fijate en el mail…": the mailbox answers; document matches stay off the Canvas.
        const emailRequest = explicitEmail(input.message);
        const readSurface = readRunner(
          (call) =>
            executeToolCall(
              ports,
              // A replay presents nothing by itself: the session reconciles its result.
              {
                ...toolCtx!,
                workspace: { state: () => workspace.state(), apply: () => 0, activity: () => {} },
              },
              call,
            ),
          (name) => isReadTool(ports.registry.get(name)),
        );

        try {
          if (approval.kind === "resolve") {
            await answerVoiceApproval(approval);
            return;
          }
          if (ranShortcut) {
            void shortcutStore(auth)
              .markRun(ranShortcut.id)
              .catch(() => undefined);
            logger.info("shortcut.run", {
              run_id: runId,
              steps: ranShortcut.steps.length,
              modality,
            });
            trackEvent(auth, "shortcut_run", { modality, steps: ranShortcut.steps.length });
            await auth.db.from("audit_events").insert({
              workspace_id: auth.workspaceId,
              user_id: auth.userId,
              event_type: "shortcut.run",
              resource_type: "shortcut",
              resource_id: ranShortcut.id,
              origin: "ai",
              result: "success",
              metadata: { steps: ranShortcut.steps.map((x) => x.type) },
            });
          }
          if (loadedMethod) {
            // "Usando método · X": a quiet line in the activity, kept with the message.
            const m = loadedMethod.method;
            const outcome = {
              status: "succeeded" as const,
              display: {
                kind: "method" as const,
                change: "used" as const,
                method: {
                  id: m.id,
                  name: m.name,
                  version: m.version,
                  scope: scopeLabel(m.spaceId, methods.spaces),
                },
              },
            };
            usedMethods.set(m.id, { method: m, reason: methodPlan.reason ?? "matched" });
            methodNotes.push(`methods.use ✓ ${methodNote(outcome.display)}`);
            traces.set("method", { callId: "method", name: "methods.use", outcome, durationMs: 0 });
            send({ type: "tool_started", callId: "method", name: "methods.use" });
            send({
              type: "tool_finished",
              callId: "method",
              name: "methods.use",
              outcome,
              durationMs: 0,
            });
          }
          for await (const event of runElise({
            ai,
            ports,
            ctx: (toolCtx = {
              ...toolContext(auth, "ai", runId, thread.ref),
              // The conversation's Space, else the Section this message named.
              knowledgeSpaceId: activeSpace?.id ?? mentioned?.id ?? null,
              userMessage: input.message,
              aliases,
              attachmentCount: attached?.sent.length ?? 0,
              log: (level, event, fields) =>
                logger[level](event, { run_id: runId, modality, ...fields }),
              workspace,
              voiceWake: input.voice?.wake ?? null,
              here,
              music: input.music ?? null,
              // Live: a context activated by a tool applies to the rest of the run.
              get context() {
                const c = workspace.state().context;
                return c
                  ? {
                      id: c.id,
                      name: c.name,
                      kind: c.kind,
                      sectionSpaceId:
                        contexts.profiles.find((p) => p.id === c.id)?.section?.spaceId ?? null,
                    }
                  : null;
              },
            }),
            // Adaptive: stable instructions, per-turn context last (prompt caching, ADR-025).
            instructions: adaptive ? context.cached.instructions : context.instructions,
            input: adaptive ? context.cached.input : context.input,
            // A Shortcut's steps run first, through the same executor and policy (ADR-017 §12).
            ...(preset ? { preset } : {}),
            ...(!preset && quick
              ? {
                  preset: quick.calls,
                  presetAnswer: (outcomes) =>
                    quick.answer(outcomes, auth.profile.locale, todayIn(auth.profile.timezone)),
                }
              : {}),
            ...route,
            ...(adaptive ? { escalate: escalateAfter } : {}),
            ...(signal ? { signal } : {}),
            limits: CHAT_LIMITS,
            tools: selection.tools,
            moreTools: selection.rest,
          })) {
            switch (event.type) {
              case "model_call": {
                const s = event.stats;
                const rel = (t: number | null) => (t == null ? null : t - perf.origin);
                perf.model({
                  model: s.model,
                  profile: s.tier,
                  reasoning: s.reasoning,
                  serviceTier: s.serviceTier,
                  start: s.start - perf.origin,
                  firstEvent: rel(s.firstEvent),
                  firstText: rel(s.firstText),
                  end: s.end - perf.origin,
                  inputTokens: s.usage?.inputTokens ?? 0,
                  cachedTokens: s.usage?.cachedTokens ?? 0,
                  outputTokens: s.usage?.outputTokens ?? 0,
                  reasoningTokens: s.usage?.reasoningTokens ?? 0,
                  toolsExposed: s.toolsExposed,
                  toolCalls: s.toolCalls,
                });
                break;
              }
              case "text": {
                // Voice: the spoken synthesis and the on-screen answer travel separately; any
                // tag markup is removed for every turn.
                const part = splitter.push(event.delta);
                // The answer is always on screen too: what she says first, then what only the
                // screen adds (details, sources). A screen part with nothing but the sources
                // used to leave the thread without the answer itself.
                if (part.spoken) {
                  if (speaks) send({ type: "spoken", delta: part.spoken });
                  send({ type: "text", delta: part.spoken });
                }
                if (part.display) {
                  const gap = splitter.spoken && !displayStarted ? "\n\n" : "";
                  displayStarted = true;
                  send({ type: "text", delta: gap + part.display });
                }
                break;
              }
              case "status":
              case "tool_started":
                if (event.type === "tool_started") {
                  traces.set(event.callId, { callId: event.callId, name: event.name });
                  stepStarted.set(event.callId, Date.now());
                  workspace.current = event.callId;
                  beginIntent(event.name);
                  if (event.name === "meeting.prepare")
                    logger.info("meeting_prep.started", { run_id: runId });
                }
                send(event);
                break;
              case "tool_finished": {
                const outcome = toClientOutcome(event.outcome);
                const durationMs = Date.now() - (stepStarted.get(event.callId) ?? Date.now());
                perf.tool({
                  name: event.name,
                  start: (stepStarted.get(event.callId) ?? Date.now()) - perf.origin,
                  end: perf.now(),
                  ok: event.outcome.status === "succeeded",
                });
                workspace.current = null;
                // A write reconciles every visible Surface that shows what it changed — before
                // the model speaks, so voice, text and Canvas agree (ADR-029).
                const tool = ports.registry.get(event.name);
                const op = tool ? getOperation(tool.capability, tool.operation) : null;
                const change =
                  tool && op && toolCtx
                    ? changeOf(event.name, { name: tool.operation, kind: op.kind }, event.outcome)
                    : null;
                if (change) await workspace.reconcile(change, readSurface);
                const query =
                  op?.kind === "read" && event.args && typeof event.args === "object"
                    ? { tool: event.name, args: event.args as Record<string, unknown> }
                    : null;
                // Every result ELISE fetched is presented by the application, never "drawn".
                const brief =
                  event.outcome.status === "succeeded" &&
                  event.outcome.display?.kind === "morning_brief"
                    ? event.outcome.display.present
                    : undefined;
                // Tool call ≠ Surface (ADR-048): plumbing stays off the Canvas, repeated searches
                // replace their earlier result, an analysis replaces this turn's document
                // searches, and a turn adds at most a few Surfaces. Approvals always show.
                const policed =
                  !event.name.startsWith("ui.") &&
                  !brief &&
                  event.outcome.status !== "approval_required";
                const plan = policed
                  ? beforePresenting(event.name, presented, { email: emailRequest })
                  : null;
                const at = new Date().toISOString();
                if (plan?.dismiss.length) {
                  workspace.apply(plan.dismiss.map((id) => ({ op: "dismiss" as const, id, at })));
                  for (const p of presented)
                    p.ids = p.ids.filter((id) => !plan.dismiss.includes(id));
                }
                let surfaceIds = event.name.startsWith("ui.")
                  ? []
                  : brief
                    ? // "My brief now" opens the same Surfaces a scheduled brief does (ADR-041).
                      [
                        ...(brief.focus ? [brief.focus.id] : []),
                        ...presentBriefing(workspace, brief).flatMap((t) => t.surfaceIds ?? []),
                      ]
                    : plan && !plan.present
                      ? []
                      : workspace.present(event.name, event.callId, event.outcome, query, change);
                if (policed) {
                  const extra = overBudget(
                    presented.flatMap((p) => p.ids),
                    surfaceIds,
                  );
                  if (extra.length) {
                    workspace.apply(extra.map((id) => ({ op: "dismiss" as const, id, at })));
                    surfaceIds = surfaceIds.filter((id) => !extra.includes(id));
                  }
                  presented.push({ tool: event.name, ids: surfaceIds });
                  logger.info("workspace.presentation", {
                    tool: event.name,
                    presented: surfaceIds.length,
                    replaced: plan?.dismiss.length ?? 0,
                    over_budget: extra.length,
                  });
                }
                if (event.name === "meeting.prepare") logMeetingPrep(event.outcome, durationMs);
                const done = event.outcome.status === "succeeded" ? event.outcome.display : null;
                if (done?.kind === "method" && done.change === "used") {
                  const found = methods.index.find((m) => m.id === done.method.id);
                  if (found && !usedMethods.has(found.id))
                    usedMethods.set(found.id, {
                      method: found,
                      reason: "loaded by ELISE from the index",
                    });
                }
                if (event.outcome.status === "succeeded" && TOOL_EVENTS[event.name])
                  trackEvent(auth, TOOL_EVENTS[event.name]!, { modality });
                const shown = surfaceIds.length ? { surfaceIds } : {};
                traces.set(event.callId, {
                  callId: event.callId,
                  name: event.name,
                  outcome,
                  durationMs,
                  ...shown,
                });
                send({
                  type: "tool_finished",
                  callId: event.callId,
                  name: event.name,
                  outcome,
                  durationMs,
                  ...shown,
                });
                break;
              }
              case "done": {
                finalText = finishSpoken(event.text);
                // The documents card shows what the answer cited, not every match (ADR-114).
                const searched = new Set(
                  presented.filter((p) => p.tool === "knowledge.search").flatMap((p) => p.ids),
                );
                for (const s of workspace.state().surfaces) {
                  if (!searched.has(s.id) || s.type !== "knowledge_result") continue;
                  const narrowed = citedKnowledge(
                    s.payload as SurfacePayloads["knowledge_result"],
                    event.text,
                  );
                  if (narrowed)
                    workspace.apply([
                      {
                        op: "update",
                        id: s.id,
                        patch: {
                          payload: narrowed,
                          ...(narrowed.sources.length === 1
                            ? { title: narrowed.sources[0]!.title }
                            : {}),
                        },
                        at: new Date().toISOString(),
                      },
                    ]);
                }
                usage = event.usage;
                model = event.model;
                // A day planned only in words still gets its timeline (ADR-098): the schedule
                // is on screen without a "mostrámelo".
                const planned = event.tools.some(
                  (t) => t.name === "planning.proposeDay" || t.name === "ui.timeline",
                );
                const plan =
                  toolCtx && !planned
                    ? planFromReply(event.text, input.message, auth.profile.timezone)
                    : null;
                const fromReply = plan ? await readSurface(plan).catch(() => null) : null;
                if (plan && fromReply?.status === "succeeded") {
                  workspace.present(plan.tool, "plan-from-reply", fromReply, plan);
                  logger.info("planning.plan_from_reply", { blocks: plan.args.blocks.length });
                }
                await persistAssistant(finalText, {
                  tools: [...traces.values()],
                  toolNotes: [...methodNotes, ...toolNotes(event.tools)],
                });
                if (repairTarget.kind === "one") {
                  const tool = repairTool(repairTarget.ref.type);
                  const fix = event.tools.find((t) => t.name === tool);
                  logger.info("repair.executed", {
                    run_id: runId,
                    target_type: repairTarget.ref.type,
                    tool,
                    status: fix?.outcome.status ?? "not_called",
                    error: fix?.outcome.status === "failed" ? fix.outcome.error.code : undefined,
                    tools: event.tools.map((t) => t.name),
                    aliases: aliases.length,
                    method_loaded: Boolean(loadedMethod),
                  });
                }
                break;
              }
              case "error":
                {
                  // A failed turn doesn't leave its retrieval rounds on screen as filler (ADR-048):
                  // the searches it showed are withdrawn; what it read for real stays.
                  const filler = presented
                    .filter((p) => p.tool === "knowledge.search" || p.tool === "history.search")
                    .flatMap((p) => p.ids);
                  if (filler.length) {
                    const at = new Date().toISOString();
                    workspace.apply(filler.map((id) => ({ op: "dismiss" as const, id, at })));
                  }
                }
                finalText = finishSpoken(event.text);
                failure = event.error;
                await persistAssistant(finalText, {
                  tools: [...traces.values()],
                  toolNotes: [...methodNotes, ...toolNotes(event.tools)],
                  error: event.error,
                });
                send({ type: "error", error: event.error });
                break;
            }
          }
        } catch (error) {
          failure = toPublicError(error);
          send({ type: "error", error: failure });
        } finally {
          await workspace.flush();
          await finishRun();
        }

        /**
         * The text kept on screen and in History: what ELISE said, then what only the screen
         * adds. Nothing she said is missing from the thread.
         */
        function finishSpoken(text: string): string {
          const rest = splitter.flush();
          if (rest.spoken) {
            if (speaks) send({ type: "spoken", delta: rest.spoken });
            send({ type: "text", delta: rest.spoken });
          }
          if (rest.display)
            send({
              type: "text",
              delta: (splitter.spoken && !displayStarted ? "\n\n" : "") + rest.display,
            });
          const spoken = stripSpokenTags(splitter.spoken).trim();
          const display = stripSpokenTags(splitter.display).trim();
          // A reply that never streamed (written at the end) is kept as is, clean.
          return [spoken, display].filter(Boolean).join("\n\n") || stripSpokenTags(text).trim();
        }

        /** A request's first tool sets a lightweight intent when there is none yet. */
        function beginIntent(toolName: string) {
          if (workspace.state().intent || toolName.startsWith("meeting.")) return;
          const kind = intentForTool(toolName);
          if (!kind) return;
          const at = new Date().toISOString();
          workspace.apply([
            {
              op: "intent",
              intent: {
                id: `intent:${runId}`,
                kind,
                description: input.message.slice(0, 160),
                startedAt: at,
              },
              at,
            },
          ]);
        }

        function logMeetingPrep(outcome: ToolCallOutcome, latencyMs: number) {
          const out = (outcome.status === "succeeded" ? outcome.output : null) as {
            found?: boolean;
            unavailable?: string[];
          } | null;
          logger.info("meeting_prep.completed", {
            run_id: runId,
            status: outcome.status,
            found: Boolean(out?.found),
            unavailable_sources: out?.unavailable?.length ?? 0,
            surfaces: workspace.state().surfaces.length,
            latency_ms: latencyMs,
          });
        }

        async function persistAssistant(text: string, metadata: AssistantMessageMetadata) {
          const messageId = await thread.addAssistantTurn(text, modality, {
            ...metadata,
            // Team messages are live external context: what was said stays in Slack (ADR-062).
            ...(metadata.tools ? { tools: metadata.tools.map(storableTrace) } : {}),
            ...(ranShortcut ? { shortcut: { id: ranShortcut.id, name: ranShortcut.name } } : {}),
          });
          if (!failure) send({ type: "done", messageId });
        }

        /**
         * The spoken answer resolved one pending approval: the same resolution as the Approve
         * button (audited as voice), then a reply that states only what really happened.
         */
        async function answerVoiceApproval(a: Extract<typeof approval, { kind: "resolve" }>) {
          const at = new Date().toISOString();
          let outcome: Awaited<ReturnType<typeof resolveApproval>> = null;
          let problem: string | null = null;
          try {
            outcome = await resolveApproval(auth, a.approvalId, a.decision, "voice");
          } catch (error) {
            problem = toPublicError(error).message;
          }
          const display = outcome?.status === "succeeded" ? outcome.display : undefined;
          if (!problem)
            workspace.apply(
              approvalDecidedOps(workspace.state(), a.approvalId, a.decision, display, at),
            );
          const es = auth.profile.locale === "es";
          const failedRun = outcome && outcome.status !== "succeeded";
          const text = problem
            ? es
              ? `Quedó pendiente: ${problem}`
              : `It's still pending: ${problem}`
            : a.decision === "rejected"
              ? es
                ? `Listo, no lo hago: ${a.summary}.`
                : `Okay, I won't: ${a.summary}.`
              : failedRun
                ? es
                  ? `La aprobé, pero no se pudo completar: ${a.summary}.`
                  : `Approved, but it couldn't be completed: ${a.summary}.`
                : es
                  ? `Hecho: ${a.summary}.`
                  : `Done: ${a.summary}.`;
          logger.info("voice.approval_resolved", {
            run_id: runId,
            decision: a.decision,
            status: problem ? "failed" : (outcome?.status ?? "rejected"),
          });
          finalText = text;
          send({ type: "text", delta: text });
          await persistAssistant(text, {
            voiceApproval: { approvalId: a.approvalId, decision: a.decision },
          });
        }

        async function finishRun() {
          const latency = Date.now() - started;
          perf.mark("complete");
          perf.intent = workspace.state().intent?.kind ?? null;
          const perfSummary = perf.summary();
          // Numbers and names only (docs/performance).
          logger.info("turn.perf", {
            run_id: runId,
            modality,
            intent: perfSummary.intent,
            ...perfSummary.metrics,
            spans: perfSummary.spans,
            tools: perfSummary.tools.map((t) => `${t.name}:${t.end - t.start}`),
          });
          await Promise.all([
            auth.db
              .from("ai_runs")
              .update({
                status: failure ? "failed" : "completed",
                completed_at: new Date().toISOString(),
                latency_ms: latency,
                token_usage: { ...(usage ?? {}), perf: perfSummary } as unknown as Json,
                tool_call_count: traces.size,
                error_code: failure?.code ?? null,
                ...(model ? { model_key: model } : {}),
              })
              .eq("id", runId),
            thread.touch(),
          ]);
          if (modality === "voice") trackEvent(auth, "voice_used", { failed: Boolean(failure) });
          if (!failure) void trackFirstTurn(auth).catch(() => undefined);
          // Method trace (ADR-040 §P): which Method, which version, why, and what it used.
          const toolNames = [...traces.values()]
            .map((x) => x.name)
            .filter((n) => !n.startsWith("methods."));
          for (const { method, reason } of usedMethods.values())
            void recordMethodUse(auth, {
              method,
              scope: scopeOf(method.spaceId, methodParents),
              origin: modality === "voice" ? "voice" : "chat",
              reason,
              aiRunId: runId,
              tools: toolNames,
              status: failure ? "failed" : "completed",
            }).catch(() => undefined);
          if ([...traces.values()].some((x) => x.name.startsWith("knowledge.")))
            void syncDueSources(auth.workspaceId).catch(() => 0);
          // History tags (ADR-020): after the reply, from evidence; never delays the turn.
          if (!failure) {
            const sectionOf = (id: string | null | undefined) =>
              contexts.profiles.find((p) => p.id === id)?.section?.spaceId ?? null;
            const active = sectionOf(workspace.state().context?.id);
            const scoped = activeSpace?.id ?? null;
            const strong = [
              ...(active && active !== sectionOf(contextAtStart) ? [active] : []),
              ...(scoped && thread.isNew ? [scoped] : []),
            ];
            void autoLinkThread(auth, thread.ref, {
              activeSpaceIds: active ? [active] : [],
              // The Section the request was resolved to: linked even if its Knowledge
              // had no answer.
              resolvedSpaceIds: mentioned ? [mentioned.id] : [],
              scopedSpaceIds: scoped ? [scoped] : [],
              strongSpaceIds: strong,
            });
          }
          // Recall indexing never delays or fails the chat (spoken turns included).
          queueRecallIndex(auth.workspaceId, thread.ref);
          if (visionImages.length)
            logger[failure ? "warn" : "info"](
              failure ? "chat.vision.failed" : "chat.vision.completed",
              {
                run_id: runId,
                images: visionImages.length,
                detail: visionImages,
                latency_ms: latency,
                tool_calls: traces.size,
                ...(failure
                  ? { category: "VISION_ANALYSIS_FAILED", error_code: failure.code }
                  : {}),
              },
            );
          logger.info("ai_run.finished", {
            run_id: runId,
            request_id: input.requestId,
            workspace_id: auth.workspaceId,
            status: failure ? "failed" : "completed",
            error_code: failure?.code,
            latency_ms: latency,
            tool_calls: traces.size,
            // Which tools ran (names only): routing is diagnosable without content.
            tools: [...new Set([...traces.values()].map((x) => x.name))],
            input_tokens: usage?.inputTokens,
            output_tokens: usage?.outputTokens,
            response_chars: finalText.length,
            modality,
            thread: thread.ref.kind,
          });
        }
      }).finally(spend.release),
  };
}

/**
 * The user's own descriptions of their Spaces/Sections (ADR-020 §9): the active ones in full,
 * up to eight others briefly. Names and the user's words only — never documents.
 */
async function spaceNotes(auth: AuthContext, activeIds: (string | null)[], message: string) {
  const { data } = await auth.db
    .from("knowledge_spaces")
    .select("id, name, parent_space_id, description, context, kind")
    .eq("workspace_id", auth.workspaceId)
    .eq("status", "active");
  // General Knowledge is the least specific layer (ADR-047): its context joins only when it
  // applies (the default with no Space active; inside one, when the message touches it).
  const general = (data ?? []).find((r) => r.kind === "general");
  const generalNote =
    general &&
    !activeIds.includes(general.id) &&
    generalContextApplies(general.context, message, activeIds.some(Boolean))
      ? [
          {
            path: general.name,
            context: general.context!.trim().slice(0, 1200),
            active: false,
            general: true,
          },
        ]
      : [];
  const rows = (data ?? []).filter((r) => r.kind !== "general" || activeIds.includes(r.id));
  const names = new Map(rows.map((r) => [r.id, r.name]));
  const active = new Set(activeIds.filter(Boolean));
  const path = (r: (typeof rows)[number]) =>
    r.parent_space_id ? `${names.get(r.parent_space_id) ?? ""} › ${r.name}` : r.name;
  const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
  // The Space/Section this turn is about (and a Section's parent): what it IS (its description,
  // as shown in Knowledge) and its context — in full (ADR-035). Others only briefly, by context,
  // to tell which area a request is about; never every description.
  const about = (r: (typeof rows)[number]) =>
    [r.description?.trim() && `Description: ${r.description.trim()}`, r.context?.trim()]
      .filter(Boolean)
      .join("\n");
  return [
    ...rows
      .filter((r) => active.has(r.id) && about(r))
      .map((r) => ({ path: path(r), context: clip(about(r), 2400), active: true })),
    ...rows
      .filter((r) => !active.has(r.id) && r.context?.trim())
      .slice(0, 8)
      .map((r) => ({ path: path(r), context: clip(r.context!.trim(), 280), active: false })),
    ...generalNote,
  ];
}

/** Product events for tools that mark adoption of a feature (ADR-019). */
const TOOL_EVENTS: Partial<Record<string, "study_started" | "work_brief_run">> = {
  "study.start": "study_started",
  "work.brief": "work_brief_run",
};

/** Activation: the first turn that completed for this user. */
async function trackFirstTurn(auth: AuthContext) {
  const { count } = await auth.db
    .from("ai_runs")
    .select("id", { count: "exact", head: true })
    .eq("user_id", auth.userId)
    .eq("status", "completed");
  if (count === 1) trackEvent(auth, "first_successful_turn");
}

async function enforceRateLimit(auth: AuthContext) {
  const since = new Date(Date.now() - 60_000).toISOString();
  const { count } = await auth.db
    .from("ai_runs")
    .select("id", { count: "exact", head: true })
    .eq("user_id", auth.userId)
    .gte("started_at", since);
  if ((count ?? 0) >= serverEnv().CHAT_RATE_LIMIT_PER_MINUTE) {
    throw new AppError(
      "RATE_LIMITED",
      "You're sending messages very quickly. Wait a moment and try again.",
    );
  }
}

/** Profiles and people for resolution; contexts never block a turn. */
async function loadContexts(
  auth: AuthContext,
): Promise<{ profiles: ContextProfile[]; entities: Entity[] }> {
  try {
    const [profiles, entities] = await Promise.all([listContextProfiles(auth), listEntities(auth)]);
    return { profiles, entities };
  } catch (error) {
    logger.warn("context.load_failed", {
      code: error instanceof AppError ? error.code : "UNKNOWN",
    });
    return { profiles: [], entities: [] };
  }
}

/**
 * One clear match activates (or keeps) the context; two comparable ones become a question for
 * the model to ask; nothing matching leaves the active context to decay on its own.
 */
async function resolveTurnContext(
  auth: AuthContext,
  workspace: WorkspaceSession,
  thread: ThreadRef,
  message: string,
  contexts: { profiles: ContextProfile[]; entities: Entity[] },
): Promise<string | null> {
  if (!contexts.profiles.length) return null;
  const active = workspace.state().context;
  const r = resolveContext({ message, ...contexts, activeId: active?.id ?? null });
  if (r.kind === "match") {
    const p = r.profile;
    workspace.apply([
      {
        op: "context",
        context: activeContextOf(p),
        at: new Date().toISOString(),
      },
    ]);
    if (p.id !== active?.id) {
      logger.info("context.resolved_automatically", {
        reason: r.reason,
        explicit: r.explicit,
        kind: p.kind,
      });
      await associateInteraction(auth, p.id, thread, "activated").catch(() => undefined);
    }
    return null;
  }
  if (r.kind === "ambiguous") {
    logger.info("context.resolution_ambiguous", { candidates: r.candidates.length });
    return `This message may be about several contexts (${r.candidates.map(contextLabel).join(", ")}). If it matters for the answer, ask which one before using any of them.`;
  }
  return null;
}

/** The pending study question, for the model: the question only, never its key points. */
function describeStudy(
  session: Awaited<ReturnType<ReturnType<typeof studyStore>["activeSession"]>>,
  profiles: ContextProfile[],
): string | null {
  if (!session?.current) return null;
  const subject = profiles.find((p) => p.id === session.contextId)?.name ?? "the subject";
  const c = session.current;
  return `Study session in progress (${session.mode} · ${subject} · ${session.scope.label}, id ${session.id}). Question ${c.number} is waiting for the user's answer: "${c.question.replace(/"/g, "'")}" (about ${c.conceptLabel}). Feedback ${session.preferences.feedback === "end" ? "only at the end" : "after each answer"}. If this message answers it, call study.answer with the user's words; if it's something else, handle that and the session stays open.`;
}

/** Bounded, best-effort: a slow or failing index never blocks the turn. */
async function prefetchRecall(
  auth: AuthContext,
  message: string,
  thread: ThreadRef,
): Promise<RecallResult[] | null> {
  try {
    return await Promise.race([
      searchRecall(auth, message, thread, 3),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 2500)),
    ]);
  } catch (error) {
    logger.warn("recall.prefetch_failed", {
      code: error instanceof AppError ? error.code : "UNKNOWN",
    });
    return null;
  }
}

/** A tool trace as stored with its turn: Team Messaging results keep provenance, not text. */
function storableTrace(t: ClientToolTrace): ClientToolTrace {
  return t.outcome?.status === "succeeded"
    ? { ...t, outcome: { ...t.outcome, display: teamDisplayForStorage(t.outcome.display) } }
    : t;
}
