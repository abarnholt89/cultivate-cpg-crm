"use client";

import { useEffect, useState } from "react";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Combobox } from "@/components/ui/combobox";
import { supabase } from "@/lib/supabaseClient";
import { fetchAllPages } from "@/lib/fetchAllPages";

// "Cost of Business": free notes for one RETAILER, shared by every brand.
// Saving it on any brand's retailer card (or from the All Brands Board) shows the
// same notes on that retailer's card for all brands.
// The card shows the first three lines; "See more" opens a side panel with all of it.
// The team edits in the panel; clients only read.

export type CobRecord = { notes: string; at: string | null; by: string | null };

/** Every retailer's notes the signed-in person can read, keyed by retailer id. */
export async function loadRetailerCob(): Promise<Record<string, CobRecord>> {
  const rows = await fetchAllPages<{ retailer_id: string; notes: string | null; updated_at: string | null; updated_by_name: string | null }>(
    (from, to) => supabase.from("retailer_cost_of_business")
      .select("retailer_id,notes,updated_at,updated_by_name").order("retailer_id").range(from, to)
  ).catch(() => []);
  const out: Record<string, CobRecord> = {};
  rows.forEach((c) => { out[c.retailer_id] = { notes: c.notes ?? "", at: c.updated_at, by: c.updated_by_name }; });
  return out;
}

/** Save one retailer's notes (all brands see them). Returns the saved record, or an error message. */
export async function saveRetailerCob(
  retailerId: string, next: string, userId: string | null, userName: string | null,
): Promise<CobRecord | string> {
  const notes = next.trim() ? next : null;
  const at = new Date().toISOString();
  const by = userName || null;
  const { error } = await supabase.from("retailer_cost_of_business").upsert(
    { retailer_id: retailerId, notes, updated_by: userId, updated_by_name: by, updated_at: at },
    { onConflict: "retailer_id" }
  );
  return error ? error.message : { notes: notes ?? "", at, by };
}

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
          <SheetDescription style={{ color: MINT }}>{[retailerName || brandName, "Same for every brand"].filter(Boolean).join(" · ")}</SheetDescription>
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

/** "Cost of Business" button for the All Brands Board (team only): pick any retailer
 *  and write its notes. They show on that retailer's card for every brand. */
