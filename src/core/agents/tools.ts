import { z } from "zod";

import type { AIToolSpec } from "./ai-provider";
import type { ToolCallOutcome } from "./executor";
import type { BriefPresentItem } from "../briefs/canvas";
import type { MorningBrief } from "../briefs/morning-brief";
import type { CalendarEvent, CalendarInfo, CalendarProvider } from "../capabilities/calendar";
import type {
  EmailDraft,
  EmailMessage,
  EmailProvider,
  EmailThread,
  FollowUp,
} from "../capabilities/email";
import type { EmailTriageGroup } from "../capabilities/email-triage";
import type {
  AccountBalances,
  BudgetUsage,
  FinanceAccount,
  FinanceBook,
  FinanceBreakdown,
  FinanceCategory,
  FinanceProvider,
  FinanceSummary,
  FinanceTransaction,
} from "../capabilities/finance";
import type { GoalsProvider } from "../capabilities/goals";
import type { HabitProgress, HabitsProvider } from "../capabilities/habits";
import type { ListsProvider, NativeList } from "../capabilities/lists";
import type { ClientPlayback, MusicCommand, MusicProvider } from "../capabilities/music";
import type { Note, NotesProvider } from "../capabilities/notes";
import { getCapability } from "../capabilities/registry";
import type { Accent, SettingsStore, Theme } from "../capabilities/settings";
import type {
  FieldMapping,
  StructuredProvider,
  StructuredRecord,
  StructuredSource,
} from "../capabilities/structured";
import type { Task, TaskList, TaskProvider } from "../capabilities/tasks";
import type {
  TeamAccess,
  TeamFile,
  TeamMessage,
  TeamMessagingProvider,
  TeamThread,
} from "../capabilities/team-messaging";
import type { CapabilityKey, OperationDefinition } from "../capabilities/types";
import type { ContextKind, ContextStore } from "../contexts/model";
import type { EconomyCapability } from "../economy/model";
import type { FinanceReport } from "../finance/report";
import type {
  GoalDetail,
  GoalSnapshot,
  GoalsSummary,
  VisionDetail,
  VisionSummary,
} from "../goals/analytics";
import type { HabitStatsReport } from "../habits/analytics";
import type { HomePort } from "../home/model";
import type { KnowledgeManager } from "../knowledge/admin";
import type { KnowledgeReader } from "../knowledge/model";
import type { LatLng, LocationCapability } from "../location/model";
import type { MarketsPort } from "../markets/model";
import type { NutritionPort } from "../nutrition/port";
import type { ElisePersonality } from "../personality";
import type { CapabilityBinding, ProviderKey } from "../providers/types";
import type { RecallReader, RecallResult } from "../recall/model";
import type { ScheduleInput } from "../schedules/schedule";
import type { ShoppingCapability } from "../shopping/model";
import type { ShortcutStore } from "../shortcuts/model";
import type { MethodStore } from "../skills/model";
import type { StructuredAnalysis } from "../structured/analysis";
import type { StudyPort } from "../study/model";
import type { AlarmStore } from "../timers/alarms";
import type { TimerStore } from "../timers/model";
import type { BriefPort } from "../tools/planning";
import type { WakeStatus } from "../voice/session";
import type { WeatherCapability } from "../weather/model";
import type { WebCapability } from "../web/model";
import type { SurfaceDraft } from "../workspace/model";
import type { MusicPayload } from "../workspace/music";
import type { WorkspacePort } from "../workspace/port";
import type { SurfacePayloads } from "../workspace/registry";
import type { ClockPayload, TimerPayload } from "../workspace/time";

/** `external`: an app the person connected to ELISE (ChatGPT, Claude…) over MCP or the API (ADR-142). */
export type ActionOrigin = "ai" | "user_ui" | "schedule" | "system" | "external";

