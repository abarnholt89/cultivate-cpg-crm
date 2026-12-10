"use client";

import { useEffect, useState } from "react";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";

// "Cost of Business" for one brand × retailer: shown on the retailer card and
// edited in a side panel. All text fields except Data driven / Halo Effect (Yes/No).

const DARK_TEAL = "#123b52";
const MINT = "#78f5cd";

export type CostOfBusiness = {
  stores: string | null;
  store_type: string | null;
  states_in: string | null;
  review: string | null;
  distribution: string | null;
  cost: string | null;
  competitors: string | null;
  data_driven: boolean | null;
  adoption: string | null;
  halo_effect: boolean | null;
};

type TextKey = Exclude<keyof CostOfBusiness, "data_driven" | "halo_effect">;
type YesNoKey = "data_driven" | "halo_effect";

// Field order as shown on the card and in the panel.
export const COB_FIELDS: ({ key: TextKey; label: string; yesNo?: false } | { key: YesNoKey; label: string; yesNo: true })[] = [
  { key: "stores", label: "Stores" },
  { key: "store_type", label: "Type" },
  { key: "states_in", label: "States in" },
  { key: "review", label: "Review" },
  { key: "distribution", label: "Distribution" },
  { key: "cost", label: "Cost" },
  { key: "competitors", label: "Competitors" },
  { key: "data_driven", label: "Data driven", yesNo: true },
  { key: "adoption", label: "Adoption" },
  { key: "halo_effect", label: "Halo Effect", yesNo: true },
];

export const emptyCostOfBusiness = (): CostOfBusiness => ({
  stores: null, store_type: null, states_in: null, review: null, distribution: null,
  cost: null, competitors: null, data_driven: null, adoption: null, halo_effect: null,
});

const yesNoText = (v: boolean | null) => (v === true ? "Yes" : v === false ? "No" : "");

/** Box on the retailer card; "Edit" opens the side panel. `onEdit` left out = read only (clients). */
export function costOfBusinessFilled(v: CostOfBusiness | undefined) {
  return !!v && COB_FIELDS.some((f) => (f.yesNo ? v[f.key] !== null : !!(v[f.key] as string | null)?.trim()));
}

export function CostOfBusinessBox({ value, onEdit }: { value: CostOfBusiness | undefined; onEdit?: () => void }) {
  const v = value ?? emptyCostOfBusiness();
  const filled = costOfBusinessFilled(value);
  return (
    <div data-tour="rc-cob" className="rounded-xl p-3 space-y-2 min-w-0 h-full" style={{ border: "1px solid var(--border)" }}>
      <div className="flex items-center justify-between gap-2">
        <div className="text-sm font-semibold" style={{ color: "var(--foreground)" }}>Cost of Business</div>
        {onEdit && (
          <button type="button" onClick={onEdit}
            className="rounded-md px-2.5 py-1 text-xs font-semibold transition hover:opacity-85"
            style={{ background: DARK_TEAL, color: MINT }}>
            {filled ? "Edit" : "+ Add"}
          </button>
        )}
      </div>
      {filled ? (
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-xs">
          {COB_FIELDS.map((f) => {
            const text = f.yesNo ? yesNoText(v[f.key]) : ((v[f.key] as string | null) ?? "").trim();
            return (
              <div key={f.key} className="contents">
                <dt className="font-medium text-muted-foreground whitespace-nowrap">{f.label}</dt>
                <dd className="min-w-0 whitespace-pre-wrap break-words" style={{ color: text ? "var(--foreground)" : "var(--muted-foreground)" }}>
                  {f.yesNo && text ? (
                    <span className="rounded-full px-2 py-px text-[11px] font-semibold"
                      style={v[f.key] ? { background: "#e3f8f0", color: DARK_TEAL } : { background: "var(--muted)", color: "var(--muted-foreground)" }}>
                      {text}
                    </span>
                  ) : text || "—"}
                </dd>
              </div>
            );
          })}
        </dl>
      ) : onEdit ? (
        <button type="button" onClick={onEdit} className="w-full rounded-lg px-3 py-4 text-left text-xs text-muted-foreground hover:bg-muted">
          Nothing added yet. Click + Add to fill in stores, type, states, cost, competitors and more.
        </button>
      ) : (
        <p className="px-1 py-2 text-xs text-muted-foreground">Nothing added yet.</p>
      )}
    </div>
  );
}

