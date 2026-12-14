"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Combobox } from "@/components/ui/combobox";
import { supabase } from "@/lib/supabaseClient";
import { fetchAllPages } from "@/lib/fetchAllPages";

// "Cost of Business" (COB): notes for one RETAILER, shared by every brand.
//   • General COB: one note for the retailer.
//   • Specialized COB: extra notes for a category review (Retailer Review Name,
//     Department, Universal Category) where that category's cost of business differs.
// The retailer card shows both boxes; either opens one side panel with General on top
// and Retailer Category Specific below (the team adds categories with +).
// Saving on any brand's retailer card (or from the All Brands Board) shows the same
// notes on that retailer's card for all brands. The team edits; clients only read
// (and only see category notes for categories their brand carries).

export type CobRecord = { notes: string; at: string | null; by: string | null };

/** One category-specific note. `id` is missing until it's saved. */
export type CategoryCob = {
  id?: string;
  review: string; // Retailer Review Name ("" when the calendar has none)
  department: string | null;
  category: string; // Universal Category
  notes: string;
  at: string | null;
  by: string | null;
};

type CategoryRow = {
  id: string;
  retailer_id: string;
  retailer_category_review_name: string | null;
  universal_department: string | null;
  universal_category: string;
  notes: string | null;
  updated_at: string | null;
  updated_by_name: string | null;
};

const CATEGORY_SELECT = "id,retailer_id,retailer_category_review_name,universal_department,universal_category,notes,updated_at,updated_by_name";

const toCategoryCob = (r: CategoryRow): CategoryCob => ({
  id: r.id,
  review: r.retailer_category_review_name ?? "",
  department: r.universal_department,
  category: r.universal_category,
  notes: r.notes ?? "",
  at: r.updated_at,
  by: r.updated_by_name,
});

const catKey = (c: { review: string; category: string }) => `${c.review.trim().toLowerCase()}|${c.category.trim().toLowerCase()}`;
/** Short name for a category note: "Universal Category (Review Name)". */
export const categoryLabel = (c: { review: string; category: string }) =>
  c.review && c.review.trim().toLowerCase() !== c.category.trim().toLowerCase() ? `${c.category} (${c.review})` : c.category;
const byLabel = (a: CategoryCob, b: CategoryCob) => categoryLabel(a).localeCompare(categoryLabel(b));

/** Every retailer's General notes the signed-in person can read, keyed by retailer id. */
export async function loadRetailerCob(): Promise<Record<string, CobRecord>> {
  const rows = await fetchAllPages<{ retailer_id: string; notes: string | null; updated_at: string | null; updated_by_name: string | null }>(
    (from, to) => supabase.from("retailer_cost_of_business")
      .select("retailer_id,notes,updated_at,updated_by_name").order("retailer_id").range(from, to)
  ).catch(() => []);
  const out: Record<string, CobRecord> = {};
  rows.forEach((c) => { out[c.retailer_id] = { notes: c.notes ?? "", at: c.updated_at, by: c.updated_by_name }; });
  return out;
}

/** Every category note the signed-in person can read, grouped by retailer id. */
export async function loadRetailerCategoryCob(): Promise<Record<string, CategoryCob[]>> {
  const rows = await fetchAllPages<CategoryRow>(
    (from, to) => supabase.from("retailer_category_cost_of_business").select(CATEGORY_SELECT).order("id").range(from, to)
  ).catch(() => []);
  const out: Record<string, CategoryCob[]> = {};
  rows.filter((r) => r.notes?.trim()).forEach((r) => { (out[r.retailer_id] ??= []).push(toCategoryCob(r)); });
  Object.values(out).forEach((list) => list.sort(byLabel));
  return out;
}

/** Save one retailer's General notes (all brands see them). Returns the saved record, or an error message. */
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

// A slight colour difference between the two kinds of notes (see-through, so it suits dark mode too):
// General = soft blue-teal with a dark teal edge; Specialized = soft mint with a green edge.
const GENERAL_TINT: React.CSSProperties = { background: "rgba(18, 59, 82, 0.05)", borderLeft: `4px solid ${DARK_TEAL}` };
const SPECIAL_TINT: React.CSSProperties = { background: "rgba(16, 185, 129, 0.08)", borderLeft: "4px solid #10b981" };

// One-line guide shown in the empty notes box.
export const COB_GUIDE = "e.g. Stores, Type, States in, Review, Distribution, Cost, Competitors, Data driven (Y/N), Adoption, Halo Effect (Y/N)";

