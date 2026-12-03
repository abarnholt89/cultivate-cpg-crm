"use client";

import { useRef, useState, type ClipboardEvent, type KeyboardEvent } from "react";
import { supabase } from "@/lib/supabaseClient";

// Spreadsheet-style "Add Product" grid: same columns as the products table,
// several rows at once, Enter moves down, and multi-cell paste from Excel /
// Google Sheets fills the grid (adding rows as needed).

type Kind = "text" | "money" | "number" | "bool";
type Col = { key: string; label: string; kind: Kind; width: number; required?: boolean };

const COLS: Col[] = [
  { key: "description", label: "Description", kind: "text", width: 240, required: true },
  { key: "retail_upc", label: "UPC", kind: "text", width: 140 },
  { key: "size", label: "Size", kind: "text", width: 80 },
  { key: "uom", label: "UOM", kind: "text", width: 70 },
  { key: "kehe_item", label: "KeHE", kind: "text", width: 100 },
  { key: "unfi_east_item", label: "UNFI East", kind: "text", width: 100 },
  { key: "unfi_west_item", label: "UNFI West", kind: "text", width: 100 },
  { key: "cost", label: "Unit Cost", kind: "money", width: 85 },
  { key: "kehe_cost", label: "KeHE Cost", kind: "money", width: 85 },
  { key: "unfi_cost", label: "UNFI Cost", kind: "money", width: 85 },
  { key: "case_cost", label: "Case Cost", kind: "money", width: 85 },
  { key: "srp", label: "SRP", kind: "money", width: 75 },
  { key: "unit_pack", label: "Unit Pack", kind: "text", width: 80 },
  { key: "inner_pack", label: "Inner Pack", kind: "text", width: 80 },
  { key: "master_case_pack", label: "Master Case", kind: "text", width: 90 },
  { key: "ti", label: "TI", kind: "number", width: 60 },
  { key: "hi", label: "HI", kind: "number", width: 60 },
  { key: "cert_non_gmo", label: "Non-GMO", kind: "bool", width: 70 },
  { key: "cert_organic", label: "Organic", kind: "bool", width: 70 },
  { key: "cert_gluten_free", label: "GF", kind: "bool", width: 50 },
  { key: "cert_kosher", label: "Kosher", kind: "bool", width: 60 },
  { key: "cert_vegan", label: "Vegan", kind: "bool", width: 60 },
];

type Row = Record<string, string | boolean>;
const emptyRow = (): Row => Object.fromEntries(COLS.map((c) => [c.key, c.kind === "bool" ? false : ""]));
const isBlank = (r: Row) => COLS.every((c) => (c.kind === "bool" ? !r[c.key] : !String(r[c.key]).trim()));
const truthy = (v: string) => /^(y|yes|true|x|1|✓)$/i.test(v.trim());

// Same parsing rules as the product Edit form.
function toRecord(r: Row): { rec: Record<string, unknown> } | { error: string } {
  const rec: Record<string, unknown> = {};
  for (const c of COLS) {
    const raw = r[c.key];
    if (c.kind === "bool") { rec[c.key] = raw ? true : null; continue; }
    const t = String(raw).trim();
    if (c.kind === "text") { rec[c.key] = t || null; continue; }
    const n = t === "" ? null : parseFloat(t.replace(/^\$/, ""));
    if (n !== null && isNaN(n)) return { error: `${c.label}: "${t}" is not a number` };
    rec[c.key] = n;
  }
  if (!rec.description) return { error: "Description is required" };
  return { rec };
}

const FIRST_W = COLS[0].width;