/** Side panel to view and edit every field. */
export function CostOfBusinessPanel({
  open, brandName, retailerName, value, onClose, onSave, tableMissing,
}: {
  open: boolean;
  brandName: string;
  retailerName: string;
  value: CostOfBusiness | undefined;
  onClose: () => void;
  onSave: (next: CostOfBusiness) => Promise<string | null>; // returns an error message, or null
  tableMissing?: boolean;
}) {
  const [draft, setDraft] = useState<CostOfBusiness>(value ?? emptyCostOfBusiness());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  // Fresh copy each time the panel opens.
  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => { setDraft(value ?? emptyCostOfBusiness()); setError(""); }, 0);
    return () => clearTimeout(t);
  }, [open, value]);

  const set = <K extends keyof CostOfBusiness>(k: K, v: CostOfBusiness[K]) => setDraft((d) => ({ ...d, [k]: v }));

  async function save() {
    setSaving(true);
    setError("");
    const err = await onSave(draft);
    setSaving(false);
    if (err) setError(err);
    else onClose();
  }

  return (
    <Sheet open={open} onOpenChange={(o) => { if (!o && !saving) onClose(); }}>
      <SheetContent side="right" className="w-full sm:max-w-md p-0 gap-0 flex flex-col [&>button:last-child]:text-white">
        <SheetHeader className="px-4 py-3" style={{ background: DARK_TEAL }}>
          <SheetTitle className="text-white">Cost of Business</SheetTitle>
          <SheetDescription style={{ color: MINT }}>{brandName} · {retailerName}</SheetDescription>
        </SheetHeader>

        {/* Compact: label on the left, one line per field, so everything fits without scrolling */}
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
          {tableMissing && (
            <p className="mb-2 rounded-md px-3 py-2 text-xs" style={{ background: "#fff7e6", color: "#6b4a00" }}>
              Run the Cost of Business SQL in Supabase before saving.
            </p>
          )}
          <div className="grid grid-cols-[92px_minmax(0,1fr)] items-center gap-x-3 gap-y-1.5">
          {COB_FIELDS.map((f) => (
            <div key={f.key} className="contents">
              <label htmlFor={`cob-${f.key}`} className="text-xs font-semibold" style={{ color: DARK_TEAL }}>{f.label}</label>
              {f.yesNo ? (
                <div role="radiogroup" aria-label={f.label} className="flex gap-1">
                  {([true, false] as const).map((opt) => {
                    const on = draft[f.key] === opt;
                    return (
                      <button key={String(opt)} type="button" role="radio" aria-checked={on}
                        // Click the chosen one again to clear it.
                        onClick={() => set(f.key, on ? null : opt)}
                        className="h-7 rounded-md px-3 text-xs font-semibold transition"
                        style={on
                          ? { background: DARK_TEAL, color: MINT, border: `1px solid ${DARK_TEAL}` }
                          : { background: "var(--card)", color: DARK_TEAL, border: "1px solid var(--border)" }}>
                        {opt ? "Yes" : "No"}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <input id={`cob-${f.key}`} type="text"
                  value={(draft[f.key] as string | null) ?? ""}
                  onChange={(e) => set(f.key, e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void save(); } }}
                  className="h-8 w-full rounded-md px-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#78f5cd]"
                  style={{ border: "1px solid var(--border)", background: "var(--card)", color: "var(--foreground)" }} />
              )}
            </div>
          ))}
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 px-4 py-2.5" style={{ borderTop: "1px solid var(--border)" }}>
          <p className="text-xs text-red-600">{error}</p>
          <div className="flex gap-2">
            <button type="button" onClick={onClose} disabled={saving} className="rounded-lg px-3 py-1.5 text-sm text-muted-foreground hover:text-foreground">Cancel</button>
            <button type="button" onClick={save} disabled={saving}
              className="rounded-lg px-4 py-1.5 text-sm font-semibold disabled:opacity-50" style={{ background: DARK_TEAL, color: "#fff" }}>
              {saving ? "Saving…" : "Save"}
            </button>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
