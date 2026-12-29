"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState, Suspense } from "react";
import { supabase } from "@/lib/supabaseClient";
import BulkAddSheet from "@/components/promotions/BulkAddSheet";
import AddPromotionSheet, { type AddPromotionInitial } from "@/components/promotions/AddPromotionSheet";
import { Combobox } from "@/components/ui/combobox";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { useViewAsClient, effectiveRole } from "@/lib/viewAsClient";
import * as XLSX from "xlsx";
import { exportPromoMatrixExcel } from "@/lib/promoMatrixExport";
import MultiSelect from "@/components/ui/multi-select";
import { fetchAllPages } from "@/lib/fetchAllPages";
import { getBlockedBrandIds, withoutBlocked } from "@/lib/brandTeamAccess";
import PromoMatrixGrouped from "@/components/promotions/PromoMatrixGrouped";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

type Role = "admin" | "rep" | "client" | null;

type PromotionRow = {
  id: string;
  brand_id: string | null;
  retailer_id: string | null;
  brand_name: string;
  retailer_name: string;
  retailer_banner: string | null;
  distributor: string | null;
  cultivate_rep: string | null;
  sku_description: string;
  unit_upc: string | null;
  promo_year: number;
  promo_month: number;
  promo_name: string | null;
  promo_type: string;
  promo_status: string;
  promo_scope: "retailer" | "distributor" | null;
  start_date: string | null;
  end_date: string | null;
  discount_percent: number | null;
  discount_amount: number | null;
  promo_text_raw: string | null;
  notes: string | null;
  updated_by_name: string | null;
  updated_at: string | null;
};

type DistributorGroup = {
  key: string;
  distributor: string;
  brand_name: string;
  promo_year: number;
  promo_month: number;
  promo_name: string | null;
  promo_type: string;
  promo_status: string;
  start_date: string | null;
  end_date: string | null;
  promo_text_raw: string | null;
  rows: PromotionRow[];
};

type RetailerPromoGroup = {
  key: string;
  promo_year: number;
  promo_month: number;
  promo_name: string | null;
  promo_type: string;
  promo_status: string;
  start_date: string | null;
  end_date: string | null;
  promo_text_raw: string | null;
  rows: PromotionRow[];
};

type RetailerBrandGroup = {
  key: string;
  brand_id: string | null;
  brand_name: string;
  rows: PromotionRow[];
  promoGroups: RetailerPromoGroup[];
};

type RetailerGroup = {
  key: string;
  retailer_name: string;
  retailer_banner: string | null;
  distributors: string[];
  rows: PromotionRow[];
  brandGroups: RetailerBrandGroup[];
};

type BrandOption = { id: string; name: string };

// Bulk edit at the promotion-group level. Fields here are the union of the
// group's shared key columns (promo_name, promo_type, start/end date) plus
// the non-key fields users want to write to every SKU at once (discount,
// status, notes, promo_text). Strings throughout — coerced on save.
type GroupEditForm = {
  promo_year: string;
  promo_month: string;
  cultivate_rep: string;
  distributor: string;
  promo_name: string;
  promo_type: string;
  promo_status: string;
  start_date: string;
  end_date: string;
  discount_percent: string;
  discount_amount: string;
  promo_text_raw: string;
  notes: string;
};

// One promotion as editable strings for the group edit table.
function rowToForm(r: PromotionRow): GroupEditForm {
  const str = (v: string | number | null | undefined) => (v === null || v === undefined ? "" : String(v));
  return {
    promo_year: String(r.promo_year), promo_month: String(r.promo_month),
    cultivate_rep: str(r.cultivate_rep), distributor: str(r.distributor),
    promo_name: str(r.promo_name), promo_type: str(r.promo_type), promo_status: str(r.promo_status),
    start_date: str(r.start_date).slice(0, 10), end_date: str(r.end_date).slice(0, 10),
    discount_percent: str(r.discount_percent), discount_amount: str(r.discount_amount),
    promo_text_raw: str(r.promo_text_raw), notes: str(r.notes),
  };
}

type EditForm = {
  brand_id: string;
  retailer_name: string;
  distributor: string;
  cultivate_rep: string;
  sku_description: string;
  unit_upc: string;
  promo_year: string;
  promo_month: string;
  promo_name: string;
  promo_type: string;
  promo_status: string;
  start_date: string;
  end_date: string;
  discount_percent: string;
  discount_amount: string;
  promo_text_raw: string;
  notes: string;
};

const STATUS_OPTIONS = [
  { value: "planned", label: "Planned" },
  { value: "submitted", label: "Submitted" },
  { value: "live", label: "Live" },
  { value: "completed", label: "Completed" },
];
// Two years back through two years ahead of the current year (2024–2028 in 2026).
const CURRENT_YEAR = new Date().getFullYear();
const DEFAULT_PROMO_YEAR = "2027";
const YEAR_OPTIONS = [
  { value: "", label: "— Year —" },
  ...[-2, -1, 0, 1, 2].map((d) => ({ value: String(CURRENT_YEAR + d), label: String(CURRENT_YEAR + d) })),
];

const PROMO_TYPE_OPTIONS = ["EDLP","EDLC","Ad","Display","Demo","TPR","Digital","Other"] as const;
// A filter dropdown you can also type into to search. "all" is the no-filter choice.
const FILTER_ARROW: React.CSSProperties = {
  border: "1px solid var(--border)",
  background: "var(--card)",
  color: "var(--foreground)",
  backgroundImage: "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='8' height='5' viewBox='0 0 8 5'%3E%3Cpath d='M0 0l4 5 4-5z' fill='%235f6368'/%3E%3C/svg%3E\")",
  backgroundRepeat: "no-repeat",
  backgroundPosition: "right 12px center",
  backgroundSize: "8px 5px",
};
function FilterCombo({ value, onSelect, allLabel, options, width, compact }: {
  value: string;
  onSelect: (v: string) => void;
  allLabel: string;
  options: { value: string; label: string }[];
  width: string;
  compact?: boolean; // smaller, for the brand tab toolbar
}) {
  return (
    <Combobox
      className={width}
      value={value}
      onSelect={onSelect}
      options={[{ value: "all", label: allLabel }, ...options]}
      placeholder={allLabel}
      emptyText="No matches"
      inputClassName={compact ? "h-8 rounded-md pl-2 pr-6 text-xs md:text-xs shadow-none" : "h-9 rounded-lg pl-3 pr-8 text-sm md:text-sm shadow-none"}
      inputStyle={FILTER_ARROW}
      placement={compact ? "right" : "below"} // in the brand tab's Filters box: list opens beside the box
    />
  );
}

