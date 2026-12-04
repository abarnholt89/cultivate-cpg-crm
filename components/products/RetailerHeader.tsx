import type { CSSProperties } from "react";

// Column headers for the product × retailer (APL) and product × DC (DC Assortment) grids.
// Horizontal text, centered across and up-and-down, on two lines. Every retailer
// column has the same fixed, narrow width. Names too long for two lines at the
// normal size get slightly smaller text instead of widening the column (never cut off).

const COL_W = 88; // px, including padding
const FIT_CH = 13; // roughly how many characters fit on one line at the normal size

// Characters one name needs per line on two lines: any name with a space is split into
// two lines at the best word break; a single word stays whole on one line.
function neededCh(name: string): number {
  const words = name.trim().split(/\s+/);
  if (words.length === 1) return words[0].length + 1;
  // Try every break point; keep the one whose longer line is shortest.
  let best = Infinity;
  for (let i = 1; i < words.length; i++) {
    const line1 = words.slice(0, i).join(" ").length;
    const line2 = words.slice(i).join(" ").length;
    best = Math.min(best, Math.max(line1, line2));
  }
  return best + 1;
}

export type HeaderColumn = { id: string; name: string; color?: string; borderLeft?: string };

export default function RetailerHeaders({ retailers }: { retailers: HeaderColumn[] }) {
  const colW = COL_W;
  const thStyle: CSSProperties = {
    position: "sticky",
    top: 0,
    zIndex: 1,
    background: "#1e3a4a",
    width: colW,
    minWidth: colW,
    maxWidth: colW,
    padding: "8px 6px",
    textAlign: "center",
    verticalAlign: "middle",
    fontWeight: 400,
    fontSize: "0.7rem",
    lineHeight: 1.25,
    color: "rgba(255,255,255,0.75)",
    borderLeft: "1px solid rgba(255,255,255,0.08)",
  };
  return (
    <>
      {retailers.map((r) => (
        <th key={r.id} style={{ ...thStyle, ...(r.color ? { color: r.color } : {}), ...(r.borderLeft ? { borderLeft: r.borderLeft } : {}) }}>
          <div style={{ textWrap: "balance", overflowWrap: "anywhere", fontSize: neededCh(r.name) > FIT_CH ? "0.6rem" : undefined }}>
            {r.name}
          </div>
        </th>
      ))}
    </>
  );
}
