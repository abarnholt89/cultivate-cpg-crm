// Reads a promotions CSV / Excel file for Bulk Add: one row per promotion line.
// Column names are matched loosely ("Promo Type", "promo_type", "Type" all work).

export const TEMPLATE_HEADERS = [
  "Brand", "Retailer", "SKU", "UPC", "Promo Type", "Promo Name", "Status", "Rep",
  "Year", "Month", "Start Date", "End Date", "Discount %", "Discount $", "Promo Text", "Notes",
];

export type CsvPromoRow = {
  brand: string;
  retailer: string;
  sku: string;
  upc: string;
  type: string;
  name: string;
  status: string;
  rep: string;
  year: string;
  month: string;
  start: string; // YYYY-MM-DD or ""
  end: string;
  pct: string;
  amt: string;
  text: string;
  notes: string;
};

const norm = (h: string) => h.toLowerCase().replace(/[^a-z0-9%$]/g, "");

// Accepted column names for each field (after norm()).
const ALIASES: Record<keyof CsvPromoRow, string[]> = {
  brand: ["brand", "brandname"],
  retailer: ["retailer", "retailername", "banner", "retailerbanner", "account"],
  sku: ["sku", "skudescription", "description", "product", "item", "itemdescription"],
  upc: ["upc", "unitupc", "retailupc", "unitupc12"],
  type: ["promotype", "type"],
  name: ["promoname", "name"],
  status: ["status", "promostatus"],
  rep: ["rep", "cultivaterep", "salesrep"],
  year: ["year", "promoyear"],
  month: ["month", "promomonth"],
  start: ["startdate", "start", "promostart"],
  end: ["enddate", "end", "promoend"],
  pct: ["discount%", "disc%", "discountpercent", "discountpct", "percentoff", "%off", "pct"],
  amt: ["discount$", "disc$", "discountamount", "amountoff", "$off", "amount"],
  text: ["promotext", "promotextraw", "text", "description2", "details"],
  notes: ["notes", "note", "comments"],
};

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const pad = (n: number) => String(n).padStart(2, "0");

/** "6", "06", "Jun", "June" -> "6"; anything else -> "". */
export function toMonth(v: string): string {
  const s = v.trim().toLowerCase();
  if (!s) return "";
  const n = parseInt(s, 10);
  if (String(n) === s.replace(/^0+/, "") && n >= 1 && n <= 12) return String(n);
  const i = MONTHS.indexOf(s.slice(0, 3));
  return i >= 0 ? String(i + 1) : "";
}

/** "2026-06-01", "6/1/2026", "6/1/26", Excel serial, or a Date -> "2026-06-01"; else "". */
export function toDate(v: unknown): string {
  if (v instanceof Date && !isNaN(v.getTime())) return `${v.getFullYear()}-${pad(v.getMonth() + 1)}-${pad(v.getDate())}`;
  const s = String(v ?? "").trim();
  if (!s) return "";
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${pad(+m[2])}-${pad(+m[3])}`;
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/);
  if (m) {
    const y = m[3].length === 2 ? 2000 + +m[3] : +m[3];
    return `${y}-${pad(+m[1])}-${pad(+m[2])}`;
  }
  if (/^\d{5}$/.test(s)) {
    // Excel day number (days since 1899-12-30)
    const d = new Date(Date.UTC(1899, 11, 30) + +s * 86400000);
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  }
  return "";
}

/** Numbers only: "15%", "$1.50" -> "15", "1.50". */
const num = (v: string) => {
  const s = v.replace(/[^0-9.\-]/g, "");
  return s && !isNaN(parseFloat(s)) ? s : "";
};

/** Reads the first sheet of a .csv / .xlsx file into promo rows (blank lines skipped). */
export async function readPromoFile(file: File): Promise<{ rows: CsvPromoRow[]; unknownColumns: string[] }> {
  const XLSX = await import("xlsx");
  // CSV: keep every value exactly as typed ("15%", "6/1/2026", UPC leading zeros).
  // Excel: real dates come through as dates.
  const isCsv = /\.csv$/i.test(file.name) || file.type === "text/csv";
  const wb = XLSX.read(await file.arrayBuffer(), { type: "array", cellDates: true, raw: isCsv });
  const ws = wb.Sheets[wb.SheetNames[0]];
  if (!ws) return { rows: [], unknownColumns: [] };
  const raw = XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, { defval: "", raw: true });
  if (raw.length === 0) return { rows: [], unknownColumns: [] };

  // Which file column feeds each field.
  const headers = Object.keys(raw[0]);
  const colFor: Partial<Record<keyof CsvPromoRow, string>> = {};
  const used = new Set<string>();
  for (const field of Object.keys(ALIASES) as (keyof CsvPromoRow)[]) {
    const h = headers.find((x) => !used.has(x) && ALIASES[field].includes(norm(x)));
    if (h) { colFor[field] = h; used.add(h); }
  }
  // "Reason" comes from a "rows not saved" download: ignored quietly on re-import.
  const unknownColumns = headers.filter((h) => !used.has(h) && !/^__EMPTY/.test(h) && norm(h) !== "reason");

  const get = (r: Record<string, unknown>, f: keyof CsvPromoRow) => {
    const h = colFor[f];
    const v = h ? r[h] : "";
    // Excel percent cells hold 0.15 for 15%.
    if (f === "pct" && typeof v === "number" && v > 0 && v < 1) return String(Math.round(v * 10000) / 100);
    return v instanceof Date ? v : String(v ?? "").trim();
  };
  const str = (v: unknown) => (v instanceof Date ? toDate(v) : String(v ?? ""));

  const rows: CsvPromoRow[] = [];
  for (const r of raw) {
    const row: CsvPromoRow = {
      brand: str(get(r, "brand")),
      retailer: str(get(r, "retailer")),
      sku: str(get(r, "sku")),
      upc: str(get(r, "upc")).replace(/\.0+$/, ""),
      type: str(get(r, "type")),
      name: str(get(r, "name")),
      status: str(get(r, "status")),
      rep: str(get(r, "rep")),
      year: str(get(r, "year")).replace(/\.0+$/, ""),
      month: toMonth(str(get(r, "month"))),
      start: toDate(get(r, "start")),
      end: toDate(get(r, "end")),
      pct: num(str(get(r, "pct"))),
      amt: num(str(get(r, "amt"))),
      text: str(get(r, "text")),
      notes: str(get(r, "notes")),
    };
    if (Object.values(row).every((v) => !v)) continue; // blank line
    rows.push(row);
  }
  return { rows, unknownColumns };
}

/** UPC digits without leading zeros, for matching "0 12345 67890 5" to "012345678905". */
export const upcKey = (v: string) => v.replace(/\D/g, "").replace(/^0+/, "");

/** A file row back in template column order (for re-downloading rows). */
export function promoRowToTemplate(r: CsvPromoRow): string[] {
  return [r.brand, r.retailer, r.sku, r.upc, r.type, r.name, r.status, r.rep,
    r.year, r.month, r.start, r.end, r.pct, r.amt, r.text, r.notes];
}

/** Downloads rows as a CSV file (first row = headers). */
export function downloadCsv(rows: string[][], fileName: string) {
  const esc = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  const csv = rows.map((r) => r.map(esc).join(",")).join("\n");
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Downloads an empty template with the column headers and one example row. */
export function downloadPromoTemplate() {
  const example = ["Acme Snacks", "Whole Foods", "All SKUs", "", "TPR", "", "Planned", "", "2026", "6", "", "", "15", "", "Summer sale", ""];
  downloadCsv([TEMPLATE_HEADERS, example], "promotions-template.csv");
}
