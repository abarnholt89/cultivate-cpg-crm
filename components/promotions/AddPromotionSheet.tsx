"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@/lib/supabaseClient";
import { Combobox, type ComboboxOption } from "@/components/ui/combobox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

// "Add Promotion" pop-up: one sheet-style row where Retailers, SKUs and Months are
// tick lists. Saving adds one promotion for every ticked retailer × SKU × month.

type RetailerRow = { id: string; name: string; banner: string | null; distributor: string | null };
type Sku = { key: string; upc: string; description: string };

/** Values to pre-fill, e.g. when copying an existing promotion. */
export type AddPromotionInitial = {
  brand_id: string;
  retailer_id: string | null;
  retailer_name: string;
  skus: { upc: string; description: string }[];
  promo_type: string;
  promo_name: string;
  promo_status: string;
  cultivate_rep: string;
  discount_percent: string;
  discount_amount: string;
  promo_text_raw: string;
  notes: string;
};

type Fields = {
  promo_type: string;
  promo_name: string;
  promo_status: string;
  cultivate_rep: string;
  promo_year: string;
  start_date: string;
  end_date: string;
  discount_percent: string;
  discount_amount: string;
  promo_text_raw: string;
  notes: string;
};

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Pre-filled values (Copy). Omit for a blank form. */
  initial?: AddPromotionInitial | null;
  brandOptions: ComboboxOption[];
  promoTypeOptions: ComboboxOption[];
  promoNameOptions: ComboboxOption[];
  statusOptions: ComboboxOption[];
  repOptions: ComboboxOption[];
  yearOptions: ComboboxOption[];
  defaultYear: string;
  /** Called after rows are inserted: number of promotions and a one-line summary. */
  onSaved: (count: number, summary: string) => void | Promise<void>;
};

const MONTHS: ComboboxOption[] = Array.from({ length: 12 }, (_, i) => ({
  value: String(i + 1),
  label: new Date(2026, i, 1).toLocaleString(undefined, { month: "short" }),
}));

