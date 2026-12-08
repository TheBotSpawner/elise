import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";

import { requireAuthContext } from "@/application/auth-context";
import { checkAuthorizeRequest, externalAppsEnabled } from "@/application/oauth-server";
import { BrandWordmark } from "@/components/elise/brand";
import { EXTERNAL_DOMAINS } from "@/core/external/scopes";
import { decideAuthorization } from "@/features/connected-apps/consent";
import { requestOrigin } from "@/features/connected-apps/origin";
import { SelectAllScopes } from "@/features/connected-apps/select-all";
import { getT } from "@/lib/i18n/server";

export const metadata: Metadata = { title: "Connect an app" };

const ACCESS = ["read", "write", "delete"] as const;

/**
 * Consent for a connected app (ADR-142): which app (its verified host), which account and
 * workspace, and exactly which domains and kinds of access. Nothing is preselected beyond the
 * read access the app asked for. Signed-out visitors are sent to /login and come back here.
 */
export default async function AuthorizePage({ searchParams }: PageProps<"/oauth/authorize">) {
  if (!externalAppsEnabled()) notFound();
  const auth = await requireAuthContext();
  const { t } = await getT();
  const c = t.connectedApps;
  const raw = await searchParams;
  const params = Object.fromEntries(
    Object.entries(raw).flatMap(([k, v]) => (typeof v === "string" ? [[k, v]] : [])),
  );
  const check = await checkAuthorizeRequest(params, await requestOrigin());
  if (check.kind === "redirect") redirect(check.url);

  if (check.kind === "error")
    return (
      <Shell>
        <h1 className="text-xl font-light">{c.cannotConnect}</h1>
        <p className="text-sm text-muted">{check.message}</p>
      </Shell>
    );

  const { request } = check;
  const preselected = new Set(request.requestedScopes.filter((s) => s.endsWith(":read")));
  const { data: workspace } = await auth.db
    .from("workspaces")
    .select("name")
    .eq("id", auth.workspaceId)
    .maybeSingle();
  const redirectHost = new URL(request.redirectUri).hostname;

  return (
    <Shell>
      <div className="space-y-2">
        <h1 className="text-[22px] leading-tight font-light">
          {c.consentTitle(request.client.name)}
        </h1>
        <p className="text-[13px] font-medium text-accent-text">{c.from(request.client.host)}</p>
        <p className="text-sm text-muted">{c.consentBody}</p>
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        <dt className="text-faint">{c.account}</dt>
        <dd>
          {auth.profile.displayName ?? ""} {auth.email ? `· ${auth.email}` : ""}
        </dd>
        <dt className="text-faint">{c.workspace}</dt>
        <dd>{workspace?.name ?? "—"}</dd>
      </dl>
      <form action={decideAuthorization} className="space-y-4">
        <input type="hidden" name="request" value={JSON.stringify(params)} />
        <fieldset className="space-y-2">
          <div className="mb-2 flex items-center justify-between gap-4">
            <legend className="text-sm font-medium">{c.permissions}</legend>
            <SelectAllScopes label={c.selectAll} />
          </div>
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-[12px] text-faint">
                <th className="py-1 font-normal" />
                {ACCESS.map((a) => (
                  <th key={a} className="px-2 py-1 text-center font-normal">
                    {c.access[a]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {EXTERNAL_DOMAINS.map((d) => (
                <tr key={d} className="border-t border-border">
                  <td className="py-2 pr-2">{c.domains[d]}</td>
                  {ACCESS.map((a) => (
                    <td key={a} className="px-2 py-2 text-center">
                      <input
                        type="checkbox"
                        name="scope"
                        value={`${d}:${a}`}
                        defaultChecked={preselected.has(`${d}:${a}`)}
                        aria-label={`${c.domains[d]}: ${c.access[a]}`}
                        className="size-4 accent-current"
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          <p className="text-[12.5px] text-faint">{c.deleteNote}</p>
        </fieldset>
        <p className="text-[12.5px] text-faint">{c.duration}</p>
        <p className="text-[12.5px] text-faint">{c.sendsTo(redirectHost)}</p>
        <div className="flex justify-end gap-2">
          <button
            type="submit"
            name="decision"
            value="deny"
            className="inline-flex h-10 items-center rounded-full border border-border px-5 text-sm hover:border-border-strong"
          >
            {c.deny}
          </button>
          <button
            type="submit"
            name="decision"
            value="allow"
            className="inline-flex h-10 items-center rounded-full bg-accent px-5 text-sm text-accent-fg"
          >
            {c.allow}
          </button>
        </div>
      </form>
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <main className="elise-halo flex min-h-dvh items-center justify-center px-4 py-12">
      <div className="w-full max-w-lg space-y-6 rounded-3xl border border-border bg-surface p-6 sm:p-8">
        <BrandWordmark className="h-[13px]" />
        {children}
      </div>
    </main>
  );
}
