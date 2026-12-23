"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@/lib/supabaseClient";
import { Combobox, type ComboboxOption } from "@/components/ui/combobox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { downloadCsv, downloadPromoTemplate, promoRowToTemplate, readPromoFile, TEMPLATE_HEADERS, upcKey, type CsvPromoRow } from "@/lib/promoCsvImport";

// Spreadsheet-style "Bulk Add" for promotions. Each row is one promotion line
// (one retailer, one SKU or all of a brand's SKUs, one month). Rows can be
// copied with the ⧉ button or by dragging the ⠿ handle down.

type RetailerRow = { id: string; name: string; banner: string | null; distributor: string | null };
type Sku = { key: string; upc: string; description: string };

type SheetRow = {
  id: number;
  brand_id: string;
  retailer_id: string;
  sku_key: string; // product id, ALL_SKUS, or ""
  promo_type: string;
  promo_name: string;
  promo_status: string;
  cultivate_rep: string;
  promo_year: string;
  promo_month: string;
  start_date: string;
  end_date: string;
  discount_percent: string;
  discount_amount: string;
  promo_text_raw: string;
  notes: string;
};

// Why an imported row couldn't be matched, tied to the column it's about.
type Issue = { field: string; text: string };

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  brandOptions: ComboboxOption[];
  promoTypeOptions: ComboboxOption[];
  promoNameOptions: ComboboxOption[];
  statusOptions: ComboboxOption[];
  repOptions: ComboboxOption[];
  yearOptions: ComboboxOption[];
  defaultYear: string;
  /** Called after rows are inserted, with the number of promotions saved. */
  onSaved: (count: number) => void | Promise<void>;
};

const ALL_SKUS = "__all__";
const ROW_HEIGHT = 30; // px; drag distance per copy
const LEAD_WIDTH = 96; // px; frozen left column with drag handle, row number and row buttons

const MONTH_OPTIONS: ComboboxOption[] = Array.from({ length: 12 }, (_, i) => ({
  value: String(i + 1),
  label: new Date(2026, i, 1).toLocaleString(undefined, { month: "short" }),
}));

const COLUMNS: { key: string; label: string; width: number; required?: boolean }[] = [
  { key: "brand", label: "Brand", width: 170, required: true },
  { key: "retailer", label: "Retailer", width: 190, required: true },
  { key: "sku", label: "SKU", width: 230, required: true },
  { key: "type", label: "Promo Type", width: 110, required: true },
  { key: "name", label: "Promo Name", width: 110 },
  { key: "status", label: "Status", width: 110, required: true },
  { key: "rep", label: "Rep", width: 150 },
  { key: "year", label: "Year", width: 84, required: true },
  { key: "month", label: "Month", width: 84, required: true },
  { key: "start", label: "Start Date", width: 132 },
  { key: "end", label: "End Date", width: 132 },
  { key: "pct", label: "Disc %", width: 72 },
  { key: "amt", label: "Disc $", width: 72 },
  { key: "text", label: "Promo Text", width: 220 },
  { key: "notes", label: "Notes", width: 200 },
];

// Columns up to and including Promo Type stay in place when scrolling sideways
// (like frozen columns in Google Sheets). Maps column key -> left offset in px.
const FROZEN_LEFT: Record<string, number> = (() => {
  const out: Record<string, number> = {};
  let x = LEAD_WIDTH;
  for (const c of COLUMNS) {
    out[c.key] = x;
    x += c.width;
    if (c.key === "type") break;
  }
  return out;
})();
const LAST_FROZEN = "type";

// Extra style for a frozen cell: sticky, opaque, with a divider after the last one.
function frozenStyle(key: string, bg: string): React.CSSProperties | undefined {
  const left = FROZEN_LEFT[key];
  if (left === undefined) return undefined;
  return {
    position: "sticky",
    left,
    background: bg,
    boxShadow: key === LAST_FROZEN
      ? "inset -1px 0 0 var(--border), 4px 0 6px -3px rgba(0, 0, 0, 0.18)"
      : "inset -1px 0 0 var(--border)",
  };
}

let nextId = 1;

function blankRow(defaultYear: string): SheetRow {
  return {
    id: nextId++,
    brand_id: "",
    retailer_id: "",
    sku_key: "",
    promo_type: "TPR",
    promo_name: "",
    promo_status: "",
    cultivate_rep: "",
    promo_year: defaultYear,
    promo_month: "",
    start_date: "",
    end_date: "",
    discount_percent: "",
    discount_amount: "",
    promo_text_raw: "",
    notes: "",
  };
}

// Required fields still empty on a row, as column keys.
function missingFields(r: SheetRow): Set<string> {
  const m = new Set<string>();
  if (!r.brand_id) m.add("brand");
  if (!r.retailer_id) m.add("retailer");
  if (!r.sku_key) m.add("sku");
  if (!r.promo_type) m.add("type");
  if (!r.promo_status) m.add("status");
  if (!r.promo_year) m.add("year");
  if (!r.promo_month) m.add("month");
  return m;
}