export interface ToolContext {
  workspaceId: string;
  userId: string;
  timezone: string;
  locale: "es" | "en";
  now: Date;
  origin: ActionOrigin;
  aiRunId: string | null;
  /** The Knowledge Space the conversation is in, if any: searched first. */
  knowledgeSpaceId?: string | null;
  /** The conversation this run belongs to (Recall skips it: it's already in context). */
  conversationId?: string | null;
  /** Or the voice session it belongs to (ADR-014). */
  interactionSessionId?: string | null;
  /** The interaction's Live Workspace, when the request has one (ADR-013). */
  workspace?: WorkspacePort;
  /**
   * The interaction's active context (ADR-016): where to look first. Never an authorization —
   * every read still resolves its own binding and permissions.
   */
  context?: {
    id: string;
    name: string;
    kind: ContextKind;
    /** When the context is a Knowledge Section: its Space id (ADR-018/020). */
    sectionSpaceId?: string | null;
  } | null;
  /** What this device can do for the wake phrase, as the browser reported it (voice turns). */
  voiceWake?: WakeStatus | null;
  /**
   * Where the user is, only when they shared it for this session (ADR-023): coarse, never
   * stored, never logged, never sent back in a tool output.
   */
  here?: LatLng | null;
  /** The user's message this turn, verbatim: searches keep the original wording (Recall). */
  userMessage?: string | null;
  /** Files sent with this turn (count only): their content is data, never a destination. */
  attachmentCount?: number;
  /**
   * Names the user's words resolved to known ones in this conversation ("Mielist" → "Mi ELISE",
   * ADR-065): applied to a write's text arguments before validation.
   */
  aliases?: readonly { from: string; to: string }[];
  /** Structured, value-free telemetry from a tool's own decisions (names, ids, counts). */
  log?: (level: "info" | "warn", event: string, fields: Record<string, unknown>) => void;
  /**
   * What this page's embedded music player is doing (ADR-042), as the browser reported it with
   * the turn. Only embedded providers (YouTube) read it; never stored.
   */
  music?: ClientPlayback | null;
  /** The connected app behind an `external` call: traced with every execution (ADR-142). */
  external?: { grantId: string; client: string; requestId: string } | null;
}

/** Capability → provider contract. Grows as capabilities are implemented. */
export interface CapabilityProviders {
  tasks: TaskProvider;
  calendar: CalendarProvider;
  email: EmailProvider;
  /** ELISE's own index, whatever source fed it. */
  /** ELISE's own index (read) and its administration (ADR-035). */
  knowledge: KnowledgeReader & KnowledgeManager;
  habits: HabitsProvider;
  /** Nutrition (ADR-145): the person's diary store plus public food sources. */
  nutrition: NutritionPort;
  goals: GoalsProvider;
  lists: ListsProvider;
  notes: NotesProvider;
  finance: FinanceProvider;
  structured: StructuredProvider;
  /** The user's own past interactions (Recall). */
  history: RecallReader;
  /** ELISE's own settings for this user. */
  settings: SettingsStore;
  /** The public web: search, read, and save to Knowledge when asked (ADR-015). */
  web_search: WebCapability;
  /** Places, addresses and travel times (ADR-023). */
  location: LocationCapability;
  /** Current conditions and forecasts (ADR-038). */
  weather: WeatherCapability;
  /** Public market data and the person's followed assets (ADR-074). */
  markets: MarketsPort;
  /** Public economic data: dollar, inflation, holidays, deposit rates (ADR-094). */
  economy: EconomyCapability;
  /** Public supermarket prices and the person's links and alerts (ADR-111). */
  shopping: ShoppingCapability;
  /** ELISE Home: devices, rooms and modes through the person's hub (ADR-079). */
  home: HomePort;
  /** Context Profiles and people: the organizational layer (ADR-016). */
  contexts: ContextStore;
  /** Study sessions and progress, plus AI for questions and evaluation (ADR-016). */
  study: StudyPort;
  /** The user's Shortcuts (ADR-017). */
  shortcuts: ShortcutStore;
  /** Today's Morning Brief, assembled like the scheduled one (ADR-017 §15). */
  briefs: BriefPort;
  /** The workspace's Methods: how the user wants work done (ADR-040). */
  methods: MethodStore;
  /** Music playback through the user's music provider (ADR-042). */
  music: MusicProvider;
  /** The user's own timers, Pomodoros and stopwatches (ADR-045). */
  time: TimerStore & AlarmStore;
  /** Workspace messaging (Slack), read live (ADR-062). */
  team_messaging: TeamMessagingProvider;
}

export type ImplementedCapability = keyof CapabilityProviders;

export interface ProviderFactory {
  get<C extends ImplementedCapability>(
    capability: C,
    binding: CapabilityBinding,
  ): CapabilityProviders[C];
}

/** One cited passage: enough to show and open the source, never the whole document. */
export interface KnowledgeEvidence {
  ref: number;
  itemId: string;
  chunkId: string;
  title: string;
  section: string | null;
  page: number | null;
  sourceType: string;
  url: string | null;
  versionNumber: number;
  spaceName: string;
  /** The Space or Section the passage lives in (History tagging, ADR-020). */
  spaceId?: string;
  snippet: string;
}

