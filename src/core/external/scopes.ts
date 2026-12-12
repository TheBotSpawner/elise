import { getOperation } from "../capabilities/registry";
import type { CapabilityKey } from "../capabilities/types";

/**
 * What external apps (ChatGPT, Claude, other MCP/API clients) may reach (ADR-142). A curated
 * allowlist over ELISE's own tool registry: the same tools Chat and the UI run, nothing new.
 * Anything not listed here (email, calendar, home, knowledge admin, imports…) is unreachable.
 */
export const EXTERNAL_DOMAINS = [
  "tasks",
  "lists",
  "notes",
  "habits",
  "goals",
  "finance",
  "nutrition",
] as const;
export type ExternalDomain = (typeof EXTERNAL_DOMAINS)[number] & CapabilityKey;

export const EXTERNAL_TOOLS: Record<ExternalDomain, readonly string[]> = {
  tasks: ["list", "listLists", "create", "update", "complete", "reopen", "delete"],
  lists: [
    "list",
    "get",
    "create",
    "rename",
    "addItem",
    "updateItem",
    "removeItem",
    "moveItem",
    "clearChecked",
    "archive",
  ],
  notes: ["list", "search", "get", "create", "update", "archive", "listTags", "tag"],
  habits: [
    "list",
    "getProgress",
    "getStats",
    "create",
    "update",
    "checkIn",
    "pause",
    "archive",
    "restore",
    "delete",
  ],
  goals: [
    "list",
    "getProgress",
    "create",
    "update",
    "updateProgress",
    "archive",
    "restore",
    "delete",
  ],
  // Nutrition (ADR-145): the whole diary, for weekly reviews from Claude or ChatGPT.
  nutrition: [
    "searchFoods",
    "getFood",
    "getDay",
    "getPeriod",
    "getTargets",
    "log",
    "updateEntry",
    "copy",
    "logWater",
    "setDay",
    "createFood",
    "setTargets",
    "deleteEntries",
  ],
  // Bookkeeping only: records, never moves money. Imports, undo, books and rates stay in ELISE.
  finance: [
    "getSummary",
    "query",
    "listTransactions",
    "getTransaction",
    "listAccounts",
    "getBalances",
    "listCategories",
    "getBudgets",
    "createReport",
    "createTransaction",
    "updateTransaction",
    "archiveTransaction",
    "restoreTransaction",
  ],
};

/** read: see; write: create and change; delete: archive or delete (never implied by write). */
export type Access = "read" | "write" | "delete";

export const ALL_SCOPES: readonly string[] = EXTERNAL_DOMAINS.flatMap((d) =>
  (["read", "write", "delete"] as const).map((a) => `${d}:${a}`),
);

export interface ExternalTool {
  /** ELISE's tool ("tasks.create"). */
  tool: string;
  /** The name external apps see ("tasks_create"). */
  name: string;
  domain: ExternalDomain;
  scope: string;
  access: Access;
}

/** Every exposed tool with the scope it needs, derived from the operation's own risk kind. */
export const EXTERNAL_TOOL_LIST: readonly ExternalTool[] = EXTERNAL_DOMAINS.flatMap((domain) =>
  EXTERNAL_TOOLS[domain].map((operation) => {
    const op = getOperation(domain, operation);
    if (!op) throw new Error(`External tool ${domain}.${operation} has no operation definition`);
    const access: Access = op.kind === "read" ? "read" : op.kind === "write" ? "write" : "delete";
    return {
      tool: `${domain}.${operation}`,
      name: `${domain}_${operation}`,
      domain,
      scope: `${domain}:${access}`,
      access,
    };
  }),
);

export const externalToolByName = (name: string) =>
  EXTERNAL_TOOL_LIST.find((t) => t.name === name) ?? null;

/** Only known scopes, deduplicated, in a stable order. Unknown ones are dropped, never kept. */
export function normalizeScopes(requested: string | readonly string[] | null | undefined) {
  const asked = new Set(
    (typeof requested === "string" ? requested.split(" ") : (requested ?? [])).filter(Boolean),
  );
  return ALL_SCOPES.filter((s) => asked.has(s));
}

export const hasScope = (granted: readonly string[], scope: string) => granted.includes(scope);
