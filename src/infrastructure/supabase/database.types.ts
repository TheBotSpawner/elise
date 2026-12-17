/**
 * Database types matching supabase/migrations. Hand-written until a Supabase project exists;
 * then replace with `npx supabase gen types typescript --linked > this file`.
 */

type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

/** Row + insert/update shapes. `Req` lists columns without a database default. */
type Table<Row, Req extends keyof Row> = {
  Row: Row;
  Insert: Pick<Row, Req> & Partial<Omit<Row, Req>>;
  Update: Partial<Row>;
  Relationships: [];
};

type Ts = string;

export type UserProfileRow = {
  id: string;
  display_name: string | null;
  preferred_language: "es" | "en";
  timezone: string;
  avatar_url: string | null;
  onboarding_status: "pending" | "completed" | "skipped";
  theme: "system" | "dark" | "light";
  accent: "cyan" | "blue" | "violet" | "green" | "amber";
  voice_enabled: boolean;
  voice_output: boolean;
  voice_language: "auto" | "es" | "en";
  voice_name: "marin" | "cedar" | "coral" | "sage" | "ash" | "verse" | "elise" | "elise-alt";
  voice_continuous: boolean;
  voice_barge_in: boolean;
  voice_wake_enabled: boolean;
  voice_wake_phrase: "elise" | "hey_elise" | "oye_elise" | "liz";
  created_at: Ts;
  updated_at: Ts;
};

export type InteractionKnowledgeLinkRow = {
  id: string;
  workspace_id: string;
  user_id: string;
  conversation_id: string | null;
  session_id: string | null;
  space_id: string;
  source: "automatic" | "manual";
  state: "linked" | "removed";
  evidence: string[];
  confidence: number | null;
  created_at: Ts;
  updated_at: Ts;
};

export type DocumentExtractionRow = {
  id: string;
  workspace_id: string;
  content_hash: string;
  mime_type: string;
  method: "native" | "ocr" | "hybrid";
  page_count: number;
  pages: Json;
  ocr_provider: string | null;
  ocr_pages: number;
  complete: boolean;
  warnings: Json;
  created_at: Ts;
  updated_at: Ts;
};

export type ChatAttachmentRow = {
  id: string;
  workspace_id: string;
  user_id: string;
  conversation_id: string | null;
  session_id: string | null;
  name: string;
  mime_type: string;
  size_bytes: number;
  storage_path: string;
  status: "uploading" | "ready" | "sent";
  created_at: Ts;
  sent_at: Ts | null;
};

export type UsageEventRow = {
  id: string;
  workspace_id: string;
  user_id: string | null;
  feature: string;
  operation:
    "llm" | "embedding" | "transcription" | "speech" | "web_search" | "web_fetch" | "maps" | "ocr";
  provider: string;
  model: string | null;
  input_tokens: number | null;
  output_tokens: number | null;
  cached_tokens: number | null;
  reasoning_tokens: number | null;
  units: number | null;
  unit: "seconds" | "characters" | "queries" | "pages" | null;
  latency_ms: number | null;
  estimated_cost_usd: number | null;
  status: "succeeded" | "failed";
  ai_run_id: string | null;
  created_at: Ts;
};

export type WorkspaceRow = {
  id: string;
  name: string;
  type: "personal" | "team" | "business";
  owner_user_id: string;
  default_language: "es" | "en";
  timezone: string;
  created_at: Ts;
  updated_at: Ts;
  archived_at: Ts | null;
};

export type WorkspaceMemberRow = {
  id: string;
  workspace_id: string;
  user_id: string;
  role: "owner" | "admin" | "member" | "viewer";
  status: "active" | "invited" | "removed";
  joined_at: Ts;
  created_at: Ts;
  updated_at: Ts;
};

export type UserPreferenceRow = {
  id: string;
  workspace_id: string;
  user_id: string;
  key: string;
  value_json: Json;
  source: "user" | "onboarding" | "system";
  created_at: Ts;
  updated_at: Ts;
};

export type ProviderDefinitionRow = {
  key: string;
  display_name: string;
  auth_type: string;
  supports_multiple_accounts: boolean;
  status: string;
};

export type ProviderConnectionRow = {
  id: string;
  workspace_id: string;
  provider_key: string;
  created_by_user_id: string | null;
  external_account_id: string;
  display_name: string;
  account_label: string | null;
  context_label: string | null;
  status:
    "connecting" | "connected" | "needs_reauthorization" | "error" | "disabled" | "disconnected";
  auth_metadata: Json;
  last_health_check_at: Ts | null;
  last_connected_at: Ts | null;
  last_error_code: string | null;
  last_error_at: Ts | null;
  created_at: Ts;
  updated_at: Ts;
  disconnected_at: Ts | null;
};

export type ConnectionCapabilityRow = {
  id: string;
  workspace_id: string;
  connection_id: string;
  capability_key: string;
  enabled: boolean;
  permission_level: "understand" | "read" | "write";
  authorized_scopes: string[];
  created_at: Ts;
  updated_at: Ts;
};

export type CapabilityBindingRow = {
  id: string;
  workspace_id: string;
  capability_key: string;
  connection_id: string;
  context_type: "personal" | "work" | "entity" | "knowledge_space" | "custom" | null;
  context_id: string | null;
  priority: number;
  is_default: boolean;
  enabled: boolean;
  configuration: Json;
  created_at: Ts;
  updated_at: Ts;
};

export type ConversationRow = {
  id: string;
  workspace_id: string;
  user_id: string;
  title: string | null;
  status: "active" | "archived";
  last_message_at: Ts;
  active_context: Json;
  /** "scheduled": a conversation ELISE started for a scheduled run (ADR-041). */
  origin: "user" | "scheduled";
  schedule_id: string | null;
  schedule_run_id: string | null;
  created_at: Ts;
  updated_at: Ts;
  archived_at: Ts | null;
};

export type MessageRow = {
  id: string;
  conversation_id: string;
  workspace_id: string;
  role: "user" | "assistant" | "system_internal" | "tool_summary";
  content: string;
  content_format: "markdown" | "text";
  run_id: string | null;
  metadata: Json;
  created_at: Ts;
};

export type AiRunRow = {
  id: string;
  workspace_id: string;
  user_id: string;
  conversation_id: string | null;
  interaction_session_id: string | null;
  ai_provider: string;
  model_key: string;
  skill_key: string;
  status: "running" | "completed" | "failed" | "cancelled";
  request_id: string | null;
  started_at: Ts;
  completed_at: Ts | null;
  latency_ms: number | null;
  token_usage: Json;
  tool_call_count: number;
  error_code: string | null;
  created_at: Ts;
};

export type TaskListRow = {
  id: string;
  workspace_id: string;
  name: string;
  description: string | null;
  status: "active" | "archived";
  is_default: boolean;
  created_at: Ts;
  updated_at: Ts;
};

export type TaskRow = {
  id: string;
  workspace_id: string;
  task_list_id: string | null;
  title: string;
  description: string | null;
  notes: string | null;
  status: "pending" | "in_progress" | "completed" | "cancelled";
  priority: "low" | "medium" | "high" | null;
  category: string | null;
  due_date: string | null;
  completed_at: Ts | null;
  created_by_user_id: string | null;
  source: "user_ui" | "ai" | "schedule" | "import" | "system";
  metadata: Json;
  created_at: Ts;
  updated_at: Ts;
  archived_at: Ts | null;
  /** ADR-050 (migration 037). Optional in reads so a database without it still works. */
  parent_task_id?: string | null;
};

export type LabelRow = {
  id: string;
  workspace_id: string;
  name: string;
  created_at: Ts;
  updated_at: Ts;
};

export type TaskEnrichmentRow = {
  id: string;
  workspace_id: string;
  provider_key: string;
  connection_id: string;
  provider_list_id: string;
  provider_task_id: string;
  priority: "low" | "medium" | "high" | null;
  created_at: Ts;
  updated_at: Ts;
};

/** ADR-115 (migration 066): a recurring task series over any task provider. */
export type TaskRecurrenceRow = {
  id: string;
  workspace_id: string;
  created_by: string;
  provider_key: string;
  connection_id: string;
  provider_list_id: string;
  current_task_id: string;
  rrule: string;
  dtstart: string;
  occurrence_date: string;
  occurrences: number;
  timezone: string;
  template: Json;
  status: "active" | "ended";
  ended_at: Ts | null;
  created_at: Ts;
  updated_at: Ts;
};

export type LabelAssignmentRow = {
  id: string;
  workspace_id: string;
  label_id: string;
  task_id: string | null;
  enrichment_id: string | null;
  /** ADR-051 (migration 038). */
  list_item_id?: string | null;
  created_at: Ts;
};

