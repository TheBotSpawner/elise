import { expect, test, type Page } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";

/**
 * Real-browser look at the Tasks redesign (full-height sidebar, Ctrl K search, subtasks that
 * fold, list colors) on a throwaway account. Screenshots go to test-results/tasks-ui-*.png.
 *
 *   E2E_REAL=1 E2E_CHANNEL=chrome npx playwright test tasks-ui-validation --project=desktop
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
  email = `e2e+tasksui-${info.project.name}-${Date.now()}@elise.test`;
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

test("tasks redesign", async ({ page }) => {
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
  const { data: profile } = await admin!
    .from("user_profiles")
    .select("timezone")
    .eq("id", userId)
    .single();
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: profile!.timezone }).format(
    new Date(),
  );
  const { data: ws } = await admin!
    .from("workspaces")
    .select("id")
    .eq("owner_user_id", userId)
    .single();
  workspaceId = ws!.id;
  const { data: lists } = await admin!
    .from("task_lists")
    .insert([
      { workspace_id: workspaceId, name: "Training" },
      { workspace_id: workspaceId, name: "Marketing" },
    ])
    .select("id");
  const [training] = lists!;
  const { data: parent } = await admin!
    .from("tasks")
    .insert({
      workspace_id: workspaceId,
      task_list_id: training!.id,
      title: "Have a decent knowledge about Make.com",
      due_date: today,
    })
    .select("id")
    .single();
  await admin!.from("tasks").insert([
    {
      workspace_id: workspaceId,
      task_list_id: training!.id,
      title: "Watch tutorials on YouTube",
      parent_task_id: parent!.id,
    },
    {
      workspace_id: workspaceId,
      task_list_id: training!.id,
      title: "Make 5 bots with this tool",
      parent_task_id: parent!.id,
    },
    {
      workspace_id: workspaceId,
      task_list_id: training!.id,
      title: "Prepare a study plan",
      due_date: today,
      priority: "high",
    },
    { workspace_id: workspaceId, title: "Facturar lo de ayer", due_date: "2026-12-01" },
  ]);

  await page.goto("/my-elise/tasks");
  await expect(page.getByText("Watch tutorials on YouTube")).toBeVisible({ timeout: 30_000 });
  await page.screenshot({ path: "test-results/tasks-ui-1-today.png" });

  await page.getByRole("button", { name: /Subtareas: Have a decent/ }).click();
  await expect(page.getByText("Watch tutorials on YouTube")).toBeHidden();
  await page.getByRole("button", { name: /Subtareas: Have a decent/ }).click();

  await page.keyboard.press("Control+k");
  await page.keyboard.type("bots");
  await page.screenshot({ path: "test-results/tasks-ui-2-search.png" });
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("complementary", { name: "Make 5 bots with this tool" }),
  ).toBeVisible();
  await page.screenshot({ path: "test-results/tasks-ui-3-detail.png" });
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "Opciones de Training" }).click({ force: true });
  await page.getByRole("menuitem", { name: "Color" }).click();
  await page.getByRole("button", { name: "#4ade80" }).click();
  await page.getByRole("button", { name: "Ocultar barra lateral" }).click();
  await page.screenshot({ path: "test-results/tasks-ui-4-collapsed.png" });
  await page.getByRole("button", { name: "Mostrar barra lateral" }).click();
  await page
    .getByRole("button", { name: /Training/ })
    .first()
    .click();
  await page.screenshot({ path: "test-results/tasks-ui-5-list.png" });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: "test-results/tasks-ui-6-phone.png" });
  expect(errors.filter((e) => !/favicon|ERR_ABORTED/.test(e))).toEqual([]);
});