const COLUMNS: { key: string; label: string; width: number; required?: boolean }[] = [
  { key: "brand", label: "Brand", width: 180, required: true },
  { key: "retailers", label: "Retailers", width: 230, required: true },
  { key: "skus", label: "SKUs", width: 260, required: true },
  { key: "type", label: "Promo Type", width: 110, required: true },
  { key: "name", label: "Promo Name", width: 110 },
  { key: "status", label: "Status", width: 110, required: true },
  { key: "rep", label: "Rep", width: 150 },
  { key: "year", label: "Year", width: 84, required: true },
  { key: "month", label: "Month", width: 100, required: true },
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
  let x = 0;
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

function blankFields(defaultYear: string): Fields {
  return {
    promo_type: "TPR",
    promo_name: "",
    promo_status: "",
    cultivate_rep: "",
    promo_year: defaultYear,
    start_date: "",
    end_date: "",
    discount_percent: "",
    discount_amount: "",
    promo_text_raw: "",
    notes: "",
  };
}

// "Mar", "Jan, Feb", "All months", or "Jan–Jun" style runs joined by commas.
function monthsText(list: number[]) {
  if (list.length === 0) return "";
  if (list.length === 12) return "All months";
  const name = (m: number) => MONTHS[m - 1].label;
  const parts: string[] = [];
  for (let i = 0; i < list.length; i++) {
    let j = i;
    while (j + 1 < list.length && list[j + 1] === list[j] + 1) j++;
    parts.push(j - i >= 2 ? `${name(list[i])}–${name(list[j])}` : list.slice(i, j + 1).map(name).join(", "));
    i = j;
  }
  return parts.join(", ");
}

function summarize(labels: string[], noun: string) {
  if (labels.length === 0) return "";
  if (labels.length <= 2) return labels.join(", ");
  return `${labels.length} ${noun}: ${labels.slice(0, 2).join(", ")} +${labels.length - 2}`;
}

// ── Tick-list cell: opens in place under the cell, like the sheet dropdowns ──

function MultiSelectCell({
  options,
  selected,
  onChange,
  placeholder,
  noun,
  searchable = true,
  emptyText = "Nothing to pick.",
  inputClassName,
  inputStyle,
}: {
  options: ComboboxOption[];
  selected: Set<string>;
  onChange: (next: Set<string>) => void;
  placeholder: string;
  noun: string;
  searchable?: boolean;
  emptyText?: string;
  inputClassName: string;
  inputStyle: React.CSSProperties;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const rootRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onDown(e: PointerEvent) {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open]);

  useEffect(() => {
    if (open) panelRef.current?.scrollIntoView({ block: "nearest" });
  }, [open]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? options.filter((o) => o.label.toLowerCase().includes(q)) : options;
  }, [options, query]);

  const labels = options.filter((o) => selected.has(o.value)).map((o) => o.label);

  function toggle(value: string, on: boolean) {
    const next = new Set(selected);
    if (on) next.add(value);
    else next.delete(value);
    onChange(next);
  }

  return (
    <div ref={rootRef}>
      <button
        type="button"
        onClick={() => { setQuery(""); setOpen((o) => !o); }}
        aria-expanded={open}
        className={`w-full text-left truncate ${inputClassName}`}
        style={inputStyle}
      >
        {labels.length ? summarize(labels, noun) : <span className="text-muted-foreground">{placeholder}</span>}
      </button>
      {open && (
        <div ref={panelRef} className="border-t bg-popover text-sm text-popover-foreground">
          {searchable && (
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Escape") setOpen(false); }}
              placeholder="Search..."
              className="w-full h-7 px-2 border-b bg-transparent outline-none text-[13px]"
            />
          )}
          {options.length > 0 && (
            <div className="flex items-center gap-3 px-2 py-1 border-b text-xs">
              <button type="button" className="underline text-muted-foreground hover:text-foreground"
                onClick={() => onChange(new Set([...selected, ...shown.map((o) => o.value)]))}>
                {query.trim() ? "Select shown" : "All"}
              </button>
              <button type="button" className="underline text-muted-foreground hover:text-foreground"
                onClick={() => onChange(new Set())}>
                None
              </button>
              <span className="ml-auto text-muted-foreground">{selected.size} selected</span>
            </div>
          )}
          <div className="max-h-56 overflow-y-auto p-1">
            {shown.length === 0 ? (
              <p className="px-2 py-1.5 text-muted-foreground">{options.length ? "No matches." : emptyText}</p>
            ) : shown.map((o) => (
              <label key={o.value} className="flex items-start gap-2 rounded-sm px-2 py-1.5 cursor-pointer hover:bg-accent">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={selected.has(o.value)}
                  onChange={(e) => toggle(o.value, e.target.checked)}
                />
                <span className="break-words">{o.label}</span>
              </label>
            ))}
          </div>
          <div className="flex justify-end border-t px-2 py-1">
            <button type="button" onClick={() => setOpen(false)}
              className="rounded border border-border bg-background px-2 py-0.5 text-xs hover:bg-secondary">
              Done
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export default function AddPromotionSheet({
  open,
  onOpenChange,
  initial,
  brandOptions,
  promoTypeOptions,
  promoNameOptions,
  statusOptions,
  repOptions,
  yearOptions,
  defaultYear,
  onSaved,
}: Props) {
  const [brandId, setBrandId] = useState("");
  const [retailerIds, setRetailerIds] = useState<Set<string>>(new Set());
  const [skuKeys, setSkuKeys] = useState<Set<string>>(new Set());
  // Promo months ("1"–"12"); tick any number, or All.
  const [months, setMonths] = useState<Set<string>>(new Set());
  const monthList = useMemo(() => [...months].map((m) => parseInt(m, 10)).sort((a, b) => a - b), [months]);
  // Custom start/end dates only make sense for a single month; with several, each is the whole month.
  const singleMonth = monthList.length === 1;
  const [fields, setFields] = useState<Fields>(() => blankFields(defaultYear));
  const [retailers, setRetailers] = useState<RetailerRow[]>([]);
  const [skus, setSkus] = useState<Sku[]>([]);
  const [skusLoading, setSkusLoading] = useState(false);
  const [showErrors, setShowErrors] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  // SKUs from a copied promotion, ticked once the brand's SKU list has loaded.
  const pendingSkus = useRef<{ upc: string; description: string }[] | null>(null);

  // Reset (or pre-fill from `initial`) each time the pop-up opens.
  useEffect(() => {
    if (!open) return;
    setShowErrors(false);
    setConfirming(false);
    setError("");
    setMonths(new Set());
    setSkuKeys(new Set());
    setSkus([]);
    setBrandId(initial?.brand_id ?? "");
    pendingSkus.current = initial?.skus ?? null;
    setFields(initial ? {
      ...blankFields(defaultYear),
      promo_type: initial.promo_type || "TPR",
      promo_name: initial.promo_name,
      promo_status: initial.promo_status,
      cultivate_rep: initial.cultivate_rep,
      discount_percent: initial.discount_percent,
      discount_amount: initial.discount_amount,
      promo_text_raw: initial.promo_text_raw,
      notes: initial.notes,
    } : blankFields(defaultYear));
    setRetailerIds(new Set());

    let cancelled = false;
    (async () => {
      let list = retailers;
      if (list.length === 0) {
        const { data } = await supabase.from("retailers").select("id,name,banner,distributor").order("name");
        list = (data as RetailerRow[]) ?? [];
        if (!cancelled) setRetailers(list);
      }
      if (initial && !cancelled) {
        const match = list.find((r) => r.id === initial.retailer_id) ?? list.find((r) => r.name === initial.retailer_name);
        if (match) setRetailerIds(new Set([match.id]));
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Load the brand's SKUs when the brand changes.
  useEffect(() => {
    if (!open || !brandId) return;
    let cancelled = false;
    setSkusLoading(true);
    supabase
      .from("brand_products")
      .select("id,retail_upc,description")
      .eq("brand_id", brandId)
      .neq("status", "archived")
      .order("description")
      .then(({ data }) => {
        if (cancelled) return;
        const list: Sku[] = ((data ?? []) as { id: string | number; retail_upc: string | null; description: string }[])
          .filter((p) => p.retail_upc)
          .map((p) => ({ key: String(p.id), upc: p.retail_upc!, description: p.description }));
        // Copy: tick the copied SKUs; keep any that are no longer in the brand's list.
        const wanted = pendingSkus.current;
        pendingSkus.current = null;
        const ticked = new Set<string>();
        if (wanted) {
          for (const w of wanted) {
            const hit = list.find((s) => s.upc === w.upc && s.description === w.description) ?? list.find((s) => s.upc === w.upc);
            if (hit) ticked.add(hit.key);
            else {
              const extra = { key: `copied:${w.upc}|${w.description}`, upc: w.upc, description: w.description };
              list.push(extra);
              ticked.add(extra.key);
            }
          }
        }
        setSkus(list);
        setSkuKeys(ticked);
        setSkusLoading(false);
      });
    return () => { cancelled = true; };
  }, [open, brandId]);

  const retailerOptions = useMemo<ComboboxOption[]>(
    () => retailers.map((r) => {
      const banner = r.banner?.trim();
      const showBanner = !!banner && banner.toLowerCase() !== r.name.trim().toLowerCase();
      return { value: r.id, label: showBanner ? `${banner} (${r.name})` : r.name };
    }),
    [retailers]
  );
  const skuOptions = useMemo<ComboboxOption[]>(
    () => skus.map((s) => ({ value: s.key, label: `${s.description} · ${s.upc}` })),
    [skus]
  );

  const promoCount = retailerIds.size * skuKeys.size * months.size;

  function setField<K extends keyof Fields>(key: K, value: Fields[K]) {
    setConfirming(false);
    setFields((f) => ({ ...f, [key]: value }));
  }

  const missing = useMemo(() => {
    const m = new Set<string>();
    if (!brandId) m.add("brand");
    if (retailerIds.size === 0) m.add("retailers");
    if (skuKeys.size === 0) m.add("skus");
    if (!fields.promo_type) m.add("type");
    if (!fields.promo_status) m.add("status");
    if (!fields.promo_year) m.add("year");
    if (months.size === 0) m.add("month");
    return m;
  }, [brandId, retailerIds, skuKeys, months, fields]);

  function askToSave() {
    setShowErrors(true);
    let msg = "";
    if (missing.size > 0) msg = "Fill in the fields marked in red.";
    else if (!brandOptions.some((b) => b.value === brandId)) msg = "This brand is archived or missing. Pick a brand.";
    else if (singleMonth && fields.start_date && fields.end_date && fields.end_date < fields.start_date) msg = "End Date is before Start Date.";
    setError(msg);
    if (!msg) setConfirming(true);
  }

  async function save() {
    setSaving(true);
    setError("");
    const brand = brandOptions.find((b) => b.value === brandId);
    const year = parseInt(fields.promo_year, 10);
    const chosenRetailers = retailers.filter((r) => retailerIds.has(r.id));
    const chosenSkus = skus.filter((s) => skuKeys.has(s.key));
    const insertRows: object[] = [];
    for (const monthNum of monthList) {
    const mm = String(monthNum).padStart(2, "0");
    const lastDay = new Date(year, monthNum, 0).getDate();
    const startDate = singleMonth && fields.start_date ? fields.start_date : `${year}-${mm}-01`;
    const endDate = singleMonth && fields.end_date ? fields.end_date : `${year}-${mm}-${String(lastDay).padStart(2, "0")}`;
    for (const retailer of chosenRetailers) {
      for (const sku of chosenSkus) {
        insertRows.push({
          brand_id: brandId,
          brand_name: brand?.label ?? "",
          retailer_name: retailer.name,
          distributor: retailer.distributor,
          cultivate_rep: fields.cultivate_rep || null,
          sku_description: sku.description,
          unit_upc: sku.upc,
          promo_year: year,
          promo_month: monthNum,
          promo_name: fields.promo_name.trim() || null,
          promo_type: fields.promo_type.trim(),
          promo_status: fields.promo_status,
          start_date: startDate,
          end_date: endDate,
          discount_percent: fields.discount_percent ? parseFloat(fields.discount_percent) : null,
          discount_amount: fields.discount_amount ? parseFloat(fields.discount_amount) : null,
          promo_text_raw: fields.promo_text_raw.trim() || null,
          notes: fields.notes.trim() || null,
        });
      }
    }
    }
    const { error: insertError } = await supabase.from("promotions_stage").insert(insertRows);
    if (insertError) {
      setError(insertError.message);
      setSaving(false);
      setConfirming(false);
      return;
    }
    const retailerText = summarize(chosenRetailers.map((r) => r.banner || r.name), "retailers");
    const monthText = monthsText(monthList);
    await onSaved(
      insertRows.length,
      `${brand?.label ?? ""} → ${retailerText} · ${chosenSkus.length} SKU${chosenSkus.length !== 1 ? "s" : ""} · ${monthText} ${year}`
    );
    setSaving(false);
    setConfirming(false);
    onOpenChange(false);
  }

  // ── Summary shown before saving ─────────────────────────────────────────────
  function renderSummary() {
    const empty = <span className="text-muted-foreground italic">(empty)</span>;
    const show = (v: string | null | undefined) => (v && v.trim() ? v : empty);
    const chosenRetailers = retailers.filter((r) => retailerIds.has(r.id));
    const chosenSkus = skus.filter((s) => skuKeys.has(s.key));
    const monthText = monthsText(monthList);
    const rows: [string, React.ReactNode][] = [
      ["Brand", show(brandOptions.find((b) => b.value === brandId)?.label)],
      [chosenRetailers.length > 1 ? `Retailers (${chosenRetailers.length})` : "Retailer", show(chosenRetailers.map((r) => r.banner || r.name).join(", "))],
      ["Promo Type", show(fields.promo_type)],
      ["Promo Name", show(fields.promo_name)],
      ["Status", show(statusOptions.find((o) => o.value === fields.promo_status)?.label ?? fields.promo_status)],
      ["Rep", show(fields.cultivate_rep)],
      ["Promo Year", show(fields.promo_year)],
      [monthList.length > 1 ? `Promo Months (${monthList.length})` : "Promo Month", show(monthText)],
      ["Start Date", singleMonth && fields.start_date ? fields.start_date : <span className="text-muted-foreground">First day of {monthList.length > 1 ? "each" : "the"} month</span>],
      ["End Date", singleMonth && fields.end_date ? fields.end_date : <span className="text-muted-foreground">Last day of {monthList.length > 1 ? "each" : "the"} month</span>],
      ["Discount %", show(fields.discount_percent && `${fields.discount_percent}%`)],
      ["Discount $", show(fields.discount_amount && `$${fields.discount_amount}`)],
      ["Promo Text", show(fields.promo_text_raw)],
      ["Notes", show(fields.notes)],
    ];
    return (
      <>
        <dl className="grid grid-cols-[8rem_1fr] gap-x-4 gap-y-1.5 text-sm">
          {rows.map(([label, value]) => (
            <React.Fragment key={label}>
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="text-foreground break-words whitespace-pre-wrap">{value}</dd>
            </React.Fragment>
          ))}
        </dl>
        <div className="text-sm">
          <div className="text-muted-foreground mb-1">SKUs ({chosenSkus.length})</div>
          <ul className="max-h-40 overflow-y-auto rounded border divide-y" style={{ borderColor: "var(--border)" }}>
            {chosenSkus.map((sku) => (
              <li key={sku.key} className="flex justify-between gap-3 px-2 py-1">
                <span className="text-foreground truncate">{sku.description || "(empty)"}</span>
                <span className="text-muted-foreground font-mono text-xs shrink-0">{sku.upc}</span>
              </li>
            ))}
          </ul>
        </div>
        <p className="text-sm font-medium text-foreground">
          {chosenRetailers.length} retailer{chosenRetailers.length !== 1 ? "s" : ""} × {chosenSkus.length} SKU{chosenSkus.length !== 1 ? "s" : ""} = {promoCount} promotion{promoCount !== 1 ? "s" : ""}
        </p>
      </>
    );
  }

  // ── Cell styling (same as the Bulk Add sheet) ──────────────────────────────
  const grid = "var(--border)";
  const td = "border p-0 h-[30px] align-top focus-within:outline focus-within:outline-2 focus-within:-outline-offset-2 focus-within:outline-[#1a73e8]";
  const input = "w-full h-[29px] px-2 bg-transparent text-foreground outline-none border-0 rounded-none text-[13px]";
  const combo = "h-[29px] px-2 pr-6 rounded-none border-0 shadow-none bg-transparent dark:bg-transparent bg-no-repeat text-[13px] md:text-[13px] focus-visible:ring-0 focus-visible:border-0";
  const arrow: React.CSSProperties = {
    backgroundImage: "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='8' height='5' viewBox='0 0 8 5'%3E%3Cpath d='M0 0l4 5 4-5z' fill='%235f6368'/%3E%3C/svg%3E\")",
    backgroundPosition: "right 8px center",
    backgroundSize: "8px 5px",
  };

  function cell(key: string, children: React.ReactNode) {
    const bad = showErrors && missing.has(key);
    return (
      <td className={`${td}${key in FROZEN_LEFT ? " z-[4]" : ""}`}
        style={{
          borderColor: bad ? "#dc2626" : grid,
          background: bad ? "rgba(220, 38, 38, 0.08)" : undefined,
          ...frozenStyle(key, bad ? `linear-gradient(${"rgba(220, 38, 38, 0.08)"}, ${"rgba(220, 38, 38, 0.08)"}), var(--background)` : "var(--background)"),
        }}>
        {children}
      </td>
    );
  }

  const totalWidth = COLUMNS.reduce((n, c) => n + c.width, 0);

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!saving) onOpenChange(o); }}>
      <DialogContent className="sm:max-w-[min(96vw,1800px)] h-[88vh] max-h-[88vh] flex flex-col gap-3">
        <DialogHeader>
          <DialogTitle>{initial ? "Copy Promotion" : "Add Promotion"}</DialogTitle>
          <DialogDescription>
            Tick as many retailers, SKUs and months as you need (All ticks every month). One promotion is added for every retailer × SKU × month.
            Leave dates blank to use the first to last day of the month; with several months, each runs its whole month.
          </DialogDescription>
        </DialogHeader>

        <div className="overflow-auto border min-h-0 flex-1" style={{ borderColor: grid }}>
          <table className="border-collapse text-[13px] table-fixed" style={{ width: totalWidth }}>
            <thead className="sticky top-0 z-10">
              <tr className="bg-muted">
                {COLUMNS.map((c) => (
                  <th key={c.key} className={`border px-2 h-[30px] text-left font-semibold text-foreground truncate bg-muted${c.key in FROZEN_LEFT ? " z-20" : ""}`}
                    style={{ borderColor: grid, width: c.width, ...frozenStyle(c.key, "var(--muted)") }}>
                    {c.label}{c.required && <span className="text-red-600"> *</span>}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr>
                {cell("brand",
                  <Combobox inline options={brandOptions} value={brandId} placeholder="Brand…" emptyText="No brands match."
                    onSelect={(v) => { setConfirming(false); if (v !== brandId) { pendingSkus.current = null; setSkuKeys(new Set()); } setBrandId(v); }}
                    inputClassName={combo} inputStyle={arrow} />)}
                {cell("retailers",
                  <MultiSelectCell options={retailerOptions} selected={retailerIds} noun="retailers"
                    placeholder={retailers.length ? "Tick retailers…" : "Loading…"}
                    onChange={(v) => { setConfirming(false); setRetailerIds(v); }}
                    inputClassName={combo} inputStyle={arrow} />)}
                {cell("skus",
                  <MultiSelectCell options={skuOptions} selected={skuKeys} noun="SKUs"
                    placeholder={!brandId ? "Pick a brand first" : skusLoading ? "Loading…" : "Tick SKUs…"}
                    emptyText={brandId ? "No SKUs for this brand." : "Pick a brand first."}
                    onChange={(v) => { setConfirming(false); setSkuKeys(v); }}
                    inputClassName={combo} inputStyle={arrow} />)}
                {cell("type",
                  <Combobox inline options={promoTypeOptions} value={fields.promo_type} placeholder="Type…" emptyText="No matches."
                    onSelect={(v) => setField("promo_type", v)} inputClassName={combo} inputStyle={arrow} />)}
                {cell("name",
                  <Combobox inline options={promoNameOptions} value={fields.promo_name} placeholder="—" emptyText="No matches."
                    onSelect={(v) => setField("promo_name", v)} inputClassName={combo} inputStyle={arrow} />)}
                {cell("status",
                  <Combobox inline options={statusOptions} value={fields.promo_status} placeholder="Status…" emptyText="No matches."
                    onSelect={(v) => setField("promo_status", v)} inputClassName={combo} inputStyle={arrow} />)}
                {cell("rep",
                  <Combobox inline options={repOptions} value={fields.cultivate_rep} placeholder="Rep…" emptyText="No matches."
                    onSelect={(v) => setField("cultivate_rep", v)} inputClassName={combo} inputStyle={arrow} />)}
                {cell("year",
                  <Combobox inline options={yearOptions} value={fields.promo_year} placeholder="Year" emptyText="No matches."
                    onSelect={(v) => setField("promo_year", v)} inputClassName={combo} inputStyle={arrow} />)}
                {cell("month",
                  <MultiSelectCell options={MONTHS} selected={months} noun="months" searchable={false}
                    placeholder="Months…"
                    onChange={(v) => { setConfirming(false); setMonths(v); }}
                    inputClassName={combo} inputStyle={arrow} />)}
                {cell("start",
                  <input type="date" className={input} value={singleMonth || months.size === 0 ? fields.start_date : ""}
                    disabled={months.size > 1} title={months.size > 1 ? "Several months: each one runs the whole month" : undefined}
                    onChange={(e) => {
                      // A start date picks that month and year.
                      const v = e.target.value;
                      const [y, m] = v.split("-");
                      setField("start_date", v);
                      if (y && m) {
                        setFields((f) => ({ ...f, promo_year: y }));
                        setMonths(new Set([String(parseInt(m, 10))]));
                      }
                    }} />)}
                {cell("end",
                  <input type="date" className={input} value={singleMonth || months.size === 0 ? fields.end_date : ""}
                    disabled={months.size > 1} title={months.size > 1 ? "Several months: each one runs the whole month" : undefined}
                    onChange={(e) => setField("end_date", e.target.value)} />)}
                {cell("pct",
                  <input type="number" step="0.1" className={input} placeholder="15" value={fields.discount_percent}
                    onChange={(e) => setField("discount_percent", e.target.value)} />)}
                {cell("amt",
                  <input type="number" step="0.01" className={input} placeholder="1.50" value={fields.discount_amount}
                    onChange={(e) => setField("discount_amount", e.target.value)} />)}
                {cell("text",
                  <input className={input} value={fields.promo_text_raw} onChange={(e) => setField("promo_text_raw", e.target.value)} />)}
                {cell("notes",
                  <input className={input} value={fields.notes} onChange={(e) => setField("notes", e.target.value)} />)}
              </tr>
            </tbody>
          </table>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <span className="text-xs text-muted-foreground">
            {retailerIds.size} retailer{retailerIds.size !== 1 ? "s" : ""} × {skuKeys.size} SKU{skuKeys.size !== 1 ? "s" : ""} × {months.size} month{months.size !== 1 ? "s" : ""} = {promoCount} promotion{promoCount !== 1 ? "s" : ""}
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
        <DialogContent className="sm:max-w-xl max-h-[85vh] overflow-y-auto" showCloseButton={!saving}>
          <DialogHeader>
            <DialogTitle>Are you sure you want to save this promo?</DialogTitle>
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
