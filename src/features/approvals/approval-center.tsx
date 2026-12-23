"use client";

import { Check } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";

import type { PendingApproval } from "@/application/approvals-service";
import { Dialog } from "@/components/ui/dialog";
import { ApprovalCard } from "@/features/chat/approval-card";
import { useI18n } from "@/lib/i18n/client";
import { cn } from "@/lib/utils";

import { decideApproval } from "./actions";

type Decision = "approved" | "rejected";

/**
 * Approvals page. Each card decides on its own; a selection (some or all) decides many at once
 * after a confirmation that lists exactly what will run (docs/architecture/15 §36: count and
 * scope before a bulk approval). Each one still goes through the same single-approval path —
 * its own payload check, audit entry and execution — one after another.
 */
export function ApprovalCenter({
  approvals,
  timezone,
}: {
  approvals: PendingApproval[];
  timezone: string;
}) {
  const { t } = useI18n();
  const b = t.approvals.bulk;
  const router = useRouter();
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [confirming, setConfirming] = useState<Decision | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);

  // Only ids still pending count (a card resolved on its own drops out on refresh).
  const chosen = approvals.filter((a) => selected.has(a.id));
  const allChosen = chosen.length === approvals.length;
  const toggle = (id: string) =>
    setSelected((s) => {
      const next = new Set(s);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  const run = async (decision: Decision) => {
    const batch = chosen;
    setConfirming(null);
    setProgress({ done: 0, total: batch.length });
    let failed = 0;
    for (const [i, a] of batch.entries()) {
      const r = await decideApproval(a.id, decision);
      if (!r.ok) failed++;
      setProgress({ done: i + 1, total: batch.length });
    }
    setProgress(null);
    setSelected(new Set());
    router.refresh();
    const ok = batch.length - failed;
    if (failed) toast.error(b.partial(ok, failed));
    else toast.success(decision === "approved" ? b.approvedAll(ok) : b.rejectedAll(ok));
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="sticky top-13 z-10 -mx-1 flex flex-wrap items-center gap-2 rounded-2xl bg-bg/85 px-1 py-2 backdrop-blur lg:top-20">
        <button
          type="button"
          onClick={() => setSelected(allChosen ? new Set() : new Set(approvals.map((a) => a.id)))}
          disabled={Boolean(progress)}
          className="flex h-10 items-center gap-2 rounded-full border border-border px-4 text-[13.5px] hover:border-border-strong"
        >
          <Box checked={allChosen} />
          {allChosen ? b.clear : b.selectAll(approvals.length)}
        </button>
        {chosen.length > 0 && !progress && (
          <>
            <span className="px-1 text-[13px] text-muted">{b.selected(chosen.length)}</span>
            <button
              type="button"
              onClick={() => setConfirming("approved")}
              className="ml-auto h-10 rounded-full bg-fg px-5 text-[13.5px] font-medium text-bg"
            >
              {b.approve(chosen.length)}
            </button>
            <button
              type="button"
              onClick={() => setConfirming("rejected")}
              className="h-10 rounded-full px-4 text-[13.5px] text-muted hover:text-fg"
            >
              {b.reject(chosen.length)}
            </button>
          </>
        )}
        {progress && (
          <span className="ml-auto text-[13px] text-muted" role="status">
            {b.progress(progress.done, progress.total)}
          </span>
        )}
      </div>

      <ul className="grid gap-3 sm:grid-cols-2">
        {approvals.map((a) => (
          <li key={a.id} className="relative">
            <button
              type="button"
              role="checkbox"
              aria-checked={selected.has(a.id)}
              aria-label={b.choose(a.summary)}
              disabled={Boolean(progress)}
              onClick={() => toggle(a.id)}
              className="absolute top-4 right-4 z-10 grid size-8 place-items-center rounded-full hover:bg-active"
            >
              <Box checked={selected.has(a.id)} />
            </button>
            <div
              className={cn(
                "rounded-2xl transition-shadow",
                selected.has(a.id) && "ring-2 ring-accent",
              )}
            >
              <ApprovalCard
                approvalId={a.id}
                summary={a.summary}
                reason={a.reason}
                preview={a.preview}
                timezone={timezone}
                onResolved={() => router.refresh()}
              />
            </div>
          </li>
        ))}
      </ul>

      <Dialog
        open={confirming !== null}
        onClose={() => setConfirming(null)}
        title={
          confirming === "rejected"
            ? b.confirmReject(chosen.length)
            : b.confirmApprove(chosen.length)
        }
        description={confirming === "rejected" ? b.rejectBody : b.approveBody}
      >
        <ul className="max-h-[45vh] list-disc overflow-y-auto pl-5 text-[14px] text-fg2">
          {chosen.map((a) => (
            <li key={a.id} className="py-0.5">
              {a.summary}
            </li>
          ))}
        </ul>
        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={() => setConfirming(null)}
            className="h-10 rounded-full px-4 text-[13.5px] text-muted"
          >
            {t.approvals.notNow}
          </button>
          <button
            type="button"
            onClick={() => confirming && void run(confirming)}
            className={cn(
              "h-10 rounded-full px-5 text-[13.5px] font-medium",
              confirming === "rejected" ? "bg-surface-2 text-fg" : "bg-fg text-bg",
            )}
          >
            {confirming === "rejected" ? b.reject(chosen.length) : b.approve(chosen.length)}
          </button>
        </div>
      </Dialog>
    </div>
  );
}

function Box({ checked }: { checked: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        "grid size-5 place-items-center rounded-md border-[1.5px] transition-colors",
        checked ? "border-accent bg-accent text-accent-fg" : "border-border-strong",
      )}
    >
      {checked && <Check className="size-3.5" strokeWidth={3} />}
    </span>
  );
}