export function CostOfBusinessBoardButton() {
  const [open, setOpen] = useState(false);
  const [retailers, setRetailers] = useState<{ value: string; label: string }[]>([]);
  const [cob, setCob] = useState<Record<string, CobRecord>>({});
  const [me, setMe] = useState<{ id: string | null; name: string | null }>({ id: null, name: null });
  const [retailerId, setRetailerId] = useState("");
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);

  // Load retailers, every saved note and who's signed in each time it opens.
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    (async () => {
      const [{ data: auth }, rs, notes] = await Promise.all([
        supabase.auth.getUser(),
        fetchAllPages<{ id: string; name: string | null; banner: string | null }>(
          (from, to) => supabase.from("retailers").select("id,name,banner").order("id").range(from, to)
        ).catch(() => []),
        loadRetailerCob(),
      ]);
      const uid = auth?.user?.id ?? null;
      const { data: prof } = uid
        ? await supabase.from("profiles").select("full_name").eq("id", uid).maybeSingle()
        : { data: null };
      if (cancelled) return;
      setMe({ id: uid, name: (prof as { full_name: string | null } | null)?.full_name ?? null });
      setCob(notes);
      setRetailers(rs
        .map((r) => {
          const name = r.name?.trim() ?? "";
          const banner = r.banner?.trim() ?? "";
          const label = banner && name && banner !== name ? `${banner} (${name})` : banner || name || r.id;
          return { value: r.id, label: notes[r.id]?.notes.trim() ? `${label} ✓` : label };
        })
        .sort((a, b) => a.label.localeCompare(b.label)));
    })();
    return () => { cancelled = true; };
  }, [open]);

  const saved = cob[retailerId];
  const retailerLabel = retailers.find((r) => r.value === retailerId)?.label.replace(/ ✓$/, "") ?? "";

  function pick(id: string) {
    setRetailerId(id);
    setDraft(cob[id]?.notes ?? "");
    setNote(null);
  }

  async function save() {
    if (!retailerId) return;
    setSaving(true);
    setNote(null);
    const res = await saveRetailerCob(retailerId, draft, me.id, me.name);
    setSaving(false);
    if (typeof res === "string") { setNote({ ok: false, text: res }); return; }
    setCob((prev) => ({ ...prev, [retailerId]: res }));
    setRetailers((prev) => prev.map((r) => {
      if (r.value !== retailerId) return r;
      const base = r.label.replace(/ ✓$/, "");
      return { ...r, label: res.notes.trim() ? `${base} ✓` : base };
    }));
    setNote({ ok: true, text: "✓ Changes saved. All brands now see this." });
  }

  function close() {
    if (saving) return;
    setOpen(false);
    setRetailerId("");
    setDraft("");
    setNote(null);
  }

  return (
    <>
      <button type="button" data-tour="board-cob" onClick={() => setOpen(true)}
        className="rounded-lg px-3 py-1.5 text-sm font-semibold"
        style={{ background: DARK_TEAL, color: "#fff" }}>
        Cost of Business
      </button>

      <Sheet open={open} onOpenChange={(o) => { if (!o) close(); }}>
        <SheetContent side="right" className="w-full sm:max-w-lg p-0 gap-0 flex flex-col [&>button:last-child]:text-white">
          <SheetHeader className="px-4 py-3" style={{ background: DARK_TEAL }}>
            <SheetTitle className="text-white">Cost of Business</SheetTitle>
            <SheetDescription style={{ color: MINT }}>One note per retailer · shows on that retailer&apos;s card for every brand</SheetDescription>
          </SheetHeader>

          <div className="min-h-0 flex-1 overflow-y-auto p-4 flex flex-col gap-3">
            <div>
              <div className="mb-1 text-xs font-semibold" style={{ color: DARK_TEAL }}>Retailer</div>
              <Combobox inline options={retailers} value={retailerId} onSelect={pick}
                placeholder={retailers.length ? "Search retailers…" : "Loading retailers…"} emptyText="No matches" />
              <p className="mt-1 text-[11px] text-muted-foreground">✓ = notes already written</p>
            </div>

            {retailerId ? (
              <textarea
                value={draft}
                onChange={(e) => { setDraft(e.target.value); setNote(null); }}
                onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void save(); } }}
                placeholder={COB_GUIDE}
                aria-label={`Cost of Business notes for ${retailerLabel}`}
                className="min-h-[18rem] w-full flex-1 resize-none rounded-lg px-3 py-2 text-sm leading-relaxed focus:outline-none focus:ring-2 focus:ring-[#78f5cd]"
                style={{ border: "1px solid var(--border)", background: "var(--card)", color: "var(--foreground)" }}
              />
            ) : (
              <p className="text-sm text-muted-foreground">Pick a retailer to see or write its notes.</p>
            )}
          </div>

          <div className="flex items-center justify-between gap-2 px-4 py-2.5" style={{ borderTop: "1px solid var(--border)" }}>
            <p className={`text-xs ${note && !note.ok ? "text-red-600" : note?.ok ? "font-semibold" : "text-muted-foreground"}`}
              style={note?.ok ? { color: "#166534" } : undefined}>
              {note?.text ?? (saved?.notes.trim() ? editedLine(saved.at, saved.by) : "")}
            </p>
            <div className="flex gap-2">
              <button type="button" onClick={close} disabled={saving} className="rounded-lg px-3 py-1.5 text-sm text-muted-foreground hover:text-foreground">Close</button>
              <button type="button" onClick={save} disabled={!retailerId || saving || draft === (saved?.notes ?? "")}
                className="rounded-lg px-4 py-1.5 text-sm font-semibold disabled:opacity-50" style={{ background: DARK_TEAL, color: "#fff" }}>
                {saving ? "Saving…" : "Save"}
              </button>
            </div>
          </div>
        </SheetContent>
      </Sheet>
    </>
  );
}
