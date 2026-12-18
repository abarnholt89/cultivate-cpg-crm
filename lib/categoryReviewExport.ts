// Category Review export (brand page + Reviews Universe): a styled .xlsx that looks like the on-screen
// table (dark-teal header, bold teal retailer, light grid) with the Cultivate logo.

export type CategoryReviewExportRow = {
  retailer: string;
  reviewName: string;
  department: string;
  category: string;
  reviewDate: string | null; // YYYY-MM-DD
  resetDate: string | null;
};

const DARK_TEAL = "FF123B52"; // table heads / top menu bar
const MINT = "FF78F5CD";
const WHITE = "FFFFFFFF";
const GRID = "FFE2E8F0";
const MUTED = "FF64748B";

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

function toDate(iso: string | null): Date | null {
  if (!iso) return null;
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  if (!y || !m || !d) return null;
  return new Date(Date.UTC(y, m - 1, d));
}

export async function exportCategoryReviewExcel(opts: {
  title: string; // e.g. "Acme Foods · Category Reviews"

  filterLabel: string;
  rows: CategoryReviewExportRow[];
  fileName: string;
}) {
  // Loaded only when someone exports, so it doesn't weigh down the page.
  const ExcelJS = (await import("exceljs")).default;
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Category Reviews", {
    views: [{ state: "frozen", ySplit: 5, showGridLines: false }],
    pageSetup: { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
  });
  ws.columns = [
    { width: 22 }, { width: 34 }, { width: 18 }, { width: 34 }, { width: 14 }, { width: 14 },
  ];

  // Logo (rows 1–3), title on the right.
  ws.getRow(1).height = 22;
  ws.getRow(2).height = 22;
  ws.getRow(3).height = 14;
  try {
    const res = await fetch("/cultivate-logo.png");
    if (res.ok) {
      const logoId = wb.addImage({ buffer: await res.arrayBuffer(), extension: "png" });
      // 1500×316 source → keep the ratio.
      ws.addImage(logoId, { tl: { col: 0.15, row: 0.3 }, ext: { width: 220, height: 46 } });
    }
  } catch {
    // No logo is better than no export.
  }
  ws.mergeCells("C1:F1");
  ws.mergeCells("C2:F2");
  const title = ws.getCell("C1");
  title.value = opts.title;
  title.font = { bold: true, size: 15, color: { argb: DARK_TEAL } };
  title.alignment = { horizontal: "right", vertical: "middle" };
  const sub = ws.getCell("C2");
  sub.value = `${opts.filterLabel} · ${opts.rows.length} review${opts.rows.length !== 1 ? "s" : ""} · Exported ${new Date().toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}`;
  sub.font = { size: 10, color: { argb: MUTED } };
  sub.alignment = { horizontal: "right", vertical: "middle" };

  // Mint accent line under the logo, like the app's tab underline.
  for (let c = 1; c <= 6; c++) {
    ws.getCell(4, c).border = { bottom: { style: "medium", color: { argb: MINT } } };
  }
  ws.getRow(4).height = 6;

  // Header row.
  const HEAD = 5;
  const headers = ["Retailer", "Retailer Review Name", "Department", "Universal Category", "Review Date", "Reset Date"];
  const outer = { style: "medium" as const, color: { argb: DARK_TEAL } };
  const grid = { style: "thin" as const, color: { argb: GRID } };
  const headRow = ws.getRow(HEAD);
  headRow.height = 24;
  headers.forEach((h, i) => {
    const cell = headRow.getCell(i + 1);
    cell.value = h.toUpperCase();
    cell.font = { bold: true, size: 10, color: { argb: WHITE } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: DARK_TEAL } };
    cell.alignment = { vertical: "middle", horizontal: "left", wrapText: true, indent: 1 };
    cell.border = {
      top: outer, bottom: outer,
      left: i === 0 ? outer : { style: "thin", color: { argb: "FF2F5F78" } },
      right: i === headers.length - 1 ? outer : { style: "thin", color: { argb: "FF2F5F78" } },
    };
  });

  // Body rows.
  opts.rows.forEach((r, idx) => {
    const row = ws.getRow(HEAD + 1 + idx);
    const last = idx === opts.rows.length - 1;
    const values = [r.retailer, r.reviewName || "—", r.department || "—", r.category, toDate(r.reviewDate), toDate(r.resetDate)];
    row.height = 20;
    values.forEach((v, i) => {
      const cell = row.getCell(i + 1);
      cell.value = v ?? "—";
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: WHITE } };
      cell.alignment = { vertical: "middle", wrapText: i < 4, indent: 1 };
      cell.font =
        i === 0 ? { bold: true, size: 10, color: { argb: DARK_TEAL } } :
        i === 2 ? { size: 10, color: { argb: MUTED } } :
        { size: 10 };
      if (v instanceof Date) cell.numFmt = "mmm d, yyyy";
      cell.border = {
        top: grid,
        bottom: last ? outer : grid,
        left: i === 0 ? outer : grid,
        right: i === values.length - 1 ? outer : grid,
      };
    });
  });

  if (opts.rows.length) {
    ws.autoFilter = { from: { row: HEAD, column: 1 }, to: { row: HEAD + opts.rows.length, column: 6 } };
  }

  const buffer = await wb.xlsx.writeBuffer();
  download(new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), opts.fileName);
}
