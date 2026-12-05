"use client";

import { useState } from "react";
import { supabase } from "@/lib/supabaseClient";
import CategoryPicker from "@/components/brands/CategoryPicker";

// A brand's category tags, with + (add) and 🗑 (remove) for admins / reps.
// Removing calls remove_brand_categories: a dry run first to count what will go,
// then the real delete (all or nothing). Used on the brand Overview and the All Brands side panel.

type RemovePreview = { rep_tasks: number; retailer_timing: number; category_timing: number; categories: number };

export default function BrandCategoryTags({
  brandId,
  brandName,
  categories,
  onChange,
  canEdit,
  className = "mt-2",
  compact = false,
  onDark = false,
}: {
  brandId: string;
  brandName: string;
  categories: string[];
  onChange: (next: string[]) => void;
  canEdit: boolean;
  className?: string;
  compact?: boolean; // smaller tags and + / 🗑 buttons (brand header)
  /** Colours for a dark (teal) background, e.g. the side panel header: mint tags and buttons. */
  onDark?: boolean;
}) {
  const [catAddOpen, setCatAddOpen] = useState(false);
  const [catAddSelected, setCatAddSelected] = useState<Set<string>>(new Set());
  const [catAddSaving, setCatAddSaving] = useState(false);
  const [catAddError, setCatAddError] = useState("");
  const [catRemoveOpen, setCatRemoveOpen] = useState(false);
  const [catRemoveSelected, setCatRemoveSelected] = useState<Set<string>>(new Set());
  const [catRemoveConfirm, setCatRemoveConfirm] = useState(false);
  const [catRemoveSaving, setCatRemoveSaving] = useState(false);
  const [catRemoveError, setCatRemoveError] = useState("");
  // Counts from remove_brand_categories(dry run), shown in the confirm popup.
  const [catRemovePreview, setCatRemovePreview] = useState<RemovePreview | null>(null);

  if (!(categories.length > 0 || canEdit)) return null;

  return (

    <div className={`relative flex flex-wrap items-center ${compact ? "gap-1" : "gap-1.5"} ${className}`}>
      {categories.map((cat) => (
        <span
          key={cat}
          className={compact ? "text-[11px] leading-[16px] py-px px-1.5 rounded font-medium max-w-full break-words" : "text-xs px-2 py-0.5 rounded-md font-medium max-w-full break-words"}
          style={onDark ? { background: "#78f5cd", color: "#123b52" } : { background: "var(--sidebar)", color: "var(--sidebar-foreground)" }}
        >
          {cat}
        </span>
      ))}
      {/* + / 🗑 and their pop-ups, which open beside the buttons */}
      <span className="relative inline-flex items-center gap-1">
      {canEdit && (
        <button
          type="button"
          onClick={() => { setCatRemoveOpen(false); setCatAddOpen((o) => !o); setCatAddSelected(new Set()); setCatAddError(""); }}
          title="Add category"
          aria-label="Add category"
          className={compact ? "text-[11px] w-[18px] h-[18px] rounded font-bold leading-none border hover:bg-secondary" : "text-xs w-6 h-[22px] rounded-md font-bold leading-none border hover:bg-secondary"}
          style={onDark ? { borderColor: "#78f5cd", color: "#78f5cd" } : { borderColor: "var(--sidebar)", color: "var(--sidebar)" }}
        >
          +
        </button>
      )}
      {canEdit && categories.length > 0 && (
        <button
          type="button"
          onClick={() => { setCatAddOpen(false); setCatRemoveOpen((o) => !o); setCatRemoveSelected(new Set()); setCatRemoveError(""); }}
          title="Remove categories"
          aria-label="Remove categories"
          className={compact ? "text-[9px] w-[18px] h-[18px] rounded border hover:bg-red-50 flex items-center justify-center" : "text-xs w-6 h-[22px] rounded-md border hover:bg-red-50 flex items-center justify-center"}
          style={{ borderColor: onDark ? "#78f5cd" : "var(--sidebar)" }}
        >
          🗑
        </button>
      )}
      {catRemoveOpen && (
        <div className="absolute left-full bottom-0 ml-2 z-30 w-80 rounded-lg border bg-background p-3 shadow-lg space-y-3 text-foreground">
          <div className="flex items-baseline justify-between">
            <span className="text-sm font-medium">Remove categories</span>
            <span className="text-xs text-muted-foreground">{catRemoveSelected.size} selected</span>
          </div>
          <div className="max-h-64 overflow-y-auto border rounded divide-y">
            {categories.map((cat) => (
              <label key={cat} className="flex items-center gap-3 px-3 py-2 text-sm cursor-pointer hover:bg-secondary">
                <input
                  type="checkbox"
                  checked={catRemoveSelected.has(cat)}
                  onChange={() => setCatRemoveSelected((prev) => {
                    const next = new Set(prev);
                    if (next.has(cat)) next.delete(cat); else next.add(cat);
                    return next;
                  })}
                />
                {cat}
              </label>
            ))}
          </div>
          {catRemoveError && <p className="text-xs text-red-600">{catRemoveError}</p>}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setCatRemoveOpen(false)}
              className="px-3 py-1.5 rounded-lg text-sm text-muted-foreground hover:text-foreground">
              Cancel
            </button>
            <button
              type="button"
              disabled={catRemoveSelected.size === 0}
              onClick={async () => {
                setCatRemoveError("");
                setCatRemovePreview(null);
                setCatRemoveConfirm(true);
                const { data, error: err } = await supabase.rpc("remove_brand_categories", {
                  p_brand_id: brandId, p_categories: [...catRemoveSelected], p_dry_run: true,
                });
                if (err) setCatRemoveError(err.message);
                else setCatRemovePreview((data as RemovePreview[])?.[0] ?? null);
              }}
              className="px-3 py-1.5 rounded-lg text-sm font-medium text-white bg-red-600 hover:bg-red-700 disabled:opacity-50"
            >
              Remove{catRemoveSelected.size ? ` ${catRemoveSelected.size}` : ""}
            </button>
          </div>
        </div>
      )}
      {catRemoveConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-sm rounded-xl border bg-background p-5 shadow-xl space-y-3 text-foreground">
            <h2 className="text-base font-semibold text-foreground">
              Delete {catRemoveSelected.size} categor{catRemoveSelected.size === 1 ? "y" : "ies"}?
            </h2>
            <p className="text-sm text-muted-foreground">
              Are you sure you want to delete {catRemoveSelected.size === 1 ? "this category" : "these categories"} from {brandName || "this brand"}? This also permanently deletes:
            </p>
            {catRemovePreview ? (
              <ul className="text-sm list-disc pl-5 space-y-0.5 text-foreground">
                <li>{catRemovePreview.retailer_timing} retailer status &amp; timing row{catRemovePreview.retailer_timing === 1 ? "" : "s"}</li>
                <li>{catRemovePreview.category_timing} per-retailer review date{catRemovePreview.category_timing === 1 ? "" : "s"}</li>
                <li>{catRemovePreview.rep_tasks} rep task{catRemovePreview.rep_tasks === 1 ? "" : "s"}</li>
              </ul>
            ) : !catRemoveError ? (
              <p className="text-xs text-muted-foreground">Counting what will be deleted…</p>
            ) : null}
            <p className="text-xs font-medium text-red-600">This can&apos;t be undone.</p>
            <div className="flex flex-wrap gap-1.5">
              {[...catRemoveSelected].sort((a, b) => a.localeCompare(b)).map((c) => (
                <span key={c} className="text-xs px-2 py-0.5 rounded-md bg-red-50 text-red-700 font-medium">{c}</span>
              ))}
            </div>
            {catRemoveError && <p className="text-xs text-red-600">{catRemoveError}</p>}
            <div className="flex justify-end gap-2 pt-1">
              <button type="button" onClick={() => setCatRemoveConfirm(false)} disabled={catRemoveSaving}
                className="px-3 py-1.5 rounded-lg text-sm border disabled:opacity-50"
                style={{ borderColor: "var(--border)", color: "var(--muted-foreground)" }}>
                Cancel
              </button>
              <button
                type="button"
                disabled={catRemoveSaving || !catRemovePreview}
                onClick={async () => {
                  setCatRemoveSaving(true);
                  setCatRemoveError("");
                  // One database call deletes the category and everything tied to it (all or nothing).
                  const { error: err } = await supabase.rpc("remove_brand_categories", {
                    p_brand_id: brandId, p_categories: [...catRemoveSelected], p_dry_run: false,
                  });
                  setCatRemoveSaving(false);
                  if (err) { setCatRemoveError(err.message); return; }
                  const gone = new Set([...catRemoveSelected].map((c) => c.toLowerCase()));
                  onChange(categories.filter((c) => !gone.has(c.toLowerCase())));
                  setCatRemoveConfirm(false);
                  setCatRemoveOpen(false);
                  setCatRemoveSelected(new Set());
                }}
                className="px-3 py-1.5 rounded-lg text-sm font-medium text-white bg-red-600 hover:bg-red-700 disabled:opacity-50"
              >
                {catRemoveSaving ? "Deleting…" : "Delete"}
              </button>
            </div>
          </div>
        </div>
      )}
      {catAddOpen && (
        <div className="absolute left-full bottom-0 ml-2 z-30 w-80 rounded-lg border bg-background p-3 shadow-lg space-y-3 text-foreground">
          <CategoryPicker selected={catAddSelected} onChange={setCatAddSelected} exclude={categories} />
          {catAddError && <p className="text-xs text-red-600">{catAddError}</p>}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setCatAddOpen(false)} disabled={catAddSaving}
              className="px-3 py-1.5 rounded-lg text-sm text-muted-foreground hover:text-foreground disabled:opacity-50">
              Cancel
            </button>
            <button
              type="button"
              disabled={catAddSaving || catAddSelected.size === 0}
              onClick={async () => {
                setCatAddSaving(true);
                setCatAddError("");
                // Granting categories also seeds the brand's retailer timing rows (DB trigger).
                const { error: err } = await supabase
                  .from("brand_category_access")
                  .insert([...catAddSelected].map((universal_category) => ({ brand_id: brandId, universal_category })));
                setCatAddSaving(false);
                if (err) { setCatAddError(err.message); return; }
                onChange([...categories, ...catAddSelected].sort((a, b) => a.localeCompare(b)));
                setCatAddOpen(false);
              }}
              className="px-3 py-1.5 rounded-lg text-sm font-medium disabled:opacity-50"
              style={{ background: "var(--sidebar)", color: "var(--sidebar-foreground)" }}
            >
              {catAddSaving ? "Adding…" : `Add${catAddSelected.size ? ` ${catAddSelected.size}` : ""}`}
            </button>
          </div>
        </div>
      )}
      </span>
    </div>
  );
}
