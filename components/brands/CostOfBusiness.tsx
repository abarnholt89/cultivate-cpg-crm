"use client";

import { useEffect, useState } from "react";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";

// "Cost of Business" for one brand × retailer: free notes.
// The card shows the first three lines; "See more" opens a side panel with all of it.
// The team edits in the panel; clients only read.

const DARK_TEAL = "#123b52";
const MINT = "#78f5cd";

// One-line guide shown in the empty notes box.
export const COB_GUIDE = "e.g. Stores, Type, States in, Review, Distribution, Cost, Competitors, Data driven (Y/N), Adoption, Halo Effect (Y/N)";

const editedLine = (at?: string | null, by?: string | null) =>
  at ? `Last edited ${new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}${by ? ` by ${by}` : ""}` : "";

/** Box on the retailer card. `onSave` left out = read only (clients). onSave returns an error message or null. */
export function CostOfBusinessBox({
  value,
  onSave,
  editedAt,
  editedBy,
  brandName = "",
  retailerName = "",
}: {
  value: string | null | undefined;
  onSave?: (next: string) => Promise<string | null>;
  editedAt?: string | null;
  editedBy?: string | null;
  brandName?: string;
  retailerName?: string;
}) {
  const text = (value ?? "").trim();
  const [open, setOpen] = useState(false);
  const [justSaved, setJustSaved] = useState(false);
  // "See more" when there's more than three lines' worth (always for the team, so they can edit).
  const long = text.split("\n").length > 3 || text.length > 180;
  const showSeeMore = long || !!onSave;

  // Wrap save so the card can say "Changes saved" next to the title for a few seconds.
  const handleSave = onSave
    ? async (next: string) => {
        const err = await onSave(next);
        if (!err) { setJustSaved(true); setTimeout(() => setJustSaved(false), 4000); }
        return err;
      }
    : undefined;

  return (
    <div data-tour="rc-cob" className="rounded-xl p-3 space-y-1.5 min-w-0" style={{ border: "1px solid var(--border)" }}>
      <div className="flex items-center justify-between gap-2">
        <div className="text-sm font-bold" style={{ color: "#123b52" }}>Cost of Business</div>
        {justSaved && <span className="text-[11px] font-semibold" style={{ color: "#166534" }}>✓ Changes saved</span>}
      </div>

      {text ? (
        <>
          <p onClick={() => setOpen(true)} title="Open notes"
            className="line-clamp-3 cursor-pointer whitespace-pre-wrap break-words text-sm leading-relaxed" style={{ color: "var(--foreground)" }}>{text}</p>
          {showSeeMore && (
            <button type="button" onClick={() => setOpen(true)} className="text-xs font-semibold underline" style={{ color: DARK_TEAL }}>
              See more
            </button>
          )}
        </>
      ) : onSave ? (
        <button type="button" onClick={() => setOpen(true)} className="w-full rounded-lg px-2 py-2 text-left text-xs text-muted-foreground hover:bg-muted">
          No notes yet. Click to write.
        </button>
      ) : (
        <p className="px-1 py-1 text-xs text-muted-foreground">Nothing added yet.</p>
      )}

      {text && editedAt && <p className="text-[11px] text-muted-foreground">{editedLine(editedAt, editedBy)}</p>}

      <CostOfBusinessPanel open={open} onClose={() => setOpen(false)} value={value ?? ""} onSave={handleSave}
        editedAt={editedAt} editedBy={editedBy} brandName={brandName} retailerName={retailerName} />
    </div>
  );
}

/** Side panel: full notes. Team edits and saves; clients read. */
function CostOfBusinessPanel({
  open, onClose, value, onSave, editedAt, editedBy, brandName, retailerName,
}: {
  open: boolean;
  onClose: () => void;
  value: string;
  onSave?: (next: string) => Promise<string | null>;
  editedAt?: string | null;
  editedBy?: string | null;
  brandName: string;
  retailerName: string;
}) {
  const [draft, setDraft] = useState(value);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  // Fresh copy each time it opens.
  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => { setDraft(value); setError(""); }, 0);
    return () => clearTimeout(t);
  }, [open, value]);

  async function save() {
    if (!onSave) return;
    setSaving(true);
    setError("");
    const err = await onSave(draft);
    setSaving(false);
    if (err) setError(err);
    else onClose();
  }

  return (
    <Sheet open={open} onOpenChange={(o) => { if (!o && !saving) onClose(); }}>
      <SheetContent side="right" className="w-full sm:max-w-lg p-0 gap-0 flex flex-col [&>button:last-child]:text-white">
        <SheetHeader className="px-4 py-3" style={{ background: DARK_TEAL }}>
          <SheetTitle className="text-white">Cost of Business</SheetTitle>
          <SheetDescription style={{ color: MINT }}>{[brandName, retailerName].filter(Boolean).join(" · ")}</SheetDescription>
        </SheetHeader>

        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          {onSave ? (
            <textarea
              autoFocus
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void save(); } }}
              placeholder={COB_GUIDE}
              className="h-full min-h-[18rem] w-full resize-none rounded-lg px-3 py-2 text-sm leading-relaxed focus:outline-none focus:ring-2 focus:ring-[#78f5cd]"
              style={{ border: "1px solid var(--border)", background: "var(--card)", color: "var(--foreground)" }}
            />
          ) : (
            <p className="whitespace-pre-wrap break-words text-sm leading-relaxed" style={{ color: "var(--foreground)" }}>{value || "Nothing added yet."}</p>
          )}
        </div>

        <div className="flex items-center justify-between gap-2 px-4 py-2.5" style={{ borderTop: "1px solid var(--border)" }}>
          <p className={`text-xs ${error ? "text-red-600" : "text-muted-foreground"}`}>{error || editedLine(editedAt, editedBy)}</p>
          {onSave ? (
            <div className="flex gap-2">
              <button type="button" onClick={onClose} disabled={saving} className="rounded-lg px-3 py-1.5 text-sm text-muted-foreground hover:text-foreground">Cancel</button>
              <button type="button" onClick={save} disabled={saving || draft === value}
                className="rounded-lg px-4 py-1.5 text-sm font-semibold disabled:opacity-50" style={{ background: DARK_TEAL, color: "#fff" }}>
                {saving ? "Saving…" : "Save"}
              </button>
            </div>
          ) : (
            <button type="button" onClick={onClose} className="rounded-lg px-3 py-1.5 text-sm text-muted-foreground hover:text-foreground">Close</button>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