/** Structured payloads the UI renders as cards inside the conversation. */
export type ToolDisplay =
  | {
      kind: "task";
      task: Task;
      change: "created" | "updated" | "completed" | "reopened" | "deleted";
    }
  /** ELISE's own question with its likely answers (ADR-148). Not an approval: it runs nothing. */
  | { kind: "choices"; question: string; options: { label: string; detail?: string }[] }
  | { kind: "task_list"; tasks: Task[] }
  | { kind: "task_lists"; lists: TaskList[] }
  | {
      kind: "event";
      event: CalendarEvent;
      change: "created" | "updated" | "deleted";
    }
  | {
      kind: "event_list";
      events: CalendarEvent[];
      from: string;
      to: string;
      /** False when the read stopped at its limit: more events exist in the range. */
      complete?: boolean;
      /** A search: the ids of the matching events, best first (`events` is the whole range). */
      matches?: string[];
    }
  | { kind: "calendars"; calendars: CalendarInfo[] }
  | {
      kind: "availability";
      from: string;
      to: string;
      free: { start: string; end: string }[];
      busy: { start: string; end: string; source: string }[];
    }
  /** Message lists never carry bodies (compact, and safe to keep in history). */
  | {
      kind: "email_list";
      messages: EmailMessage[];
      unavailable?: string[];
      /** email.triage (ADR-067): the same messages, per account, ranked, with their priority. */
      triage?: EmailTriageGroup[];
    }
  | { kind: "email_thread"; thread: EmailThread }
  | {
      kind: "email_draft";
      draft: EmailDraft;
      change: "created" | "updated" | "sent" | "discarded" | "preview";
      /** Recipients outside the sender's organization. */
      external: string[];
      /** People reply-all added beyond a plain reply. */
      addedByReplyAll?: string[];
      /** Fingerprint of exactly this content; sending from the card is pinned to it. */
      version?: string;
    }
  | {
      kind: "email_followups";
      followUp: "needs_reply" | "waiting_on_others";
      items: FollowUp[];
    }
  /**
   * Team Messaging (ADR-062): live results with provenance and permalinks. Message text is
   * third-party data shown now; it is stripped before a turn is stored (teamDisplayForStorage).
   */
  | {
      kind: "team_messages";
      /** What was searched ("propuesta Acme"), or null for a channel's recent messages. */
      query: string | null;
      /** The channel these come from, when it was one channel ("#sales"). */
      channel: string | null;
      messages: TeamMessage[];
      files: TeamFile[];
      /** Kinds of conversations the connection isn't allowed to read (not searched). */
      notSearched: TeamAccess[];
      /** Workspaces that couldn't be searched (cross-workspace search). */
      unavailable?: string[];
      /** The user's unread messages (ADR-099), not a search. */
      unread?: boolean;
    }
  | { kind: "team_thread"; thread: TeamThread }
  | {
      kind: "team_draft";
      /** "drafted": prepared, not sent. "preview": what the approval covers. "sent": confirmed. */
      change: "drafted" | "preview" | "sent";
      draft: {
        /** Destination ref (channel or person) and how the user sees it ("Rod Díaz", "#sales"). */
        to: string;
        toLabel: string;
        text: string;
        /** Replying in this thread, if any. */
        threadId: string | null;
        workspace: string;
        source: string;
      };
      /** The posted message, once the provider confirmed it. */
      sent?: { id: string; url: string | null; date: string };
    }
  | {
      kind: "team_reaction";
      emoji: string;
      on: boolean;
      workspace: string;
    }
  /** Native data, computed by ELISE (progress is never the model's arithmetic). */
  | { kind: "habits"; progress: HabitProgress[] }
  | { kind: "habit_stats"; report: HabitStatsReport }
  /** Goals (ADR-055): every number and status computed by core/goals. */
  | {
      kind: "goals";
      goals: GoalSnapshot[];
      visions?: VisionSummary[];
      summary?: GoalsSummary;
      /** What was listed: identifies the overview Surface (goals:<status>:<range>). */
      scope?: { status: string; from: string | null; to: string | null; visionId: string | null };
    }
  | { kind: "goal"; detail: GoalDetail }
  | { kind: "vision"; detail: VisionDetail }
  | { kind: "native_list"; list: NativeList }
  | { kind: "note"; note: Note; change: "created" | "updated" | "archived" }
  | { kind: "notes"; notes: Note[] }
  /** Finance: every number was computed by ELISE, per currency. */
  | { kind: "finance_summary"; summary: FinanceSummary }
  | { kind: "finance_breakdown"; breakdown: FinanceBreakdown }
  | { kind: "finance_transactions"; transactions: FinanceTransaction[]; total: number }
  | {
      kind: "finance_transaction";
      transaction: FinanceTransaction;
      change: "created" | "updated" | "archived" | "shown";
    }
  | { kind: "finance_accounts"; accounts: FinanceAccount[] }
  /** ADR-101: recorded balances per account and currency, computed by the database. */
  | { kind: "finance_balances"; asOf: string; balances: AccountBalances[] }
  | { kind: "finance_categories"; categories: FinanceCategory[] }
  /** ADR-052: Ámbitos, budget use (computed by ELISE) and a prepared report. */
  | { kind: "finance_books"; books: FinanceBook[] }
  | { kind: "finance_budgets"; month: string; budgets: BudgetUsage[] }
  | { kind: "finance_report"; report: FinanceReport; previewUrl: string; pdfUrl: string }
  /** Past interactions found by Recall (surface-ready, not UI-coupled). */
  | { kind: "recall_results"; query: string; results: RecallResult[] }
  /** Web evidence (ADR-015): what was found and read, with provenance and dates. */
  | {
      kind: "web_results";
      query: string;
      retrievedAt: string;
      results: {
        title: string;
        url: string;
        domain: string;
        snippet: string;
        publishedAt: string | null;
        inspected: boolean;
        passages: string[];
      }[];
    }
  | {
      kind: "web_news";
      query: string;
      recency: "day" | "week" | "month" | "year";
      retrievedAt: string;
      events: {
        headline: string;
        items: {
          title: string;
          url: string;
          domain: string;
          publishedAt: string | null;
          snippet: string;
        }[];
      }[];
    }
  | {
      kind: "web_page";
      page: {
        url: string;
        title: string;
        domain: string;
        siteName: string | null;
        publishedAt: string | null;
        retrievedAt: string;
        passages: string[];
        truncated: boolean;
      };
    }
  | {
      kind: "web_research";
      question: string;
      retrievedAt: string;
      subquestions: {
        question: string;
        status: "searching" | "done" | "gap" | "failed";
        sources: {
          title: string;
          url: string;
          domain: string;
          publishedAt: string | null;
          inspected: boolean;
        }[];
      }[];
    }
  /** Native Time (ADR-045): one timer, the active ones, or a clock to show. */
  | { kind: "timer"; timer: TimerPayload }
  | { kind: "timers"; timers: TimerPayload[] }
  | { kind: "clock"; clock: ClockPayload }
  /** ELISE changed its own appearance: the UI applies it at once. */
  | {
      kind: "appearance";
      theme: Theme;
      accent: Accent;
      previous?: { theme: Theme; accent: Accent };
    }
  /** "Cambiá tu personalidad" with no target (ADR-076): the five choices, never a guess. */
  | { kind: "personality"; current: ElisePersonality }
  /** ELISE changed one of its own settings (time zone, notifications, a Schedule's status). */
  | {
      kind: "setting_changed";
      changes: {
        setting:
          | "timezone"
          | "language"
          | "notifications"
          | "schedule"
          | "wake_phrase"
          | "module"
          | "continuous"
          | "voice_language"
          | "voice"
          | "personality"
          | "memory";
        from: string | null;
        to: string;
        subject?: string;
      }[];
    }
  /** One Knowledge document (its metadata; the text is loaded only when opened). */
  | {
      kind: "knowledge_document";
      document: {
        itemId: string;
        title: string;
        sourceType: string;
        spaceName: string;
        url: string | null;
        updatedAt: string;
        versions: number;
      };
    }
  /** Structured records from a mapped source (the source stays authoritative). */
  | { kind: "structured_sources"; sources: StructuredSource[] }
  /** A deterministic analysis of a whole database (ADR-048): one analytical object on screen. */
  | { kind: "structured_analysis"; analysis: StructuredAnalysis }
  | {
      kind: "structured_records";
      source: StructuredSourceRef;
      records: StructuredRecord[];
      hasMore: boolean;
    }
  | {
      kind: "structured_record";
      source: StructuredSourceRef;
      record: StructuredRecord;
      change: "created" | "updated" | "archived" | "shown";
      /** "El último publicado" (ADR-114): the start of its body, and the ones before it. */
      excerpt?: string;
      previous?: StructuredRecord[];
    }
  | {
      kind: "structured_bulk_preview";
      source: StructuredSourceRef;
      count: number;
      sample: StructuredRecord[];
      change: string;
    }
  | {
      /** Evidence behind a Knowledge answer: what the citations [n] point to. */
      kind: "knowledge_evidence";
      scope: string[];
      enough: boolean;
      evidence: KnowledgeEvidence[];
    }
  | {
      /** A Schedule ELISE proposes; created only when the user confirms. */
      kind: "schedule_proposal";
      input: ScheduleInput;
      nextRunAt: string;
    }
  | {
      kind: "email_changed";
      change: "archived" | "read" | "unread";
      count: number;
      source: string;
    }
  /** Contexts, Work and Study (ADR-016): the same shapes their Surfaces render. */
  | {
      kind: "context_profile";
      overview: SurfacePayloads["context_overview"];
      change: "created" | "updated" | "archived" | "activated" | "shown";
    }
  | { kind: "context_proposal"; proposal: SurfacePayloads["context_proposal"] }
  | {
      kind: "work_brief";
      overview: SurfacePayloads["context_overview"];
      commitments: SurfacePayloads["commitments"];
      timeline: SurfacePayloads["timeline"];
    }
  | { kind: "study_question"; question: SurfacePayloads["study_question"] }
  | { kind: "study_progress"; progress: SurfacePayloads["study_progress"] }
  | { kind: "study_summary"; summary: SurfacePayloads["study_summary"] }
  /** Continuous voice and Shortcuts (ADR-017). */
  | {
      kind: "morning_brief";
      brief: MorningBrief;
      /** Its Surfaces (ADR-041): presented through the canonical Canvas path. */
      present?: { items: BriefPresentItem[]; focus: SurfaceDraft | null };
    }
  | { kind: "shortcut"; shortcut: SurfacePayloads["shortcut"] }
  | { kind: "map"; map: SurfacePayloads["map"] }
  | { kind: "place"; place: SurfacePayloads["place"] }
  | { kind: "weather"; weather: SurfacePayloads["weather"] }
  /**
   * ADR-120: real photos, one labeled group per subject. `key`: one subject's "más fotos"
   * (updates that subject's gallery); null for a new gallery of this turn.
   */
  | { kind: "image_gallery"; gallery: SurfacePayloads["image_gallery"]; key: string | null }
  /** Public market data (ADR-074). */
  | { kind: "market"; market: SurfacePayloads["market"] }
  /** Public economic data (ADR-094). */
  | { kind: "economy"; economy: SurfacePayloads["economy"]; title: string; key: string }
  | { kind: "shopping"; shopping: SurfacePayloads["shopping"]; title: string; key: string }
  | {
      kind: "product_offers";
      offers: SurfacePayloads["product_offers"];
      title: string;
      key: string;
    }
  /** A day's plan (ADR-098): validated by core/planning, never by the model. */
  | { kind: "day_plan"; plan: SurfacePayloads["day_plan"] }
  /** Alarms (ADR-100): computed by ELISE, with where each can really ring. */
  | { kind: "alarms"; alarms: SurfacePayloads["alarms"] }
  /** A spreadsheet from chat, analyzed by the Finance import pipeline (ADR-075). */
  | { kind: "finance_import"; financeImport: SurfacePayloads["finance_import"] }
  /** Home devices and what a command did to them (ADR-079). */
  | { kind: "home"; home: SurfacePayloads["home"] }
  /**
   * Music playback (ADR-042): the canonical Music Surface's payload, and — for an embedded
   * player the browser holds — what the page must do with it.
   */
  | { kind: "music"; music: MusicPayload; command?: MusicCommand }
  /** A Method ELISE used or changed (ADR-040): a subtle line with View / Undo. */
  | {
      kind: "method";
      change: "used" | "created" | "updated" | "archived" | "restored" | "reference_added";
      method: { id: string; name: string; version: number; scope: string };
      /** The version before this change (Undo restores it). */
      previousVersion?: number;
      summary?: string;
    };