export type ActionRow = {
  id: string;
  workspace_id: string;
  user_id: string;
  ai_run_id: string | null;
  tool_name: string;
  capability_key: string;
  operation: string;
  provider_key: string | null;
  connection_id: string | null;
  target_type: string | null;
  target_id: string | null;
  risk_level: "low" | "medium" | "high" | "critical";
  origin: "ai" | "user_ui" | "schedule" | "system" | "external";
  status:
    | "proposed"
    | "waiting_for_clarification"
    | "waiting_for_approval"
    | "executing"
    | "completed"
    | "failed"
    | "cancelled"
    | "expired"
    | "unknown_outcome";
  input_snapshot: Json;
  input_hash: string;
  idempotency_key: string | null;
  result_reference: Json | null;
  error_code: string | null;
  created_at: Ts;
  executed_at: Ts | null;
  updated_at: Ts;
};

export type ToolExecutionRow = {
  id: string;
  workspace_id: string;
  user_id: string;
  action_id: string | null;
  ai_run_id: string | null;
  tool_name: string;
  provider_key: string | null;
  connection_id: string | null;
  status: "succeeded" | "failed" | "approval_required" | "clarification_required" | "rejected";
  latency_ms: number | null;
  error_code: string | null;
  result_metadata: Json;
  started_at: Ts;
  completed_at: Ts;
  created_at: Ts;
};

export type ApprovalRow = {
  id: string;
  workspace_id: string;
  user_id: string;
  action_id: string;
  capability_key: string;
  operation: string;
  provider_key: string | null;
  connection_id: string | null;
  risk_level: "low" | "medium" | "high" | "critical";
  payload_snapshot: Json;
  payload_hash: string;
  summary: string;
  reason: string;
  status: "pending" | "approved" | "rejected" | "expired" | "cancelled" | "superseded";
  expires_at: Ts | null;
  created_at: Ts;
  resolved_at: Ts | null;
  resolved_by_user_id: string | null;
};

export type NotificationRow = {
  id: string;
  workspace_id: string;
  user_id: string;
  notification_type: string;
  title: string;
  content: string | null;
  priority: "low" | "normal" | "high";
  source_type: string | null;
  source_id: string | null;
  action_url: string | null;
  read_at: Ts | null;
  created_at: Ts;
  expires_at: Ts | null;
  metadata: Json;
};

export type AuditEventRow = {
  id: string;
  workspace_id: string;
  user_id: string | null;
  event_type: string;
  resource_type: string | null;
  resource_id: string | null;
  action_id: string | null;
  provider_key: string | null;
  connection_id: string | null;
  approval_id: string | null;
  origin: "ai" | "user_ui" | "schedule" | "system" | "external";
  result: "success" | "failure" | "pending";
  metadata: Json;
  created_at: Ts;
};

export type OAuthStateRow = {
  id: string;
  state_hash: string;
  workspace_id: string;
  user_id: string;
  provider_key: string;
  capabilities: string[];
  connection_id: string | null;
  code_verifier_ciphertext: string;
  return_path: string;
  created_at: Ts;
  expires_at: Ts;
};

export type ConnectionSecretRow = {
  connection_id: string;
  workspace_id: string;
  provider_key: string;
  ciphertext: string;
  access_token_expires_at: Ts | null;
  /** One refresher at a time for single-use refresh tokens (migration 046). */
  refresh_lease_until: Ts | null;
  created_at: Ts;
  updated_at: Ts;
};

export type BackgroundJobStatus =
  | "queued"
  | "running"
  | "waiting"
  | "waiting_for_approval"
  | "completed"
  | "completed_with_warning"
  | "failed"
  | "cancelled";

export type BackgroundJobRow = {
  id: string;
  workspace_id: string;
  user_id: string | null;
  job_type: "schedule.run" | "structured.bulk";
  input: Json | null;
  status: BackgroundJobStatus;
  progress_current: number | null;
  progress_total: number | null;
  progress_message: string | null;
  runtime_provider: string;
  runtime_job_id: string | null;
  attempts: number;
  result_reference: Json | null;
  error_code: string | null;
  error_message: string | null;
  started_at: Ts | null;
  completed_at: Ts | null;
  created_at: Ts;
  updated_at: Ts;
};

export type ScheduleRow = {
  id: string;
  workspace_id: string;
  created_by_user_id: string;
  name: string;
  schedule_type: "one_time" | "recurring";
  status: "active" | "paused" | "needs_attention" | "completed" | "archived";
  timezone: string;
  schedule_definition: Json;
  action_type: "morning_brief";
  configuration: Json;
  capabilities: string[];
  instructions: string | null;
  delivery_config: Json;
  approval_behavior: "policy";
  next_run_at: Ts | null;
  last_run_at: Ts | null;
  runtime_reference: string | null;
  created_at: Ts;
  updated_at: Ts;
  archived_at: Ts | null;
};

export type ScheduleRunStatus =
  | "queued"
  | "running"
  | "waiting_for_approval"
  | "completed"
  | "completed_with_warning"
  | "failed"
  | "cancelled"
  | "missed"
  | "skipped";

export type ScheduleRunRow = {
  id: string;
  workspace_id: string;
  schedule_id: string;
  background_job_id: string | null;
  trigger: "scheduled" | "manual";
  status: ScheduleRunStatus;
  scheduled_for: Ts;
  started_at: Ts | null;
  completed_at: Ts | null;
  approval_id: string | null;
  result_id: string | null;
  warnings: Json;
  error_code: string | null;
  error_message: string | null;
  runtime_metadata: Json;
  created_at: Ts;
};

export type ScheduledResultRow = {
  id: string;
  workspace_id: string;
  user_id: string;
  schedule_id: string;
  schedule_run_id: string;
  result_type: "morning_brief";
  title: string;
  content: Json;
  artifact_reference: string | null;
  read_at: Ts | null;
  metadata: Json;
  /** The run's conversation (ADR-041); null for results from before it. */
  conversation_id: string | null;
  created_at: Ts;
};

type NativeSource = "user_ui" | "ai" | "schedule" | "import" | "system";

export type HabitRow = {
  id: string;
  workspace_id: string;
  name: string;
  description: string | null;
  frequency_type: "daily" | "weekly" | "specific_days";
  target_value: number;
  unit: string | null;
  preferred_days: number[];
  active: boolean;
  start_date: string;
  metadata: Json;
  source: NativeSource;
  created_by_user_id: string | null;
  created_at: Ts;
  updated_at: Ts;
  archived_at: Ts | null;
};

export type HabitEntryRow = {
  id: string;
  workspace_id: string;
  habit_id: string;
  entry_date: string;
  value: number;
  status: "done" | "skipped";
  notes: string | null;
  source: NativeSource;
  created_at: Ts;
  updated_at: Ts;
};

export type NutritionFoodRow = {
  id: string;
  workspace_id: string;
  kind: "custom" | "external";
  source: "user" | "usda" | "off" | "label";
  source_ref: string | null;
  name: string;
  brand: string | null;
  barcode: string | null;
  base_unit: "g" | "ml";
  nutrients: Json;
  servings: Json;
  density: number | null;
  meta: Json;
  favorite: boolean;
  created_at: Ts;
  updated_at: Ts;
  archived_at: Ts | null;
};

export type NutritionEntryRow = {
  id: string;
  workspace_id: string;
  entry_date: string;
  logged_time: string | null;
  meal: string;
  food_id: string | null;
  name: string;
  brand: string | null;
  quantity: number;
  unit: string;
  amount: number;
  base_unit: "g" | "ml";
  nutrients: Json;
  estimated: boolean;
  food_source: "user" | "usda" | "off" | "label";
  note: string | null;
  source: NativeSource;
  client_key: string | null;
  created_at: Ts;
  updated_at: Ts;
};

export type NutritionWaterRow = {
  id: string;
  workspace_id: string;
  entry_date: string;
  ml: number;
  source: NativeSource;
  client_key: string | null;
  created_at: Ts;
};

export type NutritionDayRow = {
  workspace_id: string;
  day: string;
  status: "complete" | "reopened";
  notes: Json;
  updated_at: Ts;
};

export type NutritionTargetRow = {
  id: string;
  workspace_id: string;
  effective_from: string;
  targets: Json;
  created_at: Ts;
};

