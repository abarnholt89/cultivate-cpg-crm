"use client";

// Excel-style column filter for a table header: a ▾ button that opens a
// searchable checklist of the column's values. `selected` null = no filter.

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

export type FilterOption = { value: string; label: string };

export function ColumnFilter({
  label,
  options,
  selected,
  onChange,
  variant = "header",
  onOpen,
  loading = false,
}: {
  /** Show "Loading…" in the list while its values are still coming. */
  loading?: boolean;
  /** Called when the checklist opens (e.g. to load every date's values). */
  onOpen?: () => void;
  /** "header": small ▾ for a dark table header. "field": a full-width box for forms. */
  variant?: "header" | "field";
  label: string;
  options: FilterOption[];
  selected: Set<string> | null;
  onChange: (next: Set<string> | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const active = selected !== null;

  // Fixed position under the button, so the table's scroll box doesn't clip it.
  useLayoutEffect(() => {
    if (!open || !btnRef.current) return;
    const r = btnRef.current.getBoundingClientRect();
    const width = 260;
    setPos({ top: r.bottom + 4, left: Math.max(8, Math.min(r.left, window.innerWidth - width - 8)) });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (popRef.current?.contains(t) || btnRef.current?.contains(t)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    const onScroll = (e: Event) => { if (!popRef.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onScroll);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onScroll);
    };
  }, [open]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? options.filter((o) => o.label.toLowerCase().includes(q)) : options;
  }, [options, query]);

  const isChecked = (v: string) => (selected ? selected.has(v) : true);
  // Lists can narrow (other columns' filters), so count only values on this list.
  const pickedCount = selected ? options.filter((o) => selected.has(o.value)).length : options.length;
  const current = () => new Set(options.filter((o) => isChecked(o.value)).map((o) => o.value));

  function toggle(v: string) {
    const next = current();
    if (next.has(v)) next.delete(v); else next.add(v);
    onChange(next.size === options.length ? null : next);
  }

  // Select all / Unselect all act on what the search shows.
  const allShownChecked = shown.length > 0 && shown.every((o) => isChecked(o.value));
  const noneShownChecked = shown.every((o) => !isChecked(o.value));
  function setShown(checked: boolean) {
    const next = current();
    for (const o of shown) { if (checked) next.add(o.value); else next.delete(o.value); }
    onChange(next.size === options.length ? null : next);
  }
  // Keep just this one value.
  function only(v: string) {
    onChange(options.length === 1 ? null : new Set([v]));
  }

  return (
    <>
      {variant === "field" ? (
      <button
        ref={btnRef}
        type="button"
        onClick={() => { setQuery(""); if (!open) onOpen?.(); setOpen((o) => !o); }}
        aria-label={`Filter ${label}`}
        className="flex h-8 w-full items-center justify-between gap-2 rounded-lg border px-2.5 text-left text-xs"
        style={active ? { borderColor: "#123b52", background: "#CCFBF1", color: "#123b52" } : { borderColor: "#cbd5e1", background: "#fff", color: "#334155" }}
      >
        <span className="truncate">
          {!active ? `All (${options.length})`
            : pickedCount === 0 ? "None picked"
            : pickedCount === 1 ? (options.find((o) => selected!.has(o.value))?.label ?? "1 picked")
            : `${pickedCount} of ${options.length} picked`}
        </span>
        <span aria-hidden="true">▾</span>
      </button>
      ) : (
      <button
        ref={btnRef}
        type="button"
        onClick={() => { setQuery(""); if (!open) onOpen?.(); setOpen((o) => !o); }}
        title={active ? `Filtered: ${pickedCount} of ${options.length}` : `Filter ${label}`}
        aria-label={`Filter ${label}`}
        className="ml-1 inline-flex h-5 min-w-5 items-center justify-center rounded px-1 text-[10px] font-bold align-middle"
        style={active ? { background: "#78f5cd", color: "#123b52" } : { background: "rgba(255,255,255,0.12)", color: "#fff" }}
      >
        {active ? `${pickedCount} ▾` : "▾"}
      </button>
      )}
      {open && pos && (
        <div
          ref={popRef}
          className="fixed z-[60] w-[260px] rounded-lg border bg-white p-2 text-xs normal-case font-normal shadow-xl"
          style={{ top: pos.top, left: pos.left, color: "#0f172a", borderColor: "#cbd5e1" }}
        >
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={`Search ${label.toLowerCase()}…`}
            className="mb-2 h-7 w-full rounded border px-2 text-xs outline-none focus:ring-2 focus:ring-teal-500"
            style={{ borderColor: "#cbd5e1" }}
          />
          <div className="flex items-center gap-3 border-b px-1 pb-1.5 font-semibold" style={{ borderColor: "#e2e8f0" }}>
            <button type="button" onClick={() => setShown(true)} disabled={allShownChecked}
              className="hover:underline disabled:opacity-40" style={{ color: "#123b52" }}>
              {query.trim() ? "Select all shown" : "Select all"}
            </button>
            <button type="button" onClick={() => setShown(false)} disabled={noneShownChecked}
              className="hover:underline disabled:opacity-40" style={{ color: "#123b52" }}>
              {query.trim() ? "Unselect all shown" : "Unselect all"}
            </button>
          </div>
          <div className="mt-1 max-h-60 overflow-y-auto">
            {loading ? (
              <p className="px-1 py-2 text-slate-500">Loading all dates…</p>
            ) : shown.length === 0 ? (
              <p className="px-1 py-2 text-slate-500">No matches</p>
            ) : shown.map((o) => (
              <div key={o.value} className="group flex items-center gap-2 rounded px-1 py-1 hover:bg-slate-50">
                <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2">
                  <input type="checkbox" checked={isChecked(o.value)} onChange={() => toggle(o.value)} />
                  <span className="truncate" title={o.label}>{o.label}</span>
                </label>
                <button type="button" onClick={() => only(o.value)} title={`Show only ${o.label}`}
                  className="shrink-0 rounded px-1.5 text-[10px] font-semibold opacity-0 group-hover:opacity-100 focus:opacity-100"
                  style={{ background: "#CCFBF1", color: "#123b52" }}>
                  Only
                </button>
              </div>
            ))}
          </div>
          <div className="mt-2 flex justify-between border-t pt-2" style={{ borderColor: "#e2e8f0" }}>
            <button type="button" onClick={() => onChange(null)} disabled={!active}
              className="text-slate-600 hover:underline disabled:opacity-40">
              Clear filter
            </button>
            <button type="button" onClick={() => setOpen(false)}
              className="rounded px-2.5 py-1 font-semibold" style={{ background: "#123b52", color: "#fff" }}>
              Done
            </button>
          </div>
        </div>
      )}
    </>
  );
}
