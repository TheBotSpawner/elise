"use client";

import Link from "next/link";
import { useSyncExternalStore } from "react";

import { buttonVariants } from "@/components/ui/button";
import { SettingsPage } from "@/features/settings/shell";
import { ShortcutsView } from "@/features/shortcuts/shortcuts-view";
import { useI18n } from "@/lib/i18n/client";

import type { ShortcutsProps } from "./load";

const noChange = () => () => undefined;

/** Shortcuts (ADR-017, ADR-068): a Settings category; used by saying or typing their phrase. */
export function View({ shortcuts, contexts }: ShortcutsProps) {
  const { t } = useI18n();
  // ADR-143: in Desktop, the keyboard shortcut is found here too (it's set in Desktop's settings).
  const desktop = useSyncExternalStore(
    noChange,
    () => "eliseDesktop" in window,
    () => false,
  );
  return (
    <SettingsPage section="shortcuts" info={[t.shortcuts.subtitle]}>
      {desktop && (
        <div className="mb-4 flex items-center justify-between gap-4 rounded-2xl border border-border bg-surface px-4 py-3.5">
          <span className="flex min-w-0 flex-col">
            <span className="text-[14px]">{t.shortcuts.desktopKey}</span>
            <span className="text-[12.5px] text-muted">{t.shortcuts.desktopKeyHint}</span>
          </span>
          <Link
            href="/settings/desktop"
            className={buttonVariants({ size: "sm", variant: "secondary" })}
          >
            {t.shortcuts.desktopKeyOpen}
          </Link>
        </div>
      )}
      <ShortcutsView shortcuts={shortcuts} contexts={contexts} />
    </SettingsPage>
  );
}
