"use client";

import { useEffect, useMemo, useRef, useState } from "react";

// Dropdown with a search bar and checkboxes for picking several options.
// Options are { value, label }; an optional `hint` is shown in grey after the label
// and is searchable too (e.g. a UPC).

export type MultiSelectOption = { value: string; label: string; hint?: string };

export default function MultiSelect({
  options,
  selected,
  onChange,
  placeholder = "Select…",
  searchPlaceholder = "Search…",
  noun = "selected",
  allLabel,
}: {
  options: MultiSelectOption[];
  selected: string[];
  onChange: (next: string[]) => void;
  placeholder?: string;
  searchPlaceholder?: string;
  noun?: string;
  /** When set, the first row is this "all" choice (e.g. "All Brands"): ticked when nothing is picked; clicking it clears the picks. */
  allLabel?: string;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const wrapRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const selectedSet = useMemo(() => new Set(selected), [selected]);
  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return options;
    return options.filter((o) => o.label.toLowerCase().includes(q) || (o.hint ?? "").toLowerCase().includes(q));
  }, [options, search]);

  // Close on click outside / Esc.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  useEffect(() => { if (open) searchRef.current?.focus(); }, [open]);

  const toggle = (v: string) =>
    onChange(selectedSet.has(v) ? selected.filter((x) => x !== v) : [...selected, v]);
  const allVisibleTicked = visible.length > 0 && visible.every((o) => selectedSet.has(o.value));
  const tickAllVisible = () => {
    if (allVisibleTicked) {
      const drop = new Set(visible.map((o) => o.value));
      onChange(selected.filter((v) => !drop.has(v)));
    } else {
      const next = new Set(selected);
      visible.forEach((o) => next.add(o.value));
      onChange([...next]);
    }
  };

  const buttonText =
    selected.length === 0
      ? placeholder
      : selected.length === 1
        ? options.find((o) => o.value === selected[0])?.label ?? `1 ${noun}`
        : `${selected.length} ${noun}`;

  const fieldStyle = { border: "1px solid var(--border)", background: "var(--secondary)", color: "var(--foreground)" };

  return (
    <div className="relative" ref={wrapRef}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="listbox"
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-sm"
        style={fieldStyle}
      >
        <span className={`truncate ${selected.length === 0 ? "text-muted-foreground" : ""}`}>{buttonText}</span>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"
          className={`shrink-0 text-muted-foreground transition-transform ${open ? "rotate-180" : ""}`}>
          <path d="M6 9l6 6 6-6" />
        </svg>
      </button>

      {open && (
        <div className="absolute left-0 right-0 top-full z-30 mt-1 rounded-lg border border-border bg-card shadow-lg">
          <div className="border-b border-border p-2">
            <input
              ref={searchRef}
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={searchPlaceholder}
              className="w-full rounded-md px-2.5 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
              style={fieldStyle}
            />
            <div className="mt-1.5 flex items-center justify-between text-xs">
              <button type="button" onClick={tickAllVisible} disabled={visible.length === 0}
                className="font-medium text-foreground hover:underline disabled:opacity-40">
                {allVisibleTicked ? "Untick all" : "Tick all"}{search.trim() ? " shown" : ""}
              </button>
              {selected.length > 0 && (
                <button type="button" onClick={() => onChange([])} className="text-muted-foreground hover:text-foreground">
                  Clear ({selected.length})
                </button>
              )}
            </div>
          </div>
          <ul role="listbox" aria-multiselectable="true" className="max-h-64 overflow-y-auto py-1">
            {allLabel && !search.trim() && (
              <li className="border-b border-border">
                <label className="flex cursor-pointer items-start gap-2 px-3 py-1.5 text-sm font-medium hover:bg-secondary">
                  <input type="checkbox" className="mt-0.5 shrink-0" checked={selected.length === 0} onChange={() => onChange([])} />
                  <span>{allLabel}</span>
                </label>
              </li>
            )}
            {visible.length === 0 && <li className="px-3 py-2 text-sm text-muted-foreground">No matches.</li>}
            {visible.map((o) => (
              <li key={o.value}>
                <label className="flex cursor-pointer items-start gap-2 px-3 py-1.5 text-sm hover:bg-secondary">
                  <input type="checkbox" className="mt-0.5 shrink-0" checked={selectedSet.has(o.value)} onChange={() => toggle(o.value)} />
                  <span className="min-w-0">
                    {o.label}
                    {o.hint && <span className="ml-1 text-xs text-muted-foreground">{o.hint}</span>}
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