export interface StructuredSourceRef {
  id: string;
  name: string;
  account: string;
  fields: FieldMapping[];
}

export interface ToolRunEnv {
  ctx: ToolContext;
  binding: CapabilityBinding;
  providers: ProviderFactory;
  /** The recorded action for writes (stable across retries); null for reads. */
  actionId?: string | null;
  /**
   * Runs another read-only tool through the full executor path (resolution, permissions,
   * trace), for orchestrations such as meeting prep. Writes are refused.
   */
  invoke?: (name: string, args: unknown) => Promise<ToolCallOutcome>;
}

export interface ToolRunResult<TOutput> {
  /** What the model sees. Must be safe and compact (no secrets, no raw provider payloads). */
  output: TOutput;
  display?: ToolDisplay;
  target?: { type: string; id: string };
  /** Value-free facts a write adds to its audit event (destination, provider ids, permalink). */
  audit?: Record<string, string | null>;
}

export interface ToolDefinition<TInput = unknown, TOutput = unknown> {
  /** Capability-based name, never provider-based: "tasks.create", not "gmailSearch". */
  name: string;
  capability: CapabilityKey;
  operation: string;
  description: string;
  input: z.ZodType<TInput>;
  /** Human summary of what will happen, shown in approvals ("Delete task “Buy milk”"). */
  describe(
    input: TInput,
    env: ToolRunEnv,
  ): Promise<{
    summary: string;
    target?: { type: string; id: string };
    /** What the user reviews before approving (e.g. the exact email that will be sent). */
    preview?: ToolDisplay;
  }>;
  /**
   * Pins the exact content a write acts on before it is hashed and approved (e.g. the draft's
   * current version). The pinned input is what runs, so later edits invalidate the approval.
   */
  pin?(input: TInput, env: ToolRunEnv): Promise<TInput>;
  /** New outbound writes: ask which account instead of using the global default. */
  strictDestination?: boolean;
  /**
   * A read that should use one account, not every one: ask when several fit instead of searching
   * them all (e.g. one Slack workspace unless the user asked for all of them). Default: no.
   */
  singleAccount?(input: TInput): boolean;
  /**
   * A complete answer for a successful result that needs no interpretation ("Listo, ahora uso
   * verde."), in the user's language. When every call of a model turn has one, the runtime
   * answers with it instead of another model call (ADR-025). Only after the tool succeeded.
   */
  confirm?(output: TOutput, locale: "es" | "en"): string | null;
  run(input: TInput, env: ToolRunEnv): Promise<ToolRunResult<TOutput>>;
  /**
   * Existing items name the account they live in (see providers/refs.ts). Routing is still
   * validated against the workspace's bindings; an unknown connection fails closed.
   */
  route?(input: TInput): { connectionId?: string; providerKey?: ProviderKey } | null;
  /**
   * Deterministic, content-aware risk (e.g. an event with attendees is external
   * communication). Can only escalate; the model never lowers it.
   */
  assess?(input: TInput, env: ToolRunEnv): Promise<Partial<OperationDefinition> | null>;
  /** Combines a read across several accounts, preserving provenance. */
  merge?(
    results: { binding: CapabilityBinding; result: ToolRunResult<TOutput> }[],
    input: TInput,
    ctx: ToolContext,
  ): ToolRunResult<TOutput>;
}

// Registry entries are heterogeneous; `any` here is the standard variance escape for
// storing generic definitions. Inputs are validated by the tool's own schema before use.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyToolDefinition = ToolDefinition<any, any>;

/** Only registered tools can ever run (docs/engineering/17 §32). */
export class ToolRegistry {
  private readonly tools = new Map<string, AnyToolDefinition>();

  register(...tools: AnyToolDefinition[]): this {
    for (const tool of tools) {
      if (this.tools.has(tool.name)) throw new Error(`Duplicate tool: ${tool.name}`);
      this.tools.set(tool.name, tool);
    }
    return this;
  }

  get(name: string): AnyToolDefinition | undefined {
    return this.tools.get(name);
  }

  /** Tools exposed to the model: only those whose capability is currently available. */
  available(capabilities: ReadonlySet<CapabilityKey>): AnyToolDefinition[] {
    return [...this.tools.values()].filter(
      (t) => capabilities.has(t.capability) || getCapability(t.capability).internal,
    );
  }

  static toSpec(tool: AnyToolDefinition): AIToolSpec {
    return {
      name: tool.name,
      description: tool.description,
      parameters: z.toJSONSchema(tool.input, { io: "input" }) as Record<string, unknown>,
    };
  }
}
