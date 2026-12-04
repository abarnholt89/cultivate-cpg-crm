// "New Style" Promo Matrix export (Excel): a title row, a Distributor section and
// a Retailer section, one row per SKU, and month cells written as
// "{discount} {type}_{name} ({promo text})".

export type MatrixExportRow = {
  brand_name: string;
  retailer_name: string;
  retailer_banner: string | null;
  distributor: string | null;
  sku_description: string;
  unit_upc: string | null;
  promo_month: number;
  promo_type: string;
  promo_name: string | null;
  promo_text_raw: string | null;
  discount_percent: number | null;
  discount_amount: number | null;
};

export const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const COLS = 4 + MONTHS.length;

function trimNumber(n: number): string {
  return Number.isInteger(n) ? String(n) : String(Number(n.toFixed(2)));
}

function money(n: number): string {
  return Number.isInteger(n) ? `$${n}` : `$${n.toFixed(2)}`;
}

/** "20% - $2 TPR_Scan (5/12-5/16)", leaving out any empty part and its separator. */
export function promoCellText(r: MatrixExportRow): string {
  const discount = [
    r.discount_percent != null ? `${trimNumber(r.discount_percent)}%` : "",
    r.discount_amount != null ? money(r.discount_amount) : "",
  ].filter(Boolean).join(" - ");
  const typeName = [r.promo_type?.trim(), r.promo_name?.trim()].filter(Boolean).join("_");
  const text = r.promo_text_raw?.trim();
  return [[discount, typeName].filter(Boolean).join(" "), text ? `(${text})` : ""].filter(Boolean).join(" ");
}

export type SkuLine = { brand: string; sku: string; upc: string; months: string[][] };
export type Group = { name: string; skus: SkuLine[] };

export const distributorName = (r: MatrixExportRow) => (r.distributor || "Unknown Distributor").trim();
export const retailerName = (r: MatrixExportRow) => r.retailer_banner?.trim() || r.retailer_name || "Unknown";

export function buildGroups(rows: MatrixExportRow[], groupName: (r: MatrixExportRow) => string): Group[] {
  const groups = new Map<string, Map<string, SkuLine>>();
  for (const r of rows) {
    const g = groupName(r);
    if (!groups.has(g)) groups.set(g, new Map());
    const skus = groups.get(g)!;
    const brand = r.brand_name || "";
    const sku = r.sku_description || "";
    const key = `${brand}|${sku}`;
    if (!skus.has(key)) skus.set(key, { brand, sku, upc: r.unit_upc ?? "", months: MONTHS.map(() => []) });
    const line = skus.get(key)!;
    if (!line.upc && r.unit_upc) line.upc = r.unit_upc;
    if (r.promo_month >= 1 && r.promo_month <= 12) {
      const text = promoCellText(r);
      const cell = line.months[r.promo_month - 1];
      if (text && !cell.includes(text)) cell.push(text);
    }
  }
  const az = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: "base" });
  return Array.from(groups.entries())
    .sort(([a], [b]) => az(a, b))
    .map(([name, skus]) => ({
      name,
      skus: Array.from(skus.values()).sort((a, b) => az(a.sku, b.sku) || az(a.brand, b.brand)),
    }));
}

function download(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const DARK_TEAL = "FF123B52"; // the app's top menu bar
const LIGHT_TEAL = "FFD6F9EE";
const WHITE = "FFFFFFFF";

export async function exportPromoMatrixExcel(opts: {
  brandLabel: string;
  year: number;
  distributorRows: MatrixExportRow[];
  retailerRows: MatrixExportRow[];
  fileName: string;
}) {
  // Loaded only when someone exports, so it doesn't weigh down the page.
  const ExcelJS = (await import("exceljs")).default;
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(`Promo Matrix ${opts.year}`, {
    views: [{ state: "frozen", xSplit: 4, ySplit: 2 }],
  });
  ws.columns = [
    { width: 16 }, { width: 28 }, { width: 40 }, { width: 16 },
    ...MONTHS.map(() => ({ width: 24 })),
  ];

  const thin = { style: "thin" as const, color: { argb: "FFBFC9CE" } };
  const border = { top: thin, left: thin, bottom: thin, right: thin };

  // Row 1: title across every column.
  const title = ws.addRow([`Promo Matrix for ${opts.brandLabel} - ${opts.year}`]);
  ws.mergeCells(title.number, 1, title.number, COLS);
  title.height = 26;
  const t = title.getCell(1);
  t.font = { bold: true, size: 14, color: { argb: WHITE } };
  t.fill = { type: "pattern", pattern: "solid", fgColor: { argb: DARK_TEAL } };
  t.alignment = { vertical: "middle", horizontal: "center" };

  function section(label: "Distributor" | "Retailer", groups: Group[]) {
    const header = ws.addRow(["Brand", label, "SKU", "Unit UPC", ...MONTHS]);
    header.height = 22;
    for (let c = 1; c <= COLS; c++) {
      const cell = header.getCell(c);
      cell.font = { bold: true, size: 12, color: { argb: DARK_TEAL } };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: LIGHT_TEAL } };
      cell.alignment = { vertical: "middle", horizontal: "center", wrapText: true };
      cell.border = border;
    }
    for (const g of groups) {
      const first = ws.rowCount + 1;
      for (const sku of g.skus) {
        const row = ws.addRow([sku.brand, g.name, sku.sku, sku.upc, ...sku.months.map((m) => m.join("\n"))]);
        // UPC as text so Excel doesn't show it as 7.53E+11.
        const upc = row.getCell(4);
        upc.numFmt = "@";
        upc.value = sku.upc;
        for (let c = 1; c <= COLS; c++) {
          const cell = row.getCell(c);
          cell.border = border;
          cell.alignment = { vertical: "middle", wrapText: c === 2 || c === 3 || c > 4 };
        }
      }
      const last = ws.rowCount;
      // Show the distributor / retailer name once per group.
      if (last > first) ws.mergeCells(first, 2, last, 2);
      // Distributor names bold and larger; retailer names bold.
      ws.getCell(first, 2).font = label === "Distributor" ? { bold: true, size: 13 } : { bold: true };
    }
  }

  section("Distributor", buildGroups(opts.distributorRows, distributorName));
  section("Retailer", buildGroups(opts.retailerRows, retailerName));

  const buffer = await wb.xlsx.writeBuffer();
  download(new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), opts.fileName);
}