export type GoalRow = {
  id: string;
  workspace_id: string;
  title: string;
  description: string | null;
  status: "active" | "completed" | "paused" | "cancelled";
  target_date: string | null;
  progress_type: "binary" | "numeric" | "percentage";
  progress_mode: "manual" | "linked" | "hybrid";
  start_value: number | null;
  current_value: number | null;
  target_value: number | null;
  direction: "increase" | "decrease";
  metric: string | null;
  parent_goal_id: string | null;
  /** ADR-055 (migration 042): absent before it. */
  icon?: string | null;
  area?: string | null;
  period_start?: string | null;
  period_end?: string | null;
  currency?: string | null;
  completed_at: Ts | null;
  source: NativeSource;
  created_by_user_id: string | null;
  created_at: Ts;
  updated_at: Ts;
  archived_at: Ts | null;
};

export type GoalLinkRow = {
  id: string;
  workspace_id: string;
  goal_id: string;
  resource_type: "habit" | "task" | "goal" | "note" | "vision" | "entity";
  resource_id: string;
  relationship_type: "supports" | "milestone" | "related";
  created_at: Ts;
};

/** ADR-055 (migration 042). */
export type VisionRow = {
  id: string;
  workspace_id: string;
  title: string;
  description: string | null;
  icon: string | null;
  area: string | null;
  status: "active" | "achieved" | "archived";
  achieved_at: Ts | null;
  source: NativeSource;
  created_by_user_id: string | null;
  created_at: Ts;
  updated_at: Ts;
};

/** Append-only progress history (ADR-055, migration 042). */
export type GoalProgressEventRow = {
  id: string;
  workspace_id: string;
  goal_id: string;
  previous_value: number | null;
  new_value: number | null;
  source_type: "manual" | "habit" | "task" | "integration" | "system";
  source_id: string | null;
  note: string | null;
  occurred_at: Ts;
  created_by_user_id: string | null;
};

/** ADR-056 (migration 043): which Knowledge Spaces a note belongs to. */
export type NoteKnowledgeSpaceRow = {
  id: string;
  workspace_id: string;
  note_id: string;
  space_id: string;
  created_at: Ts;
};

/** ADR-088 (migration 054): a workspace's labels for notes. */
export type NoteTagRow = {
  id: string;
  workspace_id: string;
  name: string;
  color: "gray" | "red" | "orange" | "amber" | "green" | "teal" | "blue" | "violet" | "pink";
  created_by_user_id: string | null;
  created_at: Ts;
  updated_at: Ts;
};

export type NoteTagLinkRow = {
  note_id: string;
  tag_id: string;
  workspace_id: string;
  created_at: Ts;
};

/** ADR-056 (migration 043): other Spaces that may retrieve one knowledge item. */
export type KnowledgeItemSpaceRow = {
  id: string;
  workspace_id: string;
  knowledge_item_id: string;
  space_id: string;
  created_at: Ts;
};

export type ListRow = {
  id: string;
  workspace_id: string;
  name: string;
  description: string | null;
  status: "active" | "archived";
  source: NativeSource;
  created_by_user_id: string | null;
  created_at: Ts;
  updated_at: Ts;
  archived_at: Ts | null;
  /** ADR-051 (migration 038). Optional in reads so a database without it still works. */
  position?: number | null;
  icon?: string | null;
  item_sort?: "manual" | "alpha" | "recent";
};

/** ADR-111 (migration 064): public SEPA catalog and per-person shopping links and alerts. */
/** ADR-112 (migration 065): ELISE's own application credentials (service role only). */
export type AppCredentialRow = {
  provider: string;
  secret_encrypted: string;
  updated_at: Ts;
};

export type ShoppingProductRow = {
  ean: string;
  name: string;
  brand: string | null;
  size_amount: number | null;
  size_unit: "g" | "ml" | "u" | null;
  search: string;
  last_seen: string;
  updated_at: Ts;
};

export type ShoppingIngestionRow = {
  id: string;
  dataset_date: string;
  source_file: string;
  status: "running" | "succeeded" | "failed";
  started_at: Ts;
  finished_at: Ts | null;
  stats: Json;
  error: string | null;
};

export type ShoppingPriceHistoryRow = {
  ean: string;
  region: string;
  chain_id: string;
  chain_name: string;
  observed_on: string;
  list_cents: number;
};

export type ListItemProductRow = {
  list_item_id: string;
  workspace_id: string;
  ean: string;
  quantity: number;
  match_method: "barcode" | "confirmed";
  created_by_user_id: string | null;
  created_at: Ts;
  updated_at: Ts;
};

export type ShoppingPriceAlertRow = {
  id: string;
  workspace_id: string;
  user_id: string;
  ean: string;
  product_name: string;
  region: string;
  threshold_cents: number;
  chains: string[] | null;
  status: "active" | "paused";
  state: "armed" | "triggered";
  last_check: "hold" | "fire" | "rearm" | "stale" | "no_data" | null;
  last_checked_at: Ts | null;
  last_best_cents: number | null;
  last_best_chain: string | null;
  last_quote_date: string | null;
  triggered_at: Ts | null;
  created_at: Ts;
  updated_at: Ts;
};

export type ListItemRow = {
  id: string;
  workspace_id: string;
  list_id: string;
  content: string;
  checked: boolean;
  position: number;
  notes: string | null;
  source: NativeSource;
  created_at: Ts;
  updated_at: Ts;
  archived_at: Ts | null;
  /** ADR-051 (migration 038). */
  checked_at?: Ts | null;
};

export type NoteRow = {
  id: string;
  workspace_id: string;
  title: string;
  content: string;
  space_id: string | null;
  status: "active" | "archived";
  source: NativeSource;
  created_by_user_id: string | null;
  created_at: Ts;
  updated_at: Ts;
  archived_at: Ts | null;
};

export type KnowledgeSpaceRow = {
  context: string | null;
  id: string;
  workspace_id: string;
  parent_space_id: string | null;
  name: string;
  description: string | null;
  icon: string | null;
  color: string | null;
  status: "active" | "archived";
  /** ADR-047: "general" is the workspace's one General Knowledge Space (by identity, not name). */
  kind: "standard" | "general";
  created_by_user_id: string | null;
  created_at: Ts;
  updated_at: Ts;
  archived_at: Ts | null;
};

export type KnowledgeSourceRow = {
  id: string;
  workspace_id: string;
  space_id: string;
  provider_key: string;
  connection_id: string | null;
  source_type: "upload" | "google_drive" | "notion" | "note";
  /** Generated from source_type (ADR-046): uploads/notes are indexed, Drive/Notion read live. */
  access_mode: "native_indexed" | "external_live";
  display_name: string;
  source_url: string | null;
  configuration: Json;
  status: "idle" | "syncing" | "ready" | "needs_attention" | "disconnected" | "archived";
  last_synced_at: Ts | null;
  next_sync_at: Ts | null;
  last_error_code: string | null;
  created_by_user_id: string | null;
  created_at: Ts;
  updated_at: Ts;
  archived_at: Ts | null;
};

export type KnowledgeItemRow = {
  id: string;
  workspace_id: string;
  space_id: string;
  source_id: string;
  item_type:
    | "file"
    | "drive_file"
    | "google_doc"
    | "google_sheet"
    | "google_slides"
    | "notion_page"
    | "notion_database_page"
    | "note";
  external_id: string;
  title: string;
  /** The user's description of the document (migration 068). */
  description: string | null;
  source_url: string | null;
  mime_type: string | null;
  status: "queued" | "processing" | "ready" | "needs_attention" | "failed" | "removed" | "archived";
  status_detail: string | null;
  error_code: string | null;
  current_version_id: string | null;
  external_modified_at: Ts | null;
  last_synced_at: Ts | null;
  metadata: Json;
  created_by_user_id: string | null;
  created_at: Ts;
  updated_at: Ts;
  archived_at: Ts | null;
};

export type KnowledgeVersionRow = {
  id: string;
  workspace_id: string;
  knowledge_item_id: string;
  version_number: number;
  source_revision: string | null;
  content_hash: string | null;
  storage_path: string | null;
  size_bytes: number | null;
  mime_type: string | null;
  extracted_text: string | null;
  status: "pending" | "processing" | "ready" | "failed" | "unchanged" | "superseded";
  parser_version: string | null;
  chunking_version: string | null;
  embedding_model: string | null;
  chunk_count: number;
  is_current: boolean;
  runtime_job_id: string | null;
  error_code: string | null;
  metadata: Json;
  created_at: Ts;
  processed_at: Ts | null;
  /** ADR-036: the worker's last sign of life. */
  heartbeat_at?: Ts | null;
};

export type KnowledgeChunkRow = {
  id: string;
  workspace_id: string;
  space_id: string;
  source_id: string;
  knowledge_item_id: string;
  version_id: string;
  chunk_index: number;
  content: string;
  heading_path: string[];
  page_number: number | null;
  token_count: number;
  /** pgvector literal "[0.1,0.2,…]". */
  embedding: string | null;
  embedding_model: string | null;
  metadata: Json;
  created_at: Ts;
};