const editedLine = (at?: string | null, by?: string | null) =>
  at ? `Last edited ${new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}${by ? ` by ${by}` : ""}` : "";

/** The two boxes on a retailer card: General COB and Specialized COB.
 *  Specialized shows only category notes for categories the brand carries
 *  (`brandCategories`), and is hidden when there are none. Both open one side panel. */
export function CostOfBusinessBoxes({
  retailerId,
  general,
  categories = [],
  brandCategories = [],
  canEdit,
  onSaved,
  retailerName = "",
}: {
  retailerId: string;
  general?: CobRecord;
  categories?: CategoryCob[];
  brandCategories?: (string | null)[];
  canEdit: boolean;
  /** After a save: the new General record and every category note now saved for the retailer. */
  onSaved?: (general: CobRecord, categories: CategoryCob[]) => void;
  retailerName?: string;
}) {
  const text = (general?.notes ?? "").trim();
  const [open, setOpen] = useState<null | "general" | "category">(null);
  const [justSaved, setJustSaved] = useState(false);
  const mine = useMemo(() => filterForBrand(categories, brandCategories), [categories, brandCategories]);
  const savedTag = justSaved && <span className="text-[11px] font-semibold" style={{ color: "#166534" }}>✓ Changes saved</span>;
  const seeMore = (to: "general" | "category") => (
    <button type="button" onClick={() => setOpen(to)} className="block text-xs font-semibold underline" style={{ color: DARK_TEAL }}>
      See more
    </button>
  );

  return (
    <div data-tour="rc-cob" className="space-y-3 min-w-0">
      {/* ── General COB ── */}
      {(canEdit || text) && (
        <div className="rounded-xl p-3 space-y-1.5 min-w-0" style={{ border: "1px solid var(--border)", ...GENERAL_TINT }}>
          <div className="flex items-center justify-between gap-2">
            <div className="text-sm font-bold" style={{ color: DARK_TEAL }}>General COB</div>
            {savedTag}
          </div>
          {text ? (
            <>
              <p onClick={() => setOpen("general")} title="Open notes"
                className="line-clamp-3 cursor-pointer whitespace-pre-wrap break-words text-sm leading-relaxed" style={{ color: "var(--foreground)" }}>{text}</p>
              {seeMore("general")}
              {general?.at && <p className="text-[11px] text-muted-foreground">{editedLine(general.at, general.by)}</p>}
            </>
          ) : (
            <button type="button" onClick={() => setOpen("general")} className="w-full rounded-lg px-2 py-2 text-left text-xs text-muted-foreground hover:bg-muted">
              No notes yet. Click to write.
            </button>
          )}
        </div>
      )}

      {/* ── Specialized COB (by category): hidden when this brand has no category notes here.
          Reps add them from the panel (+ under Retailer Category Specific). */}
      {mine.length > 0 && (
        <div data-tour="rc-cob-specialized" className="rounded-xl p-3 space-y-1.5 min-w-0" style={{ border: "1px solid var(--border)", ...SPECIAL_TINT }}>
          <div className="flex items-center justify-between gap-2">
            <div className="text-sm font-bold" style={{ color: DARK_TEAL }}>Specialized COB</div>
            {!(canEdit || text) && savedTag}
          </div>
          {mine.map((c) => (
                <button key={c.id ?? catKey(c)} type="button" onClick={() => setOpen("category")} title="Open notes"
                  className="block w-full rounded-lg px-2 py-1.5 text-left hover:bg-[rgba(16,185,129,0.12)]">
                  <span className="block text-xs font-semibold" style={{ color: DARK_TEAL }}>{categoryLabel(c)}</span>
                  <span className="line-clamp-2 whitespace-pre-wrap break-words text-sm leading-relaxed" style={{ color: "var(--foreground)" }}>{c.notes}</span>
                </button>
              ))}
          {seeMore("category")}
        </div>
      )}

      <Sheet open={!!open} onOpenChange={(o) => { if (!o) setOpen(null); }}>
        <SheetContent side="right" className="w-full sm:max-w-xl p-0 gap-0 flex flex-col [&>button:last-child]:text-white">
          <SheetHeader className="px-4 py-3" style={{ background: DARK_TEAL }}>
            <SheetTitle className="text-white">Cost of Business</SheetTitle>
            <SheetDescription style={{ color: MINT }}>{[retailerName, "Same for every brand"].filter(Boolean).join(" · ")}</SheetDescription>
          </SheetHeader>
          {open && (
            <CostOfBusinessEditor
              retailerId={retailerId}
              canEdit={canEdit}
              startAt={open}
              brandCategories={brandCategories}
              onClose={() => setOpen(null)}
              onSaved={(g, cats) => {
                onSaved?.(g, cats);
                setJustSaved(true);
                setTimeout(() => setJustSaved(false), 4000);
              }}
            />
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}

/** Category notes for the brand's own categories only. */
export function filterForBrand(categories: CategoryCob[], brandCategories: (string | null)[]) {
  const wanted = new Set(brandCategories.map((c) => (c ?? "").trim().toLowerCase()).filter(Boolean));
  return categories.filter((c) => wanted.has(c.category.trim().toLowerCase()));
}

/** The panel body: General on top, Retailer Category Specific below, and the
 *  Save / Cancel bar. Loads its own data for the retailer. */
function CostOfBusinessEditor({
  retailerId,
  canEdit,
  onClose,
  onSaved,
  startAt = "general",
  brandCategories = [],
  closeAfterSave = true,
}: {
  retailerId: string;
  canEdit: boolean;
  onClose: () => void;
  onSaved?: (general: CobRecord, categories: CategoryCob[]) => void;
  startAt?: "general" | "category";
  brandCategories?: (string | null)[];
  closeAfterSave?: boolean;
}) {
  const [loading, setLoading] = useState(true);
  const [general, setGeneral] = useState<CobRecord>({ notes: "", at: null, by: null });
  const [generalDraft, setGeneralDraft] = useState("");
  const [saved, setSaved] = useState<CategoryCob[]>([]); // as in the database
  const [drafts, setDrafts] = useState<CategoryCob[]>([]); // what's on screen
  const [options, setOptions] = useState<CategoryCob[]>([]); // the retailer's category reviews
  const [picking, setPicking] = useState(false);
  const [me, setMe] = useState<{ id: string | null; name: string | null }>({ id: null, name: null });
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const categorySection = useRef<HTMLElement>(null);

  async function load() {
    const [{ data: g }, { data: cats }, opts] = await Promise.all([
      supabase.from("retailer_cost_of_business").select("notes,updated_at,updated_by_name").eq("retailer_id", retailerId).maybeSingle(),
      supabase.from("retailer_category_cost_of_business").select(CATEGORY_SELECT).eq("retailer_id", retailerId),
      canEdit
        ? supabase.rpc("retailer_review_categories", { p_retailer_id: retailerId }).then(({ data }) => data)
        : Promise.resolve(null),
    ]);
    const gRow = g as { notes: string | null; updated_at: string | null; updated_by_name: string | null } | null;
    const gen: CobRecord = { notes: gRow?.notes ?? "", at: gRow?.updated_at ?? null, by: gRow?.updated_by_name ?? null };
    const list = ((cats ?? []) as CategoryRow[]).map(toCategoryCob).sort(byLabel);
    setGeneral(gen);
    setGeneralDraft(gen.notes);
    setSaved(list);
    setDrafts(list);
    setOptions(((opts ?? []) as { retailer_category_review_name: string | null; universal_department: string | null; universal_category: string }[])
      .map((o) => ({ review: o.retailer_category_review_name ?? "", department: o.universal_department, category: o.universal_category, notes: "", at: null, by: null })));
    return { gen, list };
  }

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      setNote(null);
      setPicking(false);
      await load();
      if (canEdit) {
        const { data: auth } = await supabase.auth.getUser();
        const uid = auth?.user?.id ?? null;
        const { data: prof } = uid ? await supabase.from("profiles").select("full_name").eq("id", uid).maybeSingle() : { data: null };
        if (!cancelled) setMe({ id: uid, name: (prof as { full_name: string | null } | null)?.full_name ?? null });
      }
      if (!cancelled) setLoading(false);
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [retailerId, canEdit]);

  // Opened from Specialized COB: jump to the category section.
  useEffect(() => {
    if (!loading && startAt === "category") categorySection.current?.scrollIntoView({ block: "start" });
  }, [loading, startAt]);

  // The brand's own categories first in the "+" picker, then the rest; ones already added are left out.
  const addable = useMemo(() => {
    const taken = new Set(drafts.map(catKey));
    const wanted = new Set(brandCategories.map((c) => (c ?? "").trim().toLowerCase()).filter(Boolean));
    const open = options.filter((o) => !taken.has(catKey(o)));
    return [...open.filter((o) => wanted.has(o.category.trim().toLowerCase())), ...open.filter((o) => !wanted.has(o.category.trim().toLowerCase()))];
  }, [options, drafts, brandCategories]);
  const optionLabel = (o: CategoryCob) => [o.review || "(no review name)", o.department || "—", o.category].join(" · ");

  const dirty = useMemo(() => {
    if (generalDraft !== general.notes) return true;
    if (drafts.length !== saved.length) return true;
    return drafts.some((d) => {
      const s = saved.find((x) => x.id && x.id === d.id);
      return !s || s.notes !== d.notes;
    });
  }, [generalDraft, general, drafts, saved]);

  function addCategory(key: string) {
    const o = addable.find((x) => catKey(x) === key);
    if (!o) return;
    setDrafts((prev) => [...prev, { ...o }]);
    setPicking(false);
    setNote(null);
  }

  async function save() {
    setSaving(true);
    setNote(null);
    const at = new Date().toISOString();
    const by = me.name || null;
    let gen = general;
    const fail = (msg: string) => { setSaving(false); setNote({ ok: false, text: msg }); };

    if (generalDraft !== general.notes) {
      const res = await saveRetailerCob(retailerId, generalDraft, me.id, me.name);
      if (typeof res === "string") return fail(res);
      gen = res;
    }

    // Removed in the panel, or emptied: delete. New with notes: insert. Changed: update.
    const keepIds = new Set(drafts.filter((d) => d.id && d.notes.trim()).map((d) => d.id!));
    const toDelete = saved.filter((s) => s.id && !keepIds.has(s.id)).map((s) => s.id!);
    if (toDelete.length) {
      const { error } = await supabase.from("retailer_category_cost_of_business").delete().in("id", toDelete);
      if (error) return fail(error.message);
    }
    for (const d of drafts) {
      if (!d.notes.trim()) continue;
      if (d.id) {
        const s = saved.find((x) => x.id === d.id);
        if (s && s.notes === d.notes) continue;
        const { error } = await supabase.from("retailer_category_cost_of_business")
          .update({ notes: d.notes, updated_by: me.id, updated_by_name: by, updated_at: at }).eq("id", d.id);
        if (error) return fail(error.message);
      } else {
        const { error } = await supabase.from("retailer_category_cost_of_business").insert({
          retailer_id: retailerId,
          retailer_category_review_name: d.review,
          universal_department: d.department,
          universal_category: d.category,
          notes: d.notes,
          updated_by: me.id,
          updated_by_name: by,
          updated_at: at,
        });
        if (error) return fail(error.message);
      }
    }

    const { list } = await load();
    setSaving(false);
    onSaved?.(gen, list.filter((c) => c.notes.trim()));
    if (closeAfterSave) onClose();
    else setNote({ ok: true, text: "✓ Changes saved. All brands now see this." });
  }

  function close() {
    if (saving) return;
    if (canEdit && dirty && !window.confirm("Discard your unsaved Cost of Business changes?")) return;
    onClose();
  }

  const textareaCls = "w-full resize-y rounded-lg px-3 py-2 text-sm leading-relaxed focus:outline-none focus:ring-2 focus:ring-[#78f5cd]";
  const textareaStyle: React.CSSProperties = { border: "1px solid var(--border)", background: "var(--card)", color: "var(--foreground)" };
  const saveKeys = (e: React.KeyboardEvent) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && dirty) { e.preventDefault(); void save(); } };
  const field = (label: string, value: string) => (
    <div className="min-w-0">
      <div className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">{label}</div>
      <div className="truncate text-xs font-medium" style={{ color: "var(--foreground)" }} title={value}>{value}</div>
    </div>
  );

  if (loading) return <div className="flex-1 p-4 text-sm text-muted-foreground">Loading…</div>;

  // Clients see only the categories with notes (the database already limits them to their brand's).
  const shownCategories = canEdit ? drafts : drafts.filter((d) => d.notes.trim());

  return (
    <>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {/* ── General ── */}
        <section className="space-y-2 p-4" style={{ borderBottom: "1px solid var(--border)", ...GENERAL_TINT }}>
          <div className="flex items-baseline justify-between gap-2">
            <h3 className="text-sm font-bold" style={{ color: DARK_TEAL }}>General COB</h3>
            {general.notes.trim() && general.at && <span className="text-[11px] text-muted-foreground">{editedLine(general.at, general.by)}</span>}
          </div>
          {canEdit ? (
            <textarea
              autoFocus={startAt === "general"}
              value={generalDraft}
              onChange={(e) => { setGeneralDraft(e.target.value); setNote(null); }}
              onKeyDown={saveKeys}
              placeholder={COB_GUIDE}
              aria-label="General Cost of Business notes"
              className={`${textareaCls} min-h-[10rem]`}
              style={textareaStyle}
            />
          ) : (
            <p className="whitespace-pre-wrap break-words text-sm leading-relaxed" style={{ color: "var(--foreground)" }}>
              {general.notes.trim() || <span className="text-muted-foreground">Nothing added yet.</span>}
            </p>
          )}
        </section>

        {/* ── Retailer Category Specific ── */}
        <section ref={categorySection} className="space-y-3 p-4" style={SPECIAL_TINT}>
          <div className="flex items-center gap-2">
            <h3 className="text-sm font-bold" style={{ color: DARK_TEAL }}>Retailer Category Specific</h3>
            {canEdit && (
              <button type="button" onClick={() => setPicking((p) => !p)}
                title="Add notes for a category" aria-label="Add a category" aria-expanded={picking}
                className="flex h-6 w-6 items-center justify-center rounded-full text-base font-bold leading-none"
                style={{ background: DARK_TEAL, color: MINT }}>
                +
              </button>
            )}
          </div>

          {canEdit && picking && (
            <div className="rounded-lg p-2" style={{ border: "1px solid var(--border)", background: "var(--muted)" }}>
              {addable.length ? (
                <>
                  <div className="mb-1 text-[11px] text-muted-foreground">Retailer Review Name · Department · Universal Category</div>
                  <Combobox inline options={addable.map((o) => ({ value: catKey(o), label: optionLabel(o) }))} value=""
                    onSelect={addCategory} placeholder="Search categories…" emptyText="No matches" />
                </>
              ) : (
                <p className="text-xs text-muted-foreground">
                  {options.length ? "Every category for this retailer is already added." : "No category reviews found for this retailer."}
                </p>
              )}
            </div>
          )}

          {shownCategories.length === 0 && (
            <p className="text-xs text-muted-foreground">
              {canEdit ? "Only needed when a category's cost of business is different. Click + to add one." : "No category-specific notes."}
            </p>
          )}

          {shownCategories.map((d) => (
            <div key={d.id ?? catKey(d)} className="space-y-2 rounded-lg p-3" style={{ border: "1px solid var(--border)", background: "var(--card)" }}>
              <div className="flex items-start gap-2">
                <div className="grid flex-1 grid-cols-3 gap-2">
                  {field("Retailer Review Name", d.review || "—")}
                  {field("Department", d.department || "—")}
                  {field("Universal Category", d.category)}
                </div>
                {canEdit && (
                  <button type="button" title="Remove this category's notes" aria-label={`Remove ${categoryLabel(d)}`}
                    onClick={() => { setDrafts((prev) => prev.filter((x) => catKey(x) !== catKey(d))); setNote(null); }}
                    className="px-1 text-sm text-muted-foreground hover:text-red-600">✕</button>
                )}
              </div>
              {canEdit ? (
                <textarea
                  autoFocus={!d.id}
                  value={d.notes}
                  onChange={(e) => { const v = e.target.value; setDrafts((prev) => prev.map((x) => (catKey(x) === catKey(d) ? { ...x, notes: v } : x))); setNote(null); }}
                  onKeyDown={saveKeys}
                  placeholder={`Cost of Business for ${categoryLabel(d)}`}
                  aria-label={`Cost of Business notes for ${categoryLabel(d)}`}
                  className={`${textareaCls} min-h-[6rem]`}
                  style={textareaStyle}
                />
              ) : (
                <p className="whitespace-pre-wrap break-words text-sm leading-relaxed" style={{ color: "var(--foreground)" }}>{d.notes}</p>
              )}
              {d.id && d.at && <p className="text-[11px] text-muted-foreground">{editedLine(d.at, d.by)}</p>}
            </div>
          ))}
        </section>
      </div>

      <div className="flex items-center justify-between gap-2 px-4 py-2.5" style={{ borderTop: "1px solid var(--border)" }}>
        <p className={`text-xs ${note && !note.ok ? "text-red-600" : note?.ok ? "font-semibold" : "text-muted-foreground"}`}
          style={note?.ok ? { color: "#166534" } : undefined}>
          {note?.text ?? (canEdit && drafts.some((d) => !d.notes.trim()) ? "Categories left empty aren't saved." : "")}
        </p>
        <div className="flex gap-2">
          <button type="button" onClick={close} disabled={saving} className="rounded-lg px-3 py-1.5 text-sm text-muted-foreground hover:text-foreground">
            {canEdit ? "Cancel" : "Close"}
          </button>
          {canEdit && (
            <button type="button" onClick={save} disabled={saving || !dirty}
              className="rounded-lg px-4 py-1.5 text-sm font-semibold disabled:opacity-50" style={{ background: DARK_TEAL, color: "#fff" }}>
              {saving ? "Saving…" : "Save"}
            </button>
          )}
        </div>
      </div>
    </>
  );
}

