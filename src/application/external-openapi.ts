import "server-only";

import { z } from "zod";

import { toolRegistry } from "./elise";
import { externalUrls } from "./oauth-server";

/**
 * OpenAPI 3.1 for ELISE's public REST API v1 (ADR-142), generated from the tools' own input
 * schemas: the contract can't drift from what actually validates the request.
 */
function inputOf(tool: string, omit: string[] = []) {
  const schema = z.toJSONSchema(toolRegistry.get(tool)!.input, {
    io: "input",
    unrepresentable: "any",
  }) as { properties?: Record<string, unknown>; required?: string[] } & Record<string, unknown>;
  delete schema.$schema;
  for (const key of omit) {
    delete schema.properties?.[key];
    schema.required = schema.required?.filter((r) => r !== key);
  }
  return schema;
}

const error = { $ref: "#/components/schemas/Error" };
const responses = (ok: Record<string, unknown>) => ({
  ...ok,
  "400": { description: "Invalid input", content: { "application/json": { schema: error } } },
  "401": { description: "Missing, expired or revoked token (see WWW-Authenticate)" },
  "403": { description: "insufficient_scope, or not allowed for this account" },
  "404": { description: "Not found" },
  "429": { description: "Rate limited", content: { "application/json": { schema: error } } },
});
const result = { $ref: "#/components/schemas/Result" };
const idParam = { name: "id", in: "path", required: true, schema: { type: "string" } };
const idempotency = {
  name: "Idempotency-Key",
  in: "header",
  required: false,
  description: "Same key = same write, never twice (8–100 of A-Z a-z 0-9 . _ : -).",
  schema: { type: "string" },
};

export function openApiDocument(origin?: string) {
  const { issuer, api } = externalUrls(origin);
  const oauth = (scopes: string[]) => [{ oauth: scopes }];
  return {
    openapi: "3.1.0",
    info: {
      title: "ELISE API",
      version: "1.0.0",
      description:
        "Each person's own ELISE data, through an OAuth grant they approved. Deletes and archives return 202 and wait for the person's approval inside ELISE.",
    },
    servers: [{ url: api }],
    components: {
      securitySchemes: {
        oauth: {
          type: "oauth2",
          flows: {
            authorizationCode: {
              authorizationUrl: `${issuer}/oauth/authorize`,
              tokenUrl: `${issuer}/api/oauth/token`,
              refreshUrl: `${issuer}/api/oauth/token`,
              scopes: {
                "tasks:read": "See tasks",
                "tasks:write": "Create and edit tasks",
                "tasks:delete": "Delete tasks (after the person approves in ELISE)",
              },
            },
          },
        },
      },
      schemas: {
        Error: {
          type: "object",
          properties: {
            error: {
              type: "object",
              properties: {
                code: { type: "string", examples: ["VALIDATION_ERROR"] },
                message: { type: "string" },
                retryable: { type: "boolean" },
                recovery: { type: "string" },
                referenceId: { type: "string" },
              },
            },
          },
        },
        Result: {
          type: "object",
          properties: {
            ok: { type: "boolean" },
            status: {
              type: "string",
              enum: ["succeeded", "approval_required", "clarification_required", "rejected"],
            },
            result: {},
            approvalId: { type: "string", format: "uuid" },
            approveUrl: { type: "string" },
          },
        },
      },
    },
    paths: {
      "/me": {
        get: {
          summary: "Who this token acts for (no email), timezone, today, scopes",
          security: oauth([]),
          responses: responses({ "200": { description: "Identity" } }),
        },
      },
      "/tasks": {
        get: {
          summary: "List tasks",
          security: oauth(["tasks:read"]),
          parameters: Object.entries(
            (inputOf("tasks.list").properties ?? {}) as Record<string, object>,
          ).map(([name, schema]) => ({ name, in: "query", required: false, schema })),
          responses: responses({
            "200": { description: "Tasks", content: { "application/json": { schema: result } } },
          }),
        },
        post: {
          summary: "Create a task",
          security: oauth(["tasks:write"]),
          parameters: [idempotency],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: inputOf("tasks.create"),
                example: { title: "Pagar el alquiler", dueDate: "2026-12-10" },
              },
            },
          },
          responses: responses({
            "201": { description: "Created", content: { "application/json": { schema: result } } },
          }),
        },
      },
      "/tasks/{id}": {
        patch: {
          summary: "Update a task",
          security: oauth(["tasks:write"]),
          parameters: [idParam, idempotency],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: inputOf("tasks.update", ["taskId"]),
                example: { dueDate: "2026-12-12" },
              },
            },
          },
          responses: responses({
            "200": { description: "Updated", content: { "application/json": { schema: result } } },
          }),
        },
        delete: {
          summary: "Delete a task (waits for approval in ELISE)",
          security: oauth(["tasks:delete"]),
          parameters: [idParam],
          responses: responses({
            "202": {
              description: "Approval requested; nothing deleted yet",
              content: { "application/json": { schema: result } },
            },
          }),
        },
      },
      "/tasks/{id}/complete": {
        post: {
          summary: "Complete a task",
          security: oauth(["tasks:write"]),
          parameters: [idParam, idempotency],
          responses: responses({ "200": { description: "Completed" } }),
        },
      },
      "/tasks/{id}/reopen": {
        post: {
          summary: "Reopen a task",
          security: oauth(["tasks:write"]),
          parameters: [idParam, idempotency],
          responses: responses({ "200": { description: "Reopened" } }),
        },
      },
      "/approvals/{id}": {
        get: {
          summary: "Status of a change this app asked for, and its result once approved",
          security: oauth([]),
          parameters: [idParam],
          responses: responses({ "200": { description: "Approval" } }),
        },
      },
    },
  };
}