export type KnowledgeSyncRunRow = {
  id: string;
  workspace_id: string;
  source_id: string;
  trigger: "scheduled" | "manual" | "initial";
  status: "queued" | "running" | "completed" | "completed_with_warning" | "failed" | "cancelled";
  runtime_job_id: string | null;
  started_at: Ts | null;
  completed_at: Ts | null;
  items_discovered: number;
  items_created: number;
  items_updated: number;
  items_removed: number;
  items_failed: number;
  error_code: string | null;
  created_at: Ts;
  /** ADR-036: the worker's last sign of life. */
  heartbeat_at?: Ts | null;
};

type Source = "user_ui" | "ai" | "schedule" | "import" | "system";

export type FinanceSettingsRow = {
  workspace_id: string;
  default_currency: string | null;
  reporting_currency: string | null;
  /** ADR-087 (migration 053). */
  default_account_id?: string | null;
  created_at: Ts;
  updated_at: Ts;
};

export type FinanceAccountRow = {
  id: string;
  workspace_id: string;
  name: string;
  account_type:
    | "cash"
    | "bank"
    | "credit_card"
    | "debit_card"
    | "digital_wallet"
    | "business"
    | "investment"
    | "debt"
    | "other";
  currency: string | null;
  status: "active" | "archived";
  metadata: Json;
  source: Source;
  created_by_user_id: string | null;
  created_at: Ts;
  updated_at: Ts;
  archived_at: Ts | null;
  /** ADR-052 (migration 039). Optional in reads so a database without it still works. */
  default_book_id?: string | null;
  /** ADR-101 (migration 059): numeric read as text; optional until it is applied. */
  opening_balance?: string;
  opening_balance_date?: string | null;
  opening_balance_set_at?: Ts | null;
};

export type FinanceBookRow = {
  id: string;
  workspace_id: string;
  name: string;
  book_type: "personal" | "business" | "other";
  icon: string | null;
  description: string | null;
  reporting_currency: string | null;
  is_default: boolean;
  status: "active" | "archived";
  created_at: Ts;
  updated_at: Ts;
  archived_at: Ts | null;
};

export type FinanceBudgetRow = {
  id: string;
  workspace_id: string;
  book_id: string | null;
  /** ADR-087 (migration 055). */
  book_ids?: string[];
  /** Legacy single category; the link table holds every category (migration 052). */
  category_id: string | null;
  name?: string | null;
  icon?: string | null;
  subcategory: string | null;
  period: "monthly";
  currency: string;
  amount: string;
  status: "active" | "archived";
  created_at: Ts;
  updated_at: Ts;
  archived_at: Ts | null;
};

export type FinanceBudgetCategoryRow = {
  budget_id: string;
  category_id: string;
  workspace_id: string;
};

export type FinanceFxRateRow = {
  id: string;
  workspace_id: string;
  from_currency: string;
  to_currency: string;
  rate: string;
  effective_date: string;
  note: string | null;
  created_at: Ts;
  updated_at: Ts;
};

export type FinanceCategoryRow = {
  id: string;
  workspace_id: string;
  parent_category_id: string | null;
  name: string;
  category_type: "income" | "expense" | "both";
  status: "active" | "archived";
  source: Source;
  created_at: Ts;
  updated_at: Ts;
  archived_at: Ts | null;
  /** ADR-052: empty = every Book. */
  book_ids?: string[];
  /** ADR-054 (migration 041). */
  icon?: string | null;
};

/** `amount` is numeric: always read as text (`amount::text`) and written as a decimal string. */
export type FinanceTransactionRow = {
  id: string;
  workspace_id: string;
  transaction_type: "income" | "expense" | "transfer";
  amount: string;
  currency: string;
  transaction_date: string;
  description: string | null;
  counterparty: string | null;
  account_id: string | null;
  category_id: string | null;
  subcategory: string | null;
  payment_method: string | null;
  project: string | null;
  entity_id: string | null;
  status: "completed" | "pending" | "cancelled";
  notes: string | null;
  source: Source;
  import_id: string | null;
  import_row_number: number | null;
  external_reference: string | null;
  fingerprint: string;
  created_by_user_id: string | null;
  created_at: Ts;
  updated_at: Ts;
  archived_at: Ts | null;
  /** ADR-052 (migration 039). */
  book_id?: string | null;
  to_account_id?: string | null;
  receipt?: string | null;
  /** ADR-083 (migration 052): combined movements. */
  merged_into_transaction_id?: string | null;
  merged_at?: Ts | null;
  merged_source_count?: number | null;
  /** ADR-087 (migration 053): every Ámbito; book_id is its first. */
  book_ids?: string[];
  /** ADR-089 (migration 056): a cross-currency transfer's received side. */
  to_amount?: string | null;
  to_currency?: string | null;
};

export type ImportRow = {
  id: string;
  workspace_id: string;
  import_type: "finance_transactions";
  source_type: "csv" | "xlsx" | "google_sheets";
  source_reference: string;
  source_label: string | null;
  connection_id: string | null;
  file_path: string | null;
  file_hash: string | null;
  status:
    "uploading" | "uploaded" | "importing" | "completed" | "failed" | "rolled_back" | "cancelled";
  mapping_config: Json;
  total_rows: number;
  valid_rows: number;
  invalid_rows: number;
  duplicate_rows: number;
  imported_rows: number;
  error_code: string | null;
  runtime_job_id: string | null;
  created_by_user_id: string | null;
  started_at: Ts | null;
  completed_at: Ts | null;
  rolled_back_at: Ts | null;
  created_at: Ts;
  updated_at: Ts;
};

export type ImportRowRow = {
  id: string;
  workspace_id: string;
  import_id: string;
  source_row_number: number;
  raw_data: Json;
  normalized_data: Json | null;
  status: "imported" | "invalid" | "duplicate";
  error_details: Json | null;
  created_resource_type: string | null;
  created_resource_id: string | null;
  created_at: Ts;
};

export type FinanceSourceRow = {
  id: string;
  workspace_id: string;
  source_type: "google_sheets";
  connection_id: string | null;
  display_name: string;
  spreadsheet_id: string;
  sheet_id: number;
  sheet_title: string;
  mapping_config: Json;
  include_in_totals: boolean;
  status: "idle" | "syncing" | "ready" | "needs_attention" | "disconnected" | "archived";
  row_count: number;
  invalid_rows: number;
  last_synced_at: Ts | null;
  last_error_code: string | null;
  next_sync_at: Ts | null;
  sync_started_at: Ts | null;
  runtime_job_id: string | null;
  created_by_user_id: string | null;
  created_at: Ts;
  updated_at: Ts;
  archived_at: Ts | null;
  /** ADR-052: the Book a connected sheet's rows belong to. */
  book_id?: string | null;
};

export type FinanceSourceRowRow = {
  id: string;
  workspace_id: string;
  source_id: string;
  row_key: string;
  row_number: number;
  transaction_type: "income" | "expense" | "transfer";
  amount: string;
  currency: string;
  transaction_date: string;
  description: string | null;
  counterparty: string | null;
  account_name: string | null;
  category_name: string | null;
  subcategory: string | null;
  payment_method: string | null;
  project: string | null;
  status: "completed" | "pending" | "cancelled";
  notes: string | null;
  fingerprint: string;
  created_at: Ts;
  updated_at: Ts;
};

export type StructuredSourceRow = {
  id: string;
  workspace_id: string;
  connection_id: string | null;
  provider_key: "notion";
  database_id: string;
  data_source_id: string;
  name: string;
  context: string | null;
  semantic_type: "generic" | "habits";
  schema_fingerprint: string;
  schema_snapshot: Json;
  field_mappings: Json;
  allow_read: boolean;
  allow_create: boolean;
  allow_update: boolean;
  allow_archive: boolean;
  status: "active" | "needs_attention" | "paused" | "archived";
  schema_issues: Json;
  schema_checked_at: Ts | null;
  url: string | null;
  created_by_user_id: string | null;
  created_at: Ts;
  updated_at: Ts;
  archived_at: Ts | null;
};

export type InteractionSessionRow = {
  id: string;
  workspace_id: string;
  user_id: string;
  modality: "text" | "voice" | "proactive" | "live";
  conversation_id: string | null;
  title: string | null;
  summary: string | null;
  topics: string[];
  status: "active" | "archived";
  started_at: Ts;
  last_activity_at: Ts;
  indexed_through: Ts | null;
  summarized_turns: number;
  index_version: number;
  metadata: Json;
  /** ADR-107 (migration 062): what memory learning has read, and a run in progress. */
  memory_learned_through: Ts | null;
  memory_learning_at: Ts | null;
  created_at: Ts;
  updated_at: Ts;
};

