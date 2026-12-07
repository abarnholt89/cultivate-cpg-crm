"use client";

import { useMemo, useRef, useState } from "react";

// Pick any number of options: a button that opens a searchable checkbox list.
// Empty selection = "all" (shows the placeholder). The list floats with fixed
// positioning so it isn't clipped by scroll/overflow containers.

export type MultiPickerOption = { value: string; label: string };

export function MultiPicker({
  options,
  values,
  onChange,
  placeholder,
  noun,
  className = "",
  buttonStyle,
}: {
  options: MultiPickerOption[];
  values: string[];
  onChange: (values: string[]) => void;
  placeholder: string; // e.g. "All brands"
  noun: string; // singular, e.g. "brand" → "3 brands"
  className?: string;
  buttonStyle?: React.CSSProperties;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const selected = useMemo(() => new Set(values), [values]);

  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    const list = s ? options.filter((o) => o.label.toLowerCase().includes(s)) : options;
    // Picked ones first so they're easy to untick.
    return [...list].sort((a, b) => Number(selected.has(b.value)) - Number(selected.has(a.value)));
  }, [options, q, selected]);

  const label =
    values.length === 0 ? placeholder
    : values.length === 1 ? options.find((o) => o.value === values[0])?.label ?? `1 ${noun}`
    : `${values.length} ${noun}s`;

  function toggleOpen() {
    if (!open && btnRef.current) {
      const r = btnRef.current.getBoundingClientRect();
      setPos({ top: r.bottom + 4, left: Math.min(r.left, window.innerWidth - 300) });
      setQ("");
    }
    setOpen((o) => !o);
  }

  const toggle = (v: string) => onChange(selected.has(v) ? values.filter((x) => x !== v) : [...values, v]);

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        onClick={toggleOpen}
        aria-expanded={open}
        aria-haspopup="listbox"
        className={`inline-flex items-center justify-between gap-2 text-left ${className}`}
        style={buttonStyle}
      >
        <span className="truncate">{label}</span>
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0 opacity-70"><path d="m6 9 6 6 6-6" /></svg>
      </button>
      {open && pos && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div
            className="fixed z-50 w-72 rounded-xl border shadow-xl"
            style={{ top: pos.top, left: pos.left, background: "var(--card)", borderColor: "var(--border)", color: "var(--foreground)" }}
          >
            <div className="p-2" style={{ borderBottom: "1px solid var(--border)" }}>
              <input
                type="text"
                autoFocus
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder={`Type to find a ${noun}…`}
                className="h-8 w-full rounded-md px-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#78f5cd]"
                style={{ border: "1px solid var(--border)", background: "var(--background)", color: "var(--foreground)" }}
              />
            </div>
            <div role="listbox" aria-multiselectable="true" className="max-h-64 overflow-y-auto py-1">
              {shown.length === 0 ? (
                <p className="px-3 py-2 text-xs text-muted-foreground">No {noun}s match.</p>
              ) : shown.map((o) => (
                <label key={o.value} className="flex cursor-pointer items-center gap-2 px-3 py-1.5 text-sm hover:bg-black/5">
                  <input type="checkbox" className="h-3.5 w-3.5 accent-teal-700" checked={selected.has(o.value)} onChange={() => toggle(o.value)} />
                  <span className="truncate">{o.label}</span>
                </label>
              ))}
            </div>
            <div className="flex items-center justify-between gap-2 px-3 py-2 text-xs" style={{ borderTop: "1px solid var(--border)" }}>
              <div className="flex items-center gap-3">
                <button type="button" className="underline text-muted-foreground hover:text-foreground"
                  onClick={() => onChange([...new Set([...values, ...shown.map((o) => o.value)])])}>
                  Select {q.trim() ? "shown" : "all"}
                </button>
                <button type="button" className="underline text-muted-foreground hover:text-foreground" onClick={() => onChange([])}>
                  Clear
                </button>
              </div>
              <button type="button" onClick={() => setOpen(false)} className="rounded-md px-2.5 py-1 font-semibold" style={{ background: "#123b52", color: "#fff" }}>
                Done{values.length ? ` (${values.length})` : ""}
              </button>
            </div>
          </div>
        </>
      )}
    </>
  );
}
