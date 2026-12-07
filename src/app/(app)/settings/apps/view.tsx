"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { toast } from "sonner";

import { revokeConnectedApp } from "@/features/connected-apps/actions";
import { SettingRow, SettingsCard, SettingsPage } from "@/features/settings/shell";
import { errorText } from "@/lib/i18n";
import { useI18n } from "@/lib/i18n/client";

import type { AppsProps } from "./load";

/** Connected apps (ADR-142): who has access, to what, what they did, and revoking at once. */
export function View({ apps }: AppsProps) {
  const { t, locale } = useI18n();
  const c = t.connectedApps;
  const router = useRouter();
  const [pending, start] = useTransition();
  const date = (iso: string) =>
    new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", year: "numeric" }).format(
      new Date(iso),
    );
  const time = (iso: string) =>
    new Intl.DateTimeFormat(locale, { dateStyle: "short", timeStyle: "short" }).format(
      new Date(iso),
    );
  const scopeLabel = (scope: string) => {
    const [domain, access] = scope.split(":") as [keyof typeof c.domains, keyof typeof c.access];
    return `${c.domains[domain]?.split(" (")[0] ?? domain}: ${c.access[access] ?? access}`;
  };

  return (
    <SettingsPage section="apps">
      {apps.length === 0 ? (
        <SettingsCard>
          <p className="px-1 py-2 text-sm text-muted">{c.empty}</p>
        </SettingsCard>
      ) : (
        apps.map((app) => (
          <SettingsCard key={app.id} title={app.name}>
            <SettingRow
              label={app.host}
              hint={`${c.connected(date(app.createdAt))} · ${
                app.lastUsedAt ? c.lastUsed(date(app.lastUsedAt)) : c.neverUsed
              }`}
            >
              <button
                type="button"
                disabled={pending}
                onClick={() =>
                  start(async () => {
                    const result = await revokeConnectedApp(app.id);
                    if (result.ok) {
                      toast.success(c.revoked);
                      router.refresh();
                    } else toast.error(errorText(t, result.error));
                  })
                }
                className="inline-flex h-9 items-center rounded-full border border-border px-4 text-[13px] text-danger-text hover:border-border-strong disabled:opacity-50"
              >
                {c.revoke}
              </button>
            </SettingRow>
            <SettingRow stack label={c.permissions} hint={app.scopes.map(scopeLabel).join(" · ")} />
            <SettingRow
              stack
              label={c.recent}
              hint={
                app.recent.length
                  ? app.recent.map((e) => `${time(e.at)} · ${e.tool} · ${e.status}`).join("\n")
                  : c.noActivity
              }
            />
          </SettingsCard>
        ))
      )}
    </SettingsPage>
  );
}