export type InteractionTurnRow = {
  id: string;
  workspace_id: string;
  session_id: string;
  role: "user" | "assistant" | "tool" | "surface";
  modality: "text" | "voice";
  content: string;
  occurred_at: Ts;
  metadata: Json;
  created_at: Ts;
};

export type RecallChunkRow = {
  id: string;
  workspace_id: string;
  user_id: string;
  session_id: string;
  chunk_index: number;
  source_ids: string[];
  started_at: Ts;
  ended_at: Ts;
  modality: string;
  content: string;
  content_hash: string;
  topics: string[];
  embedding: string | null;
  embedding_model: string | null;
  created_at: Ts;
};

export type LiveWorkspaceRow = {
  id: string;
  workspace_id: string;
  user_id: string;
  conversation_id: string | null;
  session_id: string | null;
  intent: Json | null;
  surfaces: Json;
  focus_id: string | null;
  turn: number;
  next_handle: number;
  version: number;
  updated_at: Ts;
  expires_at: Ts;
  created_at: Ts;
  context_profile_id: string | null;
  context_turn: number;
};

type ContextKindCol = "study" | "client" | "project" | "work" | "custom";

export type ContextProfileRow = {
  id: string;
  workspace_id: string;
  kind: ContextKindCol;
  name: string;
  name_key: string;
  description: string | null;
  aliases: string[];
  icon: string | null;
  accent: string | null;
  status: "active" | "archived";
  instructions: string | null;
  study_target_date: string | null;
  study_objective: string | null;
  study_level: string | null;
  /** The Section this profile belongs to (ADR-018), or null for a standalone profile. */
  knowledge_space_id: string | null;
  source: "user_ui" | "ai" | "system";
  created_by_user_id: string | null;
  created_at: Ts;
  updated_at: Ts;
  archived_at: Ts | null;
};

export type ContextLinkRow = {
  id: string;
  workspace_id: string;
  context_profile_id: string;
  link_type: string;
  resource_id: string | null;
  value: string | null;
  label: string;
  confirmed: boolean;
  source: "user_ui" | "ai" | "system";
  metadata: Json;
  created_at: Ts;
};

export type EntityRow = {
  id: string;
  workspace_id: string;
  entity_type: "person" | "organization";
  name: string;
  name_key: string;
  aliases: string[];
  emails: string[];
  domains: string[];
  organization_id: string | null;
  source: "user_ui" | "ai" | "system";
  confirmed: boolean;
  metadata: Json;
  created_at: Ts;
  updated_at: Ts;
  archived_at: Ts | null;
};

export type ContextInteractionRow = {
  id: string;
  workspace_id: string;
  user_id: string;
  context_profile_id: string;
  conversation_id: string | null;
  session_id: string | null;
  source: "activated" | "study" | "meeting" | "backfill";
  first_at: Ts;
  last_at: Ts;
};

export type StudyConceptRow = {
  id: string;
  workspace_id: string;
  user_id: string;
  context_profile_id: string;
  label: string;
  label_key: string;
  summary: string | null;
  source_refs: Json;
  status: "not_reviewed" | "learning" | "understood" | "needs_review";
  score: number;
  attempts: number;
  last_assessment: "strong" | "partial" | "needs_review" | null;
  last_reviewed_at: Ts | null;
  created_at: Ts;
  updated_at: Ts;
};

export type StudySessionRow = {
  id: string;
  workspace_id: string;
  user_id: string;
  context_profile_id: string;
  conversation_id: string | null;
  session_id: string | null;
  mode: "review" | "oral_exam" | "quiz";
  status: "active" | "completed" | "abandoned";
  scope: Json;
  preferences: Json;
  current: Json | null;
  question_count: number;
  summary: Json | null;
  /** The question log (migration 069); absent on a database without it. */
  log?: Json;
  started_at: Ts;
  last_activity_at: Ts;
  ended_at: Ts | null;
};

export type StudyAttemptRow = {
  id: string;
  workspace_id: string;
  user_id: string;
  study_session_id: string;
  concept_id: string | null;
  concept_label: string;
  question: string;
  answer: string;
  assessment: "strong" | "partial" | "needs_review";
  feedback: Json;
  hints_used: number;
  source_refs: Json;
  created_at: Ts;
};

export type ShortcutRow = {
  id: string;
  workspace_id: string;
  user_id: string;
  name: string;
  description: string | null;
  enabled: boolean;
  trigger_phrases: string[];
  phrase_keys: string[];
  language: "es" | "en" | null;
  steps: Json;
  context_profile_id: string | null;
  requires_confirmation: boolean;
  last_run_at: Ts | null;
  run_count: number;
  created_at: Ts;
  updated_at: Ts;
};

export type MethodRow = {
  id: string;
  workspace_id: string;
  space_id: string | null;
  name: string;
  description: string;
  instructions: string;
  hints: string[];
  platforms: ("web" | "desktop" | "mobile")[];
  status: "active" | "archived";
  version: number;
  change_summary: string;
  change_source:
    "user_ui" | "ai_explicit" | "ai_correction" | "ai_suggestion" | "import" | "restore";
  change_ref: Json;
  created_by_user_id: string | null;
  updated_by_user_id: string | null;
  created_at: Ts;
  updated_at: Ts;
  archived_at: Ts | null;
};

export type MethodVersionRow = {
  id: string;
  workspace_id: string;
  method_id: string;
  version: number;
  name: string;
  description: string;
  instructions: string;
  hints: string[];
  platforms: string[];
  space_id: string | null;
  change_summary: string;
  change_source: MethodRow["change_source"];
  change_ref: Json;
  created_by_user_id: string | null;
  created_at: Ts;
};

export type MethodReferenceRow = {
  id: string;
  workspace_id: string;
  method_id: string;
  kind: "reference" | "example" | "template";
  title: string;
  content: string | null;
  mime_type: string | null;
  source_type: "chat_attachment" | "knowledge_item" | "text";
  attachment_id: string | null;
  knowledge_item_id: string | null;
  created_by_user_id: string | null;
  created_at: Ts;
};

export type MethodUseRow = {
  id: string;
  workspace_id: string;
  user_id: string;
  method_id: string;
  method_version: number;
  scope: "global" | "space" | "section";
  origin: "chat" | "voice" | "schedule";
  reason: string;
  ai_run_id: string | null;
  schedule_id: string | null;
  tools: string[];
  status: "completed" | "failed";
  created_at: Ts;
};

// ── ELISE Home (ADR-079) ─────────────────────────────────────────────────────

export type HomeRow = {
  id: string;
  workspace_id: string;
  name: string;
  timezone: string | null;
  created_by_user_id: string | null;
  created_at: Ts;
  updated_at: Ts;
};

export type HomeHubRow = {
  id: string;
  workspace_id: string;
  home_id: string;
  name: string;
  provider: "home_assistant";
  host_kind: "desktop" | "service" | "hardware";
  runtime_state: "initializing" | "ready" | "error";
  token_prefix: string;
  last_seen_at: Ts | null;
  provider_connected: boolean;
  agent_version: string | null;
  protocol_version: number | null;
  provider_version: string | null;
  last_sync_at: Ts | null;
  revoked_at: Ts | null;
  /** The ELISE Desktop installation hosting this hub (ADR-081), when known. */
  installation_id: string | null;
  created_at: Ts;
  updated_at: Ts;
};

export type DesktopInstallationRow = {
  id: string;
  user_id: string;
  workspace_id: string;
  installation_id: string;
  name: string;
  platform: "windows" | "macos" | "linux";
  desktop_version: string | null;
  bridge_protocol_version: number | null;
  capabilities: string[];
  last_seen_at: Ts | null;
  revoked_at: Ts | null;
  /** ELISE Home on that computer (migration 051). */
  home_enabled: boolean;
  home_runtime_phase: string | null;
  home_runtime_progress: number | null;
  created_at: Ts;
  updated_at: Ts;
};

export type DesktopAuthCodeRow = {
  code_hash: string;
  challenge: string;
  user_id: string;
  workspace_id: string;
  installation_id: string;
  expires_at: Ts;
  used_at: Ts | null;
  created_at: Ts;
};

/** ADR-142: connected apps (ChatGPT, Claude…). Codes and tokens are server-only, stored hashed. */
export type OAuthAuthorizationCodeRow = {
  code_hash: string;
  client_id: string;
  client_name: string;
  redirect_uri: string;
  code_challenge: string;
  scopes: string[];
  resource: string;
  user_id: string;
  workspace_id: string;
  expires_at: Ts;
  used_at: Ts | null;
  created_at: Ts;
};

