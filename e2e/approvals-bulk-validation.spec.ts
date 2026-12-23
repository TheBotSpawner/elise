import { expect, test, type Page } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";

/**
 * Real-browser check of bulk approvals (select all → confirm → each resolved) on a throwaway
 * account. Uses "reject", which runs nothing. Screenshots go to test-results/approvals-bulk-*.png.
 *
 *   E2E_REAL=1 E2E_CHANNEL=chrome npx playwright test approvals-bulk-validation --project=desktop
 */
const real = process.env.E2E_REAL === "1";
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const secret = process.env.SUPABASE_SECRET_KEY;
test.skip(!real || !url || !secret, "On demand: E2E_REAL=1 and Supabase");
test.describe.configure({ mode: "serial", timeout: 300_000 });

const admin = url && secret ? createClient(url, secret, { auth: { persistSession: false } }) : null;
const password = `E2e-${crypto.randomUUID()}`;
let email = "";
let userId = "";
let workspaceId = "";
const errors: string[] = [];

test.beforeAll(async ({}, info) => {
  email = `e2e+bulkappr-${info.project.name}-${Date.now()}@elise.test`;
  const { data, error } = await admin!.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { full_name: "Validación", preferred_language: "es" },
  });
  if (error) throw error;
  userId = data.user.id;
});

test.afterAll(async () => {
  console.log(`VALIDATION ${JSON.stringify({ errors }, null, 1)}`);
  if (!userId) return;
  if (workspaceId) await admin!.from("workspaces").delete().eq("id", workspaceId);
  await admin!.auth.admin.deleteUser(userId);
});

async function signIn(page: Page) {
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message.slice(0, 160)}`));
  page.on(
    "console",
    (m) => m.type() === "error" && errors.push(`console: ${m.text().slice(0, 200)}`),
  );
  await page.goto("/login");
  await page.getByLabel("Email").first().fill(email);
  await page.getByLabel("Contraseña").fill(password);
  await page.getByRole("button", { name: "Ingresar", exact: true }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"));
}

test("bulk approvals", async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await signIn(page);
  await expect
    .poll(
      async () => (await admin!.from("user_profiles").select("id").eq("id", userId)).data?.length,
      {
        timeout: 30_000,
      },
    )
    .toBe(1);
  await admin!.from("user_profiles").update({ onboarding_status: "skipped" }).eq("id", userId);
  const { data: ws } = await admin!
    .from("workspaces")
    .select("id")
    .eq("owner_user_id", userId)
    .single();
  workspaceId = ws!.id;
  for (const title of ["Subir Curso BP a FA", "Crear bot de reviews", "Resolver certificados"]) {
    const { data: action, error } = await admin!
      .from("actions")
      .insert({
        workspace_id: workspaceId,
        user_id: userId,
        tool_name: "tasks.delete",
        capability_key: "tasks",
        operation: "delete",
        risk_level: "high",
        origin: "ai",
        status: "waiting_for_approval",
        input_snapshot: { taskId: "x" },
        input_hash: "x",
      })
      .select("id")
      .single();
    if (error) throw error;
    const { error: e2 } = await admin!.from("approvals").insert({
      workspace_id: workspaceId,
      user_id: userId,
      action_id: action!.id,
      capability_key: "tasks",
      operation: "delete",
      risk_level: "high",
      payload_snapshot: {},
      payload_hash: "x",
      summary: `Delete task “${title}” (Personal)`,
      reason: "destructive",
    });
    if (e2) throw e2;
  }

  await page.goto("/approvals");
  await page.getByRole("button", { name: "Seleccionar todas (3)" }).click();
  await page.screenshot({ path: "test-results/approvals-bulk-1-selected.png" });
  await page.getByRole("button", { name: "Rechazar (3)" }).click();
  await expect(page.getByText("¿Rechazar 3 acciones?")).toBeVisible();
  await page.screenshot({ path: "test-results/approvals-bulk-2-confirm.png" });
  await page.getByRole("dialog").getByRole("button", { name: "Rechazar (3)" }).click();
  await expect(page.getByText("No hay nada esperando tu aprobación.")).toBeVisible({
    timeout: 30_000,
  });
  const { data: left } = await admin!
    .from("approvals")
    .select("status")
    .eq("workspace_id", workspaceId);
  expect(left!.map((a) => a.status)).toEqual(["rejected", "rejected", "rejected"]);
  await page.screenshot({ path: "test-results/approvals-bulk-3-done.png" });
  expect(errors.filter((e) => !/favicon|ERR_ABORTED/.test(e))).toEqual([]);
});