/** "Cost of Business" button for the All Brands Board (team only): pick any retailer
 *  and write its General and category notes. They show on that retailer's card for every brand. */
export function CostOfBusinessBoardButton() {
  const [open, setOpen] = useState(false);
  const [retailers, setRetailers] = useState<{ id: string; label: string }[]>([]);
  const [hasNotes, setHasNotes] = useState<Set<string>>(new Set());
  const [retailerId, setRetailerId] = useState("");

  // Load retailers and which ones already have notes each time it opens.
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    (async () => {
      const [rs, general, cats] = await Promise.all([
        fetchAllPages<{ id: string; name: string | null; banner: string | null }>(
          (from, to) => supabase.from("retailers").select("id,name,banner").order("id").range(from, to)
        ).catch(() => []),
        loadRetailerCob(),
        loadRetailerCategoryCob(),
      ]);
      if (cancelled) return;
      setHasNotes(new Set([...Object.keys(general).filter((id) => general[id].notes.trim()), ...Object.keys(cats)]));
      setRetailers(rs
        .map((r) => {
          const name = r.name?.trim() ?? "";
          const banner = r.banner?.trim() ?? "";
          return { id: r.id, label: banner && name && banner !== name ? `${banner} (${name})` : banner || name || r.id };
        })
        .sort((a, b) => a.label.localeCompare(b.label)));
    })();
    return () => { cancelled = true; };
  }, [open]);

  const options = useMemo(
    () => retailers.map((r) => ({ value: r.id, label: hasNotes.has(r.id) ? `${r.label} ✓` : r.label })),
    [retailers, hasNotes]
  );

  function close() {
    setOpen(false);
    setRetailerId("");
  }

  return (
    <>
      <button type="button" data-tour="board-cob" onClick={() => setOpen(true)}
        className="rounded-lg px-3 py-1.5 text-sm font-semibold"
        style={{ background: DARK_TEAL, color: "#fff" }}>
        Cost of Business
      </button>

      <Sheet open={open} onOpenChange={(o) => { if (!o) close(); }}>
        <SheetContent side="right" className="w-full sm:max-w-xl p-0 gap-0 flex flex-col [&>button:last-child]:text-white">
          <SheetHeader className="px-4 py-3" style={{ background: DARK_TEAL }}>
            <SheetTitle className="text-white">Cost of Business</SheetTitle>
            <SheetDescription style={{ color: MINT }}>One set of notes per retailer · shows on that retailer&apos;s card for every brand</SheetDescription>
          </SheetHeader>

          <div className="p-4" style={{ borderBottom: "1px solid var(--border)" }}>
            <div className="mb-1 text-xs font-semibold" style={{ color: DARK_TEAL }}>Retailer</div>
            <Combobox inline options={options} value={retailerId} onSelect={setRetailerId}
              placeholder={retailers.length ? "Search retailers…" : "Loading retailers…"} emptyText="No matches" />
            <p className="mt-1 text-[11px] text-muted-foreground">✓ = notes already written</p>
          </div>

          {retailerId ? (
            <CostOfBusinessEditor
              key={retailerId}
              retailerId={retailerId}
              canEdit
              closeAfterSave={false}
              onClose={close}
              onSaved={(g, cats) => setHasNotes((prev) => {
                const next = new Set(prev);
                if (g.notes.trim() || cats.length) next.add(retailerId); else next.delete(retailerId);
                return next;
              })}
            />
          ) : (
            <p className="p-4 text-sm text-muted-foreground">Pick a retailer to see or write its notes.</p>
          )}
        </SheetContent>
      </Sheet>
    </>
  );
}