export type OAuthGrantRow = {
  id: string;
  user_id: string;
  workspace_id: string;
  client_id: string;
  client_name: string;
  client_host: string;
  scopes: string[];
  resource: string;
  session_ciphertext: string | null;
  session_version: number;
  created_at: Ts;
  last_used_at: Ts | null;
  revoked_at: Ts | null;
  revoked_reason: "user" | "replaced" | "refresh_reuse" | "session_lost" | null;
};

export type OAuthTokenRow = {
  token_hash: string;
  grant_id: string;
  kind: "access" | "refresh";
  expires_at: Ts;
  used_at: Ts | null;
  created_at: Ts;
};

export type HomeHubCredentialRow = { hub_id: string; token_hash: string; created_at: Ts };

export type HomePairingCodeRow = {
  id: string;
  workspace_id: string;
  home_id: string;
  code_hash: string;
  expires_at: Ts;
  used_at: Ts | null;
  created_by_user_id: string | null;
  created_at: Ts;
};

export type HomeRoomRow = {
  id: string;
  workspace_id: string;
  home_id: string;
  provider_area_id: string | null;
  name: string;
  display_name: string | null;
  icon: string | null;
  aliases: string[];
  favorite: boolean;
  created_at: Ts;
  updated_at: Ts;
};

export type HomeDeviceRow = {
  id: string;
  workspace_id: string;
  home_id: string;
  /** Null only for cloud devices (ADR-119, provider_key 'tuya:…'). */
  hub_id: string | null;
  provider_key: string;
  provider_device_id: string | null;
  provider_entity_ids: string[];
  name: string;
  display_name: string | null;
  aliases: string[];
  room_id: string | null;
  room_override: boolean;
  device_type:
    | "light"
    | "switch"
    | "climate"
    | "fan"
    | "humidifier"
    | "media_player"
    | "sensor"
    | "ir_controller";
  capabilities: Json;
  state: Json;
  available: boolean;
  state_updated_at: Ts | null;
  favorite: boolean;
  hidden: boolean;
  removed_at: Ts | null;
  /** ADR-103 (migration 060): null = found on the network, not added by the person yet. */
  added_at?: Ts | null;
  created_at: Ts;
  updated_at: Ts;
};

export type HomeGroupRow = {
  id: string;
  workspace_id: string;
  home_id: string;
  name: string;
  aliases: string[];
  device_ids: string[];
  created_at: Ts;
  updated_at: Ts;
};

export type HomeSceneRow = {
  id: string;
  workspace_id: string;
  home_id: string;
  name: string;
  icon: string | null;
  aliases: string[];
  actions: Json;
  favorite: boolean;
  created_at: Ts;
  updated_at: Ts;
};

export type HomeCommandRow = {
  id: string;
  workspace_id: string;
  home_id: string;
  hub_id: string;
  device_id: string;
  actions: Json;
  status: "queued" | "delivered" | "executing" | "succeeded" | "failed" | "expired" | "cancelled";
  origin: "user_ui" | "ai" | "schedule" | "system";
  risk: "low" | "medium" | "high";
  idempotency_key: string | null;
  created_by_user_id: string | null;
  created_at: Ts;
  expires_at: Ts;
  delivered_at: Ts | null;
  finished_at: Ts | null;
  error_code: string | null;
  result: Json | null;
};

/** Alarms (ADR-100, migration 058). */
export type AlarmRow = {
  id: string;
  workspace_id: string;
  user_id: string;
  label: string | null;
  local_time: string;
  local_date: string | null;
  weekdays: number[];
  timezone: string;
  enabled: boolean;
  sound: string | null;
  snooze_minutes: number;
  destinations: Json;
  state: "scheduled" | "ringing" | "snoozed" | "done" | "off";
  next_fire_at: Ts | null;
  snoozed_until: Ts | null;
  version: number;
  created_from_conversation_id: string | null;
  created_from_session_id: string | null;
  created_at: Ts;
  updated_at: Ts;
};

export type AlarmOccurrenceRow = {
  id: string;
  alarm_id: string;
  workspace_id: string;
  user_id: string;
  fire_at: Ts;
  status: "ringing" | "snoozed" | "dismissed" | "missed" | "expired";
  ringing_since: Ts | null;
  snoozed_until: Ts | null;
  rings: number;
  ended_at: Ts | null;
  receipts: Json;
  label: string | null;
  sound: string | null;
  destinations: Json;
  created_at: Ts;
  updated_at: Ts;
};

export type BrowserEndpointRow = {
  id: string;
  user_id: string;
  workspace_id: string;
  endpoint_id: string;
  name: string;
  last_seen_at: Ts | null;
  revoked_at: Ts | null;
  created_at: Ts;
  updated_at: Ts;
};

/** ADR-107 (migration 062): native memory. */
export type MemoryFactRow = {
  id: string;
  workspace_id: string;
  user_id: string;
  key: string;
  value: string;
  category:
    | "preference"
    | "fact"
    | "project"
    | "relationship"
    | "routine"
    | "goal"
    | "constraint"
    | "decision";
  provenance: "user_explicit" | "user_settings" | "tool_verified" | "inferred" | "unknown";
  certainty: number;
  status: "active" | "superseded";
  sources: string[];
  corroborations: number;
  observed_at: Ts;
  last_confirmed_at: Ts;
  extractor: string | null;
  extraction_ref: string | null;
  created_at: Ts;
  updated_at: Ts;
};

export type MemorySuppressionRow = {
  id: string;
  workspace_id: string;
  user_id: string;
  key_hash: string;
  value_hash: string;
  word_hashes: string[];
  print_version: number;
  created_at: Ts;
};

export type MemoryProfileRow = {
  workspace_id: string;
  user_id: string;
  version: number;
  lines: Json;
  extractor: string | null;
  generated_at: Ts;
};

export type MemorySpendRow = {
  id: string;
  workspace_id: string;
  user_id: string;
  kind: "extract" | "consolidate";
  job_ref: string;
  month: string;
  estimated_usd: number;
  actual_usd: number | null;
  status: "reserved" | "settled" | "released";
  created_at: Ts;
  settled_at: Ts | null;
};

export type AlarmSoundRow = {
  id: string;
  user_id: string;
  workspace_id: string;
  name: string;
  storage_path: string;
  mime_type: "audio/mpeg" | "audio/ogg" | "audio/wav" | "audio/mp4";
  size_bytes: number;
  duration_ms: number | null;
  created_at: Ts;
};

export type TimerRow = {
  id: string;
  workspace_id: string;
  user_id: string;
  kind: "timer" | "pomodoro" | "stopwatch";
  label: string | null;
  state: "running" | "paused" | "completed" | "cancelled";
  duration_ms: number;
  started_at: Ts | null;
  ends_at: Ts | null;
  remaining_ms: number | null;
  elapsed_ms: number;
  laps: number[];
  pomodoro: Json | null;
  version: number;
  completed_at: Ts | null;
  created_from_conversation_id: string | null;
  created_from_session_id: string | null;
  created_from_schedule_id: string | null;
  created_from_space_id: string | null;
  created_at: Ts;
  updated_at: Ts;
};