// Edit pop-ups: one spreadsheet-style row, same look as the Add Promotion sheet.
const EDIT_CELL = "w-full h-[30px] px-2 bg-transparent text-foreground outline-none border-0 rounded-none text-[13px]";
function EditSheet({ cols }: { cols: { label: string; width: number; required?: boolean; node: React.ReactNode }[] }) {
  const total = cols.reduce((n, c) => n + c.width, 0);
  return (
    <div className="overflow-x-auto rounded-md border" style={{ borderColor: "var(--border)" }}>
      <table className="border-collapse text-[13px] table-fixed" style={{ width: total }}>
        <thead>
          <tr>
            {cols.map((c) => (
              <th key={c.label} className="border px-2 h-[30px] text-left font-semibold text-foreground truncate bg-muted"
                style={{ borderColor: "var(--border)", width: c.width }}>
                {c.label}{c.required && <span className="text-red-600"> *</span>}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          <tr>
            {cols.map((c) => (
              <td key={c.label} className="border p-0 h-[30px] align-middle focus-within:outline focus-within:outline-2 focus-within:-outline-offset-2 focus-within:outline-[#1a73e8]"
                style={{ borderColor: "var(--border)", background: "var(--background)" }}>
                {c.node}
              </td>
            ))}
          </tr>
        </tbody>
      </table>
    </div>
  );
}

// Dropdown choices plus the saved value when it isn't one of them, so editing an
// older promotion never shows (or saves) a different value than it has.
function withCurrent(options: readonly string[], current: string): string[] {
  const list = options.filter(Boolean) as string[];
  return current && !list.includes(current) ? [current, ...list] : list;
}

const PROMO_NAME_OPTIONS = ["TPR","MCB","OI","Demos","Slotting","OI + MCB","BOGO","Scan","AD","EDLP","EDLC"] as const;

// ── helpers ───────────────────────────────────────────────────────────────────

function monthLabel(month: number) {
  return new Date(2026, month - 1, 1).toLocaleString(undefined, { month: "short" });
}

function monthLabelLong(month: number) {
  return new Date(2026, month - 1, 1).toLocaleString(undefined, { month: "long" });
}

const MONTH_NAMES_SHORT = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
function prettyDate(value: string | null) {
  if (!value) return "—";
  const parts = value.split("-");
  if (parts.length === 3) {
    const mo = parseInt(parts[1], 10);
    const dy = parseInt(parts[2], 10);
    if (mo >= 1 && mo <= 12 && dy >= 1) return `${MONTH_NAMES_SHORT[mo - 1]} ${dy}, ${parts[0]}`;
  }
  return value;
}

// e.g. "Dec 2, 2026, 11:20 AM" in the viewer's local time zone.
function prettyDateTime(value: string | null) {
  if (!value) return "";
  const d = new Date(value);
  if (isNaN(d.getTime())) return "";
  return d.toLocaleString("en-US", {
    month: "short", day: "numeric", year: "numeric",
    hour: "numeric", minute: "2-digit",
  });
}

// Shown next to Edit / Copy / delete. Hidden when nobody is recorded yet.
function LastEdited({ item }: { item: PromotionRow }) {
  if (!item.updated_by_name?.trim()) return null;
  const when = prettyDateTime(item.updated_at);
  return (
    <span className="text-xs text-gray-500">
      Last Edited by {item.updated_by_name}{when ? ` at ${when}` : ""}
    </span>
  );
}

function getPromoStart(rows: PromotionRow[]) {
  return rows.map((r) => r.start_date).filter(Boolean).sort()[0] ?? null;
}

function getPromoEnd(rows: PromotionRow[]) {
  const dates = rows.map((r) => r.end_date).filter(Boolean).sort();
  return dates.length ? dates[dates.length - 1] : null;
}

function discountLabel(row: PromotionRow) {
  const parts: string[] = [];
  if (row.discount_percent != null) parts.push(`${row.discount_percent}%`);
  if (row.discount_amount != null) parts.push(`$${row.discount_amount}`);
  return parts.join(" • ");
}

function normalizeText(value: string | null | undefined) {
  return (value || "").trim().toLowerCase().replace(/\s+/g, " ");
}

function skuKey(row: PromotionRow) {
  const upc = normalizeText(row.unit_upc);
  if (upc) return `upc:${upc}`;
  const desc = normalizeText(row.sku_description);
  if (desc) return `desc:${desc}`;
  return `row:${row.id}`;
}

function uniqueSkuCount(rows: PromotionRow[]) {
  return new Set(rows.map(skuKey)).size;
}

function isEdlpEdlc(row: PromotionRow) {
  const t = (row.promo_type || "").toUpperCase();
  const n = (row.promo_name || "").toUpperCase();
  return t.includes("EDLP") || t.includes("EDLC") || n.includes("EDLP") || n.includes("EDLC");
}

function isEdlpEdlcGroup(pg: { promo_type: string; promo_name: string | null }) {
  const t = (pg.promo_type || "").toUpperCase();
  const n = (pg.promo_name || "").toUpperCase();
  return t.includes("EDLP") || t.includes("EDLC") || n.includes("EDLP") || n.includes("EDLC");
}

function todayISO() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function remapStatus(s: string): string {
  if (s === "approved") return "submitted";
  if (s === "cancelled") return "completed";
  return s;
}

function applyDisplayStatus(row: PromotionRow): PromotionRow {
  const today = todayISO();
  const status = remapStatus(row.promo_status);
  let display = status;
  if (row.end_date && row.end_date < today) {
    display = "completed";
  } else if (row.start_date && row.end_date && row.start_date <= today && row.end_date >= today) {
    if (status !== "submitted") display = "live";
  }
  return display === row.promo_status ? row : { ...row, promo_status: display };
}

function normalizeStageRow(r: any): PromotionRow {
  return {
    id: String(r.id),
    brand_id: r.brand_id ?? null,
    retailer_id: r.retailer_id ?? null,
    brand_name: r.brand_name ?? "",
    retailer_name: r.retailer_name ?? "",
    retailer_banner: r.retailer_banner ?? null,
    distributor: r.distributor ?? null,
    cultivate_rep: r.cultivate_rep ?? null,
    sku_description: r.sku_description ?? "",
    unit_upc: r.unit_upc ?? null,
    promo_year: Number(r.promo_year) || 0,
    promo_month: Number(r.promo_month) || 0,
    promo_name: r.promo_name ?? null,
    promo_type: r.promo_type ?? "",
    promo_status: remapStatus(r.promo_status ?? ""),
    promo_scope: r.promo_scope ?? null,
    start_date: r.start_date ?? null,
    end_date: r.end_date ?? null,
    discount_percent: r.discount_percent != null ? Number(r.discount_percent) : null,
    discount_amount: r.discount_amount != null ? Number(r.discount_amount) : null,
    promo_text_raw: r.promo_text_raw ?? null,
    notes: r.notes ?? null,
    updated_by_name: r.updated_by_name ?? null,
    updated_at: r.updated_at ?? null,
  };
}

// Downloads every row, four 1,000-row pages at a time. `makeQuery` must build a fresh query each call.
async function fetchAllRows<T>(makeQuery: () => any): Promise<T[]> {
  return fetchAllPages<T>((from, to) => makeQuery().range(from, to));
}

// Distributors that are sometimes saved in the retailer field (e.g. retailer "UNFI").
const DISTRIBUTOR_NAME_RE = /^(unfi|united natural foods|kehe)\b/i;

// The distributor a row belongs to: the distributor field, or a distributor
// written in the retailer field.
function distributorOf(row: PromotionRow): string {
  const d = (row.distributor || "").trim();
  if (d) return d;
  const r = (row.retailer_name || "").trim();
  return DISTRIBUTOR_NAME_RE.test(r) ? r : "Unknown Distributor";
}

// Distributor a row goes through, for the Distributor filter ("" if none).
function rowDistributor(row: PromotionRow): string {
  const d = (row.distributor || "").trim();
  if (d) return d;
  const r = (row.retailer_name || "").trim();
  return DISTRIBUTOR_NAME_RE.test(r) ? r : "";
}

// Month and Distributor/Retailer scope filters, shared by every view and export.
function passesMonthScope(row: PromotionRow, monthFilter: string, scopeFilter: string) {
  if (monthFilter !== "all" && String(row.promo_month) !== monthFilter) return false;
  if (scopeFilter === "distributor" && !isDistributorRow(row)) return false;
  if (scopeFilter === "retailer" && isDistributorRow(row)) return false;
  return true;
}

function isDistributorRow(row: PromotionRow) {
  const scope = (row.promo_scope || "").toLowerCase();
  const promoName = (row.promo_name || "").toLowerCase();
  const promoType = (row.promo_type || "").toLowerCase();
  const hasRetailerName = Boolean(row.retailer_name && row.retailer_name.trim() !== "");
  const retailerName = (row.retailer_name || "").toLowerCase();
  return (
    scope === "distributor" ||
    promoName === "distributor oi" ||
    promoType === "distributor oi" ||
    (!hasRetailerName && Boolean(row.distributor)) ||
    retailerName === "distributor" ||
    retailerName === "distributor oi" ||
    DISTRIBUTOR_NAME_RE.test(retailerName.trim())
  );
}

function splitPromotions(rows: PromotionRow[]) {
  const distributorSupport = rows.filter(isDistributorRow);
  const retailerActivations = rows.filter((r) => !isDistributorRow(r));
  return { distributorSupport, retailerActivations };
}

function groupDistributorSupport(rows: PromotionRow[]): DistributorGroup[] {
  const grouped = new Map<string, DistributorGroup>();
  for (const row of rows) {
    const dist = distributorOf(row) === "Unknown Distributor" ? "Distributor Program" : distributorOf(row);
    const key = [dist, row.promo_year, row.promo_month, row.brand_name].join("||");
    if (!grouped.has(key)) {
      grouped.set(key, { key, distributor: dist, brand_name: row.brand_name, promo_year: row.promo_year, promo_month: row.promo_month, promo_name: row.promo_name, promo_type: row.promo_type, promo_status: row.promo_status, start_date: row.start_date, end_date: row.end_date, promo_text_raw: row.promo_text_raw, rows: [] });
    }
    grouped.get(key)!.rows.push(row);
  }
  return Array.from(grouped.values()).sort((a, b) => {
    if (a.promo_year !== b.promo_year) return b.promo_year - a.promo_year;
    if (a.promo_month !== b.promo_month) return b.promo_month - a.promo_month;
    if (a.distributor !== b.distributor) return a.distributor.localeCompare(b.distributor);
    return a.brand_name.localeCompare(b.brand_name);
  });
}

// Distributor values that should not be shown as sub-detail labels
const JUNK_DISTRIBUTORS = new Set([
  "TBD", "WHSE", "GMI", "Renaissance", "Winebow", "Chex", "Chex Finer Foods",
  "Carmela Foods", "Fortune", "Rain Forest", "Rainforest", "Threshold",
]);

function isRealDistributor(d: string): boolean {
  if (!d || JUNK_DISTRIBUTORS.has(d)) return false;
  if (/^\d+$/.test(d.trim())) return false; // purely numeric = account number
  return true;
}

function groupRetailerActivations(rows: PromotionRow[]): RetailerGroup[] {
  const retailerMap = new Map<string, RetailerGroup>();
  for (const row of rows) {
    // Key on retailer_id when present so all raw name variants (e.g. "Whole Foods Market",
    // "Whole Foods (SoCal, NorCal, NE)") that share the same DB retailer merge into one card.
    // Fall back to retailer_name for rows where retailer_id is null.
    const retailerKey = row.retailer_id ?? row.retailer_name ?? "Unknown Retailer";
    if (!retailerMap.has(retailerKey)) {
      // Use banner as the display name (clean DB name); fall back to retailer_name
      const displayName = row.retailer_banner || row.retailer_name || "Unknown Retailer";
      retailerMap.set(retailerKey, { key: retailerKey, retailer_name: displayName, retailer_banner: row.retailer_banner ?? null, distributors: [], rows: [], brandGroups: [] });
    }
    const rg = retailerMap.get(retailerKey)!;
    rg.rows.push(row);
    // Pick up the first non-null banner
    if (!rg.retailer_banner && row.retailer_banner) {
      rg.retailer_banner = row.retailer_banner;
      rg.retailer_name = row.retailer_banner;
    }
    // Collect real distributor names only
    if (row.distributor && isRealDistributor(row.distributor) && !rg.distributors.includes(row.distributor)) {
      rg.distributors.push(row.distributor);
    }
  }
  const retailerGroups = Array.from(retailerMap.values());
  for (const retailerGroup of retailerGroups) {
    const brandMap = new Map<string, RetailerBrandGroup>();
    for (const row of retailerGroup.rows) {
      const brandKey = `${retailerGroup.key}||${row.brand_name || row.brand_id || "unknown"}`;
      if (!brandMap.has(brandKey)) {
        brandMap.set(brandKey, { key: brandKey, brand_id: row.brand_id, brand_name: row.brand_name, rows: [], promoGroups: [] });
      }
      brandMap.get(brandKey)!.rows.push(row);
    }
    const brandGroups = Array.from(brandMap.values());
    for (const brandGroup of brandGroups) {
      const promoMap = new Map<string, RetailerPromoGroup>();
      for (const row of brandGroup.rows) {
        const promoKey = [brandGroup.key, row.promo_year, row.promo_month, row.promo_name || "", row.promo_type, row.start_date || "", row.end_date || ""].join("||");
        if (!promoMap.has(promoKey)) {
          promoMap.set(promoKey, { key: promoKey, promo_year: row.promo_year, promo_month: row.promo_month, promo_name: row.promo_name, promo_type: row.promo_type, promo_status: row.promo_status, start_date: row.start_date, end_date: row.end_date, promo_text_raw: row.promo_text_raw, rows: [] });
        }
        promoMap.get(promoKey)!.rows.push(row);
      }
      brandGroup.promoGroups = Array.from(promoMap.values()).sort((a, b) => {
        if (a.promo_year !== b.promo_year) return b.promo_year - a.promo_year;
        if (a.promo_month !== b.promo_month) return b.promo_month - a.promo_month;
        return (a.promo_name || a.promo_type).localeCompare(b.promo_name || b.promo_type);
      });
    }
    retailerGroup.brandGroups = brandGroups.sort((a, b) => a.brand_name.localeCompare(b.brand_name));
  }
  return retailerGroups.sort((a, b) => (a.retailer_banner || a.retailer_name).localeCompare(b.retailer_banner || b.retailer_name));
}

// ── component ─────────────────────────────────────────────────────────────────

function PromotionsInner() {
  const searchParams = useSearchParams();
  // Opened as a brand tab (/brands/{id}/promotions): the brand comes from the route and the
  // page sits inside the shared brand header, so it drops its own title and brand filter.
  const routeParams = useParams();
  const routeBrandId = typeof routeParams?.id === "string" ? routeParams.id : null;
  const embedded = !!routeBrandId;
  const brandIdParam = routeBrandId ?? searchParams.get("brand");
  const addParam = searchParams.get("add");

  const [realRole, setRole] = useState<Role>(null);
  // Inside a brand page, follow the Admin | Client toggle so admins see exactly what
  // clients see (no Add / Edit / Copy / Delete / Bulk / Sync). The data loaded is unchanged.
  const [viewAsClient] = useViewAsClient();
  const role: Role = embedded ? effectiveRole(realRole, viewAsClient) : realRole;
  const [userId, setUserId] = useState<string | null>(null);
  const [promotions, setPromotions] = useState<PromotionRow[]>([]);
  const [filtered, setFiltered] = useState<PromotionRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState("");

  // Expand/collapse
  // Retailer side panel (opens when a retailer row is clicked); the key is kept while it slides closed.
  const [panelRetailerKey, setPanelRetailerKey] = useState<string | null>(null);
  const [retailerPanelOpen, setRetailerPanelOpen] = useState(false);
  const [expandedDistributorGroups, setExpandedDistributorGroups] = useState<Record<string, boolean>>({});
  const [expandedBrands, setExpandedBrands] = useState<Record<string, boolean>>({});
  const [expandedPromoGroups, setExpandedPromoGroups] = useState<Record<string, boolean>>({});

  // Filters
  const [brandFilter, setBrandFilter] = useState("all");
  const [retailerFilter, setRetailerFilter] = useState("all");
  const [monthFilter, setMonthFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [repFilter, setRepFilter] = useState("all");
  const [distributorFilter, setDistributorFilter] = useState<string[]>([]); // ticked distributors; none = all
  const [scopeFilter, setScopeFilter] = useState("all");
  const [hideEdlp, setHideEdlp] = useState(true); // Feature 1
  const [filtersOpen, setFiltersOpen] = useState(false); // brand tab: filters drop-down
  const [showOis, setShowOis] = useState(false);

  // Inline edit + delete
  const [editingRow, setEditingRow] = useState<PromotionRow | null>(null);
  const [editForm, setEditForm] = useState<EditForm | null>(null);
  const [editSaving, setEditSaving] = useState(false);
  const [editError, setEditError] = useState("");
  const [deletingItem, setDeletingItem] = useState<PromotionRow | null>(null);
  const [deletingPromoGroupKey, setDeletingPromoGroupKey] = useState<string | null>(null);

  // Bulk group edit modal. We stash brandName + retailerName alongside the
  // group because the UPDATE WHERE clause needs them and they're not on the
  // RetailerPromoGroup struct itself. groupEditInitial captures the form's
  // starting values so the dirty check below is just value !== initial.
  const [groupEditing, setGroupEditing] = useState<
    | { pg: RetailerPromoGroup; brandName: string; retailerName: string }
    | null
  >(null);
  const [groupEditForm, setGroupEditForm] = useState<GroupEditForm | null>(null);
  const [groupEditInitial, setGroupEditInitial] = useState<GroupEditForm | null>(null);
  const [groupEditVaries, setGroupEditVaries] = useState<Partial<Record<keyof GroupEditForm, boolean>>>({});
  const [groupEditSaving, setGroupEditSaving] = useState(false);
  const [groupEditError, setGroupEditError] = useState("");
  // Per-promotion rows in the group edit table (one per SKU row), keyed by promotion id.
  const [groupRows, setGroupRows] = useState<Record<string, GroupEditForm>>({});
  const [groupRowsInitial, setGroupRowsInitial] = useState<Record<string, GroupEditForm>>({});
  // Ticked SKU rows: the top "all SKUs" row only fills these. Unticked rows keep their values.
  const [groupTicked, setGroupTicked] = useState<Set<string>>(new Set());
  const [groupConfirming, setGroupConfirming] = useState(false); // "review changes" step before saving
  const [syncingStatuses, setSyncingStatuses] = useState(false);

  // View mode (Feature 3)
  const [viewMode, setViewMode] = useState<"list" | "matrix">("matrix");
  // Matrix sub-tab: the original matrix, or grouped by distributor and retailer.
  const [matrixTab, setMatrixTab] = useState<"raw" | "grouped">("raw");
  const [calYear, setCalYear] = useState<number>(new Date().getFullYear());

  // Bulk builder (Feature 2)
  const [allBrands, setAllBrands] = useState<BrandOption[]>([]);
  const [repProfiles, setRepProfiles] = useState<{ id: string; full_name: string }[]>([]);
  // "+ Add Promotion" pop-up; addInitial pre-fills it when copying a promotion.
  const [addOpen, setAddOpen] = useState(false);
  const [addInitial, setAddInitial] = useState<AddPromotionInitial | null>(null);
  const [bulkAddOpen, setBulkAddOpen] = useState(false);
  const [bulkToast, setBulkToast] = useState<{ title: string; detail: string } | null>(null);
  const bulkToastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // ── Load ────────────────────────────────────────────────────────────────────

  useEffect(() => {
    async function load() {
      setLoading(true);
      setStatus("");
      try {
        const { data: authData } = await supabase.auth.getUser();
        const uid = authData?.user?.id;
        if (!uid) { setStatus("You must be signed in."); setLoading(false); return; }
        setUserId(uid);

        const { data: profile, error: profileError } = await supabase.from("profiles").select("role").eq("id", uid).single();
        if (profileError) { setStatus(profileError.message); setLoading(false); return; }
        const nextRole = (profile?.role as Role) ?? null;
        setRole(nextRole);

        // Download brands, brand access, rep names and promotions all at once (not one after another).
        const promosOrdered = (q: any) =>
          q.order("promo_year", { ascending: false }).order("promo_month", { ascending: true }).order("id", { ascending: true });
        const rawPromosPromise: Promise<any[] | null> =
          nextRole === "client"
            ? (async () => {
                const { data: brandUsers } = await supabase.from("brand_users").select("brand_id").eq("user_id", uid);
                const brandIds = (brandUsers ?? []).map((r: any) => r.brand_id);
                if (brandIds.length === 0) return null;
                return fetchAllRows<any>(() => promosOrdered(supabase.from("promotions_stage").select("*").in("brand_id", brandIds)));
              })()
            : fetchAllRows<any>(() => promosOrdered(supabase.from("promotions_stage").select("*")));
        const [{ data: brandsData }, blockedBrands, { data: repRows }, rawPromos] = await Promise.all([
          supabase.from("brands").select("id,name").eq("archived", false).order("name"),
          // Brand Access: reps only see open brands and the ones they're on the team for.
          getBlockedBrandIds(),
          supabase.from("profiles").select("id,full_name").in("role", ["rep","admin"]).order("full_name"),
          rawPromosPromise,
        ]);
        const brandsList = ((brandsData as BrandOption[]) ?? []).filter((b) => !blockedBrands.has(b.id));
        setAllBrands(brandsList);

        // Rep names for the cultivate_rep dropdown
        const repList = ((repRows ?? []) as { id: string; full_name: string }[]).filter((r) => r.full_name);
        setRepProfiles(repList);

        // Auto-apply brand filter when navigating from a brand dashboard
        if (brandIdParam) {
          const matched = brandsList.find((b) => b.id === brandIdParam);
          if (matched) setBrandFilter(matched.name);
        }

        let rows: PromotionRow[];
        if (nextRole === "client") {
          if (!rawPromos) { setPromotions([]); setLoading(false); return; }
          rows = rawPromos.map(normalizeStageRow).map(applyDisplayStatus);
        } else {
          rows = withoutBlocked((rawPromos ?? []).map(normalizeStageRow).map(applyDisplayStatus), blockedBrands);
        }

        setPromotions(rows);
        // Do NOT call setFiltered here — the filter useEffect owns that
        // to ensure other filters are always applied consistently.

        // Default to the most recent year with data that is <= current year.
        // Future years (e.g. 2027 planning rows) exist as selectable options
        // but should not hijack the default view away from the current year.
        const currentYear = new Date().getFullYear();
        const defaultYear = rows.reduce(
          (max, r) => r.promo_year <= currentYear ? Math.max(max, r.promo_year) : max,
          currentYear
        );
        setCalYear(defaultYear);
      } catch (err: any) {
        setStatus(err?.message || "Failed to load promotions.");
      } finally {
        setLoading(false);
      }
    }
    load();
  }, []);

  // ── Archived-brand exclusion ────────────────────────────────────────────────
  // allBrands is fetched with archived=false, so this set is always the active
  // (non-archived) brand IDs. promotionsActive derives from it so all three
  // full-reload setPromotions paths are covered without touching them.

  const activeBrandIds = useMemo(() => new Set(allBrands.map((b) => b.id)), [allBrands]);

  const promotionsActive = useMemo(
    () => promotions.filter((r) => !r.brand_id || activeBrandIds.has(r.brand_id)),
    [promotions, activeBrandIds]
  );

  // Brand filter: match the brand's id as well as its name, so promotions saved under a
  // slightly different brand name (extra space, case, old name) still show on the brand page.
  const brandFilterId = useMemo(
    () => (brandFilter === "all" ? null : allBrands.find((b) => b.name === brandFilter)?.id ?? null),
    [brandFilter, allBrands]
  );
  const matchesBrand = useCallback(
    (r: PromotionRow) =>
      brandFilter === "all" ||
      r.brand_name === brandFilter ||
      (!!brandFilterId && r.brand_id === brandFilterId) ||
      (r.brand_name ?? "").trim().toLowerCase() === brandFilter.trim().toLowerCase(),
    [brandFilter, brandFilterId]
  );

  // ── Filter effect ──────────────────────────────────────────────────────────

  useEffect(() => {
    let rows = [...promotionsActive];
    if (brandFilter !== "all") rows = rows.filter(matchesBrand);
    if (retailerFilter !== "all") rows = rows.filter((r) => r.retailer_name === retailerFilter);
    if (monthFilter !== "all") rows = rows.filter((r) => String(r.promo_month) === monthFilter);
    // The clickable years in the toolbar (calYear) set the year for both views.
    rows = rows.filter((r) => r.promo_year === calYear);
    if (statusFilter !== "all") rows = rows.filter((r) => r.promo_status === statusFilter);
    if (repFilter !== "all") rows = rows.filter((r) => (r.cultivate_rep || "") === repFilter);
    if (distributorFilter.length) rows = rows.filter((r) => distributorFilter.includes(rowDistributor(r)));
    if (scopeFilter === "distributor") rows = rows.filter(isDistributorRow);
    else if (scopeFilter === "retailer") rows = rows.filter((r) => !isDistributorRow(r));
    setFiltered(rows);
  }, [promotionsActive, brandFilter, matchesBrand, retailerFilter, monthFilter, statusFilter, repFilter, scopeFilter, calYear, distributorFilter]);

  // ── Filter options ─────────────────────────────────────────────────────────

  const brands = useMemo(() => [...new Set(promotionsActive.map((r) => r.brand_name).filter(Boolean))].sort(), [promotionsActive]);
  const retailers = useMemo(() => [...new Set(promotions.map((r) => r.retailer_name).filter(Boolean))].sort(), [promotions]);
  const distributors = useMemo(
    () => [...new Set(promotionsActive.map(rowDistributor).filter(Boolean))].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" })),
    [promotionsActive]
  );
  const statuses = useMemo(() => [...new Set(promotions.map((r) => r.promo_status).filter(Boolean))].sort(), [promotions]);
  const reps = useMemo(() => [...new Set(promotions.map((r) => r.cultivate_rep || "").filter((r) => r !== ""))].sort(), [promotions]);
  const years = useMemo(() => [...new Set(promotions.map((r) => r.promo_year))].sort((a, b) => b - a), [promotions]);

  const { distributorSupport, retailerActivations } = useMemo(() => splitPromotions(filtered), [filtered]);
  const distributorGroups = useMemo(() => groupDistributorSupport(distributorSupport), [distributorSupport]);
  const retailerGroups = useMemo(() => groupRetailerActivations(retailerActivations), [retailerActivations]);

  const distributorOiKeys = useMemo(() => {
    const rows = promotionsActive.filter(isDistributorRow);
    return new Set(rows.map((r) => [
      (r.brand_name || "").toLowerCase(),
      r.promo_year,
      r.promo_month,
    ].join("||")));
  }, [promotionsActive]);

  // ── Matrix data ────────────────────────────────────────────────────────────

  const matrixData = useMemo(() => {
    const rows = promotionsActive.filter(
      (r) =>
        r.promo_year === calYear &&
        !isDistributorRow(r) &&
        passesMonthScope(r, monthFilter, scopeFilter) &&
        (!hideEdlp || !isEdlpEdlc(r)) &&
        matchesBrand(r) &&
        (retailerFilter === "all" || r.retailer_name === retailerFilter) &&
        (statusFilter === "all" || r.promo_status === statusFilter) &&
        (repFilter === "all" || (r.cultivate_rep || "") === repFilter) &&
        (!distributorFilter.length || distributorFilter.includes(rowDistributor(r)))
    );

    const retailerMap = new Map<string, {
      displayName: string;
      brands: Map<string, Map<string, { upc: string | null; months: Record<number, string[]> }>>;
    }>();

    for (const row of rows) {
      // Use retailer_name as primary key — retailer_id is absent from bulk-builder
      // inserts, causing retailer_id ?? retailer_name to produce different keys for
      // the same retailer when some rows were created via different paths.
      const rKey = row.retailer_name ?? row.retailer_id ?? "Unknown";
      if (!retailerMap.has(rKey)) {
        retailerMap.set(rKey, {
          displayName: row.retailer_banner?.trim() || row.retailer_name || "Unknown",
          brands: new Map(),
        });
      }
      const entry = retailerMap.get(rKey)!;
      if (!entry.displayName && row.retailer_banner?.trim()) {
        entry.displayName = row.retailer_banner.trim();
      }
      const brandName = row.brand_name || "Unknown Brand";
      if (!entry.brands.has(brandName)) entry.brands.set(brandName, new Map());
      const brandMap = entry.brands.get(brandName)!;
      const sku = row.sku_description || "Unknown SKU";
      if (!brandMap.has(sku)) brandMap.set(sku, { upc: row.unit_upc ?? null, months: {} });
      const skuEntry = brandMap.get(sku)!;
      if (!skuEntry.upc && row.unit_upc) skuEntry.upc = row.unit_upc;
      const monthsMap = skuEntry.months;
      const m = row.promo_month;
      if (m >= 1 && m <= 12) {
        if (!monthsMap[m]) monthsMap[m] = [];
        // Prefer promo_text_raw, then notes (actual allowance e.g. "15% OI + 5% MCB"),
        // then compose promo_name + promo_type as a final fallback.
        const text = row.promo_text_raw?.trim() || row.notes?.trim() ||
          [row.promo_name, row.promo_type].filter(Boolean).join(" · ") || "";
        if (text && !monthsMap[m].includes(text)) monthsMap[m].push(text);
      }
    }

    // Debug: log months map for each SKU so we can verify accumulation vs render
    console.log("[Matrix] rows entering accumulation:", rows.length,
      "| Earth Fare/HGS months:",
      (() => {
        const ef = retailerMap.get("Earth Fare");
        const hgs = ef?.brands.get("Hotgirlsauce");
        return hgs ? Array.from(hgs.entries()).map(([sku, e]) => `${sku.slice(0,12)}→${Object.keys(e.months)}`) : "not found";
      })()
    );

    return Array.from(retailerMap.entries())
      .sort(([, a], [, b]) => a.displayName.localeCompare(b.displayName))
      .map(([, entry]) => ({
        displayName: entry.displayName,
        brands: Array.from(entry.brands.entries())
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([brandName, skuMap]) => ({
            brandName,
            skus: Array.from(skuMap.entries())
              .sort(([a], [b]) => a.localeCompare(b))
              .map(([sku, { upc, months }]) => ({ sku, upc, months })),
          })),
      }));
  }, [promotionsActive, calYear, hideEdlp, brandFilter, matchesBrand, retailerFilter, statusFilter, repFilter, distributorFilter, monthFilter, scopeFilter]);

  const oiMatrixData = useMemo(() => {
    if (!showOis && role !== "client") return [];
    const rows = promotionsActive.filter(
      (r) =>
        r.promo_year === calYear &&
        isDistributorRow(r) &&
        passesMonthScope(r, monthFilter, scopeFilter) &&
        (retailerFilter === "all" || r.retailer_name === retailerFilter) &&
        (!hideEdlp || !isEdlpEdlc(r)) &&
        matchesBrand(r) &&
        (statusFilter === "all" || r.promo_status === statusFilter) &&
        (repFilter === "all" || (r.cultivate_rep || "") === repFilter) &&
        (!distributorFilter.length || distributorFilter.includes(rowDistributor(r)))
    );

    const distMap = new Map<string, Map<string, Map<string, { upc: string | null; months: Record<number, string[]> }>>>();

    for (const row of rows) {
      const distName = distributorOf(row);
      if (!distMap.has(distName)) distMap.set(distName, new Map());
      const brandMap = distMap.get(distName)!;
      const brandName = row.brand_name || "Unknown Brand";
      if (!brandMap.has(brandName)) brandMap.set(brandName, new Map());
      const skuMap = brandMap.get(brandName)!;
      const sku = row.sku_description || "Unknown SKU";
      if (!skuMap.has(sku)) skuMap.set(sku, { upc: row.unit_upc ?? null, months: {} });
      const skuEntry = skuMap.get(sku)!;
      if (!skuEntry.upc && row.unit_upc) skuEntry.upc = row.unit_upc;
      const m = row.promo_month;
      if (m >= 1 && m <= 12) {
        if (!skuEntry.months[m]) skuEntry.months[m] = [];
        const text = row.promo_text_raw?.trim() || row.notes?.trim() ||
          [row.promo_name, row.promo_type].filter(Boolean).join(" · ") || "";
        if (text && !skuEntry.months[m].includes(text)) skuEntry.months[m].push(text);
      }
    }

    return Array.from(distMap.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([distName, brandMap]) => ({
        distributorName: distName,
        brands: Array.from(brandMap.entries())
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([brandName, skuMap]) => ({
            brandName,
            skus: Array.from(skuMap.entries())
              .sort(([a], [b]) => a.localeCompare(b))
              .map(([sku, { upc, months }]) => ({ sku, upc, months })),
          })),
      }));
  }, [promotionsActive, calYear, showOis, role, hideEdlp, brandFilter, matchesBrand, retailerFilter, statusFilter, repFilter, distributorFilter, monthFilter, scopeFilter]);

  // allBrands is already limited to non-archived brands.
  // Typeable dropdown options for the Add Promotion and Bulk Add sheets.
  const promoTypeOptions = useMemo(() => PROMO_TYPE_OPTIONS.map((v) => ({ value: v, label: v })), []);
  const promoNameOptions = useMemo(() => [{ value: "", label: "—" }, ...PROMO_NAME_OPTIONS.map((v) => ({ value: v, label: v }))], []);
  const repOptions = useMemo(() => [{ value: "", label: "— Select rep —" }, ...repProfiles.map((r) => ({ value: r.full_name, label: r.full_name }))], [repProfiles]);
  const brandOptions = useMemo(() => allBrands.map((b) => ({ value: b.id, label: b.name })), [allBrands]);
  // Reload promotions and show the saved toast (used by both add pop-ups).
  async function afterPromosAdded(title: string, detail: string) {
    const reloadRaw = await fetchAllRows<any>(() => supabase.from("promotions_stage").select("*").order("promo_year", { ascending: false }).order("promo_month", { ascending: true }).order("id", { ascending: true }));
    setPromotions(withoutBlocked(reloadRaw.map(normalizeStageRow).map(applyDisplayStatus), await getBlockedBrandIds()));
    setBulkToast({ title, detail });
    if (bulkToastTimer.current) clearTimeout(bulkToastTimer.current);
    bulkToastTimer.current = setTimeout(() => setBulkToast(null), 5000);
  }

  function openAddPromotion(initial: AddPromotionInitial | null) {
    setAddInitial(initial);
    setAddOpen(true);
  }

  // /promotions?add=single (the old "Single SKU" page redirects here) opens Add Promotion once.
  const openedFromParam = useRef(false);
  useEffect(() => {
    if (openedFromParam.current || addParam !== "single" || (role !== "admin" && role !== "rep")) return;
    openedFromParam.current = true;
    openAddPromotion(null);
  }, [addParam, role]);

  // ── Inline edit / delete ────────────────────────────────────────────────────

  function openEdit(item: PromotionRow) {
    setEditingRow(item);
    // Brand must come from the active brands list. Pre-select the row's brand
    // only if it is still active; otherwise the rep must pick one.
    const activeBrand =
      allBrands.find((b) => b.id === item.brand_id) ??
      (item.brand_id ? undefined : allBrands.find((b) => b.name === item.brand_name));
    setEditForm({
      brand_id: activeBrand?.id ?? "",
      retailer_name: item.retailer_name,
      distributor: item.distributor ?? "",
      cultivate_rep: item.cultivate_rep ?? "",
      sku_description: item.sku_description,
      unit_upc: item.unit_upc ?? "",
      promo_year: String(item.promo_year),
      promo_month: String(item.promo_month),
      promo_name: item.promo_name ?? "",
      promo_type: item.promo_type,
      promo_status: item.promo_status,
      start_date: item.start_date?.slice(0, 10) ?? "",
      end_date: item.end_date?.slice(0, 10) ?? "",
      discount_percent: item.discount_percent != null ? String(item.discount_percent) : "",
      discount_amount: item.discount_amount != null ? String(item.discount_amount) : "",
      promo_text_raw: item.promo_text_raw ?? "",
      notes: item.notes ?? "",
    });
    setEditError("");
  }

  function rowMatchFilter(r: PromotionRow, orig: PromotionRow) {
    return (
      r.brand_name === orig.brand_name &&
      r.retailer_name === orig.retailer_name &&
      r.sku_description === orig.sku_description &&
      r.promo_year === orig.promo_year &&
      r.promo_month === orig.promo_month &&
      r.promo_type === orig.promo_type &&
      r.start_date === orig.start_date &&
      r.unit_upc === orig.unit_upc &&
      r.promo_name === orig.promo_name
    );
  }

  function buildKeyQuery(q: any, item: PromotionRow) {
    q = q
      .eq("brand_name", item.brand_name)
      .eq("retailer_name", item.retailer_name)
      .eq("sku_description", item.sku_description)
      .eq("promo_year", item.promo_year)
      .eq("promo_month", item.promo_month)
      .eq("promo_type", item.promo_type);
    if (item.unit_upc != null) q = q.eq("unit_upc", item.unit_upc);
    else q = q.is("unit_upc", null);
    if (item.promo_name != null) q = q.eq("promo_name", item.promo_name);
    else q = q.is("promo_name", null);
    if (item.start_date != null) q = q.eq("start_date", item.start_date);
    else q = q.is("start_date", null);
    return q;
  }

  async function handleSaveEdit() {
    if (!editingRow || !editForm) return;
    const brand = allBrands.find((b) => b.id === editForm.brand_id);
    if (!brand) {
      setEditError("Please select a brand.");
      return;
    }
    setEditSaving(true);
    setEditError("");

    const payload = {
      brand_id: brand.id,
      brand_name: brand.name,
      retailer_name: editForm.retailer_name.trim(),
      distributor: editForm.distributor.trim() || null,
      cultivate_rep: editForm.cultivate_rep.trim() || null,
      sku_description: editForm.sku_description.trim(),
      unit_upc: editForm.unit_upc.trim() || null,
      promo_year: Number(editForm.promo_year) || editingRow.promo_year,
      promo_month: Number(editForm.promo_month) || editingRow.promo_month,
      promo_name: editForm.promo_name.trim() || null,
      promo_type: editForm.promo_type.trim(),
      promo_status: editForm.promo_status.trim(),
      start_date: editForm.start_date || null,
      end_date: editForm.end_date || null,
      discount_percent: editForm.discount_percent ? Number(editForm.discount_percent) : null,
      discount_amount: editForm.discount_amount ? Number(editForm.discount_amount) : null,
      promo_text_raw: editForm.promo_text_raw.trim() || null,
      notes: editForm.notes.trim() || null,
    };

    const { error } = await buildKeyQuery(
      supabase.from("promotions_stage").update(payload),
      editingRow
    );

    if (error) {
      setEditError(error.message);
      setEditSaving(false);
      return;
    }

    setPromotions((prev) =>
      prev.map((r) =>
        rowMatchFilter(r, editingRow)
          ? { ...r, ...payload, promo_scope: r.promo_scope }
          : r
      )
    );
    setEditingRow(null);
    setEditForm(null);
    setEditSaving(false);
  }

  async function handleDeleteRow(item: PromotionRow) {
    const { error } = await buildKeyQuery(
      supabase.from("promotions_stage").delete(),
      item
    );

    if (error) {
      setDeletingItem(null);
      alert(error.message);
      return;
    }

    setPromotions((prev) => prev.filter((r) => !rowMatchFilter(r, item)));
    setDeletingItem(null);
  }

  // Open the bulk-edit modal for a promo group. For every field, if all SKUs
  // in the group agree on a value we pre-fill it; if they disagree we leave
  // the input blank and mark the field as "varies" so the placeholder reads
  // "(varies — leave blank to keep per-SKU)". On save we only push fields
  // the user actually changed, so untouched divergent values are preserved.
  function openGroupEdit(pg: RetailerPromoGroup, brandName: string, retailerName: string) {
    function sharedString<K extends keyof PromotionRow>(key: K): string | undefined {
      let v: PromotionRow[K] | null = null;
      let initialised = false;
      for (const r of pg.rows) {
        const cur = r[key];
        if (!initialised) { v = cur; initialised = true; continue; }
        if (cur !== v) return undefined;
      }
      if (v === null || v === undefined) return "";
      return typeof v === "string" ? v : String(v);
    }

    function sharedDate<K extends "start_date" | "end_date">(key: K): string | undefined {
      let v: string | null | undefined;
      let initialised = false;
      for (const r of pg.rows) {
        const cur = r[key];
        if (!initialised) { v = cur; initialised = true; continue; }
        if (cur !== v) return undefined;
      }
      return (v ?? "")?.slice(0, 10) ?? "";
    }

    const fields: Array<keyof GroupEditForm> = [
      "cultivate_rep", "distributor",
      "promo_name", "promo_type", "promo_status",
      "start_date", "end_date",
      "discount_percent", "discount_amount",
      "promo_text_raw", "notes",
    ];
    const varies: Partial<Record<keyof GroupEditForm, boolean>> = {};
    const form: GroupEditForm = {
      promo_name: "", promo_type: "", promo_status: "",
      start_date: "", end_date: "",
      discount_percent: "", discount_amount: "",
      promo_text_raw: "", notes: "",
      cultivate_rep: "", distributor: "",
      promo_year: String(pg.promo_year),
      promo_month: String(pg.promo_month),
    };
    for (const f of fields) {
      const v = f === "start_date" || f === "end_date"
        ? sharedDate(f)
        : sharedString(f as keyof PromotionRow);
      if (v === undefined) {
        varies[f] = true;
        form[f] = "";
      } else {
        form[f] = v;
      }
    }

    // One editable row per promotion in the group.
    const rowsForm: Record<string, GroupEditForm> = {};
    for (const r of pg.rows) rowsForm[r.id] = rowToForm(r);

    setGroupEditing({ pg, brandName, retailerName });
    setGroupEditForm(form);
    setGroupEditInitial({ ...form });
    setGroupEditVaries(varies);
    setGroupRows(rowsForm);
    setGroupRowsInitial(JSON.parse(JSON.stringify(rowsForm)));
    setGroupTicked(new Set(pg.rows.map((r) => r.id)));
    setGroupConfirming(false);
    setGroupEditError("");
  }

  // Copy: open Add Promotion pre-filled with this promotion; the user picks new month(s).
  function openDuplicateGroup(pg: RetailerPromoGroup, _brandGroup: RetailerBrandGroup, group: RetailerGroup) {
    const firstRow = pg.rows[0];
    if (!firstRow) return;
    const seen = new Set<string>();
    const skus: { upc: string; description: string }[] = [];
    for (const r of pg.rows) {
      if (!r.unit_upc) continue;
      const key = `${r.unit_upc}|${r.sku_description || ""}`;
      if (seen.has(key)) continue;
      seen.add(key);
      skus.push({ upc: r.unit_upc, description: r.sku_description || "" });
    }
    openAddPromotion({
      brand_id: firstRow.brand_id ?? "",
      retailer_id: firstRow.retailer_id ?? null,
      retailer_name: group.retailer_name,
      skus,
      promo_type: pg.promo_type || "TPR",
      promo_name: pg.promo_name || "",
      promo_status: pg.promo_status || "planned",
      cultivate_rep: firstRow.cultivate_rep || "",
      discount_percent: firstRow.discount_percent != null ? String(firstRow.discount_percent) : "",
      discount_amount: firstRow.discount_amount != null ? String(firstRow.discount_amount) : "",
      promo_text_raw: firstRow.promo_text_raw || "",
      notes: firstRow.notes || "",
    });
  }

  function openDuplicateItem(item: PromotionRow) {
    openAddPromotion({
      brand_id: item.brand_id ?? "",
      retailer_id: item.retailer_id ?? null,
      retailer_name: item.retailer_name || "",
      skus: item.unit_upc ? [{ upc: item.unit_upc, description: item.sku_description || "" }] : [],
      promo_type: item.promo_type || "TPR",
      promo_name: item.promo_name || "",
      promo_status: item.promo_status || "planned",
      cultivate_rep: item.cultivate_rep || "",
      discount_percent: item.discount_percent != null ? String(item.discount_percent) : "",
      discount_amount: item.discount_amount != null ? String(item.discount_amount) : "",
      promo_text_raw: item.promo_text_raw || "",
      notes: item.notes || "",
    });
  }

  // Saves the group edit table: each promotion row that changed is updated by id.
  // (The "All SKUs" row at the top fills every row below, so its changes are included.)
  async function handleSaveGroupEdit() {
    if (!groupEditing) return;
    const ids = Object.keys(groupRows).filter((id) => {
      const a = groupRows[id], b = groupRowsInitial[id];
      return !!a && !!b && (Object.keys(a) as Array<keyof GroupEditForm>).some((k) => a[k] !== b[k]);
    });
    if (ids.length === 0) { closeGroupEdit(); return; }

    const updates = ids.map((id) => {
      const a = groupRows[id], b = groupRowsInitial[id];
      const payload: Record<string, unknown> = {};
      for (const k of Object.keys(a) as Array<keyof GroupEditForm>) {
        if (a[k] === b[k]) continue;
        const raw = a[k].trim();
        if (k === "promo_year") { if (/^\d{4}$/.test(raw)) payload[k] = Number(raw); }
        else if (k === "promo_month") { const m = Number(raw); if (Number.isInteger(m) && m >= 1 && m <= 12) payload[k] = m; }
        else if (k === "discount_percent" || k === "discount_amount") payload[k] = raw === "" ? null : Number(raw);
        else if (k === "promo_type" || k === "promo_status") { if (raw !== "") payload[k] = raw; }
        else payload[k] = raw === "" ? null : raw;
      }
      return { id, payload };
    }).filter((u) => Object.keys(u.payload).length > 0);

    setGroupEditSaving(true);
    setGroupEditError("");
    const results = await Promise.all(updates.map((u) =>
      supabase.from("promotions_stage").update(u.payload).eq("id", u.id).select("id")));
    const failed = results.find((r) => r.error || !r.data?.length);
    const okIds = new Set(updates.filter((_, i) => !results[i].error && results[i].data?.length).map((u) => u.id));

    // Mirror saved rows locally so the panel updates without a refetch.
    const byId = new Map(updates.map((u) => [u.id, u.payload]));
    setPromotions((prev) => prev.map((r) => {
      if (!okIds.has(r.id)) return r;
      return { ...r, ...(byId.get(r.id) as Partial<PromotionRow>) };
    }));

    setGroupEditSaving(false);
    if (failed) {
      setGroupEditError(failed.error?.message ?? `Some rows weren't saved (${updates.length - okIds.size} of ${updates.length}). You may not have permission.`);
      return;
    }
    closeGroupEdit();
  }

  function closeGroupEdit() {
    setGroupEditing(null);
    setGroupEditForm(null);
    setGroupEditInitial(null);
    setGroupEditVaries({});
    setGroupRows({});
    setGroupRowsInitial({});
    setGroupTicked(new Set());
    setGroupConfirming(false);
    setGroupEditError("");
  }

  async function handleDeletePromoGroup(pg: RetailerPromoGroup, brandName: string, retailerName: string) {
    let q = supabase
      .from("promotions_stage")
      .delete()
      .eq("brand_name", brandName)
      .eq("retailer_name", retailerName)
      .eq("promo_year", pg.promo_year)
      .eq("promo_month", pg.promo_month);
    if (pg.promo_name != null) q = q.eq("promo_name", pg.promo_name);
    else q = q.is("promo_name", null);

    const { error } = await q;
    if (error) {
      setDeletingPromoGroupKey(null);
      alert(error.message);
      return;
    }

    setPromotions((prev) =>
      prev.filter(
        (r) =>
          !(
            r.brand_name === brandName &&
            r.retailer_name === retailerName &&
            r.promo_year === pg.promo_year &&
            r.promo_month === pg.promo_month &&
            r.promo_name === pg.promo_name
          )
      )
    );
    setDeletingPromoGroupKey(null);
  }

  async function handleSyncStatuses() {
    setSyncingStatuses(true);
    try {
      const today = todayISO();
      await supabase
        .from("promotions_stage")
        .update({ promo_status: "completed" })
        .lt("end_date", today)
        .neq("promo_status", "completed");
      await supabase
        .from("promotions_stage")
        .update({ promo_status: "live" })
        .lte("start_date", today)
        .gte("end_date", today)
        .not("promo_status", "in", '("completed","submitted")');
      // Reload
      const rawRows = await fetchAllRows<any>(() =>
        supabase.from("promotions_stage").select("*")
          .order("promo_year", { ascending: false })
          .order("promo_month", { ascending: true })
          .order("id", { ascending: true })
      );
      setPromotions(withoutBlocked(rawRows.map(normalizeStageRow).map(applyDisplayStatus), await getBlockedBrandIds()));
    } catch (err: any) {
      alert(err?.message || "Sync failed.");
    } finally {
      setSyncingStatuses(false);
    }
  }

  // ── Render: existing list sections ─────────────────────────────────────────

  function renderDistributorGroups(groups: DistributorGroup[]) {
    return groups.map((group) => {
      const skuCount = uniqueSkuCount(group.rows);
      const startDate = getPromoStart(group.rows);
      const endDate = getPromoEnd(group.rows);
      return (
        <React.Fragment key={group.key}>
          <tr className="border-b cursor-pointer hover:bg-gray-50" onClick={() => setExpandedDistributorGroups((prev) => ({ ...prev, [group.key]: !prev[group.key] }))}>
            <td className="px-4 py-3"><div className="font-medium">{group.distributor}</div><div className="text-xs text-gray-500">Distributor support</div></td>
            <td className="px-4 py-3"><div className="font-medium">{group.brand_name}</div><div className="text-xs text-gray-500">{group.promo_name || "Distributor OI"}</div></td>
            <td className="px-4 py-3"><div>{skuCount} SKU{skuCount === 1 ? "" : "s"}</div><div className="text-xs text-gray-500 mt-1">Click to view assortment</div></td>
            <td className="px-4 py-3">{monthLabel(group.promo_month)} {group.promo_year}</td>
            <td className="px-4 py-3">{group.promo_name || "Distributor OI"}</td>
            <td className="px-4 py-3">{group.promo_status}</td>
            <td className="px-4 py-3"><div>{prettyDate(startDate)}</div><div className="text-xs text-gray-500">{prettyDate(endDate)}</div></td>
            <td className="px-4 py-3"><div>{group.promo_name || "Distributor OI"}</div>{group.promo_text_raw ? <div className="text-xs text-gray-500 mt-1">{group.promo_text_raw}</div> : null}</td>
          </tr>
          {expandedDistributorGroups[group.key] ? (
            <tr className="bg-gray-50 border-b">
              <td colSpan={8} className="px-4 py-4">
                <div className="space-y-2 text-sm">
                  {group.rows.map((item) => (
                    <div key={item.id} className="border rounded p-3 bg-white mb-2">
                      <div className="font-medium">{item.sku_description}</div>
                      {item.unit_upc ? <div className="text-xs text-gray-500">UPC: {item.unit_upc}</div> : null}
                      <div className="text-xs text-gray-500 mt-1">Runs: {prettyDate(item.start_date)} → {prettyDate(item.end_date)}</div>
                      {item.promo_type ? <div className="text-xs text-gray-500">TPR Type: {item.promo_type}</div> : null}
                      {discountLabel(item) ? <div className="text-xs text-gray-500">Discount: {discountLabel(item)}</div> : null}
                      {(role === "admin" || role === "rep") && (
                        <div className="mt-2 flex items-center gap-3">
                          <button type="button" onClick={() => openEdit(item)} className="text-xs underline text-blue-600 hover:text-blue-800">Edit</button>
                          <button type="button" onClick={() => openDuplicateItem(item)} className="text-xs underline text-green-700 hover:text-green-900">Copy</button>
                          {deletingItem === item ? (
                            <span className="flex items-center gap-1 text-xs">
                              <span className="text-gray-600">Delete?</span>
                              <button type="button" onClick={() => handleDeleteRow(item)} className="text-red-600 font-medium hover:underline">Yes</button>
                              <button type="button" onClick={() => setDeletingItem(null)} className="text-gray-500 hover:underline">No</button>
                            </span>
                          ) : (
                            <button type="button" onClick={() => setDeletingItem(item)} className="text-xs text-gray-400 hover:text-red-500" title="Delete promotion">🗑</button>
                          )}
                          <LastEdited item={item} />
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </td>
            </tr>
          ) : null}
        </React.Fragment>
      );
    });
  }

  // Brands on deal for one retailer, with the EDLP/EDLC filter applied at the promo-group level.
  function visibleBrandGroupsOf(group: RetailerGroup) {
    return group.brandGroups.map((bg) => ({
      ...bg,
      promoGroups: hideEdlp ? bg.promoGroups.filter((pg) => !isEdlpEdlcGroup(pg)) : bg.promoGroups,
    })).filter((bg) => bg.promoGroups.length > 0);
  }

  function renderRetailerGroups(groups: RetailerGroup[]) {
    return groups.map((group) => {
      const visibleBrandGroups = visibleBrandGroupsOf(group);

      // If all promo groups are EDLP/EDLC, skip this retailer entirely
      if (hideEdlp && visibleBrandGroups.length === 0) return null;

      const promoCount = visibleBrandGroups.reduce((sum, bg) => sum + bg.promoGroups.length, 0);
      const visibleRows = visibleBrandGroups.flatMap((bg) => bg.promoGroups.flatMap((pg) => pg.rows));
      const skuCount = uniqueSkuCount(visibleRows);
      const brandCount = visibleBrandGroups.length;
      const isOpen = retailerPanelOpen && panelRetailerKey === group.key;
      return (
        <tr
          key={group.key}
          className={`group cursor-pointer transition-colors hover:bg-[#e6f7f3] ${isOpen ? "bg-[#e6f7f3]" : "bg-white"}`}
          style={{ borderBottom: "1px solid #e2e8f0" }}
          onClick={() => {
            setPanelRetailerKey(group.key);
            // Open the brand's promotions right away on the brand tab (or when there's only one brand).
            const bgs = visibleBrandGroupsOf(group);
            if (embedded || bgs.length === 1) {
              setExpandedBrands((prev) => ({ ...prev, ...Object.fromEntries(bgs.map((b) => [b.key, true])) }));
            }
            setRetailerPanelOpen(true);
          }}
        >
          <td className="px-4 py-3" style={{ borderLeft: isOpen ? "3px solid #78f5cd" : "3px solid transparent" }}>
            <div className="font-semibold" style={{ color: "#123b52" }}>{group.retailer_banner || group.retailer_name}</div>
            {group.distributors.length > 0 ? (
              <div className="mt-1 flex flex-wrap gap-1">
                {group.distributors.map((d) => (
                  <span key={d} className="rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide" style={{ background: "#f1f5f9", color: "#475569" }}>{d}</span>
                ))}
              </div>
            ) : null}
          </td>
          <td className="px-4 py-3">
            <div className="flex items-baseline gap-1.5">
              <span className="text-lg font-bold leading-none" style={{ color: "#0D9488" }}>{promoCount}</span>
              <span className="text-sm" style={{ color: "#123b52" }}>Promotion{promoCount === 1 ? "" : "s"}</span>
            </div>
            <div className="mt-0.5 text-xs text-muted-foreground">{skuCount} SKU{skuCount === 1 ? "" : "s"}</div>
          </td>
          {!embedded && (
            <td className="px-4 py-3">
              <div className="text-sm font-medium" style={{ color: "#123b52" }}>{brandCount} Brand{brandCount === 1 ? "" : "s"}</div>
            </td>
          )}
          <td className="w-28 px-4 py-3 text-right">
            <span className="inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-semibold transition group-hover:opacity-100" style={{ background: "#123b52", color: "#fff" }}>
              View
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6" /></svg>
            </span>
          </td>
        </tr>
      );
    });
  }

  // After a brand (or promotion) in the side panel opens, scroll just enough to show
  // everything under it — e.g. the last brand's promotions below the fold.
  function scrollPanelCardIntoView(key: string) {
    setTimeout(() => {
      const el = document.querySelector(`[data-panel-card="${CSS.escape(key)}"]`);
      el?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }, 60);
  }

  // Slide-in panel (from the right) listing the brands on deal for the clicked retailer.
  // Same colours as the All Brands side panel. Each brand expands to its promotions.
  function renderRetailerPanel() {
    const group = panelRetailerKey ? retailerGroups.find((g) => g.key === panelRetailerKey) ?? null : null;
    const visibleBrandGroups = group ? visibleBrandGroupsOf(group) : [];
    const promoCount = visibleBrandGroups.reduce((sum, bg) => sum + bg.promoGroups.length, 0);
    const close = () => setRetailerPanelOpen(false);
    return (
      <>
        <div
          onClick={close}
          className={`fixed inset-0 z-40 bg-black/30 transition-opacity duration-300 ${retailerPanelOpen ? "opacity-100" : "pointer-events-none opacity-0"}`}
          aria-hidden="true"
        />
        <aside
          role="dialog"
          aria-label={group ? `${group.retailer_banner || group.retailer_name} promotions` : "Retailer promotions"}
          className={`fixed right-0 top-0 z-40 flex h-full w-full max-w-2xl flex-col border-l border-border bg-card shadow-2xl transition-transform duration-300 ease-out ${retailerPanelOpen ? "translate-x-0" : "translate-x-full"}`}
        >
          <div className="flex items-start gap-3 px-5 py-4" style={{ background: "#123b52" }}>
            <div className="min-w-0 flex-1">
              <div className="text-[11px] font-medium uppercase tracking-wide" style={{ color: "#78f5cd" }}>Brands on Deal</div>
              <div className="truncate text-lg font-semibold text-white">{group ? group.retailer_banner || group.retailer_name : ""}</div>
              {group ? (
                <div className="text-xs text-white/70">
                  {visibleBrandGroups.length} Brand{visibleBrandGroups.length === 1 ? "" : "s"} · {promoCount} Promotion{promoCount === 1 ? "" : "s"}
                  {group.distributors.length > 0 ? ` · ${group.distributors.join(" · ")}` : ""}
                </div>
              ) : null}
            </div>
            <button
              type="button"
              onClick={close}
              title="Close"
              aria-label="Close"
              className="flex h-8 w-8 items-center justify-center rounded-md text-xl leading-none text-white transition hover:bg-white/15"
            >
              ×
            </button>
          </div>
          <div className="flex-1 overflow-y-auto px-5 py-4">
            {group && visibleBrandGroups.length === 0 ? <p className="text-sm text-muted-foreground">No promotions to show.</p> : null}
            {group ? (
              <div className="space-y-3">
          {visibleBrandGroups.map((brandGroup) => {
            const brandPromoCount = brandGroup.promoGroups.length;
            const brandSkuCount = uniqueSkuCount(brandGroup.promoGroups.flatMap((pg) => pg.rows));
            const hasAnyOiLoaded = brandGroup.promoGroups.some((pg) => pg.rows.some((item) => distributorOiKeys.has([(item.brand_name || "").toLowerCase(), item.promo_year, item.promo_month].join("||"))));
            return (
              <div key={brandGroup.key} className="border rounded bg-white" data-panel-card={brandGroup.key}>
                <button type="button" className="w-full text-left p-3 hover:bg-gray-50" aria-expanded={!!expandedBrands[brandGroup.key]} onClick={(e) => { e.stopPropagation(); if (!expandedBrands[brandGroup.key]) scrollPanelCardIntoView(brandGroup.key); setExpandedBrands((prev) => ({ ...prev, [brandGroup.key]: !prev[brandGroup.key] })); }}>
                  <div className="flex items-start justify-between gap-4">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-semibold" style={{ color: "#123b52" }}>{brandGroup.brand_name}</span>
                        <span className="flex h-5 w-5 items-center justify-center rounded" style={{ background: "#78f5cd", color: "#123b52" }} aria-hidden="true">
                          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round"
                            className={`transition-transform ${expandedBrands[brandGroup.key] ? "rotate-180" : ""}`}>
                            <path d="M6 9l6 6 6-6" />
                          </svg>
                        </span>
                      </div>
                      <div className="text-xs text-gray-500 mt-1">{brandPromoCount} Promotion{brandPromoCount === 1 ? "" : "s"} • {brandSkuCount} SKU{brandSkuCount === 1 ? "" : "s"}</div>
                    </div>
                    {hasAnyOiLoaded ? <span className="inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] text-green-700 border-green-300 bg-green-50">✓ OI loaded</span> : null}
                  </div>
                </button>
                {expandedBrands[brandGroup.key] ? (
                  <div className="mx-3 mb-3 space-y-2 rounded-lg p-2" style={{ background: "#eef3f6", borderLeft: "3px solid #78f5cd" }}>
                    {brandGroup.promoGroups.map((promoGroup) => {
                      const promoSkuCount = uniqueSkuCount(promoGroup.rows);
                      const hasOiLoaded = promoGroup.rows.some((item) => distributorOiKeys.has([(item.brand_name || "").toLowerCase(), item.promo_year, item.promo_month].join("||")));
                      return (
                        <div key={promoGroup.key} className="border rounded bg-white" data-panel-card={promoGroup.key}>
                          <div className="flex items-start">
                            <button type="button" className="flex-1 text-left p-3 hover:bg-gray-50" onClick={(e) => { e.stopPropagation(); if (!expandedPromoGroups[promoGroup.key]) scrollPanelCardIntoView(promoGroup.key); setExpandedPromoGroups((prev) => ({ ...prev, [promoGroup.key]: !prev[promoGroup.key] })); }}>
                              <div className="font-medium">{monthLabel(promoGroup.promo_month)} {promoGroup.promo_year} — {promoGroup.promo_name || promoGroup.promo_type}</div>
                              <div className="text-xs text-gray-500 mt-1 flex items-center gap-2">
                                <span>{promoSkuCount} SKU{promoSkuCount === 1 ? "" : "s"} • {promoGroup.promo_status}</span>
                                {hasOiLoaded ? <span className="inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] text-green-700 border-green-300 bg-green-50">✓ OI loaded</span> : null}
                              </div>
                              <div className="text-xs text-gray-500">Runs: {prettyDate(promoGroup.start_date)} → {prettyDate(promoGroup.end_date)}</div>
                              <div className="text-xs text-gray-500 mt-1">TPR Type: {promoGroup.promo_type}</div>
                              {promoGroup.promo_text_raw ? <div className="text-xs text-gray-500 mt-1">{promoGroup.promo_text_raw}</div> : null}
                            </button>
                            {(role === "admin" || role === "rep") && (
                              <div className="flex items-center gap-3 pr-3 pt-3" onClick={(e) => e.stopPropagation()}>
                                {deletingPromoGroupKey === promoGroup.key ? (
                                  <span className="flex items-center gap-1 text-xs whitespace-nowrap">
                                    <span className="text-gray-600">Delete all {promoSkuCount} SKU{promoSkuCount === 1 ? "" : "s"}?</span>
                                    <button type="button" onClick={() => handleDeletePromoGroup(promoGroup, brandGroup.brand_name, group.retailer_name)} className="text-red-600 font-medium hover:underline">Yes</button>
                                    <button type="button" onClick={() => setDeletingPromoGroupKey(null)} className="text-gray-500 hover:underline">No</button>
                                  </span>
                                ) : (
                                  <>
                                    <button type="button" onClick={() => openGroupEdit(promoGroup, brandGroup.brand_name, group.retailer_name)} className="text-xs underline text-blue-600 hover:text-blue-800" title={`Edit shared fields for all ${promoSkuCount} SKUs in this promotion`}>Edit</button>
                                    <button type="button" onClick={() => openDuplicateGroup(promoGroup, brandGroup, group)} className="text-xs underline text-green-700 hover:text-green-900" title="Duplicate this promotion to a new month">Copy</button>
                                    <button type="button" onClick={() => setDeletingPromoGroupKey(promoGroup.key)} className="text-gray-400 hover:text-red-500" title="Delete all SKUs in this promotion">🗑</button>
                                  </>
                                )}
                              </div>
                            )}
                          </div>
                          {expandedPromoGroups[promoGroup.key] ? (
                            <div className="px-3 pb-3 space-y-2">
                              {promoGroup.rows.map((item) => (
                                <div key={item.id} className="border rounded p-3 bg-gray-50">
                                  <div className="font-medium">{item.sku_description}</div>
                                  {item.unit_upc ? <div className="text-xs text-gray-500">UPC: {item.unit_upc}</div> : null}
                                  {item.cultivate_rep ? <div className="text-xs text-gray-500">Rep: {item.cultivate_rep}</div> : null}
                                  {item.promo_type ? <div className="text-xs text-gray-500">TPR Type: {item.promo_type}</div> : null}
                                  {discountLabel(item) ? <div className="text-xs text-gray-500">Discount: {discountLabel(item)}</div> : null}
                                  <div className="text-xs text-gray-500">Runs: {prettyDate(item.start_date)} → {prettyDate(item.end_date)}</div>
                                  {item.notes ? <div className="text-xs text-gray-500 mt-1">Notes: {item.notes}</div> : null}
                                  {(role === "admin" || role === "rep") && (
                                    <div className="mt-2 flex items-center gap-3">
                                      <button type="button" onClick={() => openEdit(item)} className="text-xs underline text-blue-600 hover:text-blue-800">Edit</button>
                                      <button type="button" onClick={() => openDuplicateItem(item)} className="text-xs underline text-green-700 hover:text-green-900">Copy</button>
                                      {deletingItem === item ? (
                                        <span className="flex items-center gap-1 text-xs">
                                          <span className="text-gray-600">Delete?</span>
                                          <button type="button" onClick={() => handleDeleteRow(item)} className="text-red-600 font-medium hover:underline">Yes</button>
                                          <button type="button" onClick={() => setDeletingItem(null)} className="text-gray-500 hover:underline">No</button>
                                        </span>
                                      ) : (
                                        <button type="button" onClick={() => setDeletingItem(item)} className="text-xs text-gray-400 hover:text-red-500" title="Delete promotion">🗑</button>
                                      )}
                                      <LastEdited item={item} />
                                    </div>
                                  )}
                                </div>
                              ))}
                            </div>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                ) : null}
              </div>
            );
          })}
              </div>
            ) : null}
          </div>
        </aside>
      </>
    );
  }

  // ── Render: matrix view ────────────────────────────────────────────────────

  // "New Style" export (CSV): laid out like the shared Promo Matrix sheet. Uses the
  // same filters as the matrix; the Distributor section is always included.
  // Export file name: "{Brand Name}_{Year}_Promo", or "All Brands_…" with no brand filter.
  function exportFileName(ext: "csv" | "xlsx") {
    const brand = brandFilter === "all" ? "All Brands" : brandFilter.replace(/[/\\:*?"<>|]+/g, "").trim() || "All Brands";
    return `${brand}_${calYear}_Promo.${ext}`;
  }

  // Rows for the "By Distributor and Retailer" tab and the New Style export.
  // Uses every filter in use, so the exports contain only what's filtered.
  const groupedMatrixRows = useMemo(() => {
    const base = (r: PromotionRow) =>
      r.promo_year === calYear &&
      passesMonthScope(r, monthFilter, scopeFilter) &&
      (retailerFilter === "all" || r.retailer_name === retailerFilter) &&
      (!hideEdlp || !isEdlpEdlc(r)) &&
      matchesBrand(r) &&
      (statusFilter === "all" || r.promo_status === statusFilter) &&
      (repFilter === "all" || (r.cultivate_rep || "") === repFilter) &&
      (!distributorFilter.length || distributorFilter.includes(rowDistributor(r)));
    return {
      distributorRows: [
        ...promotionsActive
          .filter((r) => base(r) && isDistributorRow(r))
          .map((r) => ({ ...r, distributor: distributorOf(r) })),
        // Store promos that go through UNFI are also listed under UNFI, with the
        // store name in front ("Raleys: …"). They stay under their store too.
        ...promotionsActive
          .filter((r) => base(r) && !isDistributorRow(r) && /^(unfi|united natural foods)\b/i.test((r.distributor || "").trim()))
          .map((r) => ({ ...r, distributor: "UNFI", cell_prefix: r.retailer_banner?.trim() || r.retailer_name || "" })),
      ],
      retailerRows: promotionsActive.filter((r) => base(r) && !isDistributorRow(r)),
    };
  }, [promotionsActive, calYear, hideEdlp, brandFilter, matchesBrand, retailerFilter, statusFilter, repFilter, distributorFilter, monthFilter, scopeFilter]);
  const brandLabel = brandFilter === "all" ? "All Brands" : brandFilter;

  // Filters in use, shown as chips under the toolbar and in the export title.
  const activeFilters: { key: string; label: string; clear: () => void }[] = [
    ...(!embedded && brandFilter !== "all" ? [{ key: "brand", label: `Brand: ${brandFilter}`, clear: () => setBrandFilter("all") }] : []),
    ...(retailerFilter !== "all" ? [{ key: "retailer", label: `Retailer: ${retailerFilter}`, clear: () => setRetailerFilter("all") }] : []),
    ...distributorFilter.map((d) => ({ key: `dist-${d}`, label: `Distributor: ${d}`, clear: () => setDistributorFilter((prev) => prev.filter((x) => x !== d)) })),
    ...(monthFilter !== "all" ? [{ key: "month", label: `Month: ${monthLabel(Number(monthFilter))}`, clear: () => setMonthFilter("all") }] : []),
    ...(statusFilter !== "all" ? [{ key: "status", label: `Status: ${statusFilter}`, clear: () => setStatusFilter("all") }] : []),
    ...(scopeFilter !== "all" ? [{ key: "scope", label: `Scope: ${scopeFilter === "distributor" ? "Distributor" : "Retailer"}`, clear: () => setScopeFilter("all") }] : []),
    ...(repFilter !== "all" ? [{ key: "rep", label: `Rep: ${repFilter}`, clear: () => setRepFilter("all") }] : []),
  ];
  // e.g. "Distributor: UNFI · Month: Jun" — the brand is already in the title.
  const filterSummary = activeFilters.filter((f) => f.key !== "brand").map((f) => f.label).join(" · ");

  const [styledExporting, setStyledExporting] = useState(false);
  async function exportStyled() {
    const { distributorRows, retailerRows } = groupedMatrixRows;
    const opts = {
      brandLabel: filterSummary ? `${brandLabel} (${filterSummary})` : brandLabel,
      year: calYear,
      distributorRows,
      retailerRows,
      fileName: exportFileName("xlsx"),
    };
    setStyledExporting(true);
    try {
      await exportPromoMatrixExcel(opts);
    } catch (e) {
      alert(`Export failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setStyledExporting(false);
    }
  }

  // "Old Style" export: the original flat layout, saved as CSV.
  function exportToExcel() {
    const MONTH_LABELS = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
    const EMPTY_MONTHS = Array(12).fill("") as string[];
    const wsData: string[][] = [["Distributor / Retailer", "Brand", "SKU", "Unit UPC", ...MONTH_LABELS]];

    if (showOis && oiMatrixData.length > 0) {
      for (const dist of oiMatrixData) {
        wsData.push([`— ${dist.distributorName} OIs —`, "", "", "", ...EMPTY_MONTHS]);
        for (const brand of dist.brands) {
          for (const skuRow of brand.skus) {
            wsData.push([
              dist.distributorName,
              brand.brandName,
              skuRow.sku,
              skuRow.upc ?? "",
              ...Array.from({ length: 12 }, (_: unknown, i: number) => (skuRow.months[i + 1] ?? []).join(" / ")),
            ]);
          }
        }
      }
      if (matrixData.length > 0) {
        wsData.push(["— Retailer Activations —", "", "", "", ...EMPTY_MONTHS]);
      }
    }

    for (const retailer of matrixData) {
      for (const brand of retailer.brands) {
        for (const skuRow of brand.skus) {
          wsData.push([
            retailer.displayName,
            brand.brandName,
            skuRow.sku,
            skuRow.upc ?? "",
            ...Array.from({ length: 12 }, (_: unknown, i: number) => (skuRow.months[i + 1] ?? []).join(" / ")),
          ]);
        }
      }
    }

    const ws = XLSX.utils.aoa_to_sheet(wsData);
    ws["!freeze"] = { xSplit: 4, ySplit: 1 };
    ws["!cols"] = [{ wch: 28 }, { wch: 24 }, { wch: 40 }, { wch: 16 }, ...Array.from({ length: 12 }, () => ({ wch: 18 }))];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, `Promo Matrix ${calYear}`);
    XLSX.writeFile(wb, exportFileName("csv"), { bookType: "csv" });
  }

  function renderMatrix() {
    const MONTHS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
    // Retailer / Brand / SKU are narrow; long names wrap onto a second line instead of widening the column.
    const RETAILER_W = 130;
    const BRAND_W = 170;
    const SKU_W = 180;
    const UPC_W = 130;

    const OI_HDR = "#3d2b0e";
    const OI_SECTION_HDR = "#5c3d12";

    function renderSkuRows(
      brands: { brandName: string; skus: { sku: string; upc: string | null; months: Record<number, string[]> }[] }[],
      groupKey: string,
      bg: string,
      isFirstGroup: boolean,
      totalSkus: number,
      firstColContent: React.ReactNode
    ) {
      return brands.flatMap((brand, brandIdx) =>
        brand.skus.map((skuRow, skuIdx) => {
          const isFirstRow = brandIdx === 0 && skuIdx === 0;
          return (
            <tr
              key={`${groupKey}__${brand.brandName}__${skuRow.sku}__${brandIdx}__${skuIdx}`}
              style={{
                background: bg,
                borderTop: isFirstRow && !isFirstGroup ? "2px solid var(--border)" : undefined,
              }}
            >
              {isFirstRow && (
                <td
                  rowSpan={totalSkus}
                  className="px-3 py-2 font-semibold text-foreground align-middle sticky left-0"
                  style={{ background: bg, zIndex: 1, borderRight: "1px solid var(--border)" }}
                >
                  <div className="leading-snug break-words" style={{ width: RETAILER_W - 24 }}>{firstColContent}</div>
                </td>
              )}
              {skuIdx === 0 && (
                <td
                  rowSpan={brand.skus.length}
                  className="px-3 py-2 text-muted-foreground align-middle sticky"
                  style={{ background: bg, left: RETAILER_W, zIndex: 1, borderRight: "1px solid var(--border)" }}
                >
                  <div className="leading-snug break-words" style={{ width: BRAND_W - 24 }}>{brand.brandName}</div>
                </td>
              )}
              <td
                className="px-3 py-2 text-muted-foreground align-middle sticky"
                style={{ background: bg, left: RETAILER_W + BRAND_W, zIndex: 1, borderRight: "1px solid var(--border)" }}
              >
                <div className="leading-snug break-words" style={{ width: SKU_W - 24 }}>{skuRow.sku}</div>
              </td>
              <td
                className="px-3 py-2 text-muted-foreground align-middle sticky"
                style={{ background: bg, left: RETAILER_W + BRAND_W + SKU_W, zIndex: 1, borderRight: "1px solid var(--border)", whiteSpace: "nowrap" }}
              >
                {skuRow.upc ?? ""}
              </td>
              {MONTHS.map((m) => {
                const texts = skuRow.months[m];
                return (
                  <td key={m} className="px-3 py-2 text-center align-middle" style={{ borderBottom: "1px solid var(--border)" }}>
                    {texts && texts.length > 0 ? (
                      <span className="text-foreground leading-snug">{texts.join(" / ")}</span>
                    ) : (
                      <span className="text-muted-foreground/30">—</span>
                    )}
                  </td>
                );
              })}
            </tr>
          );
        })
      );
    }

    function renderTableHead(firstColLabel: string, hdrBg: string) {
      return (
        <thead>
          <tr style={{ background: hdrBg }}>
            <th className="px-3 py-2 text-left align-middle font-semibold whitespace-nowrap sticky left-0 top-0" style={{ background: hdrBg, color: "rgba(255,255,255,0.8)", zIndex: 4 }}>
              {firstColLabel}
            </th>
            <th className="px-3 py-2 text-left align-middle font-semibold whitespace-nowrap sticky top-0" style={{ background: hdrBg, color: "rgba(255,255,255,0.8)", left: RETAILER_W, zIndex: 4 }}>
              Brand
            </th>
            <th className="px-3 py-2 text-left align-middle font-semibold whitespace-nowrap sticky top-0" style={{ background: hdrBg, color: "rgba(255,255,255,0.8)", left: RETAILER_W + BRAND_W, zIndex: 4 }}>
              SKU
            </th>
            <th className="px-3 py-2 text-left align-middle font-semibold whitespace-nowrap sticky top-0" style={{ background: hdrBg, color: "rgba(255,255,255,0.8)", left: RETAILER_W + BRAND_W + SKU_W, zIndex: 4 }}>
              Unit UPC
            </th>
            {MONTHS.map((m) => (
              <th key={m} className="px-3 py-2 text-center align-middle font-semibold whitespace-nowrap sticky top-0" style={{ background: hdrBg, color: "rgba(255,255,255,0.8)", zIndex: 2 }}>
                {monthLabel(m)}
              </th>
            ))}
          </tr>
        </thead>
      );
    }

    return (
      <div className="space-y-4">
        {/* Matrix sub-tabs */}
        <div role="tablist" className="flex gap-2 border-b" style={{ borderColor: "var(--border)" }}>
          {([["raw", "Raw View"], ["grouped", "By Distributor and Retailer"]] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={matrixTab === key}
              onClick={() => setMatrixTab(key)}
              className="-mb-px border-b-2 px-3 pb-2 text-sm font-medium transition-colors"
              style={
                matrixTab === key
                  ? { borderColor: "var(--foreground)", color: "var(--foreground)" }
                  : { borderColor: "transparent", color: "var(--muted-foreground)" }
              }
            >
              {label}
            </button>
          ))}
        </div>

        {matrixTab === "grouped" ? (
          <PromoMatrixGrouped
            brandLabel={brandLabel}
            year={calYear}
            distributorRows={groupedMatrixRows.distributorRows}
            retailerRows={groupedMatrixRows.retailerRows}
          />
        ) : (<>
        {/* Distributor OI section */}
        {(showOis || role === "client") && oiMatrixData.length > 0 && (
          <div className="overflow-auto rounded-xl border" style={{ borderColor: "#7c5a2e", maxHeight: "72vh" }}>
            <table className="text-xs" style={{ minWidth: "max-content", width: "100%", borderCollapse: "collapse" }}>
              <colgroup>
                <col style={{ width: RETAILER_W, minWidth: RETAILER_W }} />
                <col style={{ width: BRAND_W, minWidth: BRAND_W }} />
                <col style={{ width: SKU_W, minWidth: SKU_W }} />
                <col style={{ width: UPC_W, minWidth: UPC_W }} />
                {MONTHS.map((m) => <col key={m} style={{ minWidth: 110 }} />)}
              </colgroup>
              {renderTableHead("Distributor", OI_HDR)}
              <tbody>
                {oiMatrixData.map((dist, dIdx) => {
                  const bg = dIdx % 2 === 0 ? "var(--card)" : "var(--secondary)";
                  const totalSkus = dist.brands.reduce((sum, b) => sum + b.skus.length, 0);
                  return (
                    <React.Fragment key={dist.distributorName}>
                      <tr style={{ background: OI_SECTION_HDR }}>
                        <td
                          colSpan={16}
                          className="px-4 py-1 text-xs font-bold tracking-wide sticky left-0"
                          style={{ background: OI_SECTION_HDR, color: "rgba(255, 210, 120, 0.9)", zIndex: 1 }}
                        >
                          {dist.distributorName} OIs
                        </td>
                      </tr>
                      {renderSkuRows(dist.brands, dist.distributorName, bg, dIdx === 0, totalSkus, dist.distributorName)}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Retailer activations section */}
        {matrixData.length === 0 ? (
          <p className="text-sm text-muted-foreground">No retailer promotions found for {calYear}.</p>
        ) : (
          <div className="overflow-auto rounded-xl border border-border" style={{ maxHeight: "72vh" }}>
            <table className="text-xs" style={{ minWidth: "max-content", width: "100%", borderCollapse: "collapse" }}>
              <colgroup>
                <col style={{ width: RETAILER_W, minWidth: RETAILER_W }} />
                <col style={{ width: BRAND_W, minWidth: BRAND_W }} />
                <col style={{ width: SKU_W, minWidth: SKU_W }} />
                <col style={{ width: UPC_W, minWidth: UPC_W }} />
                {MONTHS.map((m) => <col key={m} style={{ minWidth: 110 }} />)}
              </colgroup>
              {renderTableHead("Retailer", "#1e3a4a")}
              <tbody>
                {matrixData.map((retailer, rIdx) => {
                  const bg = rIdx % 2 === 0 ? "var(--card)" : "var(--secondary)";
                  const totalSkus = retailer.brands.reduce((sum, b) => sum + b.skus.length, 0);
                  return (
                    <React.Fragment key={retailer.displayName}>
                      {renderSkuRows(retailer.brands, retailer.displayName, bg, rIdx === 0, totalSkus, retailer.displayName)}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        </>)}
      </div>
    );
  }

  // ── JSX ────────────────────────────────────────────────────────────────────


  const subNavBrand = brandIdParam ? allBrands.find((b) => b.id === brandIdParam) ?? null : null;

  const filterControls = (
    <>
        {!embedded && (
          <FilterCombo compact width="w-full" value={brandFilter} onSelect={setBrandFilter} allLabel="All Brands"
            options={brands.map((b) => ({ value: b, label: b }))} />
        )}
        <FilterCombo compact width="w-full" value={retailerFilter} onSelect={setRetailerFilter} allLabel="All Retailers"
          options={retailers.map((r) => ({ value: r, label: r }))} />
        <div className="w-full text-xs [&_button]:h-8 [&_button]:py-1">
          <MultiSelect
            options={distributors.map((d) => ({ value: d, label: d }))}
            selected={distributorFilter}
            onChange={setDistributorFilter}
            placeholder="All Distributors"
            searchPlaceholder="Search distributors…"
            noun="distributors"
            allLabel="All Distributors"
          />
        </div>
        <FilterCombo compact width="w-full" value={monthFilter} onSelect={setMonthFilter} allLabel="All Months"
          options={Array.from({ length: 12 }, (_, i) => i + 1).map((m) => ({ value: String(m), label: monthLabel(m) }))} />
        <FilterCombo compact width="w-full" value={statusFilter} onSelect={setStatusFilter} allLabel="All Statuses"
          options={statuses.map((st) => ({ value: st, label: st }))} />
        <FilterCombo compact width="w-full" value={scopeFilter} onSelect={setScopeFilter} allLabel="All Scopes"
          options={[{ value: "retailer", label: "Retailer" }, { value: "distributor", label: "Distributor" }]} />
        {(role === "admin" || role === "rep") && (
          <FilterCombo compact width="w-full" value={repFilter} onSelect={setRepFilter} allLabel="All Reps"
            options={reps.map((r) => ({ value: r, label: r }))} />
        )}
    </>
  );

  // Brand-tab toolbar icon; its name shows right under it on hover.
  const toolIcon = (title: string, onClick: () => void, path: React.ReactNode, disabled?: boolean) => (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={title}
      className="group relative flex h-8 w-8 items-center justify-center rounded-md transition hover:opacity-90 disabled:opacity-50"
      style={{ background: "#123b52", color: "#fff" }}
    >
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{path}</svg>
      <span role="tooltip" className="pointer-events-none absolute left-1/2 top-full z-40 mt-1.5 -translate-x-1/2 whitespace-nowrap rounded-md px-2 py-1 text-[11px] font-medium opacity-0 shadow-md transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100" style={{ background: "#123b52", color: "#fff" }}>{title}</span>
    </button>
  );

  return (
    <div className={embedded ? "space-y-6" : "p-6 space-y-6"}>
      {/* Brand sub-nav (old /promotions?brand= links; the brand tab uses the shared header) */}
      {subNavBrand && !embedded && (
        <div className="flex gap-2 text-sm flex-wrap">
          <Link href={`/brands/${subNavBrand.id}`} className="px-3 py-1.5 rounded border hover:bg-gray-50">
            Overview
          </Link>
          <Link href={`/brands/${subNavBrand.id}/retailers`} className="px-3 py-1.5 rounded border hover:bg-gray-50">
            Retailers
          </Link>
          <Link href={`/brands/${subNavBrand.id}/products`} className="px-3 py-1.5 rounded border hover:bg-gray-50">
            Products
          </Link>
          <Link href={`/brands/${subNavBrand.id}/category-review`} className="px-3 py-1.5 rounded border hover:bg-gray-50">
            Category Review
          </Link>
          <span className="px-3 py-1.5 rounded border text-white" style={{ background: "var(--foreground)" }}>
            Promotions
          </span>
        </div>
      )}

      {/* Brand tab: compact toolbar — Matrix / List switch, then icons with hover names */}
      {!embedded && <h1 className="text-3xl font-bold text-foreground">Promotions</h1>}
      {(
        <div className="flex flex-wrap items-center gap-2">
          <div role="radiogroup" aria-label="View" className="mr-1 inline-flex items-center gap-0.5 rounded-md p-0.5" style={{ background: "#e2e8f0", border: "1px solid #c9d4dc" }}>
            {(["matrix", "list"] as const).map((m) => (
              <button
                key={m}
                type="button"
                role="radio"
                aria-checked={viewMode === m}
                onClick={() => setViewMode(m)}
                className="rounded px-3.5 py-1 text-sm font-semibold capitalize transition"
                style={viewMode === m ? { background: "#123b52", color: "#78f5cd" } : { background: "transparent", color: "#334155" }}
              >
                {m}
              </button>
            ))}
          </div>
          {/* All filters in one drop-down behind a filter icon; the badge counts filters in use */}
          {(() => {
            const inUse = [retailerFilter, monthFilter, statusFilter, scopeFilter, repFilter].filter((v) => v !== "all").length + (distributorFilter.length ? 1 : 0);
            const clearAll = () => { setRetailerFilter("all"); setDistributorFilter([]); setMonthFilter("all"); setStatusFilter("all"); setScopeFilter("all"); setRepFilter("all"); };
            return (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setFiltersOpen((o) => !o)}
                  aria-label="Filters"
                  aria-expanded={filtersOpen}
                  className="group relative flex h-8 w-8 items-center justify-center rounded-md transition hover:opacity-90"
                  style={filtersOpen || inUse ? { background: "#0d9488", color: "#fff" } : { background: "#123b52", color: "#fff" }}
                >
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 5h18l-7 8.5V19l-4 2v-7.5z" /></svg>
                  {inUse > 0 && <span className="absolute -top-1.5 -right-1.5 rounded-full px-1 text-[9px] font-bold" style={{ background: "#78f5cd", color: "#123b52" }}>{inUse}</span>}
                  {!filtersOpen && <span role="tooltip" className="pointer-events-none absolute left-1/2 top-full z-40 mt-1.5 -translate-x-1/2 whitespace-nowrap rounded-md px-2 py-1 text-[11px] font-medium opacity-0 shadow-md transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100" style={{ background: "#123b52", color: "#fff" }}>Filters</span>}
                </button>
                {/* Filters pop-over, opening to the right of the icon */}
                {filtersOpen && (
                  <>
                    <div className="fixed inset-0 z-30" onClick={() => setFiltersOpen(false)} aria-hidden="true" />
                    <div role="dialog" aria-label="Filters" className="absolute left-full top-0 z-40 ml-2 w-64 space-y-2 rounded-lg border border-border bg-card p-3 shadow-lg"
                      onKeyDown={(e) => { if (e.key === "Escape") setFiltersOpen(false); }}>
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold uppercase tracking-wide" style={{ color: "#123b52" }}>Filters</span>
                        {inUse > 0 && <button type="button" onClick={clearAll} className="text-xs underline text-muted-foreground hover:text-foreground">Clear all</button>}
                      </div>
                      {filterControls}
                    </div>
                  </>
                )}
              </div>
            );
          })()}
          {/* Clickable years, then the EDLP/EDLC tick box */}
          {years.length > 0 && (
            <div role="radiogroup" aria-label="Year" className="ml-1 flex items-center gap-1">
              {years.map((y) => (
                <button
                  key={y}
                  type="button"
                  role="radio"
                  aria-checked={calYear === y}
                  onClick={() => setCalYear(y)}
                  className="h-8 rounded-md px-2.5 text-sm font-semibold transition"
                  style={calYear === y ? { background: "#123b52", color: "#78f5cd" } : { background: "transparent", color: "#475569", border: "1px solid #c9d4dc" }}
                >
                  {y}
                </button>
              ))}
            </div>
          )}
          <label className="ml-1 flex items-center gap-1.5 text-xs text-muted-foreground cursor-pointer select-none whitespace-nowrap">
            <input type="checkbox" checked={hideEdlp} onChange={(e) => setHideEdlp(e.target.checked)} />
            Hide EDLP/EDLC
          </label>
          {(role === "admin" || role === "rep") && viewMode === "matrix" && (
            <label className="ml-1 flex items-center gap-1.5 text-xs text-muted-foreground cursor-pointer select-none whitespace-nowrap">
              <input type="checkbox" checked={showOis} onChange={(e) => setShowOis(e.target.checked)} />
              Show OIs
            </label>
          )}
          <div className="ml-auto flex items-center gap-1.5">
          {(role === "admin" || role === "rep") && (
            <>
              {toolIcon("Add promotion", () => openAddPromotion(null), <path d="M12 5v14M5 12h14" />)}
              {toolIcon("Bulk add", () => setBulkAddOpen(true), <><rect x="3" y="3" width="7" height="7" rx="1" /><rect x="14" y="3" width="7" height="7" rx="1" /><rect x="3" y="14" width="7" height="7" rx="1" /><path d="M17.5 14v7M14 17.5h7" /></>)}
              {role === "admin" && toolIcon(syncingStatuses ? "Syncing…" : "Sync statuses", handleSyncStatuses,
                <><path d="M21 12a9 9 0 0 1-15.5 6.2L3 16" /><path d="M3 12a9 9 0 0 1 15.5-6.2L21 8" /><path d="M21 3v5h-5" /><path d="M3 21v-5h5" /></>, syncingStatuses)}
            </>
          )}
            {/* Export (same choices as the matrix Export button) */}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  disabled={styledExporting}
                  data-tour="promos-export"
                  aria-label="Export"
                  className="group relative flex h-8 w-8 items-center justify-center rounded-md transition hover:opacity-90 disabled:opacity-50"
                  style={{ background: "#123b52", color: "#fff" }}
                >
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3v12" /><path d="m7 10 5 5 5-5" /><path d="M5 21h14" /></svg>
                  <span role="tooltip" className="pointer-events-none absolute left-1/2 top-full z-40 mt-1.5 -translate-x-1/2 whitespace-nowrap rounded-md px-2 py-1 text-[11px] font-medium opacity-0 shadow-md transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100" style={{ background: "#123b52", color: "#fff" }}>{styledExporting ? "Exporting…" : "Export"}</span>
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => exportToExcel()}>Export to CSV (Old Style)</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => exportStyled()}>Export to Excel (New Style)</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
      )}

      {/* What's filtered: one chip per filter in use, × removes it */}
      {activeFilters.length > 0 && (
        <div className="-mt-3 flex flex-wrap items-center gap-1.5 text-xs">
          <span className="font-medium text-muted-foreground">Filtered by:</span>
          {activeFilters.map((f) => (
            <span key={f.key} className="inline-flex items-center gap-1 rounded-full py-0.5 pl-2.5 pr-1 font-medium"
              style={{ background: "#e3f8f0", color: "#123b52", border: "1px solid #b8ead8" }}>
              {f.label}
              <button type="button" onClick={f.clear} aria-label={`Remove ${f.label}`}
                className="flex h-4 w-4 items-center justify-center rounded-full hover:bg-white/70">×</button>
            </span>
          ))}
          {activeFilters.length > 1 && (
            <button type="button" className="ml-1 font-medium text-muted-foreground underline hover:text-foreground"
              onClick={() => { activeFilters.forEach((f) => f.clear()); }}>
              Clear all
            </button>
          )}
        </div>
      )}

      {status ? <div className="text-sm text-red-600">{status}</div> : null}

      {/* ── Inline edit modal ────────────────────────────────────────────── */}
      {editingRow && editForm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40" onClick={() => { setEditingRow(null); setEditForm(null); }}>
          <div className="relative w-full max-w-[min(96vw,1800px)] mx-4 rounded-xl border border-border bg-card shadow-xl p-6 space-y-4 max-h-[90vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold">Edit Promotion</h2>
              <button type="button" onClick={() => { setEditingRow(null); setEditForm(null); }} className="text-muted-foreground hover:text-foreground">✕</button>
            </div>
            {editError && <div className="text-sm text-red-600">{editError}</div>}
            <EditSheet cols={[
              { label: "Brand", width: 180, required: true, node: (
                <select className={EDIT_CELL} value={editForm.brand_id} onChange={(e) => setEditForm((f) => f ? { ...f, brand_id: e.target.value } : f)}>
                  <option value="">Select brand</option>
                  {allBrands.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                </select>) },
              { label: "Retailer", width: 180, node: (
                <input className={EDIT_CELL} value={editForm.retailer_name} onChange={(e) => setEditForm((f) => f ? { ...f, retailer_name: e.target.value } : f)} />) },
              { label: "Distributor", width: 140, node: (
                <input className={EDIT_CELL} value={editForm.distributor} onChange={(e) => setEditForm((f) => f ? { ...f, distributor: e.target.value } : f)} />) },
              { label: "SKU", width: 220, node: (
                <input className={EDIT_CELL} value={editForm.sku_description} onChange={(e) => setEditForm((f) => f ? { ...f, sku_description: e.target.value } : f)} />) },
              { label: "UPC", width: 130, node: (
                <input className={EDIT_CELL} value={editForm.unit_upc} onChange={(e) => setEditForm((f) => f ? { ...f, unit_upc: e.target.value } : f)} />) },
              { label: "Rep", width: 150, node: (
                <select className={EDIT_CELL} value={editForm.cultivate_rep} onChange={(e) => setEditForm((f) => f ? { ...f, cultivate_rep: e.target.value } : f)}>
                  <option value="">—</option>
                  {withCurrent(repProfiles.map((r) => r.full_name), editForm.cultivate_rep).map((v) => <option key={v} value={v}>{v}</option>)}
                </select>) },
              { label: "Promo Type", width: 120, node: (
                <select className={EDIT_CELL} value={editForm.promo_type} onChange={(e) => setEditForm((f) => f ? { ...f, promo_type: e.target.value } : f)}>
                  <option value="">—</option>
                  {withCurrent(PROMO_TYPE_OPTIONS, editForm.promo_type).map((v) => <option key={v} value={v}>{v}</option>)}
                </select>) },
              { label: "Promo Name", width: 120, node: (
                <select className={EDIT_CELL} value={editForm.promo_name} onChange={(e) => setEditForm((f) => f ? { ...f, promo_name: e.target.value } : f)}>
                  <option value="">—</option>
                  {withCurrent(PROMO_NAME_OPTIONS, editForm.promo_name).map((v) => <option key={v} value={v}>{v}</option>)}
                </select>) },
              { label: "Status", width: 120, node: (
                <select className={EDIT_CELL} value={editForm.promo_status} onChange={(e) => setEditForm((f) => f ? { ...f, promo_status: e.target.value } : f)}>
                  {withCurrent(["planned","submitted","live","completed"], editForm.promo_status).map((v) => <option key={v} value={v}>{v}</option>)}
                </select>) },
              { label: "Year", width: 90, node: (
                <select className={EDIT_CELL} value={editForm.promo_year} onChange={(e) => setEditForm((f) => f ? { ...f, promo_year: e.target.value } : f)}>
                  {withCurrent(YEAR_OPTIONS.map((o) => o.value), editForm.promo_year).map((v) => <option key={v} value={v}>{v}</option>)}
                </select>) },
              { label: "Month", width: 120, node: (
                <select className={EDIT_CELL} value={editForm.promo_month} onChange={(e) => setEditForm((f) => f ? { ...f, promo_month: e.target.value } : f)}>
                  {Array.from({ length: 12 }, (_, i) => <option key={i + 1} value={String(i + 1)}>{monthLabelLong(i + 1)}</option>)}
                </select>) },
              { label: "Start Date", width: 140, node: (
                <input type="date" className={EDIT_CELL} value={editForm.start_date} onChange={(e) => setEditForm((f) => f ? { ...f, start_date: e.target.value } : f)} />) },
              { label: "End Date", width: 140, node: (
                <input type="date" className={EDIT_CELL} value={editForm.end_date} onChange={(e) => setEditForm((f) => f ? { ...f, end_date: e.target.value } : f)} />) },
              { label: "Discount %", width: 90, node: (
                <input type="number" step="0.01" className={EDIT_CELL} value={editForm.discount_percent} onChange={(e) => setEditForm((f) => f ? { ...f, discount_percent: e.target.value } : f)} />) },
              { label: "Discount $", width: 90, node: (
                <input type="number" step="0.01" className={EDIT_CELL} value={editForm.discount_amount} onChange={(e) => setEditForm((f) => f ? { ...f, discount_amount: e.target.value } : f)} />) },
              { label: "Promo Text", width: 220, node: (
                <input className={EDIT_CELL} value={editForm.promo_text_raw} onChange={(e) => setEditForm((f) => f ? { ...f, promo_text_raw: e.target.value } : f)} />) },
              { label: "Notes", width: 220, node: (
                <input className={EDIT_CELL} value={editForm.notes} onChange={(e) => setEditForm((f) => f ? { ...f, notes: e.target.value } : f)} />) },
            ]} />
            <div className="flex items-center gap-3 pt-2">
              <button type="button" onClick={handleSaveEdit} disabled={editSaving} className="px-4 py-2 rounded text-sm font-medium text-white disabled:opacity-50" style={{ background: "var(--foreground)" }}>
                {editSaving ? "Saving…" : "Save Changes"}
              </button>
              <button type="button" onClick={() => { setEditingRow(null); setEditForm(null); }} className="px-4 py-2 rounded text-sm border border-border text-muted-foreground hover:text-foreground">
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Bulk group edit modal — edits shared fields for every SKU in a promo group */}
      {groupEditing && groupEditForm && groupEditInitial && (() => {
        const close = closeGroupEdit;
        const { pg, brandName, retailerName } = groupEditing;
        const skuCount = uniqueSkuCount(pg.rows);
        // Top "All SKUs" row: changing a field fills it into every promotion row below
        // (blank / "(varies)" leaves each row's own value).
        const set = (k: keyof GroupEditForm, v: string) => {
          setGroupEditForm((f) => f ? { ...f, [k]: v } : f);
          if (v !== "" || k === "promo_name" || k === "cultivate_rep") {
            // Only ticked rows take the top-row value; unticked rows go back to their own value.
            setGroupRows((rows) => Object.fromEntries(Object.entries(rows).map(([id, r]) =>
              [id, groupTicked.has(id) ? { ...r, [k]: v } : r])));
          }
        };
        const toggleTick = (id: string, on: boolean) => setGroupTicked((t) => { const n = new Set(t); if (on) n.add(id); else n.delete(id); return n; });
        const allTicked = pg.rows.length > 0 && pg.rows.every((r) => groupTicked.has(r.id));
        const noneTicked = groupTicked.size === 0;
        const topChanged = !!groupEditForm && !!groupEditInitial
          && (Object.keys(groupEditForm) as Array<keyof GroupEditForm>).some((k) => groupEditForm[k] !== groupEditInitial[k]);
        // What will change, per promotion (for the review step).
        const FIELD_LABEL: Record<keyof GroupEditForm, string> = {
          promo_year: "Year", promo_month: "Month", cultivate_rep: "Rep", distributor: "Distributor", promo_name: "Promo Name",
          promo_type: "Type", promo_status: "Status", start_date: "Start", end_date: "End", discount_percent: "Discount %",
          discount_amount: "Discount $", promo_text_raw: "Promo Text", notes: "Notes",
        };
        const changeList = pg.rows.map((r) => {
          const a = groupRows[r.id], b = groupRowsInitial[r.id];
          const diffs = a && b ? (Object.keys(a) as Array<keyof GroupEditForm>).filter((k) => a[k] !== b[k])
            .map((k) => ({ label: FIELD_LABEL[k], from: k === "promo_month" ? monthLabel(Number(b[k])) : b[k], to: k === "promo_month" ? monthLabel(Number(a[k])) : a[k] })) : [];
          return { row: r, diffs };
        }).filter((c) => c.diffs.length > 0);
        const setRow = (id: string, k: keyof GroupEditForm, v: string) =>
          setGroupRows((rows) => ({ ...rows, [id]: { ...rows[id], [k]: v } }));
        const changedCount = Object.keys(groupRows).filter((id) => {
          const a = groupRows[id], b = groupRowsInitial[id];
          return !!a && !!b && (Object.keys(a) as Array<keyof GroupEditForm>).some((k) => a[k] !== b[k]);
        }).length;
        const cell = "border px-0 align-middle";
        const cellStyle = { borderColor: "var(--border)" };
        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40" onClick={close}>
            <div className="relative w-full max-w-[min(96vw,1800px)] mx-4 rounded-xl border border-border bg-card shadow-xl p-6 space-y-4 max-h-[90vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
              <div>
                <div className="flex items-center justify-between">
                  <h2 className="text-lg font-semibold">Edit Promotion Group</h2>
                  <button type="button" onClick={close} className="text-muted-foreground hover:text-foreground">✕</button>
                </div>
                <div className="text-xs text-muted-foreground mt-1">
                  {brandName} · {retailerName} · {monthLabel(pg.promo_month)} {pg.promo_year} · {skuCount} SKU{skuCount === 1 ? "" : "s"}
                </div>
                <div className="text-xs text-muted-foreground mt-0.5">
                  Top row: change a field to apply it to the ticked SKUs below (unticked ones keep their values). Or edit any row on its own. Only changed rows are saved.
                </div>
              </div>

              {groupEditError && <div className="text-sm text-red-600">{groupEditError}</div>}
              {noneTicked && (
                <div className="rounded-md px-3 py-2 text-sm" style={{ background: "#fef3c7", color: "#92400e", border: "1px solid #fcd34d" }}>
                  ⚠ No SKUs are ticked, so changes in the top row won&apos;t apply to any promotion. Tick at least one SKU below, or edit rows one by one.
                </div>
              )}

              <EditSheet cols={[
                { label: "Promo Name", width: 130, node: (
                  <select className={EDIT_CELL} value={groupEditForm.promo_name} onChange={(e) => set("promo_name", e.target.value)}>
                    <option value="">{groupEditVaries.promo_name ? "(varies)" : "—"}</option>
                    {withCurrent(PROMO_NAME_OPTIONS, groupEditForm.promo_name).map((v) => <option key={v} value={v}>{v}</option>)}
                  </select>) },
                { label: "Promo Type", width: 120, node: (
                  <select className={EDIT_CELL} value={groupEditForm.promo_type} onChange={(e) => set("promo_type", e.target.value)}>
                    {groupEditVaries.promo_type && <option value="">(varies)</option>}
                    {withCurrent(PROMO_TYPE_OPTIONS, groupEditForm.promo_type).map((v) => <option key={v} value={v}>{v}</option>)}
                  </select>) },
                { label: "Status", width: 120, node: (
                  <select className={EDIT_CELL} value={groupEditForm.promo_status} onChange={(e) => set("promo_status", e.target.value)}>
                    {groupEditVaries.promo_status && <option value="">(varies)</option>}
                    {withCurrent(["planned","submitted","live","completed"], groupEditForm.promo_status).map((v) => <option key={v} value={v}>{v}</option>)}
                  </select>) },
                { label: "Rep", width: 150, node: (
                  <select className={EDIT_CELL} value={groupEditForm.cultivate_rep} onChange={(e) => set("cultivate_rep", e.target.value)}>
                    <option value="">{groupEditVaries.cultivate_rep ? "(varies)" : "—"}</option>
                    {withCurrent(repProfiles.map((r) => r.full_name), groupEditForm.cultivate_rep).map((v) => <option key={v} value={v}>{v}</option>)}
                  </select>) },
                { label: "Distributor", width: 140, node: (
                  <input className={EDIT_CELL} value={groupEditForm.distributor} placeholder={groupEditVaries.distributor ? "(varies)" : ""} onChange={(e) => set("distributor", e.target.value)} />) },
                { label: "Year", width: 90, node: (
                  <select className={EDIT_CELL} value={groupEditForm.promo_year} onChange={(e) => set("promo_year", e.target.value)}>
                    {withCurrent(YEAR_OPTIONS.map((o) => o.value), groupEditForm.promo_year).map((v) => <option key={v} value={v}>{v}</option>)}
                  </select>) },
                { label: "Month", width: 120, node: (
                  <select className={EDIT_CELL} value={groupEditForm.promo_month} onChange={(e) => set("promo_month", e.target.value)}>
                    {Array.from({ length: 12 }, (_, i) => <option key={i + 1} value={String(i + 1)}>{monthLabelLong(i + 1)}</option>)}
                  </select>) },
                { label: "Start Date", width: 140, node: (
                  <input type="date" className={EDIT_CELL} value={groupEditForm.start_date} onChange={(e) => set("start_date", e.target.value)} />) },
                { label: "End Date", width: 140, node: (
                  <input type="date" className={EDIT_CELL} value={groupEditForm.end_date} onChange={(e) => set("end_date", e.target.value)} />) },
                { label: pg.promo_type === "Distributor OI" ? "Discount % (OI)" : "Discount %", width: 100, node: (
                  <input type="number" step="0.01" className={EDIT_CELL} value={groupEditForm.discount_percent} placeholder={groupEditVaries.discount_percent ? "(varies)" : ""} onChange={(e) => set("discount_percent", e.target.value)} />) },
                { label: "Discount $", width: 100, node: (
                  <input type="number" step="0.01" className={EDIT_CELL} value={groupEditForm.discount_amount} placeholder={groupEditVaries.discount_amount ? "(varies)" : ""} onChange={(e) => set("discount_amount", e.target.value)} />) },
                { label: "Promo Text", width: 220, node: (
                  <input className={EDIT_CELL} value={groupEditForm.promo_text_raw} placeholder={groupEditVaries.promo_text_raw ? "(varies)" : ""} onChange={(e) => set("promo_text_raw", e.target.value)} />) },
                { label: "Notes", width: 220, node: (
                  <input className={EDIT_CELL} value={groupEditForm.notes} placeholder={groupEditVaries.notes ? "(varies)" : ""} onChange={(e) => set("notes", e.target.value)} />) },
              ]} />
              {Object.values(groupEditVaries).some(Boolean) && (
                <div className="text-xs text-muted-foreground">&quot;(varies)&quot; means the SKUs have different values. Leave it blank to keep each SKU&apos;s own value.</div>
              )}

              {/* Every promotion in the group, editable row by row */}
              <div>
                <div className="mb-1.5 text-sm font-semibold">Promotions ({pg.rows.length}) · <span className="font-normal text-muted-foreground">{groupTicked.size} ticked</span></div>
                <div className="overflow-x-auto rounded-md border" style={{ borderColor: "var(--border)" }}>
                  <table className="border-collapse text-[13px] table-fixed" style={{ width: 1760 }}>
                    <thead>
                      <tr className="bg-muted text-left">
                        <th className="border px-2 h-[30px] text-center" style={{ ...cellStyle, width: 40 }}>
                          <input type="checkbox" className="h-4 w-4 cursor-pointer accent-teal-700" checked={allTicked} aria-label="Tick all SKUs"
                            title={allTicked ? "Untick all" : "Tick all"}
                            onChange={(e) => setGroupTicked(e.target.checked ? new Set(pg.rows.map((r) => r.id)) : new Set())} />
                        </th>
                        {[["SKU", 260], ["Type", 110], ["Promo Name", 130], ["Status", 110], ["Rep", 150], ["Start Date", 140], ["End Date", 140],
                          [pg.promo_type === "Distributor OI" ? "Disc % (OI)" : "Discount %", 100], ["Discount $", 100], ["Promo Text", 240], ["Notes", 240]].map(([label, w]) => (
                          <th key={label as string} className="border px-2 h-[30px] font-semibold" style={{ ...cellStyle, width: w as number }}>{label}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {pg.rows.map((r) => {
                        const f = groupRows[r.id];
                        if (!f) return null;
                        const init = groupRowsInitial[r.id];
                        const changed = !!init && (Object.keys(f) as Array<keyof GroupEditForm>).some((k) => f[k] !== init[k]);
                        return (
                          <tr key={r.id} style={changed ? { background: "rgba(120,245,205,0.15)" } : !groupTicked.has(r.id) ? { opacity: 0.7 } : undefined}>
                            <td className="border px-2 py-1 text-center align-middle" style={cellStyle}>
                              <input type="checkbox" className="h-4 w-4 cursor-pointer accent-teal-700" checked={groupTicked.has(r.id)}
                                aria-label={`Apply top-row changes to ${r.sku_description}`}
                                onChange={(e) => toggleTick(r.id, e.target.checked)} />
                            </td>
                            <td className="border px-2 py-1 align-middle" style={cellStyle}>
                              <div className="truncate font-medium" title={r.sku_description}>{r.sku_description}</div>
                              {r.unit_upc && <div className="text-[11px] text-muted-foreground">UPC {r.unit_upc}</div>}
                            </td>
                            <td className={cell} style={cellStyle}>
                              <select className={EDIT_CELL} value={f.promo_type} onChange={(e) => setRow(r.id, "promo_type", e.target.value)}>
                                {withCurrent(PROMO_TYPE_OPTIONS, f.promo_type).map((v) => <option key={v} value={v}>{v}</option>)}
                              </select>
                            </td>
                            <td className={cell} style={cellStyle}>
                              <select className={EDIT_CELL} value={f.promo_name} onChange={(e) => setRow(r.id, "promo_name", e.target.value)}>
                                <option value="">—</option>
                                {withCurrent(PROMO_NAME_OPTIONS, f.promo_name).map((v) => <option key={v} value={v}>{v}</option>)}
                              </select>
                            </td>
                            <td className={cell} style={cellStyle}>
                              <select className={EDIT_CELL} value={f.promo_status} onChange={(e) => setRow(r.id, "promo_status", e.target.value)}>
                                {withCurrent(["planned", "submitted", "live", "completed"], f.promo_status).map((v) => <option key={v} value={v}>{v}</option>)}
                              </select>
                            </td>
                            <td className={cell} style={cellStyle}>
                              <select className={EDIT_CELL} value={f.cultivate_rep} onChange={(e) => setRow(r.id, "cultivate_rep", e.target.value)}>
                                <option value="">—</option>
                                {withCurrent(repProfiles.map((p) => p.full_name), f.cultivate_rep).map((v) => <option key={v} value={v}>{v}</option>)}
                              </select>
                            </td>
                            <td className={cell} style={cellStyle}>
                              <input type="date" className={EDIT_CELL} value={f.start_date} onChange={(e) => setRow(r.id, "start_date", e.target.value)} />
                            </td>
                            <td className={cell} style={cellStyle}>
                              <input type="date" className={EDIT_CELL} value={f.end_date} onChange={(e) => setRow(r.id, "end_date", e.target.value)} />
                            </td>
                            <td className={cell} style={cellStyle}>
                              <input type="number" step="0.01" className={EDIT_CELL} value={f.discount_percent} onChange={(e) => setRow(r.id, "discount_percent", e.target.value)} />
                            </td>
                            <td className={cell} style={cellStyle}>
                              <input type="number" step="0.01" className={EDIT_CELL} value={f.discount_amount} onChange={(e) => setRow(r.id, "discount_amount", e.target.value)} />
                            </td>
                            <td className={cell} style={cellStyle}>
                              <input className={EDIT_CELL} value={f.promo_text_raw} onChange={(e) => setRow(r.id, "promo_text_raw", e.target.value)} />
                            </td>
                            <td className={cell} style={cellStyle}>
                              <input className={EDIT_CELL} value={f.notes} onChange={(e) => setRow(r.id, "notes", e.target.value)} />
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
              <div className="flex items-center gap-3 pt-2">
                <button type="button" onClick={() => {
                    if (changeList.length === 0) {
                      setGroupEditError(topChanged && noneTicked ? "No SKUs are ticked, so nothing changed. Tick SKUs or edit rows first." : "Nothing changed yet.");
                      return;
                    }
                    setGroupEditError("");
                    setGroupConfirming(true);
                  }} disabled={groupEditSaving} className="px-4 py-2 rounded text-sm font-medium text-white disabled:opacity-50" style={{ background: "var(--foreground)" }}>
                  {groupEditSaving ? "Saving…" : changedCount ? `Save ${changedCount} changed promotion${changedCount === 1 ? "" : "s"}` : "Save"}
                </button>
                <button type="button" onClick={close} className="px-4 py-2 rounded text-sm border border-border text-muted-foreground hover:text-foreground">Cancel</button>
              </div>

              {/* Review step: what will change, before saving */}
              {groupConfirming && (
                <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40" onClick={() => { if (!groupEditSaving) setGroupConfirming(false); }}>
                  <div className="w-full max-w-2xl mx-4 max-h-[80vh] overflow-y-auto rounded-xl border border-border bg-card p-5 shadow-xl space-y-3" onClick={(e) => e.stopPropagation()}>
                    <h3 className="text-base font-semibold">Save these changes?</h3>
                    <div className="text-xs text-muted-foreground">
                      {changeList.length} of {pg.rows.length} promotion{pg.rows.length === 1 ? "" : "s"} will change.
                      {pg.rows.length - changeList.length > 0 && ` ${pg.rows.length - changeList.length} stay as they are.`}
                    </div>
                    {noneTicked && topChanged && (
                      <div className="rounded-md px-3 py-2 text-xs" style={{ background: "#fef3c7", color: "#92400e", border: "1px solid #fcd34d" }}>
                        ⚠ No SKUs are ticked, so the top-row changes aren&apos;t included. Only the rows you edited one by one are saved.
                      </div>
                    )}
                    <ul className="space-y-2">
                      {changeList.map(({ row, diffs }) => (
                        <li key={row.id} className="rounded-md border px-3 py-2 text-sm" style={{ borderColor: "var(--border)" }}>
                          <div className="font-medium">{row.sku_description}{row.unit_upc ? <span className="ml-1 text-xs font-normal text-muted-foreground">· {row.unit_upc}</span> : null}</div>
                          <ul className="mt-1 space-y-0.5 text-xs">
                            {diffs.map((d) => (
                              <li key={d.label}>
                                <span className="font-semibold">{d.label}:</span>{" "}
                                <span className="text-muted-foreground line-through">{d.from || "—"}</span> → <span className="font-medium">{d.to || "—"}</span>
                              </li>
                            ))}
                          </ul>
                        </li>
                      ))}
                    </ul>
                    <div className="flex justify-end gap-2 pt-1">
                      <button type="button" disabled={groupEditSaving} onClick={() => setGroupConfirming(false)}
                        className="px-4 py-2 rounded text-sm border border-border text-muted-foreground hover:text-foreground">Go back</button>
                      <button type="button" disabled={groupEditSaving} onClick={async () => { await handleSaveGroupEdit(); setGroupConfirming(false); }}
                        className="px-4 py-2 rounded text-sm font-medium text-white disabled:opacity-50" style={{ background: "var(--foreground)" }}>
                        {groupEditSaving ? "Saving…" : `Yes, save ${changeList.length}`}
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        );
      })()}

      {/* Bulk builder */}
      <AddPromotionSheet
        open={addOpen}
        onOpenChange={setAddOpen}
        initial={addInitial}
        brandOptions={brandOptions}
        promoTypeOptions={promoTypeOptions}
        promoNameOptions={promoNameOptions}
        statusOptions={STATUS_OPTIONS}
        repOptions={repOptions}
        yearOptions={YEAR_OPTIONS}
        defaultYear={DEFAULT_PROMO_YEAR}
        onSaved={(count, summary) => afterPromosAdded(`${count} promotion${count !== 1 ? "s" : ""} saved`, summary)}
      />
      <BulkAddSheet
        open={bulkAddOpen}
        onOpenChange={setBulkAddOpen}
        brandOptions={brandOptions}
        promoTypeOptions={promoTypeOptions}
        promoNameOptions={promoNameOptions}
        statusOptions={STATUS_OPTIONS}
        repOptions={repOptions}
        yearOptions={YEAR_OPTIONS}
        defaultYear={DEFAULT_PROMO_YEAR}
        onSaved={(count) => afterPromosAdded("Promotions saved", `${count} promotion${count !== 1 ? "s" : ""} added`)}
      />
      {bulkToast && (
        <div role="status" className="fixed bottom-5 right-5 z-50 max-w-sm rounded-lg px-4 py-3 text-sm shadow-lg"
          style={{ background: "var(--foreground)", color: "var(--background)" }}>
          <div className="font-semibold">✓ {bulkToast.title}</div>
          <div className="mt-0.5 opacity-80">{bulkToast.detail}</div>
        </div>
      )}


      {loading ? (
        <div className="text-sm text-muted-foreground">Loading promotions…</div>
      ) : viewMode === "matrix" ? (
        renderMatrix()
      ) : (
        <>
          {role === "client" && (
            <section>
              <p className="text-sm text-gray-500 mb-4">Distributor base support by brand and month.</p>
              <table className="w-full text-sm border rounded-xl">
                <tbody>{renderDistributorGroups(distributorGroups)}</tbody>
              </table>
            </section>
          )}
          <section>
            <h2 className="text-xl font-semibold mb-2">Retailer Activations</h2>
            <p className="text-sm text-gray-500 mb-4">Retailer-specific promotions by account, brand, month, and assortment.</p>
            <div className="overflow-auto rounded-xl" style={{ border: "2px solid #123b52", maxHeight: "72vh" }}>
              <table className="w-full text-sm">
                <thead className="sticky top-0 z-10">
                  <tr style={{ background: "#123b52", color: "#fff" }}>
                    <th className="px-4 py-2.5 text-left text-xs font-semibold uppercase tracking-wide">Retailer</th>
                    <th className="px-4 py-2.5 text-left text-xs font-semibold uppercase tracking-wide">Promotions</th>
                    {!embedded && <th className="px-4 py-2.5 text-left text-xs font-semibold uppercase tracking-wide">Brands on Deal</th>}
                    <th className="px-4 py-2.5" />
                  </tr>
                </thead>
                <tbody>{renderRetailerGroups(retailerGroups)}</tbody>
              </table>
            </div>
            {renderRetailerPanel()}
          </section>
        </>
      )}
    </div>
  );
}

export default function PromotionsPage() {
  return (
    <Suspense>
      <PromotionsInner />
    </Suspense>
  );
}