export default function AddProductsSheet({
  brandId, productSelect, onSaved, onCancel,
}: {
  brandId: string;
  productSelect: string;
  onSaved: (rows: unknown[]) => void;
  onCancel: () => void;
}) {
  const [rows, setRows] = useState<Row[]>([emptyRow(), emptyRow(), emptyRow()]);
  const [rowErrors, setRowErrors] = useState<Record<number, string>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const gridRef = useRef<HTMLTableElement>(null);

  const filled = rows.filter((r) => !isBlank(r)).length;

  function setCell(ri: number, key: string, v: string | boolean) {
    setRows((prev) => prev.map((r, i) => (i === ri ? { ...r, [key]: v } : r)));
    setRowErrors((e) => { if (!(ri in e)) return e; const n = { ...e }; delete n[ri]; return n; });
  }

  function focusCell(ri: number, ci: number) {
    requestAnimationFrame(() => {
      gridRef.current?.querySelector<HTMLInputElement>(`[data-cell="${ri}-${ci}"]`)?.focus();
    });
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>, ri: number, ci: number) {
    if (e.key === "Enter" || (e.key === "ArrowDown" && COLS[ci].kind !== "bool")) {
      e.preventDefault();
      if (ri === rows.length - 1) setRows((prev) => [...prev, emptyRow()]);
      focusCell(ri + 1, ci);
    } else if (e.key === "ArrowUp" && ri > 0) {
      e.preventDefault();
      focusCell(ri - 1, ci);
    }
  }

  // Paste a block copied from a spreadsheet: tab-separated columns, one line per row.
  function onPaste(e: ClipboardEvent<HTMLInputElement>, ri: number, ci: number) {
    const text = e.clipboardData.getData("text/plain");
    if (!text.includes("\t") && !text.includes("\n")) return; // single value: normal paste
    e.preventDefault();
    const lines = text.replace(/\r/g, "").replace(/\n$/, "").split("\n").map((l) => l.split("\t"));
    setRows((prev) => {
      const next = prev.map((r) => ({ ...r }));
      lines.forEach((cells, dr) => {
        const target = ri + dr;
        while (next.length <= target) next.push(emptyRow());
        cells.forEach((val, dc) => {
          const col = COLS[ci + dc];
          if (!col) return;
          next[target][col.key] = col.kind === "bool" ? truthy(val) : val.trim();
        });
      });
      return next;
    });
    setRowErrors({});
  }

  async function save() {
    setError("");
    const errs: Record<number, string> = {};
    const records: Record<string, unknown>[] = [];
    rows.forEach((r, i) => {
      if (isBlank(r)) return;
      const res = toRecord(r);
      if ("error" in res) errs[i] = res.error;
      else records.push({ ...res.rec, brand_id: brandId, status: "active" });
    });
    setRowErrors(errs);
    if (Object.keys(errs).length) { setError("Fix the highlighted rows, then save again."); return; }
    if (!records.length) { setError("Enter at least one product."); return; }

    setSaving(true);
    // One insert for all rows: if any row fails (e.g. duplicate UPC), none are saved.
    const { data, error: err } = await supabase.from("brand_products").insert(records).select(productSelect);
    setSaving(false);
    if (err) {
      setError(err.message.includes("brand_products_brand_id_retail_upc_key")
        ? "One of these UPCs already exists for this brand (or is repeated in the sheet). Nothing was saved."
        : `${err.message} — nothing was saved.`);
      return;
    }
    onSaved(data ?? []);
  }

  const cellInput = "w-full h-8 px-2 text-xs bg-transparent outline-none focus:bg-[var(--accent)] focus:ring-2 focus:ring-inset focus:ring-teal-500";
  const grid = "1px solid var(--border)";

  return (
    <div className="rounded-xl border border-border bg-card p-4 space-y-3">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <div className="text-sm font-semibold text-foreground">New Products</div>
        <div className="text-xs text-muted-foreground">
          Type like a spreadsheet: Tab moves right, Enter moves down. You can paste rows copied from Excel or Google Sheets
          (columns in this order). Empty rows are ignored. <span className="text-red-600">*</span> required.
        </div>
      </div>

      <div className="overflow-x-auto rounded-lg" style={{ border: grid }}>
        <table ref={gridRef} className="text-xs" style={{ borderCollapse: "collapse", minWidth: "max-content" }}>
          <thead>
            <tr className="bg-secondary">
              <th className="w-8 text-muted-foreground font-normal" style={{ border: grid }} />
              {COLS.map((c, ci) => (
                <th key={c.key} className="px-2 h-8 text-left font-medium text-muted-foreground whitespace-nowrap"
                  style={{
                    border: grid, minWidth: c.width, width: c.width,
                    ...(ci === 0 ? { position: "sticky", left: 0, zIndex: 2, background: "var(--secondary)" } : {}),
                  }}>
                  {c.label}{c.required && <span className="text-red-600"> *</span>}
                </th>
              ))}
              <th className="w-8" style={{ border: grid }} />
            </tr>
          </thead>
          <tbody>
            {rows.map((r, ri) => {
              const err = rowErrors[ri];
              const bg = err ? "#fef2f2" : "var(--card)";
              return (
                <tr key={ri} title={err}>
                  <td className="text-center text-muted-foreground bg-secondary" style={{ border: grid }}>{ri + 1}</td>
                  {COLS.map((c, ci) => (
                    <td key={c.key} className="p-0"
                      style={{
                        border: grid, background: bg,
                        ...(ci === 0 ? { position: "sticky", left: 0, zIndex: 1, minWidth: FIRST_W } : {}),
                      }}>
                      {c.kind === "bool" ? (
                        <div className="flex h-8 items-center justify-center">
                          <input type="checkbox" data-cell={`${ri}-${ci}`} checked={!!r[c.key]}
                            onChange={(e) => setCell(ri, c.key, e.target.checked)}
                            onKeyDown={(e) => onKeyDown(e, ri, ci)} />
                        </div>
                      ) : (
                        <input type="text" data-cell={`${ri}-${ci}`} value={String(r[c.key])}
                          inputMode={c.kind === "text" ? undefined : "decimal"}
                          onChange={(e) => setCell(ri, c.key, e.target.value)}
                          onKeyDown={(e) => onKeyDown(e, ri, ci)}
                          onPaste={(e) => onPaste(e, ri, ci)}
                          className={`${cellInput} ${c.key === "retail_upc" ? "font-mono" : ""}`}
                          style={{ color: "var(--foreground)" }} />
                      )}
                    </td>
                  ))}
                  <td className="text-center" style={{ border: grid }}>
                    {rows.length > 1 && (
                      <button type="button" title="Remove row" className="text-muted-foreground hover:text-red-600"
                        onClick={() => { setRows((prev) => prev.filter((_, i) => i !== ri)); setRowErrors({}); }}>
                        ×
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {Object.keys(rowErrors).length > 0 && (
        <ul className="text-xs text-red-600 space-y-0.5">
          {Object.entries(rowErrors).map(([i, msg]) => <li key={i}>Row {Number(i) + 1}: {msg}</li>)}
        </ul>
      )}
      {error && <p className="text-sm text-red-600">{error}</p>}

      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => setRows((prev) => [...prev, emptyRow()])}
          className="px-3 py-2 rounded-lg text-sm border border-border text-muted-foreground hover:text-foreground">
          + Add row
        </button>
        <div className="flex-1" />
        <button type="button" onClick={onCancel} disabled={saving}
          className="px-4 py-2 rounded-lg text-sm text-muted-foreground hover:text-foreground disabled:opacity-50">
          Cancel
        </button>
        <button type="button" onClick={save} disabled={saving || filled === 0}
          className="px-4 py-2 rounded-lg text-sm font-medium disabled:opacity-50"
          style={{ background: "var(--sidebar)", color: "var(--sidebar-foreground)" }}>
          {saving ? "Saving…" : `Save ${filled || ""} Product${filled === 1 ? "" : "s"}`.replace("  ", " ")}
        </button>
      </div>
    </div>
  );
}