export type Database = {
  public: {
    Tables: {
      user_profiles: Table<UserProfileRow, "id">;
      workspaces: Table<WorkspaceRow, "name" | "owner_user_id">;
      workspace_members: Table<WorkspaceMemberRow, "workspace_id" | "user_id">;
      user_preferences: Table<UserPreferenceRow, "workspace_id" | "user_id" | "key" | "value_json">;
      /** The provider catalog (read-only for users; rows come from migrations). */
      provider_definitions: Table<ProviderDefinitionRow, "key" | "display_name" | "auth_type">;
      provider_connections: Table<
        ProviderConnectionRow,
        "workspace_id" | "provider_key" | "external_account_id" | "display_name"
      >;
      connection_capabilities: Table<
        ConnectionCapabilityRow,
        "workspace_id" | "connection_id" | "capability_key"
      >;
      capability_bindings: Table<
        CapabilityBindingRow,
        "workspace_id" | "capability_key" | "connection_id"
      >;
      conversations: Table<ConversationRow, "workspace_id" | "user_id">;
      web_usage: Table<
        { workspace_id: string; day: string; searches: number; fetches: number; updated_at: Ts },
        "workspace_id"
      >;
      live_workspaces: Table<LiveWorkspaceRow, "workspace_id" | "user_id">;
      usage_events: Table<UsageEventRow, "workspace_id" | "feature" | "operation" | "provider">;
      context_profiles: Table<ContextProfileRow, "workspace_id" | "kind" | "name" | "name_key">;
      shortcuts: Table<
        ShortcutRow,
        "workspace_id" | "user_id" | "name" | "trigger_phrases" | "phrase_keys" | "steps"
      >;
      methods: Table<
        MethodRow,
        "workspace_id" | "name" | "description" | "instructions" | "created_by_user_id"
      >;
      timers: Table<TimerRow, "workspace_id" | "user_id" | "kind" | "state">;
      alarms: Table<AlarmRow, "workspace_id" | "user_id" | "local_time" | "timezone">;
      alarm_occurrences: Table<
        AlarmOccurrenceRow,
        "alarm_id" | "workspace_id" | "user_id" | "fire_at" | "status"
      >;
      browser_endpoints: Table<BrowserEndpointRow, "user_id" | "workspace_id" | "endpoint_id">;
      memory_facts: Table<
        MemoryFactRow,
        "workspace_id" | "user_id" | "key" | "value" | "provenance"
      >;
      memory_suppressions: Table<
        MemorySuppressionRow,
        "workspace_id" | "user_id" | "key_hash" | "value_hash"
      >;
      memory_profiles: Table<MemoryProfileRow, "workspace_id" | "user_id">;
      memory_spend: Table<
        MemorySpendRow,
        "workspace_id" | "user_id" | "kind" | "job_ref" | "month" | "estimated_usd"
      >;
      alarm_sounds: Table<
        AlarmSoundRow,
        "user_id" | "workspace_id" | "name" | "storage_path" | "mime_type" | "size_bytes"
      >;
      homes: Table<HomeRow, "workspace_id" | "name">;
      home_hubs: Table<HomeHubRow, "workspace_id" | "home_id" | "token_prefix">;
      home_hub_credentials: Table<HomeHubCredentialRow, "hub_id" | "token_hash">;
      home_pairing_codes: Table<
        HomePairingCodeRow,
        "workspace_id" | "home_id" | "code_hash" | "expires_at"
      >;
      home_rooms: Table<HomeRoomRow, "workspace_id" | "home_id" | "name">;
      home_devices: Table<
        HomeDeviceRow,
        "workspace_id" | "home_id" | "provider_key" | "name" | "device_type"
      >;
      home_groups: Table<HomeGroupRow, "workspace_id" | "home_id" | "name">;
      home_scenes: Table<HomeSceneRow, "workspace_id" | "home_id" | "name">;
      home_commands: Table<
        HomeCommandRow,
        "workspace_id" | "home_id" | "hub_id" | "device_id" | "actions" | "expires_at"
      >;
      desktop_installations: Table<
        DesktopInstallationRow,
        "user_id" | "workspace_id" | "installation_id" | "platform"
      >;
      desktop_auth_codes: Table<
        DesktopAuthCodeRow,
        "code_hash" | "challenge" | "user_id" | "workspace_id" | "installation_id" | "expires_at"
      >;
      oauth_authorization_codes: Table<
        OAuthAuthorizationCodeRow,
        | "code_hash"
        | "client_id"
        | "client_name"
        | "redirect_uri"
        | "code_challenge"
        | "scopes"
        | "resource"
        | "user_id"
        | "workspace_id"
        | "expires_at"
      >;
      oauth_grants: Table<
        OAuthGrantRow,
        | "user_id"
        | "workspace_id"
        | "client_id"
        | "client_name"
        | "client_host"
        | "scopes"
        | "resource"
      >;
      oauth_tokens: Table<OAuthTokenRow, "token_hash" | "grant_id" | "kind" | "expires_at">;
      method_versions: Table<MethodVersionRow, "workspace_id" | "method_id" | "version">;
      method_references: Table<
        MethodReferenceRow,
        "workspace_id" | "method_id" | "kind" | "title" | "source_type" | "created_by_user_id"
      >;
      method_uses: Table<
        MethodUseRow,
        | "workspace_id"
        | "user_id"
        | "method_id"
        | "method_version"
        | "scope"
        | "origin"
        | "reason"
        | "status"
      >;
      context_links: Table<
        ContextLinkRow,
        "workspace_id" | "context_profile_id" | "link_type" | "label"
      >;
      entities: Table<EntityRow, "workspace_id" | "entity_type" | "name" | "name_key">;
      document_extractions: Table<
        DocumentExtractionRow,
        "workspace_id" | "content_hash" | "mime_type" | "method"
      >;
      chat_attachments: Table<
        ChatAttachmentRow,
        "id" | "workspace_id" | "user_id" | "name" | "mime_type" | "size_bytes" | "storage_path"
      >;
      interaction_knowledge_links: Table<
        InteractionKnowledgeLinkRow,
        "workspace_id" | "user_id" | "space_id" | "source"
      >;
      context_interactions: Table<
        ContextInteractionRow,
        "workspace_id" | "user_id" | "context_profile_id" | "source"
      >;
      study_concepts: Table<
        StudyConceptRow,
        "workspace_id" | "user_id" | "context_profile_id" | "label" | "label_key"
      >;
      study_sessions: Table<
        StudySessionRow,
        "workspace_id" | "user_id" | "context_profile_id" | "mode"
      >;
      study_attempts: Table<
        StudyAttemptRow,
        | "workspace_id"
        | "user_id"
        | "study_session_id"
        | "concept_label"
        | "question"
        | "answer"
        | "assessment"
      >;
      messages: Table<MessageRow, "conversation_id" | "workspace_id" | "role" | "content">;
      ai_runs: Table<AiRunRow, "workspace_id" | "user_id" | "ai_provider" | "model_key">;
      task_lists: Table<TaskListRow, "workspace_id" | "name">;
      tasks: Table<TaskRow, "workspace_id" | "title">;
      labels: Table<LabelRow, "workspace_id" | "name">;
      task_enrichments: Table<
        TaskEnrichmentRow,
        "workspace_id" | "provider_key" | "connection_id" | "provider_list_id" | "provider_task_id"
      >;
      label_assignments: Table<LabelAssignmentRow, "workspace_id" | "label_id">;
      task_recurrences: Table<
        TaskRecurrenceRow,
        | "workspace_id"
        | "created_by"
        | "provider_key"
        | "connection_id"
        | "current_task_id"
        | "rrule"
        | "dtstart"
        | "occurrence_date"
        | "timezone"
      >;
      actions: Table<
        ActionRow,
        | "workspace_id"
        | "user_id"
        | "tool_name"
        | "capability_key"
        | "operation"
        | "risk_level"
        | "origin"
        | "input_snapshot"
        | "input_hash"
      >;
      tool_executions: Table<
        ToolExecutionRow,
        "workspace_id" | "user_id" | "tool_name" | "status" | "started_at"
      >;
      approvals: Table<
        ApprovalRow,
        | "workspace_id"
        | "user_id"
        | "action_id"
        | "capability_key"
        | "operation"
        | "risk_level"
        | "payload_snapshot"
        | "payload_hash"
        | "summary"
        | "reason"
      >;
      notifications: Table<
        NotificationRow,
        "workspace_id" | "user_id" | "notification_type" | "title"
      >;
      oauth_states: Table<
        OAuthStateRow,
        | "state_hash"
        | "workspace_id"
        | "user_id"
        | "provider_key"
        | "capabilities"
        | "code_verifier_ciphertext"
      >;
      connection_secrets: Table<
        ConnectionSecretRow,
        "connection_id" | "workspace_id" | "provider_key" | "ciphertext"
      >;
      audit_events: Table<AuditEventRow, "workspace_id" | "event_type" | "origin" | "result">;
      background_jobs: Table<BackgroundJobRow, "workspace_id" | "job_type">;
      schedules: Table<
        ScheduleRow,
        | "workspace_id"
        | "created_by_user_id"
        | "name"
        | "schedule_type"
        | "timezone"
        | "schedule_definition"
        | "action_type"
      >;
      schedule_runs: Table<
        ScheduleRunRow,
        "workspace_id" | "schedule_id" | "trigger" | "scheduled_for"
      >;
      scheduled_results: Table<
        ScheduledResultRow,
        | "workspace_id"
        | "user_id"
        | "schedule_id"
        | "schedule_run_id"
        | "result_type"
        | "title"
        | "content"
      >;
      habits: Table<HabitRow, "workspace_id" | "name" | "frequency_type">;
      habit_entries: Table<HabitEntryRow, "workspace_id" | "habit_id" | "entry_date">;
      nutrition_foods: Table<NutritionFoodRow, "workspace_id" | "kind" | "source" | "name">;
      nutrition_entries: Table<
        NutritionEntryRow,
        "workspace_id" | "entry_date" | "meal" | "name" | "quantity" | "unit" | "amount"
      >;
      nutrition_water: Table<NutritionWaterRow, "workspace_id" | "entry_date" | "ml">;
      nutrition_days: Table<NutritionDayRow, "workspace_id" | "day" | "status">;
      nutrition_targets: Table<NutritionTargetRow, "workspace_id" | "effective_from" | "targets">;
      goals: Table<GoalRow, "workspace_id" | "title">;
      goal_links: Table<GoalLinkRow, "workspace_id" | "goal_id" | "resource_type" | "resource_id">;
      visions: Table<VisionRow, "workspace_id" | "title">;
      note_knowledge_spaces: Table<NoteKnowledgeSpaceRow, "workspace_id" | "note_id" | "space_id">;
      note_tags: Table<NoteTagRow, "workspace_id" | "name">;
      note_tag_links: Table<NoteTagLinkRow, "note_id" | "tag_id" | "workspace_id">;
      knowledge_item_spaces: Table<
        KnowledgeItemSpaceRow,
        "workspace_id" | "knowledge_item_id" | "space_id"
      >;
      goal_progress_events: Table<GoalProgressEventRow, "workspace_id" | "goal_id" | "source_type">;
      lists: Table<ListRow, "workspace_id" | "name">;
      list_items: Table<ListItemRow, "workspace_id" | "list_id" | "content" | "position">;
      app_credentials: Table<AppCredentialRow, "provider" | "secret_encrypted">;
      shopping_products: Table<ShoppingProductRow, "ean" | "name" | "search" | "last_seen">;
      shopping_ingestions: Table<ShoppingIngestionRow, "dataset_date" | "source_file">;
      shopping_price_history: Table<
        ShoppingPriceHistoryRow,
        "ean" | "region" | "chain_id" | "chain_name" | "observed_on" | "list_cents"
      >;
      list_item_products: Table<
        ListItemProductRow,
        "list_item_id" | "workspace_id" | "ean" | "match_method"
      >;
      shopping_price_alerts: Table<
        ShoppingPriceAlertRow,
        "workspace_id" | "user_id" | "ean" | "product_name" | "region" | "threshold_cents"
      >;
      notes: Table<NoteRow, "workspace_id" | "title">;
      knowledge_spaces: Table<KnowledgeSpaceRow, "workspace_id" | "name">;
      knowledge_sources: Table<
        KnowledgeSourceRow,
        "workspace_id" | "space_id" | "provider_key" | "source_type" | "display_name"
      >;
      knowledge_items: Table<
        KnowledgeItemRow,
        "workspace_id" | "space_id" | "source_id" | "item_type" | "external_id" | "title"
      >;
      knowledge_versions: Table<
        KnowledgeVersionRow,
        "workspace_id" | "knowledge_item_id" | "version_number"
      >;
      knowledge_chunks: Table<
        KnowledgeChunkRow,
        | "workspace_id"
        | "space_id"
        | "source_id"
        | "knowledge_item_id"
        | "version_id"
        | "chunk_index"
        | "content"
      >;
      knowledge_sync_runs: Table<KnowledgeSyncRunRow, "workspace_id" | "source_id" | "trigger">;
      finance_settings: Table<FinanceSettingsRow, "workspace_id">;
      interaction_sessions: Table<InteractionSessionRow, "workspace_id" | "user_id">;
      interaction_turns: Table<
        InteractionTurnRow,
        "workspace_id" | "session_id" | "role" | "content"
      >;
      recall_chunks: Table<
        RecallChunkRow,
        | "workspace_id"
        | "user_id"
        | "session_id"
        | "chunk_index"
        | "started_at"
        | "ended_at"
        | "content"
        | "content_hash"
      >;
      structured_sources: Table<
        StructuredSourceRow,
        "workspace_id" | "database_id" | "data_source_id" | "name" | "schema_fingerprint"
      >;
      finance_accounts: Table<FinanceAccountRow, "workspace_id" | "name">;
      finance_books: Table<FinanceBookRow, "workspace_id" | "name">;
      finance_budgets: Table<FinanceBudgetRow, "workspace_id" | "currency" | "amount">;
      finance_budget_categories: Table<
        FinanceBudgetCategoryRow,
        "budget_id" | "category_id" | "workspace_id"
      >;
      finance_fx_rates: Table<
        FinanceFxRateRow,
        "workspace_id" | "from_currency" | "to_currency" | "rate" | "effective_date"
      >;
      finance_categories: Table<FinanceCategoryRow, "workspace_id" | "name">;
      finance_transactions: Table<
        FinanceTransactionRow,
        | "workspace_id"
        | "transaction_type"
        | "amount"
        | "currency"
        | "transaction_date"
        | "fingerprint"
      >;
      imports: Table<
        ImportRow,
        "workspace_id" | "import_type" | "source_type" | "source_reference"
      >;
      import_rows: Table<
        ImportRowRow,
        "workspace_id" | "import_id" | "source_row_number" | "status"
      >;
      finance_sources: Table<
        FinanceSourceRow,
        "workspace_id" | "display_name" | "spreadsheet_id" | "sheet_id" | "sheet_title"
      >;
      finance_source_rows: Table<
        FinanceSourceRowRow,
        | "workspace_id"
        | "source_id"
        | "row_key"
        | "row_number"
        | "transaction_type"
        | "amount"
        | "currency"
        | "transaction_date"
        | "fingerprint"
      >;
    };
    Views: Record<never, never>;
    Functions: {
      reserve_budget: {
        Args: {
          p_key: string;
          p_user: string | null;
          p_workspace: string;
          p_modality: string;
          p_amount: number;
          p_enforce: boolean;
          p_ttl_seconds: number;
        };
        Returns: { reservation_id: string; allowed: boolean; reason: string | null }[];
      };
      release_budget: { Args: { p_reservation: string }; Returns: undefined };
      budget_status: {
        Args: { p_user: string };
        Returns: { plan_key: string; ends_at: string | null; used_percent: number }[];
      };
      usage_cost_report: { Args: { p_since: string }; Returns: Json };
      finance_delete_category: {
        Args: { p_category: string };
        Returns: { uncategorized: number; budgetsArchived: number };
      };
      finance_combine_transactions: {
        Args: { p_ids: string[]; p_description: string | null; p_category: string | null };
        Returns: string;
      };
      finance_uncombine_transaction: {
        Args: { p_id: string };
        Returns: number;
      };
      /** ADR-101 (migration 059). Amounts come as exact decimal text. */
      finance_account_balances: {
        Args: { p_workspace: string; p_as_of: string };
        Returns: {
          account_id: string;
          currency: string;
          opening: string;
          movements: string;
          balance: string;
          pending: string;
          counted: number;
          pending_count: number;
          first_movement: string | null;
          last_movement: string | null;
        }[];
      };
      /** ADR-107 (migration 062): service role only. */
      memory_reserve_spend: {
        Args: {
          p_workspace_id: string;
          p_user_id: string;
          p_kind: "extract" | "consolidate";
          p_job_ref: string;
          p_estimate: number;
          p_user_cap: number;
          p_workspace_cap?: number | null;
        };
        Returns: string | null;
      };
      memory_settle_spend: {
        Args: { p_id: string; p_actual: number | null };
        Returns: undefined;
      };
      record_web_usage: {
        Args: { p_workspace_id: string; p_searches: number; p_fetches: number };
        Returns: { searches: number; fetches: number }[];
      };
      search_recall_chunks: {
        Args: {
          p_workspace_id: string;
          p_user_id: string;
          p_keywords: string;
          p_embedding: string | null;
          p_embedding_model: string;
          p_from?: string | null;
          p_to?: string | null;
          p_exclude_session?: string | null;
          p_limit?: number;
          p_context?: string | null;
          p_spaces?: string[] | null;
        };
        Returns: {
          chunk_id: string;
          session_id: string;
          chunk_index: number;
          content: string;
          started_at: string;
          ended_at: string;
          source_ids: string[];
          similarity: number | null;
          keyword_rank: number | null;
          score: number;
        }[];
      };
      search_knowledge_chunks: {
        Args: {
          p_workspace_id: string;
          p_keywords: string;
          p_embedding: string | null;
          p_embedding_model: string;
          p_space_ids?: string[] | null;
          p_item_ids?: string[] | null;
          p_limit?: number;
        };
        Returns: {
          chunk_id: string;
          knowledge_item_id: string;
          version_id: string;
          space_id: string;
          chunk_index: number;
          content: string;
          heading_path: string[];
          page_number: number | null;
          similarity: number | null;
          semantic_rank: number | null;
          keyword_rank: number | null;
          score: number;
        }[];
      };
    };
    Enums: Record<never, never>;
    CompositeTypes: Record<never, never>;
  };
};

export type { Json };
