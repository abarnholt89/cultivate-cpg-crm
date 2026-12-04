"use client";

import { useEffect, useRef, useState } from "react";
import * as XLSX from "xlsx";

// DC Assortment → Excel. "Both" makes one file with a KeHE sheet and a UNFI sheet;
// "KeHE" / "UNFI" make a file with just that sheet. Each sheet matches the on-screen
// table: SKU info, that distributor's item # columns, then one ✓ column per DC (A–Z).

export type DcExportChoice = "both" | "KeHE" | "UNFI";

// The DC's name only; falls back to its code when no name is saved (so the column isn't blank).
export function dcLabel(dc: { code: string; name: string | null | undefined }): string {
  const name = (dc.name ?? "").trim();
  return name || dc.code;
}

// Default export file name: "{What}_{Brand-Brand}_{YYYY-MM-DD}.xlsx", or
// "{What}_All Brands_{date}.xlsx" when no brands are given. Characters that aren't
// allowed in file names are removed; a very long brand list becomes "N Brands".
export function exportFileName(what: string, brandNames: string[]): string {
  const clean = (t: string) => t.replace(/[\\/:*?"<>|_]+/g, " ").replace(/\s+/g, " ").trim();
  let brands = brandNames.length === 0 ? "All Brands" : brandNames.map(clean).join("-");
  if (brands.length > 120) brands = `${brandNames.length} Brands`;
  const d = new Date();
  const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  return `${clean(what)}_${brands}_${date}.xlsx`;
}
type DcCode = { code: string; name: string };
export type DcExportProduct = {
  id: string;
  brand?: string; // shown as the first column when given (Products Library)
  description: string;
  upc: string | null;
  kehe_item: string | null;
  unfi_east_item: string | null;
  unfi_west_item: string | null;
};

export function dcSheet(
  dist: "KeHE" | "UNFI",
  products: DcExportProduct[],
  codes: DcCode[],
  isListed: (productId: string, dist: string, code: string) => boolean,
) {
  const withBrand = products.some((p) => p.brand !== undefined);
  const sorted = [...codes].sort((a, b) =>
    dcLabel(a).localeCompare(dcLabel(b), undefined, { sensitivity: "base" }));
  const itemHeads = dist === "KeHE" ? ["KeHE Item #"] : ["UNFI East #", "UNFI West #"];
  const head = [...(withBrand ? ["Brand"] : []), "Description", "UPC", ...itemHeads, ...sorted.map((c) => dcLabel(c))];
  const rows = products.map((p) => [
    ...(withBrand ? [p.brand ?? ""] : []),
    p.description ?? "",
    p.upc ?? "",
    ...(dist === "KeHE" ? [p.kehe_item ?? ""] : [p.unfi_east_item ?? "", p.unfi_west_item ?? ""]),
    ...sorted.map((c) => (isListed(p.id, dist.toUpperCase(), c.code) ? "✓" : "")),
  ]);
  const ws = XLSX.utils.aoa_to_sheet([head, ...rows]);
  const upcCol = withBrand ? 2 : 1;
  for (let r = 1; r <= rows.length; r++) {
    const cell = ws[XLSX.utils.encode_cell({ r, c: upcCol })];
    if (cell) { cell.t = "s"; cell.v = String(cell.v); cell.z = "@"; } // keep full UPCs
  }
  ws["!cols"] = [...(withBrand ? [{ wch: 26 }] : []), { wch: 40 }, { wch: 15 }, ...itemHeads.map(() => ({ wch: 12 })), ...sorted.map(() => ({ wch: 14 }))];
  return ws;
}

export function exportDcAssortment(opts: {
  choice: DcExportChoice;
  brandNames: string[]; // brands in the export; empty = all brands
  products: DcExportProduct[];
  keheCodes: DcCode[];
  unfiCodes: DcCode[];
  isListed: (productId: string, dist: string, code: string) => boolean;
}) {
  const wb = XLSX.utils.book_new();
  if (opts.choice !== "UNFI") XLSX.utils.book_append_sheet(wb, dcSheet("KeHE", opts.products, opts.keheCodes, opts.isListed), "KeHE DCs");
  if (opts.choice !== "KeHE") XLSX.utils.book_append_sheet(wb, dcSheet("UNFI", opts.products, opts.unfiCodes, opts.isListed), "UNFI DCs");
  XLSX.writeFile(wb, exportFileName(opts.choice === "both" ? "DC" : `DC ${opts.choice}`, opts.brandNames));
}

// Export button with a small menu: Both / KeHE only / UNFI only.
export function DcExportButton({ onExport }: { onExport: (choice: DcExportChoice) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDown); window.removeEventListener("keydown", onKey); };
  }, [open]);

  const choices: { value: DcExportChoice; label: string }[] = [
    { value: "both", label: "Both (KeHE + UNFI)" },
    { value: "KeHE", label: "KeHE only" },
    { value: "UNFI", label: "UNFI only" },
  ];

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        className="flex items-center gap-1.5 rounded-lg px-4 py-1.5 text-sm font-medium transition hover:opacity-90"
        style={{ background: "#123b52", color: "#fff" }}
      >
        Export
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"
          className={`transition-transform ${open ? "rotate-180" : ""}`}>
          <path d="M6 9l6 6 6-6" />
        </svg>
      </button>
      {open && (
        <div role="menu" className="absolute left-0 top-full z-30 mt-1 w-48 overflow-hidden rounded-lg border border-border bg-card py-1 shadow-lg">
          {choices.map((c) => (
            <button
              key={c.value}
              type="button"
              role="menuitem"
              onClick={() => { setOpen(false); onExport(c.value); }}
              className="block w-full px-4 py-2 text-left text-sm text-foreground transition hover:bg-secondary"
            >
              {c.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
