"use client";

import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabaseClient";

// Category choices = every distinct universal_category already used in the
// review calendar or granted to a brand (there is no master category table).
export async function loadCategoryOptions(): Promise<string[]> {
  const byKey = new Map<string, string>();
  for (const table of ["category_review_calendar", "brand_category_access"]) {
    const PAGE = 1000;
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await supabase
        .from(table)
        .select("universal_category")
        .not("universal_category", "is", null)
        .range(from, from + PAGE - 1);
      if (error || !data) break;
      for (const r of data as { universal_category: string | null }[]) {
        const c = r.universal_category?.trim();
        if (c && !byKey.has(c.toLowerCase())) byKey.set(c.toLowerCase(), c);
      }
      if (data.length < PAGE) break;
    }
  }
  return [...byKey.values()].sort((a, b) => a.localeCompare(b));
}

// Search box + checkbox list + selected tags. `exclude` hides categories the
// brand already has (case-insensitive).
export default function CategoryPicker({
  selected, onChange, exclude = [],
}: {
  selected: Set<string>;
  onChange: (next: Set<string>) => void;
  exclude?: string[];
}) {
  const [options, setOptions] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");

  useEffect(() => {
    loadCategoryOptions().then((opts) => { setOptions(opts); setLoading(false); });
  }, []);

  const visible = useMemo(() => {
    const ex = new Set(exclude.map((c) => c.trim().toLowerCase()));
    const q = search.trim().toLowerCase();
    return options.filter((o) => !ex.has(o.toLowerCase()) && (!q || o.toLowerCase().includes(q)));
  }, [options, search, exclude]);

  function toggle(cat: string) {
    const next = new Set(selected);
    if (next.has(cat)) next.delete(cat); else next.add(cat);
    onChange(next);
  }

  return (
    <div className="space-y-2">
      <div className="flex items-baseline justify-between">
        <span className="text-sm font-medium">Categories</span>
        <span className="text-xs text-muted-foreground">{selected.size} selected</span>
      </div>

      {selected.size > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {[...selected].sort((a, b) => a.localeCompare(b)).map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => toggle(cat)}
              title="Remove"
              className="text-xs px-2 py-0.5 rounded-md font-medium"
              style={{ background: "var(--sidebar)", color: "var(--sidebar-foreground)" }}
            >
              {cat} ×
            </button>
          ))}
        </div>
      )}

      <input
        className="w-full border rounded p-2 text-sm"
        placeholder="Search categories…"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        style={{ background: "var(--background)", color: "var(--foreground)" }}
      />

      <div className="max-h-64 overflow-y-auto border rounded divide-y">
        {loading ? (
          <p className="p-3 text-sm text-muted-foreground">Loading categories…</p>
        ) : visible.length === 0 ? (
          <p className="p-3 text-sm text-muted-foreground">No categories match.</p>
        ) : (
          visible.map((cat) => (
            <label key={cat} className="flex items-center gap-3 px-3 py-2 text-sm cursor-pointer hover:bg-secondary">
              <input type="checkbox" checked={selected.has(cat)} onChange={() => toggle(cat)} />
              {cat}
            </label>
          ))
        )}
      </div>
    </div>
  );
}
