"use client";

import { useEffect, useRef, useState } from "react";

/**
 * "Seleccionar todo" for the consent table (ADR-142): checks or clears every permission of the
 * form it lives in, and shows mixed when only some are checked. The boxes stay the source of
 * truth: what's submitted is exactly what's checked.
 */
export function SelectAllScopes({ label }: { label: string }) {
  const ref = useRef<HTMLInputElement>(null);
  const [checked, setChecked] = useState(false);

  useEffect(() => {
    const form = ref.current?.form;
    if (!form) return;
    const boxes = () => [...form.querySelectorAll<HTMLInputElement>('input[name="scope"]')];
    const sync = () => {
      const on = boxes().filter((b) => b.checked).length;
      setChecked(on > 0 && on === boxes().length);
      if (ref.current) ref.current.indeterminate = on > 0 && on < boxes().length;
    };
    sync();
    form.addEventListener("change", sync);
    return () => form.removeEventListener("change", sync);
  }, []);

  return (
    <label className="flex cursor-pointer items-center gap-2 text-sm">
      <input
        ref={ref}
        type="checkbox"
        checked={checked}
        onChange={(e) => {
          const form = e.currentTarget.form;
          const value = e.currentTarget.checked;
          form
            ?.querySelectorAll<HTMLInputElement>('input[name="scope"]')
            .forEach((b) => (b.checked = value));
          setChecked(value);
          e.currentTarget.indeterminate = false;
        }}
        className="size-4 accent-current"
      />
      {label}
    </label>
  );
}
