"use client";

import React, { useEffect, useMemo, useRef, useState, Suspense } from "react";
import { supabase } from "@/lib/supabaseClient";
import { Combobox } from "@/components/ui/combobox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import * as XLSX from "xlsx";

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
type RetailerOption = { id: string; name: string; banner: string | null; distributor: string | null };
// `key` uniquely identifies a row; several SKUs can share a UPC.
type SkuOption = { key: string; upc: string; sku_description: string };

type BulkForm = {
  promo_type: string;
  promo_status: string;
  promo_scope: "retailer" | "distributor";
  start_date: string;
  end_date: string;
  discount_percent: string;
  discount_amount: string;
  promo_name: string;
  notes: string;
  cultivate_rep: string;
  promo_month: string;
  promo_year: string;
};

// Bulk edit at the promotion-group level. Fields here are the union of the
// group's shared key columns (promo_name, promo_type, start/end date) plus
// the non-key fields users want to write to every SKU at once (discount,
// status, notes, promo_text). Strings throughout — coerced on save.
type GroupEditForm = {
  promo_year: string;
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
const SCOPE_OPTIONS = [
  { value: "retailer", label: "Retailer" },
  { value: "distributor", label: "Distributor" },
];
// Two years back through two years ahead of the current year (2024–2028 in 2026).
const CURRENT_YEAR = new Date().getFullYear();
const DEFAULT_PROMO_YEAR = "2027";
const YEAR_OPTIONS = [
  { value: "", label: "— Year —" },
  ...[-2, -1, 0, 1, 2].map((d) => ({ value: String(CURRENT_YEAR + d), label: String(CURRENT_YEAR + d) })),
];

// Column headers for the sheet-style Bulk Promo Builder details table (step 4).
// Widths are percentages of the full table width (they add up to 100).
const SHEET_HEADERS: { label: string; width: string; required?: boolean }[] = [
  { label: "Promo Type", width: "11%", required: true },
  { label: "Promo Name", width: "16%" },
  { label: "Status", width: "11%" },
  { label: "Scope", width: "11%" },
  { label: "Rep", width: "18%" },
  { label: "Promo Year", width: "11%", required: true },
  { label: "Discount %", width: "11%" },
  { label: "Discount $", width: "11%" },
];

const EMPTY_BULK_FORM: BulkForm = {
  promo_type: "TPR",
  promo_status: "", // no default: the user picks a status in step 4
  promo_scope: "retailer",
  start_date: "",
  end_date: "",
  discount_percent: "",
  discount_amount: "",
  promo_name: "",
  notes: "",
  cultivate_rep: "",
  promo_month: "",
  promo_year: DEFAULT_PROMO_YEAR, // new promos default to 2027 (planning year)
};

const PROMO_TYPE_OPTIONS = ["EDLP","EDLC","Ad","Display","Demo","TPR","Digital","Other"] as const;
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

async function fetchAllRows<T>(query: any): Promise<T[]> {
  const pageSize = 1000;
  let from = 0;
  let allRows: T[] = [];
  while (true) {
    const { data, error } = await query.range(from, from + pageSize - 1);
    if (error) throw error;
    const rows = (data ?? []) as T[];
    allRows = allRows.concat(rows);
    if (rows.length < pageSize) break;
    from += pageSize;
  }
  return allRows;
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
    retailerName === "distributor oi"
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
    const key = [row.distributor || "Distributor Program", row.promo_year, row.promo_month, row.brand_name].join("||");
    if (!grouped.has(key)) {
      grouped.set(key, { key, distributor: row.distributor || "Distributor Program", brand_name: row.brand_name, promo_year: row.promo_year, promo_month: row.promo_month, promo_name: row.promo_name, promo_type: row.promo_type, promo_status: row.promo_status, start_date: row.start_date, end_date: row.end_date, promo_text_raw: row.promo_text_raw, rows: [] });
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
  const brandIdParam = searchParams.get("brand");
  const addParam = searchParams.get("add");

  const [role, setRole] = useState<Role>(null);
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
  const [yearFilter, setYearFilter] = useState("all");
  const [brandFilter, setBrandFilter] = useState("all");
  const [retailerFilter, setRetailerFilter] = useState("all");
  const [monthFilter, setMonthFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [repFilter, setRepFilter] = useState("all");
  const [scopeFilter, setScopeFilter] = useState("all");
  const [hideEdlp, setHideEdlp] = useState(true); // Feature 1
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
  const [syncingStatuses, setSyncingStatuses] = useState(false);

  // View mode (Feature 3)
  const [viewMode, setViewMode] = useState<"list" | "matrix">("matrix");
  const [calYear, setCalYear] = useState<number>(new Date().getFullYear());

  // Bulk builder (Feature 2)
  const [allBrands, setAllBrands] = useState<BrandOption[]>([]);
  const [repProfiles, setRepProfiles] = useState<{ id: string; full_name: string }[]>([]);
  const [bulkOpen, setBulkOpen] = useState(false);
  // Single SKU mode: same builder, but step 3 picks exactly one SKU.
  const [bulkSingle, setBulkSingle] = useState(false);
  const [bulkStep, setBulkStep] = useState<1 | 2 | 3 | 4>(1);
  const [bulkBrandId, setBulkBrandId] = useState("");
  const [bulkBrandName, setBulkBrandName] = useState("");
  const [bulkBrandUpcs, setBulkBrandUpcs] = useState<string[]>([]);
  const [bulkRetailerId, setBulkRetailerId] = useState("");
  const [bulkRetailerName, setBulkRetailerName] = useState("");
  const [bulkRetailerBanner, setBulkRetailerBanner] = useState<string | null>(null);
  const [bulkRetailerDistributor, setBulkRetailerDistributor] = useState<string | null>(null);
  const [bulkAvailableRetailers, setBulkAvailableRetailers] = useState<RetailerOption[]>([]);
  const [bulkSkus, setBulkSkus] = useState<SkuOption[]>([]);
  const [bulkSelected, setBulkSelected] = useState<Set<string>>(new Set());
  const [bulkForm, setBulkForm] = useState<BulkForm>(EMPTY_BULK_FORM);
  const [bulkSelectedMonths, setBulkSelectedMonths] = useState<Set<number>>(new Set());
  const [bulkSaving, setBulkSaving] = useState(false);
  const [bulkError, setBulkError] = useState("");
  const [bulkLoadingStep, setBulkLoadingStep] = useState(false);
  const [bulkConfirmOpen, setBulkConfirmOpen] = useState(false);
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

        // Fetch brands for bulk builder
        const { data: brandsData } = await supabase.from("brands").select("id,name").eq("archived", false).order("name");
        const brandsList = (brandsData as BrandOption[]) ?? [];
        setAllBrands(brandsList);

        // Fetch rep names for the cultivate_rep dropdown
        const { data: repRows } = await supabase.from("profiles").select("id,full_name").in("role", ["rep","admin"]).order("full_name");
        const repList = ((repRows ?? []) as { id: string; full_name: string }[]).filter((r) => r.full_name);
        setRepProfiles(repList);

        // Auto-apply brand filter when navigating from a brand dashboard
        if (brandIdParam) {
          const matched = brandsList.find((b) => b.id === brandIdParam);
          if (matched) setBrandFilter(matched.name);
        }

        let rows: PromotionRow[];
        if (nextRole === "client") {
          const { data: brandUsers } = await supabase.from("brand_users").select("brand_id").eq("user_id", uid);
          const brandIds = (brandUsers ?? []).map((r: any) => r.brand_id);
          if (brandIds.length === 0) { setPromotions([]); setLoading(false); return; }

          const clientRaw = await fetchAllRows<any>(
            supabase.from("promotions_stage").select("*")
              .in("brand_id", brandIds)
              .order("promo_year", { ascending: false })
              .order("promo_month", { ascending: true })
              .order("id", { ascending: true })
          );
          rows = clientRaw.map(normalizeStageRow).map(applyDisplayStatus);
        } else {
          const rawRows = await fetchAllRows<any>(
            supabase.from("promotions_stage").select("*")
              .order("promo_year", { ascending: false })
              .order("promo_month", { ascending: true })
              .order("id", { ascending: true })
          );
          rows = rawRows.map(normalizeStageRow).map(applyDisplayStatus);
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

  // ── Filter effect ──────────────────────────────────────────────────────────

  useEffect(() => {
    let rows = [...promotionsActive];
    if (brandFilter !== "all") rows = rows.filter((r) => r.brand_name === brandFilter);
    if (retailerFilter !== "all") rows = rows.filter((r) => r.retailer_name === retailerFilter);
    if (monthFilter !== "all") rows = rows.filter((r) => String(r.promo_month) === monthFilter);
    if (yearFilter !== "all") rows = rows.filter((r) => String(r.promo_year) === yearFilter);
    if (statusFilter !== "all") rows = rows.filter((r) => r.promo_status === statusFilter);
    if (repFilter !== "all") rows = rows.filter((r) => (r.cultivate_rep || "") === repFilter);
    if (scopeFilter === "distributor") rows = rows.filter(isDistributorRow);
    else if (scopeFilter === "retailer") rows = rows.filter((r) => !isDistributorRow(r));
    setFiltered(rows);
  }, [promotionsActive, brandFilter, retailerFilter, monthFilter, yearFilter, statusFilter, repFilter, scopeFilter]);

  // ── Filter options ─────────────────────────────────────────────────────────

  const brands = useMemo(() => [...new Set(promotionsActive.map((r) => r.brand_name).filter(Boolean))].sort(), [promotionsActive]);
  const retailers = useMemo(() => [...new Set(promotions.map((r) => r.retailer_name).filter(Boolean))].sort(), [promotions]);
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
        (!hideEdlp || !isEdlpEdlc(r)) &&
        (brandFilter === "all" || r.brand_name === brandFilter) &&
        (retailerFilter === "all" || r.retailer_name === retailerFilter) &&
        (statusFilter === "all" || r.promo_status === statusFilter) &&
        (repFilter === "all" || (r.cultivate_rep || "") === repFilter)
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
  }, [promotionsActive, calYear, hideEdlp, brandFilter, retailerFilter, statusFilter, repFilter]);

  const oiMatrixData = useMemo(() => {
    if (!showOis && role !== "client") return [];
    const rows = promotionsActive.filter(
      (r) =>
        r.promo_year === calYear &&
        isDistributorRow(r) &&
        (!hideEdlp || !isEdlpEdlc(r)) &&
        (brandFilter === "all" || r.brand_name === brandFilter) &&
        (statusFilter === "all" || r.promo_status === statusFilter) &&
        (repFilter === "all" || (r.cultivate_rep || "") === repFilter)
      // intentionally no retailerFilter — OIs are cross-retailer
    );

    const distMap = new Map<string, Map<string, Map<string, { upc: string | null; months: Record<number, string[]> }>>>();

    for (const row of rows) {
      const distName = (row.distributor || "Unknown Distributor").trim();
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
  }, [promotionsActive, calYear, showOis, role, hideEdlp, brandFilter, statusFilter, repFilter]);

  // allBrands is already limited to non-archived brands.
  // Typeable dropdown options for the step 4 details table. Same values as the old <select>s.
  const promoTypeOptions = useMemo(() => PROMO_TYPE_OPTIONS.map((v) => ({ value: v, label: v })), []);
  const promoNameOptions = useMemo(() => [{ value: "", label: "—" }, ...PROMO_NAME_OPTIONS.map((v) => ({ value: v, label: v }))], []);
  const repOptions = useMemo(() => [{ value: "", label: "— Select rep —" }, ...repProfiles.map((r) => ({ value: r.full_name, label: r.full_name }))], [repProfiles]);
  const brandOptions = useMemo(() => allBrands.map((b) => ({ value: b.id, label: b.name })), [allBrands]);
  // Show the banner, with the retailer name in parentheses when they differ,
  // so searching by either one works.
  const retailerOptions = useMemo(() => bulkAvailableRetailers.map((r) => {
    const banner = r.banner?.trim();
    const showBanner = !!banner && banner.toLowerCase() !== r.name.trim().toLowerCase();
    return { value: r.id, label: showBanner ? `${banner} (${r.name})` : r.name };
  }), [bulkAvailableRetailers]);

  // ── Bulk builder handlers (Feature 2) ──────────────────────────────────────

  async function handleBulkBrandSelect(brandId: string) {
    const brand = allBrands.find((b) => b.id === brandId);
    if (!brand) return;
    setBulkBrandId(brandId);
    setBulkBrandName(brand.name);
    setBulkLoadingStep(true);

    // All retailers — rep picks freely
    const { data: retailerRows } = await supabase
      .from("retailers")
      .select("id,name,banner,distributor")
      .order("name");
    setBulkAvailableRetailers((retailerRows as RetailerOption[]) ?? []);

    setBulkLoadingStep(false);
    setBulkStep(2);
  }

  async function handleBulkRetailerSelect(retailer: RetailerOption) {
    setBulkRetailerId(retailer.id);
    setBulkRetailerName(retailer.name);
    setBulkRetailerBanner(retailer.banner);
    setBulkRetailerDistributor(retailer.distributor);
    setBulkLoadingStep(true);

    // All SKUs for this brand — no authorization or status restriction
    const { data: bpData } = await supabase
      .from("brand_products")
      .select("id,retail_upc,description")
      .eq("brand_id", bulkBrandId)
      .neq("status", "archived")
      .order("description");

    const skus: SkuOption[] = ((bpData ?? []) as { id: string; retail_upc: string | null; description: string }[])
      .filter((p) => p.retail_upc)
      .map((p) => ({ key: String(p.id), upc: p.retail_upc!, sku_description: p.description }));

    setBulkSkus(skus);
    setBulkSelected(bulkSingle ? new Set() : new Set(skus.map((s) => s.key)));

    setBulkLoadingStep(false);
    setBulkStep(3);
  }

  // "Yes, Save" in the confirm dialog: run the existing save. On success close the
  // dialog and show a toast; on failure keep it open (bulkError shows inside it).
  async function confirmBulkSave() {
    const brand = bulkBrandName || "(empty)";
    const retailer = bulkRetailerBanner || bulkRetailerName || "(empty)";
    const skuCount = bulkSelected.size;
    const months = Array.from(bulkSelectedMonths).sort((a, b) => a - b).map(monthLabel).join(", ");
    const year = bulkForm.promo_year;
    const ok = await saveBulkPromos();
    if (!ok) return;
    setBulkConfirmOpen(false);
    setBulkToast({
      title: "Promo saved successfully",
      detail: `${brand} → ${retailer} · ${skuCount} SKU${skuCount !== 1 ? "s" : ""} · ${months} ${year}`,
    });
    if (bulkToastTimer.current) clearTimeout(bulkToastTimer.current);
    bulkToastTimer.current = setTimeout(() => setBulkToast(null), 5000);
  }

  // Returns true when the rows were saved, false on a validation or save error.
  async function saveBulkPromos(): Promise<boolean> {
    if (bulkSelected.size === 0) { setBulkError("Select at least one SKU."); return false; }
    if (!bulkForm.promo_type) { setBulkError("Promo type is required."); return false; }
    if (bulkSelectedMonths.size === 0) { setBulkError("Select at least one month."); return false; }
    if (!bulkForm.promo_year) { setBulkError("Promo year is required."); return false; }
    if (!bulkForm.promo_status) { setBulkError("Select a status."); return false; }
    // Brand must resolve to an active brand by id (Duplicate flows copy the id
    // from an old row, which may be blank or point at an archived brand).
    const bulkBrand = allBrands.find((b) => b.id === bulkBrandId);
    if (!bulkBrand) { setBulkError("This brand is archived or missing. Pick a brand first."); return false; }
    const hasSpecificDates = !!(bulkForm.start_date || bulkForm.end_date);
    if (hasSpecificDates && bulkSelectedMonths.size > 1) {
      setBulkError("Specific dates apply to a single month — select only one month, or clear Start/End dates for multi-month.");
      return false;
    }
    setBulkSaving(true);
    setBulkError("");

    const yearNum = parseInt(bulkForm.promo_year, 10);
    const selectedSkus = bulkSkus.filter((s) => bulkSelected.has(s.key));

    const insertRows: object[] = [];
    for (const month of Array.from(bulkSelectedMonths).sort((a, b) => a - b)) {
      const mm = String(month).padStart(2, "0");
      // Use rep-entered dates if provided; otherwise auto-compute first→last of month.
      const startDate = bulkForm.start_date || `${yearNum}-${mm}-01`;
      const lastDay = new Date(yearNum, month, 0).getDate();
      const endDate = bulkForm.end_date || `${yearNum}-${mm}-${String(lastDay).padStart(2, "0")}`;
      for (const sku of selectedSkus) {
        insertRows.push({
          brand_id: bulkBrand.id,
          brand_name: bulkBrand.name,
          retailer_name: bulkRetailerName,
          distributor: bulkRetailerDistributor,
          cultivate_rep: bulkForm.cultivate_rep || null,
          sku_description: sku.sku_description,
          unit_upc: sku.upc,
          promo_year: yearNum,
          promo_month: month,
          promo_name: bulkForm.promo_name.trim() || null,
          promo_type: bulkForm.promo_type.trim(),
          promo_status: bulkForm.promo_status,
          start_date: startDate,
          end_date: endDate,
          discount_percent: bulkForm.discount_percent ? parseFloat(bulkForm.discount_percent) : null,
          discount_amount: bulkForm.discount_amount ? parseFloat(bulkForm.discount_amount) : null,
          notes: bulkForm.notes.trim() || null,
        });
      }
    }

    const { error } = await supabase.from("promotions_stage").insert(insertRows);
    if (error) { setBulkError(error.message); setBulkSaving(false); return false; }

    // Reload promotions and close builder
    const reloadRaw = await fetchAllRows<any>(supabase.from("promotions_stage").select("*").order("promo_year", { ascending: false }).order("promo_month", { ascending: true }).order("id", { ascending: true }));
    setPromotions(reloadRaw.map(normalizeStageRow).map(applyDisplayStatus));
    setBulkOpen(false);
    setBulkStep(1);
    setBulkBrandId(""); setBulkBrandName(""); setBulkBrandUpcs([]);
    setBulkRetailerId(""); setBulkRetailerName(""); setBulkRetailerBanner(null); setBulkRetailerDistributor(null);
    setBulkAvailableRetailers([]); setBulkSkus([]); setBulkSelected(new Set());
    setBulkForm(EMPTY_BULK_FORM); setBulkSelectedMonths(new Set());
    setBulkSaving(false);
    return true;
  }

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
      promo_year: String(pg.promo_year),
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

    setGroupEditing({ pg, brandName, retailerName });
    setGroupEditForm(form);
    setGroupEditInitial({ ...form });
    setGroupEditVaries(varies);
    setGroupEditError("");
  }

  function openDuplicateGroup(pg: RetailerPromoGroup, brandGroup: RetailerBrandGroup, group: RetailerGroup) {
    const firstRow = pg.rows[0];
    if (!firstRow) return;
    const seenUpcs = new Set<string>();
    const skus: SkuOption[] = pg.rows
      .filter((r) => r.unit_upc && !seenUpcs.has(r.unit_upc!) && !!seenUpcs.add(r.unit_upc!))
      .map((r) => ({ key: r.unit_upc!, upc: r.unit_upc!, sku_description: r.sku_description || "" }));
    setBulkBrandId(firstRow.brand_id ?? "");
    setBulkBrandName(brandGroup.brand_name);
    setBulkRetailerId(firstRow.retailer_id ?? "");
    setBulkRetailerName(group.retailer_name);
    setBulkRetailerBanner(group.retailer_banner);
    setBulkRetailerDistributor(firstRow.distributor);
    setBulkSkus(skus);
    setBulkSelected(new Set(skus.map((s) => s.key)));
    setBulkSelectedMonths(new Set());
    setBulkForm({
      ...EMPTY_BULK_FORM,
      promo_type: pg.promo_type || "TPR",
      promo_name: pg.promo_name || "",
      promo_status: pg.promo_status || "planned",
      cultivate_rep: firstRow.cultivate_rep || "",
      discount_percent: firstRow.discount_percent != null ? String(firstRow.discount_percent) : "",
      discount_amount: firstRow.discount_amount != null ? String(firstRow.discount_amount) : "",
      notes: firstRow.notes || "",
    });
    setBulkSingle(false);
    setBulkOpen(true);
    setBulkStep(4);
  }

  function openDuplicateItem(item: PromotionRow) {
    const skus: SkuOption[] = item.unit_upc
      ? [{ key: item.unit_upc, upc: item.unit_upc, sku_description: item.sku_description || "" }]
      : [];
    setBulkBrandId(item.brand_id ?? "");
    setBulkBrandName(item.brand_name || "");
    setBulkRetailerId(item.retailer_id ?? "");
    setBulkRetailerName(item.retailer_name || "");
    setBulkRetailerBanner(item.retailer_banner ?? null);
    setBulkRetailerDistributor(item.distributor);
    setBulkSkus(skus);
    setBulkSelected(new Set(skus.map((s) => s.key)));
    setBulkSelectedMonths(new Set());
    setBulkForm({
      ...EMPTY_BULK_FORM,
      promo_type: item.promo_type || "TPR",
      promo_name: item.promo_name || "",
      promo_status: item.promo_status || "planned",
      cultivate_rep: item.cultivate_rep || "",
      discount_percent: item.discount_percent != null ? String(item.discount_percent) : "",
      discount_amount: item.discount_amount != null ? String(item.discount_amount) : "",
      notes: item.notes || "",
    });
    setBulkSingle(false);
    setBulkOpen(true);
    setBulkStep(4);
  }

  async function handleSaveGroupEdit() {
    if (!groupEditing || !groupEditForm || !groupEditInitial) return;
    const { pg, brandName, retailerName } = groupEditing;

    // Build payload from fields the user actually changed. Anything unchanged
    // (including divergent fields the user didn't touch) is left alone.
    const dirty = (Object.keys(groupEditForm) as Array<keyof GroupEditForm>)
      .filter((k) => groupEditForm[k] !== groupEditInitial[k]);
    if (dirty.length === 0) {
      setGroupEditing(null); setGroupEditForm(null); setGroupEditInitial(null);
      return;
    }

    const payload: Record<string, unknown> = {};
    for (const k of dirty) {
      const raw = groupEditForm[k].trim();
      if (k === "promo_year") {
        // Moving the whole promotion to another year; never blank it.
        if (!/^\d{4}$/.test(raw)) continue;
        payload[k] = Number(raw);
      } else if (k === "discount_percent" || k === "discount_amount") {
        payload[k] = raw === "" ? null : Number(raw);
      } else if (k === "start_date" || k === "end_date") {
        payload[k] = raw === "" ? null : raw;
      } else if (k === "promo_type" || k === "promo_status") {
        // Required-ish fields — refuse to blank them
        if (raw === "") continue;
        payload[k] = raw;
      } else {
        payload[k] = raw === "" ? null : raw;
      }
    }

    setGroupEditSaving(true);
    setGroupEditError("");

    // Match the full group key so two groups that differ only by promo_type or
    // dates can't collide. Looser than handleDeletePromoGroup deliberately —
    // UPDATE is more destructive than DELETE was here.
    let q: any = supabase.from("promotions_stage").update(payload)
      .eq("brand_name", brandName)
      .eq("retailer_name", retailerName)
      .eq("promo_year", pg.promo_year)
      .eq("promo_month", pg.promo_month)
      .eq("promo_type", pg.promo_type);
    q = pg.promo_name != null ? q.eq("promo_name", pg.promo_name) : q.is("promo_name", null);
    q = pg.start_date != null ? q.eq("start_date", pg.start_date) : q.is("start_date", null);
    q = pg.end_date != null ? q.eq("end_date", pg.end_date) : q.is("end_date", null);

    const { error } = await q;
    if (error) {
      setGroupEditError(error.message);
      setGroupEditSaving(false);
      return;
    }

    // Local-state mirror: apply the same payload to every matching row so the
    // UI reflects the change without a refetch. Coerce nulls/numbers to match
    // PromotionRow's shape.
    setPromotions((prev) => prev.map((r) => {
      const matches =
        r.brand_name === brandName &&
        r.retailer_name === retailerName &&
        r.promo_year === pg.promo_year &&
        r.promo_month === pg.promo_month &&
        r.promo_type === pg.promo_type &&
        (r.promo_name ?? null) === (pg.promo_name ?? null) &&
        (r.start_date ?? null) === (pg.start_date ?? null) &&
        (r.end_date ?? null) === (pg.end_date ?? null);
      if (!matches) return r;
      const merged: PromotionRow = { ...r };
      for (const k of dirty) {
        const v = payload[k];
        if (k === "promo_year") { if (typeof v === "number") merged.promo_year = v; }
        else if (k === "discount_percent" || k === "discount_amount") merged[k] = v as number | null;
        else if (k === "promo_type" || k === "promo_status") merged[k] = (v as string | null) ?? "";
        else (merged as Record<string, unknown>)[k] = v;
      }
      return merged;
    }));

    setGroupEditSaving(false);
    setGroupEditing(null);
    setGroupEditForm(null);
    setGroupEditInitial(null);
    setGroupEditVaries({});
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
      const rawRows = await fetchAllRows<any>(
        supabase.from("promotions_stage").select("*")
          .order("promo_year", { ascending: false })
          .order("promo_month", { ascending: true })
          .order("id", { ascending: true })
      );
      setPromotions(rawRows.map(normalizeStageRow).map(applyDisplayStatus));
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
          className={`border-b cursor-pointer hover:bg-gray-50 ${isOpen ? "bg-gray-50" : ""}`}
          onClick={() => { setPanelRetailerKey(group.key); setRetailerPanelOpen(true); }}
        >
          <td className="px-4 py-3"><div className="font-medium">{group.retailer_banner || group.retailer_name}</div>{group.distributors.length > 0 ? <div className="text-xs text-gray-500">{group.distributors.join(" · ")}</div> : null}</td>
          <td className="px-4 py-3"><div className="font-medium">{promoCount} Promotion{promoCount === 1 ? "" : "s"}</div><div className="text-xs text-gray-500">{skuCount} SKU{skuCount === 1 ? "" : "s"} total</div></td>
          <td className="px-4 py-3"><div className="font-medium">{brandCount} Brand{brandCount === 1 ? "" : "s"}</div><div className="text-xs text-gray-500">Click to view brands on deal</div></td>
          <td className="px-4 py-3">—</td><td className="px-4 py-3">—</td><td className="px-4 py-3">—</td><td className="px-4 py-3">—</td><td className="px-4 py-3">—</td>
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

  // ── Render: bulk builder (Feature 2) ───────────────────────────────────────

  const inputCls = "border rounded-lg px-3 py-2 text-sm w-full focus:outline-none focus:ring-2";
  const inputStyle = { borderColor: "var(--border)", background: "var(--secondary)", color: "var(--foreground)" };
  // Google Sheets-style cell styling for the step 4 details table.
  const sheetGrid = "var(--border)";
  const sheetTd = "border p-0 h-7 focus-within:outline focus-within:outline-2 focus-within:-outline-offset-2 focus-within:outline-[#1a73e8]";
  const sheetInput = "w-full h-7 px-2 bg-transparent text-foreground outline-none border-0 rounded-none";
  // Overrides the Input defaults so the combobox looks like a plain sheet cell.
  const sheetCombo = "h-7 px-2 pr-6 rounded-none border-0 shadow-none bg-transparent dark:bg-transparent bg-no-repeat text-[13px] md:text-[13px] focus-visible:ring-0 focus-visible:border-0";
  const sheetArrow: React.CSSProperties = {
    backgroundImage: "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='8' height='5' viewBox='0 0 8 5'%3E%3Cpath d='M0 0l4 5 4-5z' fill='%235f6368'/%3E%3C/svg%3E\")",
    backgroundPosition: "right 8px center",
    backgroundSize: "8px 5px",
  };

  function renderBulkConfirmDialog() {
    const empty = <span className="text-muted-foreground italic">(empty)</span>;
    const show = (v: string | null | undefined) => (v && v.trim() ? v : empty);
    const labelFor = (opts: { value: string; label: string }[], v: string) => opts.find((o) => o.value === v)?.label ?? v;
    const selectedSkus = bulkSkus.filter((s) => bulkSelected.has(s.key));
    const months = Array.from(bulkSelectedMonths).sort((a, b) => a - b).map(monthLabel).join(", ");
    const rows: [string, React.ReactNode][] = [
      ["Brand", show(bulkBrandName)],
      ["Retailer", show(bulkRetailerBanner || bulkRetailerName)],
      ["Promo Type", show(bulkForm.promo_type)],
      ["Promo Name", show(bulkForm.promo_name)],
      ["Status", show(labelFor(STATUS_OPTIONS, bulkForm.promo_status))],
      ["Scope", show(labelFor(SCOPE_OPTIONS, bulkForm.promo_scope))],
      ["Rep", show(bulkForm.cultivate_rep)],
      ["Promo Year", show(bulkForm.promo_year)],
      ["Discount %", show(bulkForm.discount_percent && `${bulkForm.discount_percent}%`)],
      ["Discount $", show(bulkForm.discount_amount && `$${bulkForm.discount_amount}`)],
      ["Promo Month(s)", show(months)],
      ["Start Date", show(bulkForm.start_date)],
      ["End Date", show(bulkForm.end_date)],
      ["Notes", show(bulkForm.notes)],
    ];
    return (
      <Dialog open={bulkConfirmOpen} onOpenChange={(open) => { if (!bulkSaving) setBulkConfirmOpen(open); }}>
        <DialogContent className="sm:max-w-xl max-h-[85vh] overflow-y-auto" showCloseButton={!bulkSaving}>
          <DialogHeader>
            <DialogTitle>Are you sure you want to save this promo?</DialogTitle>
            <DialogDescription>Review everything below before saving.</DialogDescription>
          </DialogHeader>

          <dl className="grid grid-cols-[8rem_1fr] gap-x-4 gap-y-1.5 text-sm">
            {rows.map(([label, value]) => (
              <React.Fragment key={label}>
                <dt className="text-muted-foreground">{label}</dt>
                <dd className="text-foreground break-words whitespace-pre-wrap">{value}</dd>
              </React.Fragment>
            ))}
          </dl>

          <div className="text-sm">
            <div className="text-muted-foreground mb-1">SKUs ({selectedSkus.length})</div>
            {selectedSkus.length === 0 ? empty : (
              <ul className="max-h-40 overflow-y-auto rounded border divide-y" style={{ borderColor: "var(--border)" }}>
                {selectedSkus.map((sku) => (
                  <li key={sku.key} className="flex justify-between gap-3 px-2 py-1">
                    <span className="text-foreground truncate">{sku.sku_description || "(empty)"}</span>
                    {sku.upc && <span className="text-muted-foreground font-mono text-xs shrink-0">{sku.upc}</span>}
                  </li>
                ))}
              </ul>
            )}
          </div>

          {bulkError && <p className="text-sm text-red-600">{bulkError}</p>}

          <DialogFooter>
            <button onClick={() => setBulkConfirmOpen(false)} disabled={bulkSaving} className="px-4 py-2 rounded-lg text-sm border disabled:opacity-50" style={{ borderColor: "var(--border)", color: "var(--foreground)" }}>
              Cancel
            </button>
            <button onClick={confirmBulkSave} disabled={bulkSaving} className="px-4 py-2 rounded-lg text-sm font-medium disabled:opacity-50" style={{ background: "var(--foreground)", color: "var(--background)" }}>
              {bulkSaving ? "Saving..." : "Yes, Save"}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  }

  // /promotions?add=single (the old "Single SKU" page redirects here) opens single mode once.
  const openedFromParam = useRef(false);
  useEffect(() => {
    if (openedFromParam.current || addParam !== "single" || (role !== "admin" && role !== "rep")) return;
    openedFromParam.current = true;
    resetBulkBuilder();
    setBulkSingle(true);
    setBulkOpen(true);
  }, [addParam, role]);

  function resetBulkBuilder() {
    setBulkStep(1);
    setBulkBrandId(""); setBulkBrandName(""); setBulkBrandUpcs([]);
    setBulkRetailerId(""); setBulkRetailerName(""); setBulkRetailerBanner(null); setBulkRetailerDistributor(null);
    setBulkAvailableRetailers([]); setBulkSkus([]); setBulkSelected(new Set());
    setBulkForm(EMPTY_BULK_FORM); setBulkSelectedMonths(new Set());
    setBulkError("");
  }

  function openBulkBuilder(single: boolean) {
    if (bulkOpen && bulkSingle === single) { setBulkOpen(false); return; }
    resetBulkBuilder();
    setBulkSingle(single);
    setBulkOpen(true);
  }

  function renderBulkBuilder() {
    if (!bulkOpen) return null;
    return (
      <div className="rounded-xl border border-border bg-card p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-foreground">{bulkSingle ? "Single SKU Promotion" : "Bulk Promo Builder"}</h2>
          <button onClick={() => { setBulkOpen(false); setBulkStep(1); setBulkBrandId(""); setBulkRetailerId(""); setBulkSelectedMonths(new Set()); }} className="text-sm text-muted-foreground hover:text-foreground">✕ Cancel</button>
        </div>

        {/* Step indicator */}
        <div className="flex gap-2 text-xs">
          {(["1. Brand", "2. Retailer", "3. SKUs", "4. Details"] as const).map((label, i) => (
            <span key={label} className={`px-2 py-1 rounded ${bulkStep === i + 1 ? "font-semibold text-white" : "text-muted-foreground"}`} style={bulkStep === i + 1 ? { background: "var(--foreground)" } : {}}>
              {label}
            </span>
          ))}
        </div>

        {bulkLoadingStep && <p className="text-sm text-muted-foreground">Loading…</p>}

        {/* Step 1: Select brand */}
        {bulkStep === 1 && !bulkLoadingStep && (
          <div className="space-y-2">
            <label className="block text-xs text-muted-foreground mb-1">Select a brand</label>
            <Combobox
              className="max-w-md"
              options={brandOptions}
              value={bulkBrandId}
              onSelect={handleBulkBrandSelect}
              placeholder="Search brands..."
              emptyText="No brands match."
            />
          </div>
        )}

        {/* Step 2: Select retailer */}
        {bulkStep === 2 && !bulkLoadingStep && (
          <div className="space-y-2">
            <div className="text-sm font-medium text-foreground">{bulkBrandName}</div>
            <label className="block text-xs text-muted-foreground mb-1">Select a retailer</label>
            {bulkAvailableRetailers.length === 0 ? (
              <p className="text-sm text-muted-foreground">No authorized retailers found for this brand.</p>
            ) : (
              <Combobox
                className="max-w-md"
                options={retailerOptions}
                value={bulkRetailerId}
                onSelect={(id) => {
                  const r = bulkAvailableRetailers.find((x) => x.id === id);
                  if (r) handleBulkRetailerSelect(r);
                }}
                placeholder="Search retailers..."
                emptyText="No retailers match."
              />
            )}
            <button onClick={() => setBulkStep(1)} className="text-xs text-muted-foreground hover:text-foreground mt-2">← Back</button>
          </div>
        )}

        {/* Step 3: SKU checklist */}
        {bulkStep === 3 && !bulkLoadingStep && (
          <div className="space-y-3">
            <div className="text-sm font-medium text-foreground">{bulkBrandName} → {bulkRetailerBanner || bulkRetailerName}</div>
            <div className="flex items-center gap-3">
              {bulkSingle ? (
                <label className="text-xs text-muted-foreground">Pick one SKU ({bulkSkus.length} available)</label>
              ) : (
                <>
                  <label className="text-xs text-muted-foreground">Authorized SKUs ({bulkSelected.size} of {bulkSkus.length} selected)</label>
                  <button onClick={() => setBulkSelected(new Set(bulkSkus.map((s) => s.key)))} className="text-xs underline text-muted-foreground hover:text-foreground">All</button>
                  <button onClick={() => setBulkSelected(new Set())} className="text-xs underline text-muted-foreground hover:text-foreground">None</button>
                </>
              )}
            </div>
            {bulkSkus.length === 0 ? (
              <p className="text-sm text-muted-foreground">No SKUs found for this brand.</p>
            ) : (
              <div className="max-h-64 overflow-y-auto border border-border rounded-lg divide-y divide-border">
                {bulkSkus.map((sku) => (
                  <label key={sku.key} className="flex items-center gap-3 px-3 py-2 cursor-pointer hover:bg-secondary text-sm">
                    {bulkSingle ? (
                      <input type="radio" name="single-sku" checked={bulkSelected.has(sku.key)}
                        onChange={() => setBulkSelected(new Set([sku.key]))} />
                    ) : (
                      <input type="checkbox" checked={bulkSelected.has(sku.key)} onChange={(e) => {
                        const next = new Set(bulkSelected);
                        e.target.checked ? next.add(sku.key) : next.delete(sku.key);
                        setBulkSelected(next);
                      }} />
                    )}
                    <div>
                      <div className="text-foreground">{sku.sku_description}</div>
                      <div className="text-xs text-muted-foreground font-mono">{sku.upc}</div>
                    </div>
                  </label>
                ))}
              </div>
            )}
            <div className="flex gap-2">
              <button onClick={() => setBulkStep(2)} className="text-xs text-muted-foreground hover:text-foreground">← Back</button>
              <button onClick={() => setBulkStep(4)} disabled={bulkSelected.size === 0} className="px-4 py-2 rounded-lg text-sm font-medium disabled:opacity-50" style={{ background: "var(--foreground)", color: "var(--background)" }}>
                Next: Set Details →
              </button>
            </div>
          </div>
        )}

        {/* Step 4: Promo details */}
        {bulkStep === 4 && !bulkLoadingStep && (
          <div className="space-y-4">
            <div className="text-sm font-medium text-foreground">{bulkBrandName} → {bulkRetailerBanner || bulkRetailerName} · {bulkSelected.size} SKU{bulkSelected.size !== 1 ? "s" : ""}</div>
            {/* Sheet-style details row: one header row + one row of editable cells */}
            <div className="border" style={{ borderColor: sheetGrid }}>
              <table className="w-full table-fixed border-collapse text-[13px]">
                <thead>
                  <tr className="bg-muted">
                    {SHEET_HEADERS.map((h) => (
                      <th key={h.label} className="border px-2 h-7 text-left font-semibold text-foreground truncate" style={{ borderColor: sheetGrid, width: h.width }}>
                        {h.label}{h.required && <span className="text-red-600"> *</span>}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td className={sheetTd} style={{ borderColor: sheetGrid }}>
                      <Combobox options={promoTypeOptions} value={bulkForm.promo_type} onSelect={(v) => setBulkForm((f) => ({ ...f, promo_type: v }))} placeholder="Type to search…" emptyText="No matches." inputClassName={sheetCombo} inputStyle={sheetArrow} />
                    </td>
                    <td className={sheetTd} style={{ borderColor: sheetGrid }}>
                      <Combobox options={promoNameOptions} value={bulkForm.promo_name} onSelect={(v) => setBulkForm((f) => ({ ...f, promo_name: v }))} placeholder="Type to search…" emptyText="No matches." inputClassName={sheetCombo} inputStyle={sheetArrow} />
                    </td>
                    <td className={sheetTd} style={{ borderColor: sheetGrid }}>
                      <Combobox options={STATUS_OPTIONS} value={bulkForm.promo_status} onSelect={(v) => setBulkForm((f) => ({ ...f, promo_status: v }))} placeholder="-- Select status --" emptyText="No matches." inputClassName={sheetCombo} inputStyle={sheetArrow} />
                    </td>
                    <td className={sheetTd} style={{ borderColor: sheetGrid }}>
                      <Combobox options={SCOPE_OPTIONS} value={bulkForm.promo_scope} onSelect={(v) => setBulkForm((f) => ({ ...f, promo_scope: v as "retailer" | "distributor" }))} placeholder="Type to search…" emptyText="No matches." inputClassName={sheetCombo} inputStyle={sheetArrow} />
                    </td>
                    <td className={sheetTd} style={{ borderColor: sheetGrid }}>
                      <Combobox options={repOptions} value={bulkForm.cultivate_rep} onSelect={(v) => setBulkForm((f) => ({ ...f, cultivate_rep: v }))} placeholder="Type to search…" emptyText="No matches." inputClassName={sheetCombo} inputStyle={sheetArrow} />
                    </td>
                    <td className={sheetTd} style={{ borderColor: sheetGrid }}>
                      <Combobox options={YEAR_OPTIONS} value={bulkForm.promo_year} onSelect={(v) => setBulkForm((f) => ({ ...f, promo_year: v }))} placeholder="Type to search…" emptyText="No matches." inputClassName={sheetCombo} inputStyle={sheetArrow} />
                    </td>
                    <td className={sheetTd} style={{ borderColor: sheetGrid }}>
                      <input type="number" step="0.1" value={bulkForm.discount_percent} onChange={(e) => setBulkForm((f) => ({ ...f, discount_percent: e.target.value }))} placeholder="15" className={sheetInput} />
                    </td>
                    <td className={sheetTd} style={{ borderColor: sheetGrid }}>
                      <input type="number" step="0.01" value={bulkForm.discount_amount} onChange={(e) => setBulkForm((f) => ({ ...f, discount_amount: e.target.value }))} placeholder="1.50" className={sheetInput} />
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            {/* Bottom sheet: Promo Month(s) grid (Jan–Jun / Jul–Dec) | Start/End Date | Notes.
                Multi-select months; when specific dates are entered, months switch to single-select. */}
            <div className="border" style={{ borderColor: sheetGrid }}>
              <table className="w-full table-fixed border-collapse text-[13px]">
                <colgroup>
                  {Array.from({ length: 6 }, (_, i) => <col key={i} style={{ width: "7%" }} />)}
                  <col style={{ width: "14%" }} />
                  <col style={{ width: "14%" }} />
                  <col style={{ width: "30%" }} />
                </colgroup>
                <thead>
                  <tr className="bg-muted">
                    <th colSpan={6} className="border px-2 h-7 text-left font-semibold text-foreground truncate" style={{ borderColor: sheetGrid }}>
                      Promo Month(s)<span className="text-red-600"> *</span>
                      <span className="ml-2 font-normal text-xs text-muted-foreground">
                        {(bulkForm.start_date || bulkForm.end_date) ? "one month only when dates are set" : "dates auto set to first–last of each month"}
                      </span>
                    </th>
                    <th className="border px-2 h-7 text-left font-semibold text-foreground truncate" style={{ borderColor: sheetGrid }}>Start Date</th>
                    <th className="border px-2 h-7 text-left font-semibold text-foreground truncate" style={{ borderColor: sheetGrid }}>End Date</th>
                    <th className="border px-2 h-7 text-left font-semibold text-foreground truncate" style={{ borderColor: sheetGrid }}>Notes</th>
                  </tr>
                </thead>
                <tbody>
                  {[[1, 2, 3, 4, 5, 6], [7, 8, 9, 10, 11, 12]].map((row, rowIdx) => (
                    <tr key={rowIdx}>
                      {row.map((m) => {
                        const selected = bulkSelectedMonths.has(m);
                        const toggle = () => {
                          if (bulkForm.start_date || bulkForm.end_date) {
                            // Single-select mode when specific dates are entered
                            setBulkSelectedMonths(selected ? new Set() : new Set([m]));
                          } else {
                            const next = new Set(bulkSelectedMonths);
                            if (selected) next.delete(m); else next.add(m);
                            setBulkSelectedMonths(next);
                          }
                        };
                        return (
                          <td
                            key={m}
                            role="checkbox"
                            aria-checked={selected}
                            tabIndex={0}
                            onClick={toggle}
                            onKeyDown={(e) => { if (e.key === " " || e.key === "Enter") { e.preventDefault(); toggle(); } }}
                            className={`${sheetTd} px-2 cursor-pointer select-none text-center outline-none focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#1a73e8] ${selected ? "font-medium text-[#1a73e8]" : "text-foreground hover:bg-muted"}`}
                            style={{ borderColor: sheetGrid, background: selected ? "rgba(26, 115, 232, 0.15)" : undefined }}
                          >
                            {monthLabel(m)}
                          </td>
                        );
                      })}
                      {rowIdx === 0 && (
                        <>
                          <td rowSpan={2} className={`${sheetTd} align-top`} style={{ borderColor: sheetGrid }}>
                            <input type="date" value={bulkForm.start_date} onChange={(e) => setBulkForm((f) => ({ ...f, start_date: e.target.value }))} className={sheetInput} />
                          </td>
                          <td rowSpan={2} className={`${sheetTd} align-top`} style={{ borderColor: sheetGrid }}>
                            <input type="date" value={bulkForm.end_date} onChange={(e) => setBulkForm((f) => ({ ...f, end_date: e.target.value }))} className={sheetInput} />
                          </td>
                          <td rowSpan={2} className={`${sheetTd} align-top`} style={{ borderColor: sheetGrid }}>
                            <textarea value={bulkForm.notes} onChange={(e) => setBulkForm((f) => ({ ...f, notes: e.target.value }))} rows={2} className="block w-full h-14 px-2 py-1 bg-transparent text-foreground outline-none border-0 rounded-none resize-none" />
                          </td>
                        </>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {bulkError && <p className="text-sm text-red-600">{bulkError}</p>}
            <div className="flex gap-3 items-center">
              <button onClick={() => { setBulkError(""); setBulkConfirmOpen(true); }} disabled={bulkSaving} className="px-5 py-2 rounded-lg text-sm font-medium disabled:opacity-50" style={{ background: "var(--foreground)", color: "var(--background)" }}>
                {bulkSaving ? "Saving…" : bulkSelectedMonths.size > 1
                  ? `Save ${bulkSelected.size * bulkSelectedMonths.size} rows (${bulkSelectedMonths.size}mo × ${bulkSelected.size} SKU${bulkSelected.size !== 1 ? "s" : ""})`
                  : `Save ${bulkSelected.size} Promo${bulkSelected.size !== 1 ? "s" : ""}`}
              </button>
              <button onClick={() => setBulkStep(3)} className="text-xs text-muted-foreground hover:text-foreground">← Back to SKUs</button>
            </div>
          </div>
        )}

        {renderBulkConfirmDialog()}
      </div>
    );
  }

  // ── Render: matrix view ────────────────────────────────────────────────────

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
    const brandSlug = brandFilter === "all"
      ? "All-Brands"
      : brandFilter.replace(/[/\\:*?"<>|]+/g, "").replace(/\s+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "") || "All-Brands";
    XLSX.writeFile(wb, `promo-matrix-${brandSlug}-${calYear}.xlsx`);
  }

  function renderMatrix() {
    const MONTHS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
    // Retailer / Brand are narrow; long names wrap onto a second line instead of widening the column.
    const RETAILER_W = 130;
    const BRAND_W = 110;
    const SKU_W = 220;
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
                  className="px-3 py-2 font-semibold text-foreground align-top sticky left-0"
                  style={{ background: bg, zIndex: 1, borderRight: "1px solid var(--border)" }}
                >
                  <div className="leading-snug break-words" style={{ width: RETAILER_W - 24 }}>{firstColContent}</div>
                </td>
              )}
              {skuIdx === 0 && (
                <td
                  rowSpan={brand.skus.length}
                  className="px-3 py-2 text-muted-foreground align-top sticky"
                  style={{ background: bg, left: RETAILER_W, zIndex: 1, borderRight: "1px solid var(--border)" }}
                >
                  <div className="leading-snug break-words" style={{ width: BRAND_W - 24 }}>{brand.brandName}</div>
                </td>
              )}
              <td
                className="px-3 py-2 text-muted-foreground sticky"
                style={{ background: bg, left: RETAILER_W + BRAND_W, zIndex: 1, borderRight: "1px solid var(--border)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
              >
                {skuRow.sku}
              </td>
              <td
                className="px-3 py-2 text-muted-foreground sticky"
                style={{ background: bg, left: RETAILER_W + BRAND_W + SKU_W, zIndex: 1, borderRight: "1px solid var(--border)", whiteSpace: "nowrap" }}
              >
                {skuRow.upc ?? ""}
              </td>
              {MONTHS.map((m) => {
                const texts = skuRow.months[m];
                return (
                  <td key={m} className="px-3 py-2 text-center align-top" style={{ borderBottom: "1px solid var(--border)" }}>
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
            <th className="px-3 py-2 text-left font-semibold whitespace-nowrap sticky left-0" style={{ background: hdrBg, color: "rgba(255,255,255,0.8)", zIndex: 3 }}>
              {firstColLabel}
            </th>
            <th className="px-3 py-2 text-left font-semibold whitespace-nowrap sticky" style={{ background: hdrBg, color: "rgba(255,255,255,0.8)", left: RETAILER_W, zIndex: 3 }}>
              Brand
            </th>
            <th className="px-3 py-2 text-left font-semibold whitespace-nowrap sticky" style={{ background: hdrBg, color: "rgba(255,255,255,0.8)", left: RETAILER_W + BRAND_W, zIndex: 3 }}>
              SKU
            </th>
            <th className="px-3 py-2 text-left font-semibold whitespace-nowrap sticky" style={{ background: hdrBg, color: "rgba(255,255,255,0.8)", left: RETAILER_W + BRAND_W + SKU_W, zIndex: 3 }}>
              Unit UPC
            </th>
            {MONTHS.map((m) => (
              <th key={m} className="px-3 py-2 text-center font-semibold whitespace-nowrap" style={{ color: "rgba(255,255,255,0.8)" }}>
                {monthLabel(m)}
              </th>
            ))}
          </tr>
        </thead>
      );
    }

    return (
      <div className="space-y-4">
        {/* Year selector + Export + OI toggle */}
        <div className="flex items-center gap-3 flex-wrap">
          <label className="text-sm text-muted-foreground">Year:</label>
          <div className="flex gap-1">
            {years.map((y) => (
              <button
                key={y}
                onClick={() => setCalYear(y)}
                className={`px-3 py-1 rounded text-sm ${calYear === y ? "font-semibold text-white" : "text-muted-foreground border border-border hover:bg-secondary"}`}
                style={calYear === y ? { background: "var(--foreground)" } : {}}
              >
                {y}
              </button>
            ))}
          </div>
          {matrixData.length > 0 && (
            <span className="text-xs text-muted-foreground ml-2">
              {matrixData.length} retailer{matrixData.length !== 1 ? "s" : ""}
            </span>
          )}
          {(role === "admin" || role === "rep") && (
            <label className="flex items-center gap-2 text-sm text-muted-foreground cursor-pointer select-none ml-2">
              <input type="checkbox" checked={showOis} onChange={(e) => setShowOis(e.target.checked)} />
              Show OIs
            </label>
          )}
          <button
            onClick={exportToExcel}
            className="ml-auto px-4 py-1.5 rounded-lg text-sm border border-border text-muted-foreground hover:text-foreground transition-colors"
          >
            Export to Excel
          </button>
        </div>

        {/* Distributor OI section */}
        {(showOis || role === "client") && oiMatrixData.length > 0 && (
          <div className="overflow-x-auto rounded-xl border" style={{ borderColor: "#7c5a2e" }}>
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
          <div className="overflow-x-auto rounded-xl border border-border">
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
      </div>
    );
  }

  // ── JSX ────────────────────────────────────────────────────────────────────

  const selectCls = "rounded-lg px-3 py-2 text-sm focus:outline-none";
  const selectStyle = { border: "1px solid var(--border)", background: "var(--card)", color: "var(--foreground)" };

  const subNavBrand = brandIdParam ? allBrands.find((b) => b.id === brandIdParam) ?? null : null;

  return (
    <div className="p-6 space-y-6">
      {/* Brand sub-nav */}
      {subNavBrand && (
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

      {/* Header */}
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-3xl font-bold text-foreground mr-auto">Promotions</h1>

        {/* View toggle */}
        <div className="flex rounded-lg overflow-hidden border border-border text-sm">
          <button onClick={() => setViewMode("matrix")} className={`px-4 py-2 ${viewMode === "matrix" ? "font-semibold text-white" : "text-muted-foreground hover:bg-secondary"}`} style={viewMode === "matrix" ? { background: "var(--foreground)" } : {}}>Matrix</button>
          <button onClick={() => setViewMode("list")} className={`px-4 py-2 ${viewMode === "list" ? "font-semibold text-white" : "text-muted-foreground hover:bg-secondary"}`} style={viewMode === "list" ? { background: "var(--foreground)" } : {}}>List</button>
        </div>

        {(role === "admin" || role === "rep") && (
          <>
            <button onClick={() => openBulkBuilder(false)} className="px-4 py-2 rounded-lg text-sm font-medium" style={{ background: "var(--foreground)", color: "var(--background)" }}>
              + Add Promotion
            </button>
            <button onClick={() => openBulkBuilder(true)} className="px-4 py-2 rounded-lg text-sm border border-border text-muted-foreground hover:text-foreground transition-colors">
              Single SKU
            </button>
            {role === "admin" && (
              <button
                onClick={handleSyncStatuses}
                disabled={syncingStatuses}
                className="px-4 py-2 rounded-lg text-sm border border-border text-muted-foreground hover:text-foreground transition-colors disabled:opacity-50"
              >
                {syncingStatuses ? "Syncing…" : "Sync Statuses"}
              </button>
            )}
          </>
        )}
      </div>

      {status ? <div className="text-sm text-red-600">{status}</div> : null}

      {/* ── Inline edit modal ────────────────────────────────────────────── */}
      {editingRow && editForm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40" onClick={() => { setEditingRow(null); setEditForm(null); }}>
          <div className="relative w-full max-w-2xl mx-4 rounded-xl border border-border bg-card shadow-xl p-6 space-y-4 max-h-[90vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold">Edit Promotion</h2>
              <button type="button" onClick={() => { setEditingRow(null); setEditForm(null); }} className="text-muted-foreground hover:text-foreground">✕</button>
            </div>
            {editError && <div className="text-sm text-red-600">{editError}</div>}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
              <div className="space-y-1">
                <label className="text-xs font-medium text-muted-foreground">Brand</label>
                <select className="w-full border rounded px-2 py-1.5 text-sm" style={{ borderColor: "var(--border)", background: "var(--secondary)", color: "var(--foreground)" }} value={editForm.brand_id} onChange={(e) => setEditForm((f) => f ? { ...f, brand_id: e.target.value } : f)}>
                  <option value="">Select brand</option>
                  {allBrands.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                </select>
              </div>
              {(["retailer_name", "distributor", "sku_description", "unit_upc"] as const).map((field) => (
                <div key={field} className="space-y-1">
                  <label className="text-xs font-medium text-muted-foreground capitalize">{field.replace(/_/g, " ")}</label>
                  <input className="w-full border rounded px-2 py-1.5 text-sm" style={{ borderColor: "var(--border)", background: "var(--secondary)", color: "var(--foreground)" }} value={editForm[field]} onChange={(e) => setEditForm((f) => f ? { ...f, [field]: e.target.value } : f)} />
                </div>
              ))}
              <div className="space-y-1">
                <label className="text-xs font-medium text-muted-foreground">Rep</label>
                <select className="w-full border rounded px-2 py-1.5 text-sm" style={{ borderColor: "var(--border)", background: "var(--secondary)", color: "var(--foreground)" }} value={editForm.cultivate_rep} onChange={(e) => setEditForm((f) => f ? { ...f, cultivate_rep: e.target.value } : f)}>
                  <option value="">—</option>
                  {repProfiles.map((r) => <option key={r.id} value={r.full_name}>{r.full_name}</option>)}
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-muted-foreground">Promo Type</label>
                <select className="w-full border rounded px-2 py-1.5 text-sm" style={{ borderColor: "var(--border)", background: "var(--secondary)", color: "var(--foreground)" }} value={editForm.promo_type} onChange={(e) => setEditForm((f) => f ? { ...f, promo_type: e.target.value } : f)}>
                  <option value="">—</option>
                  {PROMO_TYPE_OPTIONS.map((v) => <option key={v} value={v}>{v}</option>)}
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-muted-foreground">Promo Name</label>
                <select className="w-full border rounded px-2 py-1.5 text-sm" style={{ borderColor: "var(--border)", background: "var(--secondary)", color: "var(--foreground)" }} value={editForm.promo_name} onChange={(e) => setEditForm((f) => f ? { ...f, promo_name: e.target.value } : f)}>
                  <option value="">—</option>
                  {PROMO_NAME_OPTIONS.map((v) => <option key={v} value={v}>{v}</option>)}
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-muted-foreground">Promo Status</label>
                <select className="w-full border rounded px-2 py-1.5 text-sm" style={{ borderColor: "var(--border)", background: "var(--secondary)", color: "var(--foreground)" }} value={editForm.promo_status} onChange={(e) => setEditForm((f) => f ? { ...f, promo_status: e.target.value } : f)}>
                  {["planned","submitted","live","completed"].map((v) => <option key={v} value={v}>{v}</option>)}
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-muted-foreground">Promo Year</label>
                <select className="w-full border rounded px-2 py-1.5 text-sm" style={{ borderColor: "var(--border)", background: "var(--secondary)", color: "var(--foreground)" }} value={editForm.promo_year} onChange={(e) => setEditForm((f) => f ? { ...f, promo_year: e.target.value } : f)}>
                  {YEAR_OPTIONS.filter((o) => o.value).concat(YEAR_OPTIONS.some((o) => o.value === editForm.promo_year) ? [] : [{ value: editForm.promo_year, label: editForm.promo_year }]).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-muted-foreground">Promo Month</label>
                <select className="w-full border rounded px-2 py-1.5 text-sm" style={{ borderColor: "var(--border)", background: "var(--secondary)", color: "var(--foreground)" }} value={editForm.promo_month} onChange={(e) => setEditForm((f) => f ? { ...f, promo_month: e.target.value } : f)}>
                  {Array.from({ length: 12 }, (_, i) => <option key={i + 1} value={String(i + 1)}>{monthLabelLong(i + 1)}</option>)}
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-muted-foreground">Start Date</label>
                <input type="date" className="w-full border rounded px-2 py-1.5 text-sm" style={{ borderColor: "var(--border)", background: "var(--secondary)", color: "var(--foreground)" }} value={editForm.start_date} onChange={(e) => setEditForm((f) => f ? { ...f, start_date: e.target.value } : f)} />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-muted-foreground">End Date</label>
                <input type="date" className="w-full border rounded px-2 py-1.5 text-sm" style={{ borderColor: "var(--border)", background: "var(--secondary)", color: "var(--foreground)" }} value={editForm.end_date} onChange={(e) => setEditForm((f) => f ? { ...f, end_date: e.target.value } : f)} />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-muted-foreground">Discount %</label>
                <input type="number" step="0.01" className="w-full border rounded px-2 py-1.5 text-sm" style={{ borderColor: "var(--border)", background: "var(--secondary)", color: "var(--foreground)" }} value={editForm.discount_percent} onChange={(e) => setEditForm((f) => f ? { ...f, discount_percent: e.target.value } : f)} placeholder="Optional" />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-muted-foreground">Discount $</label>
                <input type="number" step="0.01" className="w-full border rounded px-2 py-1.5 text-sm" style={{ borderColor: "var(--border)", background: "var(--secondary)", color: "var(--foreground)" }} value={editForm.discount_amount} onChange={(e) => setEditForm((f) => f ? { ...f, discount_amount: e.target.value } : f)} placeholder="Optional" />
              </div>
              <div className="space-y-1 md:col-span-2">
                <label className="text-xs font-medium text-muted-foreground">Promo Text</label>
                <textarea rows={2} className="w-full border rounded px-2 py-1.5 text-sm" style={{ borderColor: "var(--border)", background: "var(--secondary)", color: "var(--foreground)" }} value={editForm.promo_text_raw} onChange={(e) => setEditForm((f) => f ? { ...f, promo_text_raw: e.target.value } : f)} />
              </div>
              <div className="space-y-1 md:col-span-2">
                <label className="text-xs font-medium text-muted-foreground">Notes</label>
                <textarea rows={2} className="w-full border rounded px-2 py-1.5 text-sm" style={{ borderColor: "var(--border)", background: "var(--secondary)", color: "var(--foreground)" }} value={editForm.notes} onChange={(e) => setEditForm((f) => f ? { ...f, notes: e.target.value } : f)} />
              </div>
            </div>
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
        const close = () => { setGroupEditing(null); setGroupEditForm(null); setGroupEditInitial(null); setGroupEditVaries({}); setGroupEditError(""); };
        const { pg, brandName, retailerName } = groupEditing;
        const skuCount = uniqueSkuCount(pg.rows);
        const placeholderFor = (k: keyof GroupEditForm) =>
          groupEditVaries[k] ? "(varies — leave blank to keep per-SKU)" : "";
        const set = (k: keyof GroupEditForm, v: string) =>
          setGroupEditForm((f) => f ? { ...f, [k]: v } : f);
        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40" onClick={close}>
            <div className="relative w-full max-w-2xl mx-4 rounded-xl border border-border bg-card shadow-xl p-6 space-y-4 max-h-[90vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
              <div>
                <div className="flex items-center justify-between">
                  <h2 className="text-lg font-semibold">Edit Promotion Group</h2>
                  <button type="button" onClick={close} className="text-muted-foreground hover:text-foreground">✕</button>
                </div>
                <div className="text-xs text-muted-foreground mt-1">
                  {brandName} · {retailerName} · {monthLabel(pg.promo_month)} {pg.promo_year} · {skuCount} SKU{skuCount === 1 ? "" : "s"}
                </div>
                <div className="text-xs text-muted-foreground mt-0.5">
                  Only fields you change will be written. Untouched fields keep their per-SKU values.
                </div>
              </div>

              {groupEditError && <div className="text-sm text-red-600">{groupEditError}</div>}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
                <div className="space-y-1">
                  <label className="text-xs font-medium text-muted-foreground">Promo Name</label>
                  <input className="w-full border rounded px-2 py-1.5 text-sm" style={{ borderColor: "var(--border)", background: "var(--secondary)", color: "var(--foreground)" }} value={groupEditForm.promo_name} placeholder={placeholderFor("promo_name")} onChange={(e) => set("promo_name", e.target.value)} />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium text-muted-foreground">Promo Type (TPR type)</label>
                  <select className="w-full border rounded px-2 py-1.5 text-sm" style={{ borderColor: "var(--border)", background: "var(--secondary)", color: "var(--foreground)" }} value={groupEditForm.promo_type} onChange={(e) => set("promo_type", e.target.value)}>
                    {groupEditVaries.promo_type && <option value="">{placeholderFor("promo_type")}</option>}
                    {["TPR","Feature","Display","Digital","Distributor OI","Other"].map((v) => <option key={v} value={v}>{v}</option>)}
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium text-muted-foreground">Promo Status</label>
                  <select className="w-full border rounded px-2 py-1.5 text-sm" style={{ borderColor: "var(--border)", background: "var(--secondary)", color: "var(--foreground)" }} value={groupEditForm.promo_status} onChange={(e) => set("promo_status", e.target.value)}>
                    {groupEditVaries.promo_status && <option value="">{placeholderFor("promo_status")}</option>}
                    {["planned","submitted","live","completed"].map((v) => <option key={v} value={v}>{v}</option>)}
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium text-muted-foreground">Promo Year</label>
                  <select className="w-full border rounded px-2 py-1.5 text-sm" style={{ borderColor: "var(--border)", background: "var(--secondary)", color: "var(--foreground)" }} value={groupEditForm.promo_year} onChange={(e) => set("promo_year", e.target.value)}>
                    {YEAR_OPTIONS.filter((o) => o.value).concat(YEAR_OPTIONS.some((o) => o.value === groupEditForm.promo_year) ? [] : [{ value: groupEditForm.promo_year, label: groupEditForm.promo_year }]).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium text-muted-foreground">Start Date</label>
                  <input type="date" className="w-full border rounded px-2 py-1.5 text-sm" style={{ borderColor: "var(--border)", background: "var(--secondary)", color: "var(--foreground)" }} value={groupEditForm.start_date} placeholder={placeholderFor("start_date")} onChange={(e) => set("start_date", e.target.value)} />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium text-muted-foreground">End Date</label>
                  <input type="date" className="w-full border rounded px-2 py-1.5 text-sm" style={{ borderColor: "var(--border)", background: "var(--secondary)", color: "var(--foreground)" }} value={groupEditForm.end_date} placeholder={placeholderFor("end_date")} onChange={(e) => set("end_date", e.target.value)} />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium text-muted-foreground">
                    Discount %{pg.promo_type === "Distributor OI" ? " (OI %)" : ""}
                  </label>
                  <input type="number" step="0.01" className="w-full border rounded px-2 py-1.5 text-sm" style={{ borderColor: "var(--border)", background: "var(--secondary)", color: "var(--foreground)" }} value={groupEditForm.discount_percent} placeholder={placeholderFor("discount_percent") || "Optional"} onChange={(e) => set("discount_percent", e.target.value)} />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium text-muted-foreground">Discount $</label>
                  <input type="number" step="0.01" className="w-full border rounded px-2 py-1.5 text-sm" style={{ borderColor: "var(--border)", background: "var(--secondary)", color: "var(--foreground)" }} value={groupEditForm.discount_amount} placeholder={placeholderFor("discount_amount") || "Optional"} onChange={(e) => set("discount_amount", e.target.value)} />
                </div>
                <div className="space-y-1 md:col-span-2">
                  <label className="text-xs font-medium text-muted-foreground">Promo Text</label>
                  <textarea rows={2} className="w-full border rounded px-2 py-1.5 text-sm" style={{ borderColor: "var(--border)", background: "var(--secondary)", color: "var(--foreground)" }} value={groupEditForm.promo_text_raw} placeholder={placeholderFor("promo_text_raw")} onChange={(e) => set("promo_text_raw", e.target.value)} />
                </div>
                <div className="space-y-1 md:col-span-2">
                  <label className="text-xs font-medium text-muted-foreground">Notes</label>
                  <textarea rows={2} className="w-full border rounded px-2 py-1.5 text-sm" style={{ borderColor: "var(--border)", background: "var(--secondary)", color: "var(--foreground)" }} value={groupEditForm.notes} placeholder={placeholderFor("notes")} onChange={(e) => set("notes", e.target.value)} />
                </div>
              </div>

              <div className="flex items-center gap-3 pt-2">
                <button type="button" onClick={handleSaveGroupEdit} disabled={groupEditSaving} className="px-4 py-2 rounded text-sm font-medium text-white disabled:opacity-50" style={{ background: "var(--foreground)" }}>
                  {groupEditSaving ? "Saving…" : `Save Changes to ${skuCount} SKU${skuCount === 1 ? "" : "s"}`}
                </button>
                <button type="button" onClick={close} className="px-4 py-2 rounded text-sm border border-border text-muted-foreground hover:text-foreground">Cancel</button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Bulk builder */}
      {renderBulkBuilder()}
      {bulkToast && (
        <div role="status" className="fixed bottom-5 right-5 z-50 max-w-sm rounded-lg px-4 py-3 text-sm shadow-lg"
          style={{ background: "var(--foreground)", color: "var(--background)" }}>
          <div className="font-semibold">✓ {bulkToast.title}</div>
          <div className="mt-0.5 opacity-80">{bulkToast.detail}</div>
        </div>
      )}

      {/* Filters */}
      <div className="flex flex-wrap gap-3 items-center">
        <select value={brandFilter} onChange={(e) => setBrandFilter(e.target.value)} className={selectCls} style={selectStyle}>
          <option value="all">All Brands</option>
          {brands.map((b) => <option key={b} value={b}>{b}</option>)}
        </select>
        <select value={retailerFilter} onChange={(e) => setRetailerFilter(e.target.value)} className={selectCls} style={selectStyle}>
          <option value="all">All Retailers</option>
          {retailers.map((r) => <option key={r} value={r}>{r}</option>)}
        </select>
        <select value={monthFilter} onChange={(e) => setMonthFilter(e.target.value)} className={selectCls} style={selectStyle}>
          <option value="all">All Months</option>
          {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => <option key={m} value={String(m)}>{monthLabel(m)}</option>)}
        </select>
        <select value={yearFilter} onChange={(e) => setYearFilter(e.target.value)} className={selectCls} style={selectStyle}>
          <option value="all">All Years</option>
          {years.map((y) => <option key={y} value={String(y)}>{y}</option>)}
        </select>
        <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className={selectCls} style={selectStyle}>
          <option value="all">All Statuses</option>
          {statuses.map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
        <select value={scopeFilter} onChange={(e) => setScopeFilter(e.target.value)} className={selectCls} style={selectStyle}>
          <option value="all">All Scopes</option>
          <option value="retailer">Retailer</option>
          <option value="distributor">Distributor</option>
        </select>
        {(role === "admin" || role === "rep") && (
          <select value={repFilter} onChange={(e) => setRepFilter(e.target.value)} className={selectCls} style={selectStyle}>
            <option value="all">All Reps</option>
            {reps.map((r) => <option key={r} value={r}>{r}</option>)}
          </select>
        )}
        {/* Feature 1: EDLP/EDLC toggle */}
        <label className="flex items-center gap-2 text-sm text-muted-foreground cursor-pointer select-none">
          <input type="checkbox" checked={hideEdlp} onChange={(e) => setHideEdlp(e.target.checked)} />
          Hide EDLP/EDLC
        </label>
      </div>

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
            <table className="w-full text-sm border rounded-xl">
              <tbody>{renderRetailerGroups(retailerGroups)}</tbody>
            </table>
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
