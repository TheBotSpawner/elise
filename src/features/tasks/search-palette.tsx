"use client";

import { Search } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { matchesTaskSearch, type Task } from "@/core/capabilities/tasks";
import { useI18n } from "@/lib/i18n/client";
import { cn } from "@/lib/utils";

export interface PaletteEntry {
  key: string;
  label: string;
  icon: ReactNode;
  hint?: string;
  run: () => void;
}

/**
 * Search like Todoist's (Ctrl K or /): one field over the tasks, views and lists. Empty, it
 * offers the views and lists to jump to; typed, matching tasks come first. ↑↓ move, Enter opens.
 */
export function SearchPalette({
  open,
  onClose,
  tasks,
  places,
  onOpenTask,
}: {
  open: boolean;
  onClose: () => void;
  tasks: Task[];
  /** Views and lists to jump to. */
  places: PaletteEntry[];
  onOpenTask: (id: string) => void;
}) {
  const { t } = useI18n();
  const w = t.tasks.ws;
  const ref = useRef<HTMLDialogElement>(null);
  const [q, setQ] = useState("");
  const [at, setAt] = useState(0);

  useEffect(() => {
    const d = ref.current;
    if (open && d && !d.open) d.showModal();
    if (!open && d?.open) d.close();
  }, [open]);

  const query = q.trim();
  const found: PaletteEntry[] = query
    ? tasks
        .filter((x) => matchesTaskSearch(x, query))
        .sort((a, b) => Number(a.status === "completed") - Number(b.status === "completed"))
        .slice(0, 30)
        .map((x) => ({
          key: x.id,
          label: x.title,
          hint: x.provenance.listName ?? x.provenance.source,
          icon: (
            <span
              className={cn(
                "block size-4 rounded-full border",
                x.status === "completed" ? "border-accent bg-accent" : "border-border-strong",
              )}
            />
          ),
          run: () => onOpenTask(x.id),
        }))
    : [];
  const places_ = places.filter(
    (p) => !query || p.label.toLowerCase().includes(query.toLowerCase()),
  );
  const sections = [
    { title: w.palette.tasks, items: found },
    { title: w.palette.go, items: places_ },
  ].filter((s) => s.items.length);
  const flat = sections.flatMap((s) => s.items);
  const current = Math.min(at, flat.length - 1);

  const pick = (e: PaletteEntry) => {
    onClose();
    setQ("");
    e.run();
  };

  return (
    <dialog
      ref={ref}
      onClose={() => {
        setQ("");
        onClose();
      }}
      onClick={(e) => e.target === e.currentTarget && onClose()}
      aria-label={w.search}
      className="m-auto mt-[12vh] w-[min(640px,calc(100vw-2rem))] overflow-hidden rounded-2xl border border-border bg-[var(--menu-bg)] p-0 text-fg shadow-2xl backdrop:bg-black/50"
    >
      <label className="flex items-center gap-3 border-b border-border px-4">
        <Search className="size-[18px] shrink-0 text-muted" aria-hidden />
        <input
          autoFocus
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setAt(0);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              const step = e.key === "ArrowDown" ? 1 : -1;
              setAt((current + step + flat.length) % Math.max(1, flat.length));
            } else if (e.key === "Enter" && flat[current]) {
              e.preventDefault();
              pick(flat[current]);
            }
          }}
          placeholder={w.palette.placeholder}
          aria-label={w.search}
          className="h-14 min-w-0 flex-1 bg-transparent text-[16px] outline-none placeholder:text-faint focus-visible:outline-none"
        />
        <kbd className="rounded-md border border-border px-1.5 py-0.5 font-mono text-[11px] text-faint">
          Esc
        </kbd>
      </label>
      <div className="max-h-[60vh] overflow-y-auto p-2">
        {sections.length === 0 && (
          <p className="px-3 py-6 text-center text-[14px] text-muted">{w.empty.search}</p>
        )}
        {sections.map((s) => (
          <section key={s.title} className="pb-1">
            <h3 className="px-3 pt-2 pb-1 text-[12px] font-medium text-faint">{s.title}</h3>
            {s.items.map((e) => {
              const i = flat.indexOf(e);
              return (
                <button
                  key={e.key}
                  type="button"
                  onMouseMove={() => setAt(i)}
                  onClick={() => pick(e)}
                  className={cn(
                    "flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-[14.5px]",
                    i === current && "bg-active",
                  )}
                >
                  <span className="grid size-5 shrink-0 place-items-center text-muted">
                    {e.icon}
                  </span>
                  <span className="min-w-0 flex-1 truncate">{e.label}</span>
                  {e.hint && (
                    <span className="max-w-[40%] truncate text-[12.5px] text-faint">{e.hint}</span>
                  )}
                </button>
              );
            })}
          </section>
        ))}
      </div>
    </dialog>
  );
}