function isBlank(r: SheetRow, defaultYear: string) {
  const b = blankRow(defaultYear);
  return (Object.keys(b) as (keyof SheetRow)[]).every((k) => k === "id" || r[k] === b[k]);
}

export default function BulkAddSheet({
  open,
  onOpenChange,
  brandOptions,
  promoTypeOptions,
  promoNameOptions,
  statusOptions,
  repOptions,
  yearOptions,
  defaultYear,
  onSaved,
}: Props) {
  const [rows, setRows] = useState<SheetRow[]>(() => [blankRow(defaultYear)]);
  const [retailers, setRetailers] = useState<RetailerRow[]>([]);
  const [skusByBrand, setSkusByBrand] = useState<Record<string, Sku[]>>({});
  const [showErrors, setShowErrors] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  // Drag-to-copy: which row is being dragged and how many copies it will make.
  const [drag, setDrag] = useState<{ rowId: number; startY: number; copies: number } | null>(null);
  const loadingBrands = useRef<Set<string>>(new Set());
  // CSV import: what couldn't be matched on each imported row, and a summary line.
  const [rowIssues, setRowIssues] = useState<Record<number, Issue[]>>({});
  // The file's own values for each imported row (copies keep them), so rows that
  // can't be saved download exactly as they were in the file.
  const [csvSource, setCsvSource] = useState<Record<number, CsvPromoRow>>({});
  // After a save that skipped rows: "Saved N promotions…" shown above the sheet.
  const [savedNote, setSavedNote] = useState("");
  const [importNote, setImportNote] = useState("");
  const [importing, setImporting] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  // Fresh sheet each time it opens; load retailers once.
  useEffect(() => {
    if (!open) return;
    setRows([blankRow(defaultYear)]);
    setShowErrors(false);
    setConfirming(false);
    setError("");
    setRowIssues({});
    setCsvSource({});
    setImportNote("");
    setSavedNote("");
    if (retailers.length === 0) {
      supabase
        .from("retailers")
        .select("id,name,banner,distributor")
        .order("name")
        .then(({ data }) => setRetailers((data as RetailerRow[]) ?? []));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Load each brand's SKUs the first time a row uses that brand.
  useEffect(() => {
    for (const r of rows) {
      const b = r.brand_id;
      if (!b || skusByBrand[b] || loadingBrands.current.has(b)) continue;
      loadingBrands.current.add(b);
      supabase
        .from("brand_products")
        .select("id,retail_upc,description")
        .eq("brand_id", b)
        .neq("status", "archived")
        .order("description")
        .then(({ data }) => {
          const skus = ((data ?? []) as { id: string | number; retail_upc: string | null; description: string }[])
            .filter((p) => p.retail_upc)
            .map((p) => ({ key: String(p.id), upc: p.retail_upc!, description: p.description }));
          setSkusByBrand((prev) => ({ ...prev, [b]: skus }));
          loadingBrands.current.delete(b);
        });
    }
  }, [rows, skusByBrand]);

  const retailerOptions = useMemo<ComboboxOption[]>(
    () => retailers.map((r) => {
      const banner = r.banner?.trim();
      const showBanner = !!banner && banner.toLowerCase() !== r.name.trim().toLowerCase();
      return { value: r.id, label: showBanner ? `${banner} (${r.name})` : r.name };
    }),
    [retailers]
  );

  function skuOptionsFor(brandId: string): ComboboxOption[] {
    const skus = skusByBrand[brandId];
    if (!skus) return [];
    return [
      { value: ALL_SKUS, label: `All SKUs (${skus.length})` },
      ...skus.map((s) => ({ value: s.key, label: `${s.description} · ${s.upc}` })),
    ];
  }

  async function fetchSkus(brandId: string): Promise<Sku[]> {
    const { data } = await supabase
      .from("brand_products")
      .select("id,retail_upc,description")
      .eq("brand_id", brandId)
      .neq("status", "archived")
      .order("description");
    return ((data ?? []) as { id: string | number; retail_upc: string | null; description: string }[])
      .filter((p) => p.retail_upc)
      .map((p) => ({ key: String(p.id), upc: p.retail_upc!, description: p.description }));
  }

  // ── Import a CSV / Excel file into the grid (nothing is saved until Save) ───
  async function importFile(file: File) {
    setImporting(true);
    setError("");
    try {
      const { rows: csvRows, unknownColumns } = await readPromoFile(file);
      if (csvRows.length === 0) { setImportNote(`No promotion rows found in ${file.name}.`); return; }

      let rets = retailers;
      if (rets.length === 0) {
        const { data } = await supabase.from("retailers").select("id,name,banner,distributor").order("name");
        rets = (data as RetailerRow[]) ?? [];
        setRetailers(rets);
      }
      const lc = (v: string) => v.trim().toLowerCase();
      const findBrand = (v: string) =>
        brandOptions.find((b) => lc(b.label) === lc(v)) ??
        (lc(v) ? brandOptions.find((b) => lc(b.label).includes(lc(v)) || lc(v).includes(lc(b.label))) : undefined);
      const findRetailer = (v: string) =>
        rets.find((r) => lc(r.name) === lc(v) || lc(r.banner ?? "") === lc(v)) ??
        rets.find((r) => { const lbl = retailerOptions.find((o) => o.value === r.id)?.label ?? ""; return lc(lbl) === lc(v); });
      const findOpt = (opts: ComboboxOption[], v: string) => opts.find((o) => o.value && (lc(o.value) === lc(v) || lc(o.label) === lc(v)));

      // SKUs for every brand in the file (loaded now so they can be matched).
      const brandIds = [...new Set(csvRows.map((r) => findBrand(r.brand)?.value).filter((x): x is string => !!x))];
      const skuMap: Record<string, Sku[]> = { ...skusByBrand };
      await Promise.all(brandIds.filter((b) => !skuMap[b]).map(async (b) => { skuMap[b] = await fetchSkus(b); }));
      setSkusByBrand(skuMap);

      const issues: Record<number, Issue[]> = {};
      const sources: Record<number, CsvPromoRow> = {};
      const newRows: SheetRow[] = csvRows.map((c) => {
        const row = blankRow(defaultYear);
        sources[row.id] = c;
        const why: Issue[] = [];
        const brand = findBrand(c.brand);
        if (brand) row.brand_id = brand.value;
        else why.push({ field: "brand", text: c.brand ? `Brand "${c.brand}" not found` : "No brand" });
        const ret = findRetailer(c.retailer);
        if (ret) row.retailer_id = ret.id;
        else why.push({ field: "retailer", text: c.retailer ? `Retailer "${c.retailer}" not found` : "No retailer" });
        if (brand) {
          const skus = skuMap[brand.value] ?? [];
          if (/^all( skus)?$/i.test(c.sku.trim()) && !c.upc) row.sku_key = ALL_SKUS;
          else {
            const byUpc = c.upc ? skus.find((s) => upcKey(s.upc) === upcKey(c.upc)) : undefined;
            const bySku = c.sku ? skus.find((s) => lc(s.description) === lc(c.sku) || upcKey(s.upc) === upcKey(c.sku)) : undefined;
            const hit = byUpc ?? bySku;
            if (hit) row.sku_key = hit.key;
            else why.push({ field: "sku", text: c.upc || c.sku ? `${c.upc ? "UPC" : "SKU"} "${c.upc || c.sku}" not on ${brand.label}'s Brand Products` : "No SKU (use \"All SKUs\" for every SKU)" });
          }
        }
        if (c.type) row.promo_type = findOpt(promoTypeOptions, c.type)?.value ?? c.type;
        if (c.name) row.promo_name = findOpt(promoNameOptions, c.name)?.value ?? c.name;
        const st = findOpt(statusOptions, c.status);
        if (st) row.promo_status = st.value;
        else why.push({ field: "status", text: c.status ? `Status "${c.status}" isn't Planned/Submitted/Live/Completed` : "No status" });
        if (c.rep) row.cultivate_rep = findOpt(repOptions, c.rep)?.value ?? c.rep;
        row.start_date = c.start;
        row.end_date = c.end;
        // Year / month from their columns, else from the start date.
        const [sy, sm] = c.start ? c.start.split("-") : ["", ""];
        row.promo_year = /^\d{4}$/.test(c.year) ? c.year : sy || defaultYear;
        row.promo_month = c.month || (sm ? String(parseInt(sm, 10)) : "");
        if (!row.promo_month) why.push({ field: "month", text: c.month ? `Month "${c.month}" not understood` : "No month" });
        row.discount_percent = c.pct;
        row.discount_amount = c.amt;
        row.promo_text_raw = c.text;
        row.notes = c.notes;
        if (why.length) issues[row.id] = why;
        return row;
      });

      // Replace an untouched sheet; otherwise add below what's there.
      setRows((prev) => {
        const kept = prev.filter((r) => !isBlank(r, defaultYear));
        return [...kept, ...newRows];
      });
      setRowIssues((prev) => ({ ...prev, ...issues }));
      setCsvSource((prev) => ({ ...prev, ...sources }));
      setSavedNote("");
      setShowErrors(true);
      setConfirming(false);
      const bad = Object.keys(issues).length;
      setImportNote(
        `Imported ${newRows.length} row${newRows.length === 1 ? "" : "s"} from ${file.name}.` +
        (bad ? ` ${bad} need${bad === 1 ? "s" : ""} a fix: hover ⚠ on the row to see why. Fix the red cells, or just Save: those rows are skipped and you can download them.` : " Everything matched. Review, then click Save.") +
        (unknownColumns.length ? ` Ignored column${unknownColumns.length === 1 ? "" : "s"}: ${unknownColumns.join(", ")}.` : "")
      );
    } catch (e) {
      setImportNote(`Couldn't read ${file.name}: ${e instanceof Error ? e.message : "unknown error"}`);
    } finally {
      setImporting(false);
    }
  }

  function update(id: number, patch: Partial<SheetRow>) {
    setConfirming(false);
    setRows((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  }

  function duplicate(id: number, copies = 1) {
    if (copies < 1) return;
    setConfirming(false);
    setRows((prev) => {
      const i = prev.findIndex((r) => r.id === id);
      if (i < 0) return prev;
      const clones = Array.from({ length: copies }, () => ({ ...prev[i], id: nextId++ }));
      const src = csvSource[id];
      const iss = rowIssues[id];
      if (src) setCsvSource((p) => ({ ...p, ...Object.fromEntries(clones.map((c) => [c.id, src])) }));
      if (iss) setRowIssues((p) => ({ ...p, ...Object.fromEntries(clones.map((c) => [c.id, iss])) }));
      return [...prev.slice(0, i + 1), ...clones, ...prev.slice(i + 1)];
    });
  }

  function remove(id: number) {
    setConfirming(false);
    setRows((prev) => (prev.length === 1 ? [blankRow(defaultYear)] : prev.filter((r) => r.id !== id)));
  }

  // ── Drag the ⠿ handle down to make copies of a row ──────────────────────────
  function startDrag(e: React.PointerEvent, rowId: number) {
    e.preventDefault();
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    setDrag({ rowId, startY: e.clientY, copies: 0 });
  }
  function moveDrag(e: React.PointerEvent) {
    if (!drag) return;
    const copies = Math.max(0, Math.min(50, Math.round((e.clientY - drag.startY) / ROW_HEIGHT)));
    if (copies !== drag.copies) setDrag({ ...drag, copies });
  }
  function endDrag() {
    if (!drag) return;
    duplicate(drag.rowId, drag.copies);
    setDrag(null);
  }

  // Rows that will be saved: everything except untouched blank rows.
  const filledRows = useMemo(() => rows.filter((r) => !isBlank(r, defaultYear)), [rows, defaultYear]);

  // Why a row can't be saved yet (empty = it can). Uses the import's reason when
  // there is one, e.g. "UPC … not on Brand Products".
  function rowProblems(r: SheetRow): string[] {
    const out: string[] = [];
    const imported = rowIssues[r.id] ?? [];
    for (const f of missingFields(r)) {
      out.push(imported.find((i) => i.field === f)?.text ?? `No ${COLUMNS.find((c) => c.key === f)?.label ?? f}`);
    }
    if (r.sku_key === ALL_SKUS && r.brand_id && skusByBrand[r.brand_id] && skusByBrand[r.brand_id].length === 0) {
      out.push("All SKUs: this brand has no products with a UPC on Brand Products");
    }
    if (r.start_date && r.end_date && r.end_date < r.start_date) out.push("End Date is before Start Date");
    return out;
  }

  // Rows that can be saved, and rows that will be skipped (with why).
  const goodRows = useMemo(() => filledRows.filter((r) => rowProblems(r).length === 0),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [filledRows, rowIssues, skusByBrand]);
  const skippedRows = useMemo(() => filledRows.filter((r) => rowProblems(r).length > 0),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [filledRows, rowIssues, skusByBrand]);

  // Each sheet row becomes one promotion per SKU ("All SKUs" expands).
  const promoCount = useMemo(
    () => goodRows.reduce((n, r) => n + (r.sku_key === ALL_SKUS ? skusByBrand[r.brand_id]?.length ?? 0 : r.sku_key ? 1 : 0), 0),
    [goodRows, skusByBrand]
  );

  // Rows that can't be saved: "Reason" first, then the template's columns.
  // Imported rows use the file's own values (so an unmatched UPC is kept as typed).
  function downloadSkipped() {
    const labelOf = (opts: ComboboxOption[], v: string) => opts.find((o) => o.value === v)?.label ?? v;
    const lines = skippedRows.map((r) => {
      const src = csvSource[r.id];
      const sku = r.sku_key === ALL_SKUS ? undefined : skusByBrand[r.brand_id]?.find((s) => s.key === r.sku_key);
      const cells = src ? promoRowToTemplate(src) : [
        labelOf(brandOptions, r.brand_id),
        retailers.find((x) => x.id === r.retailer_id)?.name ?? "",
        r.sku_key === ALL_SKUS ? "All SKUs" : sku?.description ?? "",
        sku?.upc ?? "",
        r.promo_type, r.promo_name, labelOf(statusOptions, r.promo_status), r.cultivate_rep,
        r.promo_year, r.promo_month, r.start_date, r.end_date,
        r.discount_percent, r.discount_amount, r.promo_text_raw, r.notes,
      ];
      return [rowProblems(r).join("; "), ...cells];
    });
    const d = new Date();
    const stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    downloadCsv([["Reason", ...TEMPLATE_HEADERS], ...lines], `promotions-not-saved_${stamp}.csv`);
  }

  function askToSave() {
    setShowErrors(true);
    setSavedNote("");
    let msg = "";
    if (filledRows.length === 0) msg = "Add at least one row.";
    else if (goodRows.length === 0) msg = "None of the rows can be saved yet: fix the red cells, or download them to fix in the file.";
    else if (promoCount === 0) msg = "These rows don't add up to any promotions (no SKUs).";
    setError(msg);
    if (!msg) setConfirming(true);
  }

  async function save() {
    setSaving(true);
    setError("");
    const insertRows: object[] = [];
    const savedIds = new Set(goodRows.map((r) => r.id));
    const skipped = skippedRows.length;
    for (const r of goodRows) {
      const brand = brandOptions.find((b) => b.value === r.brand_id);
      const retailer = retailers.find((x) => x.id === r.retailer_id);
      const skus = skusByBrand[r.brand_id] ?? [];
      const chosen = r.sku_key === ALL_SKUS ? skus : skus.filter((s) => s.key === r.sku_key);
      const year = parseInt(r.promo_year, 10);
      const month = parseInt(r.promo_month, 10);
      const mm = String(month).padStart(2, "0");
      const lastDay = new Date(year, month, 0).getDate();
      for (const sku of chosen) {
        insertRows.push({
          brand_id: r.brand_id,
          brand_name: brand?.label ?? "",
          retailer_name: retailer?.name ?? "",
          distributor: retailer?.distributor ?? null,
          cultivate_rep: r.cultivate_rep || null,
          sku_description: sku.description,
          unit_upc: sku.upc,
          promo_year: year,
          promo_month: month,
          promo_name: r.promo_name.trim() || null,
          promo_type: r.promo_type.trim(),
          promo_status: r.promo_status,
          start_date: r.start_date || `${year}-${mm}-01`,
          end_date: r.end_date || `${year}-${mm}-${String(lastDay).padStart(2, "0")}`,
          discount_percent: r.discount_percent ? parseFloat(r.discount_percent) : null,
          discount_amount: r.discount_amount ? parseFloat(r.discount_amount) : null,
          promo_text_raw: r.promo_text_raw.trim() || null,
          notes: r.notes.trim() || null,
        });
      }
    }
    const { error: insertError } = await supabase.from("promotions_stage").insert(insertRows);
    if (insertError) {
      setError(insertError.message);
      setSaving(false);
      setConfirming(false);
      return;
    }
    await onSaved(insertRows.length);
    setSaving(false);
    setConfirming(false);
    if (skipped === 0) { onOpenChange(false); return; }
    // Keep the sheet open with only the rows that weren't saved, ready to fix or download.
    setRows((prev) => prev.filter((r) => !savedIds.has(r.id)));
    setImportNote("");
    setSavedNote(
      `✓ Saved ${insertRows.length} promotion${insertRows.length === 1 ? "" : "s"}. ` +
      `${skipped} row${skipped === 1 ? "" : "s"} weren't saved and ${skipped === 1 ? "is" : "are"} still below: fix and Save again, or download them.`
    );
  }

  // ── Summary shown before saving: one line per sheet row ────────────────────
  function renderSummary() {
    const dash = <span className="text-muted-foreground">—</span>;
    const labelOf = (opts: ComboboxOption[], v: string) => opts.find((o) => o.value === v)?.label ?? v;
    return (
      <>
        <div className="overflow-auto max-h-[55vh] rounded border" style={{ borderColor: "var(--border)" }}>
          <table className="w-full border-collapse text-[13px]">
            <thead className="sticky top-0 bg-muted">
              <tr className="text-left">
                {["#", "Brand", "Retailer", "SKU", "Type", "Name", "Status", "Rep", "Month", "Dates", "Discount", "Promo Text", "Notes"].map((h) => (
                  <th key={h} className="border-b px-2 py-1.5 font-semibold whitespace-nowrap" style={{ borderColor: "var(--border)" }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {goodRows.map((r) => {
                const skus = skusByBrand[r.brand_id] ?? [];
                const sku = r.sku_key === ALL_SKUS ? `All SKUs (${skus.length})` : skus.find((s) => s.key === r.sku_key);
                const disc = [r.discount_percent && `${r.discount_percent}%`, r.discount_amount && `$${r.discount_amount}`].filter(Boolean).join(" · ");
                return (
                  <tr key={r.id} className="align-top">
                    <td className="border-b px-2 py-1 text-muted-foreground" style={{ borderColor: "var(--border)" }}>{rows.indexOf(r) + 1}</td>
                    <td className="border-b px-2 py-1" style={{ borderColor: "var(--border)" }}>{labelOf(brandOptions, r.brand_id)}</td>
                    <td className="border-b px-2 py-1" style={{ borderColor: "var(--border)" }}>{labelOf(retailerOptions, r.retailer_id)}</td>
                    <td className="border-b px-2 py-1" style={{ borderColor: "var(--border)" }}>
                      {typeof sku === "string" ? sku : sku ? <>{sku.description} <span className="font-mono text-xs text-muted-foreground">{sku.upc}</span></> : dash}
                    </td>
                    <td className="border-b px-2 py-1" style={{ borderColor: "var(--border)" }}>{r.promo_type}</td>
                    <td className="border-b px-2 py-1" style={{ borderColor: "var(--border)" }}>{r.promo_name || dash}</td>
                    <td className="border-b px-2 py-1" style={{ borderColor: "var(--border)" }}>{labelOf(statusOptions, r.promo_status)}</td>
                    <td className="border-b px-2 py-1" style={{ borderColor: "var(--border)" }}>{r.cultivate_rep || dash}</td>
                    <td className="border-b px-2 py-1 whitespace-nowrap" style={{ borderColor: "var(--border)" }}>{labelOf(MONTH_OPTIONS, r.promo_month)} {r.promo_year}</td>
                    <td className="border-b px-2 py-1 whitespace-nowrap" style={{ borderColor: "var(--border)" }}>
                      {r.start_date || r.end_date ? `${r.start_date || "month start"} → ${r.end_date || "month end"}` : <span className="text-muted-foreground">Whole month</span>}
                    </td>
                    <td className="border-b px-2 py-1 whitespace-nowrap" style={{ borderColor: "var(--border)" }}>{disc || dash}</td>
                    <td className="border-b px-2 py-1" style={{ borderColor: "var(--border)" }}>{r.promo_text_raw || dash}</td>
                    <td className="border-b px-2 py-1" style={{ borderColor: "var(--border)" }}>{r.notes || dash}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="text-sm font-medium text-foreground">
          {goodRows.length} row{goodRows.length !== 1 ? "s" : ""} = {promoCount} promotion{promoCount !== 1 ? "s" : ""}
        </p>
        {skippedRows.length > 0 && (
          <div className="rounded-lg px-3 py-2 text-sm" style={{ background: "#fef3c7", color: "#92400e" }}>
            <span className="font-semibold">{skippedRows.length} row{skippedRows.length !== 1 ? "s" : ""} can&apos;t be saved and will be skipped</span>
            {" "}(e.g. {rowProblems(skippedRows[0])[0]}). They stay in the sheet after saving, and you can{" "}
            <button type="button" onClick={downloadSkipped} className="font-semibold underline">download them</button>.
          </div>
        )}
      </>
    );
  }

  // ── Cell styling (matches the builder's sheet-style details table) ─────────
  const grid = "var(--border)";
  const td = "border p-0 h-[30px] align-top focus-within:outline focus-within:outline-2 focus-within:-outline-offset-2 focus-within:outline-[#1a73e8]";
  const input = "w-full h-[29px] px-2 bg-transparent text-foreground outline-none border-0 rounded-none text-[13px]";
  const combo = "h-[29px] px-2 pr-6 rounded-none border-0 shadow-none bg-transparent dark:bg-transparent bg-no-repeat text-[13px] md:text-[13px] focus-visible:ring-0 focus-visible:border-0";
  const arrow: React.CSSProperties = {
    backgroundImage: "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='8' height='5' viewBox='0 0 8 5'%3E%3Cpath d='M0 0l4 5 4-5z' fill='%235f6368'/%3E%3C/svg%3E\")",
    backgroundPosition: "right 8px center",
    backgroundSize: "8px 5px",
  };
  const missingBg = "rgba(220, 38, 38, 0.08)";

  function cell(rowMissing: Set<string>, key: string, children: React.ReactNode) {
    const bad = showErrors && rowMissing.has(key);
    return (
      <td className={`${td}${key in FROZEN_LEFT ? " z-[4]" : ""}`}
        style={{
          borderColor: bad ? "#dc2626" : grid,
          background: bad ? missingBg : undefined,
          ...frozenStyle(key, bad ? `linear-gradient(${missingBg}, ${missingBg}), var(--background)` : "var(--background)"),
        }}>
        {children}
      </td>
    );
  }

  function renderRow(r: SheetRow, index: number) {
    const missing = isBlank(r, defaultYear) ? new Set<string>() : missingFields(r);
    const skuOpts = skuOptionsFor(r.brand_id);
    const isDragSource = drag?.rowId === r.id;
    return (
      <React.Fragment key={r.id}>
        <tr className={isDragSource ? "bg-[rgba(26,115,232,0.06)]" : undefined}>
          {/* Frozen left column: drag handle, row number, Duplicate / Delete */}
          <td className="border bg-muted text-xs text-muted-foreground select-none sticky left-0 z-[5] align-top"
            style={{ borderColor: grid, width: LEAD_WIDTH }}>
            <div className="flex h-[29px] items-center gap-1.5 px-1.5">
              <span
                title="Drag down to make copies of this row"
                onPointerDown={(e) => startDrag(e, r.id)}
                onPointerMove={moveDrag}
                onPointerUp={endDrag}
                onPointerCancel={() => setDrag(null)}
                className="cursor-ns-resize touch-none text-sm leading-none hover:text-foreground"
              >
                ⠿
              </span>
              <span className="w-5 text-right tabular-nums">{index + 1}</span>
              {showErrors && !isBlank(r, defaultYear) && rowProblems(r).length > 0 && (
                <span title={rowProblems(r).join("\n")} className="cursor-help text-[13px] leading-none" style={{ color: "#b45309" }}>⚠</span>
              )}
              <button type="button" onClick={() => duplicate(r.id)} title="Duplicate this row" aria-label={`Duplicate row ${index + 1}`}
                className="ml-auto rounded border border-border bg-background px-1 leading-5 text-[13px] text-foreground hover:bg-secondary">
                ⧉
              </button>
              <button type="button" onClick={() => remove(r.id)} title="Delete this row"
                className="px-0.5 hover:text-red-600">✕</button>
            </div>
          </td>
          {cell(missing, "brand",
            <Combobox options={brandOptions} value={r.brand_id} placeholder="Brand…" emptyText="No brands match."
              onSelect={(v) => update(r.id, { brand_id: v, sku_key: v === r.brand_id ? r.sku_key : "" })}
              inline inputClassName={combo} inputStyle={arrow} />)}
          {cell(missing, "retailer",
            <Combobox options={retailerOptions} value={r.retailer_id} placeholder="Retailer…" emptyText="No retailers match."
              onSelect={(v) => update(r.id, { retailer_id: v })} inline inputClassName={combo} inputStyle={arrow} />)}
          {cell(missing, "sku",
            <Combobox options={skuOpts} value={r.sku_key}
              placeholder={!r.brand_id ? "Pick a brand first" : skusByBrand[r.brand_id] ? "SKU…" : "Loading…"}
              emptyText={r.brand_id ? "No SKUs match." : "Pick a brand first."}
              onSelect={(v) => update(r.id, { sku_key: v })} inline inputClassName={combo} inputStyle={arrow} />)}
          {cell(missing, "type",
            <Combobox options={promoTypeOptions} value={r.promo_type} placeholder="Type…" emptyText="No matches."
              onSelect={(v) => update(r.id, { promo_type: v })} inline inputClassName={combo} inputStyle={arrow} />)}
          {cell(missing, "name",
            <Combobox options={promoNameOptions} value={r.promo_name} placeholder="—" emptyText="No matches."
              onSelect={(v) => update(r.id, { promo_name: v })} inline inputClassName={combo} inputStyle={arrow} />)}
          {cell(missing, "status",
            <Combobox options={statusOptions} value={r.promo_status} placeholder="Status…" emptyText="No matches."
              onSelect={(v) => update(r.id, { promo_status: v })} inline inputClassName={combo} inputStyle={arrow} />)}
          {cell(missing, "rep",
            <Combobox options={repOptions} value={r.cultivate_rep} placeholder="Rep…" emptyText="No matches."
              onSelect={(v) => update(r.id, { cultivate_rep: v })} inline inputClassName={combo} inputStyle={arrow} />)}
          {cell(missing, "year",
            <Combobox options={yearOptions} value={r.promo_year} placeholder="Year" emptyText="No matches."
              onSelect={(v) => update(r.id, { promo_year: v })} inline inputClassName={combo} inputStyle={arrow} />)}
          {cell(missing, "month",
            <Combobox options={MONTH_OPTIONS} value={r.promo_month} placeholder="Month" emptyText="No matches."
              onSelect={(v) => update(r.id, { promo_month: v })} inline inputClassName={combo} inputStyle={arrow} />)}
          {cell(missing, "start",
            <input type="date" className={input} value={r.start_date}
              onChange={(e) => {
                // A start date also sets the row's month and year.
                const v = e.target.value;
                const [y, m] = v.split("-");
                update(r.id, { start_date: v, ...(y && m ? { promo_year: y, promo_month: String(parseInt(m, 10)) } : {}) });
              }} />)}
          {cell(missing, "end",
            <input type="date" className={input} value={r.end_date} onChange={(e) => update(r.id, { end_date: e.target.value })} />)}
          {cell(missing, "pct",
            <input type="number" step="0.1" className={input} placeholder="15" value={r.discount_percent}
              onChange={(e) => update(r.id, { discount_percent: e.target.value })} />)}
          {cell(missing, "amt",
            <input type="number" step="0.01" className={input} placeholder="1.50" value={r.discount_amount}
              onChange={(e) => update(r.id, { discount_amount: e.target.value })} />)}
          {cell(missing, "text",
            <input className={input} value={r.promo_text_raw} onChange={(e) => update(r.id, { promo_text_raw: e.target.value })} />)}
          {cell(missing, "notes",
            <input className={input} value={r.notes} onChange={(e) => update(r.id, { notes: e.target.value })} />)}
        </tr>
        {/* Preview of the copies while dragging */}
        {isDragSource && drag.copies > 0 && Array.from({ length: drag.copies }, (_, i) => (
          <tr key={`ghost-${i}`} className="opacity-50" style={{ height: ROW_HEIGHT }}>
            <td colSpan={COLUMNS.length + 1} className="border border-dashed px-3 text-xs text-[#1a73e8]"
              style={{ borderColor: "#1a73e8", background: "rgba(26,115,232,0.06)" }}>
              {i === drag.copies - 1 ? `Release to add ${drag.copies} cop${drag.copies === 1 ? "y" : "ies"} of row ${index + 1}` : ""}
            </td>
          </tr>
        ))}
      </React.Fragment>
    );
  }

  const totalWidth = LEAD_WIDTH + COLUMNS.reduce((n, c) => n + c.width, 0);

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!saving) onOpenChange(o); }}>
      <DialogContent className="sm:max-w-[min(96vw,1800px)] h-[88vh] max-h-[88vh] flex flex-col gap-3">
        <DialogHeader>
          <DialogTitle>Bulk Add Promotions</DialogTitle>
          <DialogDescription>
            One row per promotion line, or click Import CSV to fill the sheet from a file and review it here before saving. Click ⧉ next to a row to copy it, or drag ⠿ down to make several copies. Pick &quot;All SKUs&quot; to add every SKU of the brand.
            Leave dates blank to use the first to last day of the month.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap items-center gap-2">
          <input ref={fileInput} type="file" accept=".csv,.xlsx,.xls,text/csv" className="hidden"
            onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void importFile(f); }} />
          <button type="button" onClick={() => fileInput.current?.click()} disabled={importing}
            className="rounded-lg px-3 py-1.5 text-sm font-semibold disabled:opacity-50"
            style={{ background: "#123b52", color: "#78f5cd" }}>
            {importing ? "Reading file…" : "⬆ Import CSV"}
          </button>
          <button type="button" onClick={downloadPromoTemplate}
            className="text-xs text-muted-foreground underline hover:text-foreground">
            Download CSV template
          </button>
          {importNote && <span className="text-xs" style={{ color: "#123b52" }}>{importNote}</span>}
          {savedNote && <span className="text-xs font-semibold" style={{ color: "#166534" }}>{savedNote}</span>}
          {showErrors && skippedRows.length > 0 && (
            <button type="button" onClick={downloadSkipped}
              title="Reason first, then the same columns as the template"
              className="rounded-lg px-3 py-1.5 text-xs font-semibold"
              style={{ background: "#fef3c7", color: "#92400e", border: "1px solid #fcd34d" }}>
              ⬇ Download {skippedRows.length} row{skippedRows.length !== 1 ? "s" : ""} not saved
            </button>
          )}
        </div>

        <div className="overflow-auto border min-h-0 flex-1" style={{ borderColor: grid }}>
          <table className="border-collapse text-[13px] table-fixed" style={{ width: totalWidth }}>
            <thead className="sticky top-0 z-10">
              <tr className="bg-muted">
                <th className="border h-[30px] bg-muted sticky left-0 z-20" style={{ borderColor: grid, width: LEAD_WIDTH }} />
                {COLUMNS.map((c) => (
                  <th key={c.key} className={`border px-2 h-[30px] text-left font-semibold text-foreground truncate bg-muted${c.key in FROZEN_LEFT ? " z-20" : ""}`}
                    style={{ borderColor: grid, width: c.width, ...frozenStyle(c.key, "var(--muted)") }}>
                    {c.label}{c.required && <span className="text-red-600"> *</span>}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>{rows.map(renderRow)}</tbody>
          </table>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button type="button" onClick={() => setRows((prev) => [...prev, blankRow(defaultYear)])}
            className="px-3 py-1.5 rounded-lg text-sm border border-border text-muted-foreground hover:text-foreground">
            + Add row
          </button>
          <span className="text-xs text-muted-foreground">
            {goodRows.length} row{goodRows.length !== 1 ? "s" : ""} · {promoCount} promotion{promoCount !== 1 ? "s" : ""} to save
            {showErrors && skippedRows.length > 0 && ` · ${skippedRows.length} will be skipped`}
          </span>
          {error && <span className="text-sm text-red-600">{error}</span>}
          <div className="ml-auto flex items-center gap-2">
            <button type="button" onClick={() => onOpenChange(false)}
              className="px-4 py-2 rounded-lg text-sm border border-border text-muted-foreground hover:text-foreground">
              Cancel
            </button>
            <button type="button" onClick={askToSave}
              className="px-4 py-2 rounded-lg text-sm font-medium"
              style={{ background: "var(--foreground)", color: "var(--background)" }}>
              Save
            </button>
          </div>
        </div>
      </DialogContent>
      <Dialog open={confirming} onOpenChange={(o) => { if (!saving) setConfirming(o); }}>
        <DialogContent className="sm:max-w-[min(92vw,1300px)] max-h-[85vh] flex flex-col" showCloseButton={!saving}>
          <DialogHeader>
            <DialogTitle>Are you sure you want to save these promos?</DialogTitle>
            <DialogDescription>Review everything below before saving.</DialogDescription>
          </DialogHeader>
          {confirming && renderSummary()}
          {error && <p className="text-sm text-red-600">{error}</p>}
          <DialogFooter>
            <button type="button" onClick={() => setConfirming(false)} disabled={saving}
              className="px-4 py-2 rounded-lg text-sm border border-border text-foreground disabled:opacity-50">
              Cancel
            </button>
            <button type="button" onClick={save} disabled={saving}
              className="px-4 py-2 rounded-lg text-sm font-medium disabled:opacity-50"
              style={{ background: "var(--foreground)", color: "var(--background)" }}>
              {saving ? "Saving..." : "Yes, Save"}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Dialog>
  );
}
