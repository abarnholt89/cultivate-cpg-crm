"use client";

import React, { useMemo } from "react";
import {
  MONTHS,
  buildGroups,
  distributorName,
  retailerName,
  type Group,
  type MatrixExportRow,
} from "@/lib/promoMatrixExport";

// "By Distributor and Retailer" tab of the Promo Matrix: the same layout as the
// New Style Excel export, on screen.

const DARK_TEAL = "#123b52"; // the app's top menu bar
const LIGHT_TEAL = "#d6f9ee";
const BORDER = "1px solid var(--border)";

// Frozen columns: Brand, Distributor/Retailer, SKU, Unit UPC.
const WIDTHS = [170, 160, 200, 130];
const LEFTS = WIDTHS.map((_, i) => WIDTHS.slice(0, i).reduce((n, w) => n + w, 0));
const LAST_FROZEN = WIDTHS.length - 1;

function frozen(i: number, bg: string): React.CSSProperties {
  return {
    position: "sticky",
    left: LEFTS[i],
    width: WIDTHS[i],
    minWidth: WIDTHS[i],
    maxWidth: WIDTHS[i],
    background: bg,
    zIndex: 1,
    boxShadow: i === LAST_FROZEN ? "2px 0 0 var(--border)" : undefined,
  };
}

export default function PromoMatrixGrouped({
  brandLabel,
  year,
  distributorRows,
  retailerRows,
}: {
  brandLabel: string;
  year: number;
  distributorRows: MatrixExportRow[];
  retailerRows: MatrixExportRow[];
}) {
  const distributors = useMemo(() => buildGroups(distributorRows, distributorName), [distributorRows]);
  const retailers = useMemo(() => buildGroups(retailerRows, retailerName), [retailerRows]);

  function header(label: "Distributor" | "Retailer") {
    const cell = "px-3 py-2 text-left align-middle font-bold text-[13px] whitespace-nowrap";
    const style = { background: LIGHT_TEAL, color: DARK_TEAL, border: BORDER };
    return (
      <tr>
        {["Brand", label, "SKU", "Unit UPC"].map((h, i) => (
          <th key={h} className={cell} style={{ ...style, ...frozen(i, LIGHT_TEAL), top: 0, zIndex: 3 }}>{h}</th>
        ))}
        {MONTHS.map((m) => (
          <th key={m} className={`${cell} text-center`} style={{ ...style, minWidth: 150, position: "sticky", top: 0, zIndex: 2 }}>{m}</th>
        ))}
      </tr>
    );
  }

  function rows(groups: Group[], label: "Distributor" | "Retailer") {
    if (groups.length === 0) {
      return (
        <tr>
          <td colSpan={4 + MONTHS.length} className="px-3 py-3 text-muted-foreground" style={{ border: BORDER }}>
            No {label.toLowerCase()} promotions for {year}.
          </td>
        </tr>
      );
    }
    return groups.flatMap((g) =>
      g.skus.map((s, i) => (
        <tr key={`${label}-${g.name}-${s.brand}-${s.sku}`}>
          <td className="px-3 py-2 align-middle text-muted-foreground" style={{ border: BORDER, ...frozen(0, "var(--card)") }}>
            <div className="leading-snug break-words">{s.brand}</div>
          </td>
          {i === 0 && (
            <td
              rowSpan={g.skus.length}
              className={`px-3 py-2 align-middle font-bold text-foreground ${label === "Distributor" ? "text-sm" : "text-xs"}`}
              style={{ border: BORDER, ...frozen(1, "var(--card)") }}
            >
              <div className="leading-snug break-words">{g.name}</div>
            </td>
          )}
          <td className="px-3 py-2 align-middle text-foreground" style={{ border: BORDER, ...frozen(2, "var(--card)") }}>
            <div className="leading-snug break-words">{s.sku}</div>
          </td>
          <td className="px-3 py-2 align-middle text-muted-foreground whitespace-nowrap" style={{ border: BORDER, ...frozen(3, "var(--card)") }}>
            {s.upc}
          </td>
          {s.months.map((texts, m) => (
            <td key={m} className="px-3 py-2 align-middle text-foreground leading-snug whitespace-pre-line" style={{ border: BORDER }}>
              {texts.join("\n")}
            </td>
          ))}
        </tr>
      ))
    );
  }

  return (
    <div className="overflow-auto rounded-xl border border-border" style={{ maxHeight: "72vh" }}>
      <table className="text-xs" style={{ minWidth: "max-content", width: "100%", borderCollapse: "collapse" }}>
        <thead>
          <tr>
            <th
              colSpan={4 + MONTHS.length}
              className="px-4 py-2.5 text-left text-base font-bold"
              style={{ background: DARK_TEAL, color: "#fff" }}
            >
              <span className="sticky left-4">Promo Matrix for {brandLabel} - {year}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {header("Distributor")}
          {rows(distributors, "Distributor")}
          {header("Retailer")}
          {rows(retailers, "Retailer")}
        </tbody>
      </table>
    </div>
  );
}
