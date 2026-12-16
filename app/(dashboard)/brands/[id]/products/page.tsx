"use client";

import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { useParams } from "next/navigation";
import { supabase } from "@/lib/supabaseClient";
import AddProductsSheet from "@/components/products/AddProductsSheet";
import RequestUpdateButton from "@/components/products/RequestUpdateButton";
import RetailerHeaders from "@/components/products/RetailerHeader";
import MultiSelect from "@/components/ui/multi-select";
import * as XLSX from "xlsx";
import { dcLabel, dcSheet, exportFileName } from "@/components/products/DcExport";
import { useBrandHeaderSlot } from "@/components/brands/BrandHeaderContext";
import { useViewAsClient, effectiveRole } from "@/lib/viewAsClient";

type Role = "admin" | "rep" | "client" | null;

type Product = {
  id: string;
  brand_id: string;
  description: string;
  retail_upc: string | null;
  size: string | null;
  uom: string | null;
  cost: number | null;
  kehe_cost: number | null;
  unfi_cost: number | null;
  case_cost: number | null;
  srp: number | null;
  status: string;
  created_at: string;
  kehe_item: string | null;
  unfi_east_item: string | null;
  unfi_west_item: string | null;
  unit_pack: string | null;
  inner_pack: string | null;
  master_case_pack: string | null;
  ti: number | null;
  hi: number | null;
  cert_non_gmo: boolean | null;
  cert_organic: boolean | null;
  cert_gluten_free: boolean | null;
  cert_kosher: boolean | null;
  cert_vegan: boolean | null;
};

type Brand = { id: string; name: string };
type Retailer = { id: string; name: string; banner: string | null };
type DcCode = { code: string; name: string };

const PRODUCT_SELECT = [
  "id", "brand_id", "description", "retail_upc", "size", "uom",
  "cost", "kehe_cost", "unfi_cost", "case_cost", "srp", "status", "created_at",
  "kehe_item", "unfi_east_item", "unfi_west_item",
  "unit_pack", "inner_pack", "master_case_pack", "ti", "hi",
  "cert_non_gmo", "cert_organic", "cert_gluten_free", "cert_kosher", "cert_vegan",
].join(",");

function fmt$(n: number | null) { return n == null ? "—" : `$${n.toFixed(2)}`; }
function fmtN(n: number | null) { return n == null ? "—" : String(n); }

function Check({ v }: { v: boolean | null }) {
  if (!v) return <span className="text-muted-foreground text-xs">—</span>;
  return <span className="text-green-600 font-bold text-xs">✓</span>;
}

// Sticky column offsets (px)
const FROZEN_DESC_W = 220;
const FROZEN_UPC_W = 130;

const stickyDescHead = {
  position: "sticky" as const, left: 0, top: 0, zIndex: 4,
  minWidth: FROZEN_DESC_W, maxWidth: FROZEN_DESC_W,
  background: "#1e3a4a", borderRight: "2px solid rgba(255,255,255,0.2)",
};
const stickyUpcHead = {
  position: "sticky" as const, left: FROZEN_DESC_W, top: 0, zIndex: 4,
  minWidth: FROZEN_UPC_W,
  background: "#1e3a4a", borderRight: "2px solid rgba(255,255,255,0.2)",
};
const stickyDescBody = (bg: string) => ({
  position: "sticky" as const, left: 0, zIndex: 2,
  minWidth: FROZEN_DESC_W, maxWidth: FROZEN_DESC_W,
  background: bg, borderRight: "2px solid var(--border)",
  whiteSpace: "normal" as const,
});
const stickyUpcBody = (bg: string) => ({
  position: "sticky" as const, left: FROZEN_DESC_W, zIndex: 2,
  minWidth: FROZEN_UPC_W,
  background: bg, borderRight: "2px solid var(--border)",
});

export default function BrandProductsPage() {
  const params = useParams();
  const brandId = (Array.isArray(params?.id) ? params?.id[0] : params?.id) as string;

  const [brand, setBrand] = useState<Brand | null>(null);
  const [realRole, setRole] = useState<Role>(null);
  // Admins can flip the brand pages to the client view (toggle next to the brand name).
  const [viewAsClient] = useViewAsClient();
  const role: Role = effectiveRole(realRole, viewAsClient);
  const [products, setProducts] = useState<Product[]>([]);
  const [authorizedCounts, setAuthorizedCounts] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [showArchived, setShowArchived] = useState(false);

  const [addOpen, setAddOpen] = useState(false);

  const csvRef = useRef<HTMLInputElement>(null);
  const [csvUploading, setCsvUploading] = useState(false);
  const [csvStatus, setCsvStatus] = useState("");

  const [query, setQuery] = useState("");


  // Tab state
  const [activeTab, setActiveTab] = useState<"products" | "apl" | "dc">("products");
  const [copyMode, setCopyMode] = useState(false);
  // Edit Mode: every editable cell becomes an input that saves on blur / Enter.
  const [editMode, setEditMode] = useState(false);
  // Edits are staged here (product id → changed fields) and only written to
  // Supabase when the user clicks "Save Changes" on exit.
  const [pendingEdits, setPendingEdits] = useState<Record<string, Partial<Product>>>({});
  const [cellErrors, setCellErrors] = useState<Record<string, string>>({});
  const [exitPromptOpen, setExitPromptOpen] = useState(false);
  const [savingEdits, setSavingEdits] = useState(false);
  const [saveEditsError, setSaveEditsError] = useState("");
  const [selectedCells, setSelectedCells] = useState<Set<string>>(new Set());
  const [copyConfirm, setCopyConfirm] = useState(false);
  const [includeHeaders, setIncludeHeaders] = useState(true);
  const [tableModalHtml, setTableModalHtml] = useState<string | null>(null);
  const tableModalRef = useRef<HTMLDivElement>(null);

  // APL state
  const [aplLoaded, setAplLoaded] = useState(false);
  const [aplLoading, setAplLoading] = useState(false);
  const [aplRetailers, setAplRetailers] = useState<Retailer[]>([]);
  const [aplAuthorized, setAplAuthorized] = useState<Set<string>>(new Set());
  const [aplSearch, setAplSearch] = useState("");
  const [dcSearch, setDcSearch] = useState("");
  const [aplShowAll, setAplShowAll] = useState(true);

  // DC state
  const [dcLoaded, setDcLoaded] = useState(false);
  // Export menu (icon next to the DC Assortment sub-tab)
  const [exportOpen, setExportOpen] = useState(false);
  const [exportSel, setExportSel] = useState({ products: true, apl: true, dcKehe: true, dcUnfi: true });
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState("");
  const [dcLoading, setDcLoading] = useState(false);
  const [dcListings, setDcListings] = useState<Map<string, boolean>>(new Map());
  const [unfiCodes, setUnfiCodes] = useState<DcCode[]>([]);
  const [keheCodes, setKeheCodes] = useState<DcCode[]>([]);

  // APL add-authorization form
  const [aplAddOpen, setAplAddOpen] = useState(false);
  const [aplAddRetailerIds, setAplAddRetailerIds] = useState<string[]>([]);
  const [aplAddProductIds, setAplAddProductIds] = useState<string[]>([]);
  const [aplAddSaving, setAplAddSaving] = useState(false);
  const [aplAddError, setAplAddError] = useState("");
  const [aplAddResult, setAplAddResult] = useState("");

  // DC add-listing form
  const [dcAddOpen, setDcAddOpen] = useState(false);
  const [dcAddDistributor, setDcAddDistributor] = useState<"UNFI" | "KeHE">("UNFI");
  const [dcAddTargets, setDcAddTargets] = useState<string[]>([]); // "DISTRIBUTOR|CODE"
  const [dcDist, setDcDist] = useState<"KeHE" | "UNFI">("KeHE"); // DC Assortment sub-tab
  const [dcAddCustomCode, setDcAddCustomCode] = useState("");
  const [dcAddProductIds, setDcAddProductIds] = useState<string[]>([]);
  const [dcAddSaving, setDcAddSaving] = useState(false);
  const [dcAddError, setDcAddError] = useState("");
  const [dcAddResult, setDcAddResult] = useState("");

  // Inline item-number editing (DC grid)
  const [editItemNum, setEditItemNum] = useState<{ productId: string; field: "unfi_east_item" | "unfi_west_item" | "kehe_item" } | null>(null);
  const [editItemNumVal, setEditItemNumVal] = useState("");

  const isRepOrAdmin = role === "admin" || role === "rep";

  useEffect(() => {
    if (!brandId) return;
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [brandId]);

  async function load() {
    setLoading(true);
    setError("");

    const { data: authData } = await supabase.auth.getUser();
    const userId = authData?.user?.id;
    if (!userId) { setError("Not authenticated"); setLoading(false); return; }

    const [profileRes, brandRes, productsRes] = await Promise.all([
      supabase.from("profiles").select("role").eq("id", userId).single(),
      supabase.from("brands").select("id,name").eq("id", brandId).single(),
      supabase.from("brand_products").select(PRODUCT_SELECT).eq("brand_id", brandId).order("description"),
    ]);

    if (profileRes.error) { setError(profileRes.error.message); setLoading(false); return; }
    if (brandRes.error) { setError(brandRes.error.message); setLoading(false); return; }
    if (productsRes.error) { setError(productsRes.error.message); setLoading(false); return; }

    setRole((profileRes.data?.role as Role) ?? null);
    setBrand(brandRes.data as Brand);
    setProducts((productsRes.data as unknown as Product[]) ?? []);

    if (brandRes.data) {
      const { data: authRows } = await supabase
        .from("authorized_products")
        .select("upc,retailer_id")
        .ilike("client_name", `%${brandRes.data.name}%`);

      const counts: Record<string, Set<string>> = {};
      ((authRows ?? []) as { upc: string; retailer_id: string }[]).forEach((r) => {
        if (!r.upc || !r.retailer_id) return;
        if (!counts[r.upc]) counts[r.upc] = new Set();
        counts[r.upc].add(r.retailer_id);
      });
      const flat: Record<string, number> = {};
      Object.entries(counts).forEach(([upc, set]) => { flat[upc] = set.size; });
      setAuthorizedCounts(flat);

    }

    setLoading(false);

    // Open a tab straight from the link, e.g. /brands/{id}/products?tab=apl or ?tab=dc
    const tabParam = new URLSearchParams(window.location.search).get("tab");
    if (tabParam === "apl") { setActiveTab("apl"); loadApl(); }
    else if (tabParam === "dc") { setActiveTab("dc"); loadDc((productsRes.data as unknown as Product[]) ?? []); }
  }

  async function loadApl(): Promise<{ retailers: Retailer[]; auth: Set<string> } | null> {
    if (aplLoaded) return { retailers: aplRetailers, auth: aplAuthorized };
    if (aplLoading) return null;
    setAplLoading(true);
    const brandName = brand?.name ?? "";
    const [retailersRes, byIdRes, byNameRes] = await Promise.all([
      supabase.from("retailers").select("id,name,banner").order("name"),
      supabase.from("authorized_products").select("upc,retailer_id").eq("brand_id", brandId),
      supabase.from("authorized_products").select("upc,retailer_id").is("brand_id", null).ilike("client_name", `%${brandName}%`),
    ]);
    // Deduplicate retailers by banner (falling back to name)
    const rawRetailers = (retailersRes.data as Retailer[]) ?? [];
    const seenBanners = new Set<string>();
    const dedupedRetailers: Retailer[] = [];
    for (const r of rawRetailers) {
      const key = r.banner ?? r.name;
      if (!seenBanners.has(key)) { seenBanners.add(key); dedupedRetailers.push(r); }
    }
    setAplRetailers(dedupedRetailers);
    // Merge both result sets, deduplicate by upc|retailer_id
    const authSet = new Set<string>();
    const seen = new Set<string>();
    for (const r of [...(byIdRes.data ?? []), ...(byNameRes.data ?? [])] as { upc: string; retailer_id: string }[]) {
      if (!r.upc || !r.retailer_id) continue;
      const k = `${r.upc}|${r.retailer_id}`;
      if (!seen.has(k)) { seen.add(k); authSet.add(k); }
    }
    setAplAuthorized(authSet);
    setAplLoaded(true);
    setAplLoading(false);
    return { retailers: dedupedRetailers, auth: authSet };
  }

  async function loadDc(prods: Product[]): Promise<{ listings: Map<string, boolean>; kehe: DcCode[]; unfi: DcCode[] } | null> {
    if (dcLoaded) return { listings: dcListings, kehe: keheCodes, unfi: unfiCodes };
    if (dcLoading) return null;
    console.log("[loadDc/brand] starting — prods:", prods.length, "brandId:", brandId);
    setDcLoading(true);

    // Step 1: confirm the API can see the table
    const { count: tableCount, error: countErr } = await supabase
      .from("distributor_dc_listings")
      .select("*", { count: "exact", head: true });
    console.log("[loadDc/brand] table count:", tableCount, "countErr:", countErr);

    // Step 2: 5-row sample
    const { data: sample, error: sampleErr } = await supabase
      .from("distributor_dc_listings")
      .select("id,brand_product_id,distributor,dc_code,listed")
      .limit(5);
    console.log("[loadDc/brand] 5-row sample:", sample, "sampleErr:", sampleErr);

    // Build a set of this brand's product IDs for the listing map
    const brandProductIds = new Set(prods.map((p) => p.id));

    type DcRow = { brand_product_id: string; distributor: string; dc_code: string; dc_name: string | null; listed: boolean };
    const map = new Map<string, boolean>();
    const unfiMap = new Map<string, string>();
    const keheMap = new Map<string, string>();
    const PAGE = 1000;
    let from = 0;
    while (true) {
      // Fetch ALL rows globally so every DC code shows as a column
      const { data, error } = await supabase
        .from("distributor_dc_listings")
        .select("brand_product_id,distributor,dc_code,dc_name,listed")
        .range(from, from + PAGE - 1)
        .order("distributor")
        .order("dc_code");
      console.log(`[loadDc/brand] range(${from},${from + PAGE - 1}): rows=${data?.length ?? "null"} error=${error?.message ?? "none"}`);
      if (error) { console.error("[loadDc/brand] fetch error:", error); setError(`DC load error: ${error.message}`); setDcLoading(false); return null; }
      const rows = (data ?? []) as DcRow[];
      if (from === 0 && rows.length > 0) {
        console.log("[loadDc/brand] first row:", JSON.stringify(rows[0]));
        console.log("[loadDc/brand] brandProductIds (first 5):", [...brandProductIds].slice(0, 5));
      }
      rows.forEach((r) => {
        // Only add to listing map for this brand's SKUs
        if (brandProductIds.has(r.brand_product_id)) {
          map.set(`${r.brand_product_id}|${(r.distributor ?? "").toUpperCase()}|${r.dc_code}`, r.listed);
        }
        // Build DC code lists from all rows so every known DC shows as a column
        // Keep a DC's name if any row has one (rows without a name don't overwrite it).
        const target = (r.distributor ?? "").toUpperCase() === "UNFI" ? unfiMap : (r.distributor ?? "").toUpperCase() === "KEHE" ? keheMap : null;
        if (target && (r.dc_name?.trim() || !target.has(r.dc_code))) target.set(r.dc_code, r.dc_name?.trim() || r.dc_code);
      });
      if (rows.length < PAGE) break;
      from += PAGE;
    }
    console.log("[loadDc/brand] done — dcListings entries:", map.size, "KeHE codes:", keheMap.size, "UNFI codes:", unfiMap.size);
    const unfiList = [...unfiMap.entries()].map(([code, name]) => ({ code, name })).sort((a, b) => a.code.localeCompare(b.code));
    const keheList = [...keheMap.entries()].map(([code, name]) => ({ code, name })).sort((a, b) => a.code.localeCompare(b.code));
    setDcListings(map);
    setUnfiCodes(unfiList);
    setKeheCodes(keheList);
    setDcLoaded(true);
    setDcLoading(false);
    return { listings: map, kehe: keheList, unfi: unfiList };
  }

  // ── Export (icon next to DC Assortment): same choices as the Products Library export,
  // for this brand's active SKUs. One workbook, one sheet per ticked section.
  async function exportBrand() {
    setExportError("");
    setExporting(true);
    try {
      const rows = products
        .filter((p) => p.status === "active")
        .sort((a, b) => (a.description ?? "").localeCompare(b.description ?? ""));
      const brandName = brand?.name ?? "";
      const textUpc = (ws: XLSX.WorkSheet, n: number, col: number) => {
        for (let r = 1; r <= n; r++) {
          const cell = ws[XLSX.utils.encode_cell({ r, c: col })];
          if (cell) { cell.t = "s"; cell.v = String(cell.v); cell.z = "@"; }
        }
      };
      const wb = XLSX.utils.book_new();
      if (exportSel.products) {
        const yn = (v: boolean | null) => (v == null ? "" : v ? "Yes" : "No");
        const ws = XLSX.utils.aoa_to_sheet([
          ["Brand", "Description", "UPC", "Size", "UOM", "KeHE", "UNFI East", "UNFI West",
           "Unit Cost", "KeHE Cost", "UNFI Cost", "Case Cost", "SRP",
           "Unit Pack", "Inner Pack", "Master Case", "TI", "HI",
           "Non-GMO", "Organic", "GF", "Kosher", "Vegan", "Authorized Retailers"],
          ...rows.map((p) => [
            brandName, p.description ?? "", p.retail_upc ?? "", p.size ?? "", p.uom ?? "",
            p.kehe_item ?? "", p.unfi_east_item ?? "", p.unfi_west_item ?? "",
            p.cost ?? "", p.kehe_cost ?? "", p.unfi_cost ?? "", p.case_cost ?? "", p.srp ?? "",
            p.unit_pack ?? "", p.inner_pack ?? "", p.master_case_pack ?? "", p.ti ?? "", p.hi ?? "",
            yn(p.cert_non_gmo), yn(p.cert_organic), yn(p.cert_gluten_free), yn(p.cert_kosher), yn(p.cert_vegan),
            p.retail_upc ? (authorizedCounts[p.retail_upc] ?? 0) : 0,
          ]),
        ]);
        textUpc(ws, rows.length, 2);
        ws["!cols"] = [{ wch: 28 }, { wch: 40 }, { wch: 15 }];
        XLSX.utils.book_append_sheet(wb, ws, "Products");
      }
      if (exportSel.apl) {
        const apl = await loadApl();
        if (!apl) { setExportError("APL is still loading — try again in a moment."); return; }
        const ws = XLSX.utils.aoa_to_sheet([
          ["Brand", "Description", "UPC", ...apl.retailers.map((r) => r.banner ?? r.name)],
          ...rows.map((p) => [
            brandName, p.description ?? "", p.retail_upc ?? "",
            ...apl.retailers.map((r) => (p.retail_upc && apl.auth.has(`${p.retail_upc}|${r.id}`) ? "✓" : "")),
          ]),
        ]);
        textUpc(ws, rows.length, 2);
        ws["!cols"] = [{ wch: 28 }, { wch: 40 }, { wch: 15 }];
        XLSX.utils.book_append_sheet(wb, ws, "APL");
      }
      if (exportSel.dcKehe || exportSel.dcUnfi) {
        const dc = await loadDc(products);
        if (!dc) { setExportError("DC Assortment is still loading — try again in a moment."); return; }
        const dcRows = rows.map((p) => ({
          id: p.id, brand: brandName, description: p.description ?? "", upc: p.retail_upc,
          kehe_item: p.kehe_item, unfi_east_item: p.unfi_east_item, unfi_west_item: p.unfi_west_item,
        }));
        const listed = (pid: string, d: string, code: string) => dc.listings.get(`${pid}|${d}|${code}`) ?? false;
        if (exportSel.dcKehe) XLSX.utils.book_append_sheet(wb, dcSheet("KeHE", dcRows, dc.kehe, listed), "DC KeHE");
        if (exportSel.dcUnfi) XLSX.utils.book_append_sheet(wb, dcSheet("UNFI", dcRows, dc.unfi, listed), "DC UNFI");
      }
      const dcPart = exportSel.dcKehe && exportSel.dcUnfi ? "DC" : exportSel.dcKehe ? "DC KeHE" : exportSel.dcUnfi ? "DC UNFI" : "";
      const what = [exportSel.products && "Product", exportSel.apl && "APL", dcPart].filter(Boolean).join("-");
      XLSX.writeFile(wb, exportFileName(what, brandName ? [brandName] : []));
      setExportOpen(false);
    } finally {
      setExporting(false);
    }
  }

  function switchTab(tab: "products" | "apl" | "dc") {
    setActiveTab(tab);
    if (tab === "apl" && !aplLoaded) loadApl();
    if (tab === "dc" && !dcLoaded) loadDc(products);
  }

  async function toggleApl(upc: string, retailerId: string) {
    const key = `${upc}|${retailerId}`;
    const isAuth = aplAuthorized.has(key);
    if (isAuth) {
      await supabase.from("authorized_products")
        .delete()
        .eq("brand_id", brandId)
        .eq("retailer_id", retailerId)
        .eq("upc", upc);
      setAplAuthorized((prev) => { const n = new Set(prev); n.delete(key); return n; });
    } else {
      await supabase.from("authorized_products")
        .insert({ brand_id: brandId, retailer_id: retailerId, upc, client_name: brand?.name ?? "" });
      setAplAuthorized((prev) => { const n = new Set(prev); n.add(key); return n; });
    }
  }

  async function toggleDc(bpId: string, distributor: string, dcCode: string) {
    const key = `${bpId}|${distributor.toUpperCase()}|${dcCode}`;
    const current = dcListings.get(key) ?? false;
    const newVal = !current;
    const { error: upsertErr } = await supabase.from("distributor_dc_listings").upsert(
      { brand_product_id: bpId, distributor, dc_code: dcCode, listed: newVal },
      { onConflict: "brand_product_id,distributor,dc_code" }
    );
    if (!upsertErr) {
      setDcListings((prev) => { const n = new Map(prev); n.set(key, newVal); return n; });
    }
  }

  // Adds every ticked retailer × ticked SKU pair; pairs already authorized are skipped.
  async function addAplAuthorization() {
    if (aplAddRetailerIds.length === 0 || aplAddProductIds.length === 0) { setAplAddError("Tick at least one retailer and one SKU"); return; }
    const picked = products.filter((p) => aplAddProductIds.includes(p.id) && p.retail_upc);
    if (picked.length === 0) { setAplAddError("The selected SKUs have no UPC"); return; }
    const rows: { brand_id: string; retailer_id: string; upc: string; client_name: string }[] = [];
    const keys: string[] = [];
    let skipped = 0;
    for (const product of picked) {
      for (const retailerId of aplAddRetailerIds) {
        const key = `${product.retail_upc}|${retailerId}`;
        if (aplAuthorized.has(key) || keys.includes(key)) { skipped++; continue; }
        keys.push(key);
        rows.push({ brand_id: brandId, retailer_id: retailerId, upc: product.retail_upc!, client_name: brand?.name ?? "" });
      }
    }
    if (rows.length === 0) { setAplAddError("All selected pairs are already authorized"); return; }
    setAplAddSaving(true);
    setAplAddError("");
    setAplAddResult("");
    const { error } = await supabase.from("authorized_products").insert(rows);
    if (error) { setAplAddError(error.message); setAplAddSaving(false); return; }
    setAplAuthorized((prev) => { const n = new Set(prev); keys.forEach((k) => n.add(k)); return n; });
    setAplAddResult(`Added ${rows.length} authorization${rows.length !== 1 ? "s" : ""}${skipped ? ` (${skipped} already authorized, skipped)` : ""}.`);
    setAplAddOpen(false);
    setAplAddRetailerIds([]); setAplAddProductIds([]);
    setAplAddSaving(false);
  }

  // Lists every ticked DC × ticked SKU pair (plus an optional new DC code); pairs already listed are skipped.
  async function addDcListing() {
    const custom = dcAddCustomCode.trim().toUpperCase();
    const targets = [...dcAddTargets];
    if (custom && !targets.includes(`${dcAddDistributor}|${custom}`)) targets.push(`${dcAddDistributor}|${custom}`);
    if (targets.length === 0 || dcAddProductIds.length === 0) { setDcAddError("Tick at least one DC and one SKU"); return; }
    const rows: { brand_product_id: string; distributor: string; dc_code: string; listed: boolean }[] = [];
    const keys: string[] = [];
    let skipped = 0;
    for (const productId of dcAddProductIds) {
      for (const t of targets) {
        const cut = t.indexOf("|");
        const distributor = t.slice(0, cut);
        const dcCode = t.slice(cut + 1);
        const key = `${productId}|${distributor.toUpperCase()}|${dcCode}`;
        if (dcListings.get(key) || keys.includes(key)) { skipped++; continue; }
        keys.push(key);
        rows.push({ brand_product_id: productId, distributor, dc_code: dcCode, listed: true });
      }
    }
    if (rows.length === 0) { setDcAddError("All selected pairs are already listed"); return; }
    setDcAddSaving(true);
    setDcAddError("");
    setDcAddResult("");
    const { error } = await supabase.from("distributor_dc_listings").upsert(rows, { onConflict: "brand_product_id,distributor,dc_code" });
    if (error) { setDcAddError(error.message); setDcAddSaving(false); return; }
    setDcListings((prev) => { const n = new Map(prev); keys.forEach((k) => n.set(k, true)); return n; });
    if (custom && dcAddDistributor === "UNFI" && !unfiCodes.find((c) => c.code === custom)) {
      setUnfiCodes((prev) => [...prev, { code: custom, name: custom }].sort((a, b) => a.code.localeCompare(b.code)));
    } else if (custom && dcAddDistributor === "KeHE" && !keheCodes.find((c) => c.code === custom)) {
      setKeheCodes((prev) => [...prev, { code: custom, name: custom }].sort((a, b) => a.code.localeCompare(b.code)));
    }
    setDcAddResult(`Added ${rows.length} DC listing${rows.length !== 1 ? "s" : ""}${skipped ? ` (${skipped} already listed, skipped)` : ""}.`);
    setDcAddOpen(false);
    setDcAddTargets([]); setDcAddProductIds([]); setDcAddCustomCode("");
    setDcAddSaving(false);
  }

  async function saveItemNum(productId: string, field: "unfi_east_item" | "unfi_west_item" | "kehe_item", value: string) {
    const trimmed = value.trim() || null;
    setEditItemNum(null);
    const { error } = await supabase.from("brand_products").update({ [field]: trimmed }).eq("id", productId);
    if (!error) {
      setProducts((prev) => prev.map((p) => p.id === productId ? { ...p, [field]: trimmed } : p));
    }
  }

  const displayProducts = useMemo(() => {
    return products
      .filter((p) => showArchived || p.status === "active")
      .filter((p) => {
        if (!query) return true;
        const q = query.toLowerCase();
        return (
          p.description.toLowerCase().includes(q) ||
          (p.retail_upc ?? "").toLowerCase().includes(q) ||
          (p.size ?? "").toLowerCase().includes(q)
        );
      });
  }, [products, showArchived, query]);

  const aplProducts = useMemo(() => {
    return products.filter((p) => p.status === "active").filter((p) => {
      if (!aplSearch) return true;
      const q = aplSearch.toLowerCase();
      return p.description.toLowerCase().includes(q) || (p.retail_upc ?? "").includes(q);
    });
  }, [products, aplSearch]);

  // Columns A–Z by the name shown in the header (banner, else name).
  const aplVisibleRetailers = useMemo(() => {
    const list = aplShowAll
      ? aplRetailers
      : aplRetailers.filter((r) =>
          aplProducts.some((p) => p.retail_upc && aplAuthorized.has(`${p.retail_upc}|${r.id}`))
        );
    return [...list].sort((x, y) =>
      (x.banner ?? x.name ?? "").localeCompare(y.banner ?? y.name ?? "", undefined, { sensitivity: "base" })
    );
  }, [aplRetailers, aplShowAll, aplProducts, aplAuthorized]);

  const dcProducts = useMemo(() => {
    const q = dcSearch.trim().toLowerCase();
    return products.filter((p) => p.status === "active").filter((p) =>
      !q || p.description.toLowerCase().includes(q) || (p.retail_upc ?? "").includes(q)
    );
  }, [products, dcSearch]);

  // Status dropdown: "Active" = status 'active', "Archived" = status 'archived'
  // (the database value is unchanged, so archived SKUs stay hidden elsewhere).
  async function setProductStatus(id: string, status: "active" | "archived") {
    const prevStatus = products.find((p) => p.id === id)?.status;
    setProducts((prev) => prev.map((p) => p.id === id ? { ...p, status } : p));
    const { error: err } = await supabase.from("brand_products").update({ status }).eq("id", id);
    if (err) {
      setProducts((prev) => prev.map((p) => p.id === id ? { ...p, status: prevStatus ?? p.status } : p));
      setError(`Status not saved: ${err.message}`);
    }
  }

  async function handleCsvUpload(file: File) {
    setCsvUploading(true);
    setCsvStatus("Parsing…");
    const text = await file.text();
    const lines = text.split(/\r?\n/).filter(Boolean);
    if (lines.length < 2) { setCsvStatus("CSV is empty or has no data rows."); setCsvUploading(false); return; }
    const headers = lines[0].split(",").map((h) => h.trim().toLowerCase().replace(/"/g, ""));
    const rows = lines.slice(1).map((line) => {
      const vals = line.split(",").map((v) => v.trim().replace(/"/g, ""));
      const obj: Record<string, string> = {};
      headers.forEach((h, i) => { obj[h] = vals[i] ?? ""; });
      return obj;
    });
    const insertRows = rows.filter((r) => r.description?.trim()).map((r) => ({
      brand_id: brandId,
      description: r.description.trim(),
      retail_upc: r.upc?.trim() || r.retail_upc?.trim() || null,
      size: r.size?.trim() || null,
      srp: r.srp ? parseFloat(r.srp) : null,
      cost: r.cost ? parseFloat(r.cost) : null,
      kehe_cost: r.kehe_cost ? parseFloat(r.kehe_cost) : null,
      unfi_cost: r.unfi_cost ? parseFloat(r.unfi_cost) : null,
      status: "active",
    }));
    if (insertRows.length === 0) { setCsvStatus("No valid rows found."); setCsvUploading(false); return; }
    const { error } = await supabase.from("brand_products").upsert(insertRows, { onConflict: "brand_id,retail_upc", ignoreDuplicates: false });
    if (error) { setCsvStatus(`Error: ${error.message}`); } else { setCsvStatus(`Imported ${insertRows.length} products.`); load(); }
    setCsvUploading(false);
  }

  // Shared brand header (in the brand layout): keep its brand name in step after a rename.
  useBrandHeaderSlot({
    onRenamed: (name) => setBrand((b) => (b ? { ...b, name } : b)),
  });

  if (loading) return <div className="text-sm text-muted-foreground">Loading products…</div>;


  const thStyle = "px-3 py-2 font-medium text-muted-foreground whitespace-nowrap text-left text-xs";
  const tdStyle = "px-3 py-2 text-xs whitespace-nowrap";
  const groupTh = "px-3 py-1 text-xs font-semibold text-white/80 text-center";
  // Products table: dark teal group header with bigger text; light teal column header; dark teal border.
  const prodGroupTh = "px-3 py-2 text-sm font-bold tracking-wide text-white text-center";

  // Shared tab button style
  function tabCls(tab: string) {
    return `px-4 py-2 text-sm font-medium border-b-2 transition-colors whitespace-nowrap ${
      activeTab === tab
        ? "border-foreground text-foreground"
        : "border-transparent text-muted-foreground hover:text-foreground"
    }`;
  }

  // Copy Mode helpers
  const COPY_COLS = ["description", "retail_upc", "size", "uom", "kehe_item", "unfi_east_item", "unfi_west_item", "cost", "case_cost", "srp"];
  const COL_LABELS: Record<string, string> = {
    description: "Description", retail_upc: "UPC", size: "Size", uom: "UOM",
    kehe_item: "KeHE", unfi_east_item: "UNFI East", unfi_west_item: "UNFI West",
    cost: "Unit Cost", case_cost: "Case Cost", srp: "SRP",
  };

  function toggleCell(rowIdx: number, col: string) {
    const key = `${rowIdx}-${col}`;
    setSelectedCells((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  }

  function getProductCellValue(product: Product, col: string): string {
    switch (col) {
      case "description": return product.description ?? "";
      case "retail_upc": return product.retail_upc ?? "";
      case "size": return product.size ?? "";
      case "uom": return product.uom ?? "";
      case "kehe_item": return product.kehe_item ?? "";
      case "unfi_east_item": return product.unfi_east_item ?? "";
      case "unfi_west_item": return product.unfi_west_item ?? "";
      case "cost": return product.cost != null ? `$${product.cost.toFixed(2)}` : "";
      case "case_cost": return product.case_cost != null ? `$${product.case_cost.toFixed(2)}` : "";
      case "srp": return product.srp != null ? `$${product.srp.toFixed(2)}` : "";
      default: return "";
    }
  }

  function buildRowMap() {
    const rowMap = new Map<number, Map<string, string>>();
    for (const key of selectedCells) {
      const dashIdx = key.indexOf("-");
      const rowIdx = parseInt(key.slice(0, dashIdx));
      const col = key.slice(dashIdx + 1);
      if (!rowMap.has(rowIdx)) rowMap.set(rowIdx, new Map());
      const product = displayProducts[rowIdx];
      if (!product) continue;
      rowMap.get(rowIdx)!.set(col, getProductCellValue(product, col));
    }
    return rowMap;
  }

  async function copyForExcel() {
    const rowMap = buildRowMap();
    const activeCols = COPY_COLS.filter((c) => [...rowMap.values()].some((m) => m.has(c)));
    const dataLines = [...rowMap.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([, cols]) => activeCols.map((c) => cols.get(c) ?? "").join("\t"));
    const lines = includeHeaders
      ? [activeCols.map((c) => COL_LABELS[c] ?? c).join("\t"), ...dataLines]
      : dataLines;
    await navigator.clipboard.writeText(lines.join("\n"));
    setCopyConfirm(true);
    setTimeout(() => setCopyConfirm(false), 1500);
  }

  function openTableModal() {
    const rowMap = buildRowMap();
    const activeCols = COPY_COLS.filter((c) => [...rowMap.values()].some((m) => m.has(c)));
    const stripDollar = (v: string) => v.replace(/^\$/, "");
    const sortedRows = [...rowMap.entries()].sort((a, b) => a[0] - b[0]);
    const thStyle = `border:1px solid #d1d5db;background:#f3f4f6;padding:8px 14px;font-weight:bold;text-align:left;`;
    const tdStyle = `border:1px solid #d1d5db;padding:8px 14px;`;
    const headerRow = includeHeaders
      ? `<tr>${activeCols.map((c) => `<th style="${thStyle}">${COL_LABELS[c] ?? c}</th>`).join("")}</tr>`
      : "";
    const dataRows = sortedRows
      .map(([, cols]) => `<tr>${activeCols.map((c) => `<td style="${tdStyle}">${stripDollar(cols.get(c) ?? "")}</td>`).join("")}</tr>`)
      .join("");
    const html = `<table style="border-collapse:collapse;font-family:Arial,sans-serif;font-size:13px;">${headerRow}${dataRows}</table>`;
    setTableModalHtml(html);
    setTimeout(() => {
      const el = tableModalRef.current;
      if (!el) return;
      const sel = window.getSelection();
      if (!sel) return;
      const range = document.createRange();
      range.selectNodeContents(el);
      sel.removeAllRanges();
      sel.addRange(range);
    }, 50);
  }

  // ── Edit Mode (per-cell editing) ────────────────────────────────────────
  type CellKind = "text" | "money" | "number" | "bool";
  type EditableField =
    | "description" | "retail_upc" | "size" | "uom" | "kehe_item" | "unfi_east_item" | "unfi_west_item"
    | "cost" | "kehe_cost" | "unfi_cost" | "case_cost" | "srp"
    | "unit_pack" | "inner_pack" | "master_case_pack" | "ti" | "hi"
    | "cert_non_gmo" | "cert_organic" | "cert_gluten_free" | "cert_kosher" | "cert_vegan";

  const pendingCount = Object.values(pendingEdits).reduce((n, patch) => n + Object.keys(patch).length, 0);

  // Same parsing rules as the product Edit form used.
  function parseCell(field: EditableField, kind: CellKind, raw: string | boolean): { value: string | number | boolean | null } | { error: string } {
    if (kind === "bool") return { value: raw ? true : null };
    if (kind === "text") {
      const v = String(raw).trim() || null;
      if (field === "description" && !v) return { error: "Description is required." };
      return { value: v };
    }
    const t = String(raw).trim().replace(/^\$/, "");
    if (t === "") return { value: null };
    const n = parseFloat(t);
    return isNaN(n) ? { error: `"${raw}" is not a number.` } : { value: n };
  }

  // Stage a cell change locally; nothing is written until Save Changes.
  function stageCell(product: Product, field: EditableField, kind: CellKind, raw: string | boolean) {
    const key = `${product.id}|${field}`;
    const parsed = parseCell(field, kind, raw);
    if ("error" in parsed) { setCellErrors((e) => ({ ...e, [key]: parsed.error })); return; }
    setCellErrors((e) => { const n = { ...e }; delete n[key]; return n; });
    setPendingEdits((prev) => {
      const patch = { ...(prev[product.id] ?? {}) } as Record<string, unknown>;
      if ((product[field] ?? null) === parsed.value) delete patch[field];
      else patch[field] = parsed.value;
      const next = { ...prev };
      if (Object.keys(patch).length) next[product.id] = patch as Partial<Product>;
      else delete next[product.id];
      return next;
    });
  }

  function leaveEditMode() {
    setEditMode(false);
    setPendingEdits({});
    setCellErrors({});
    setExitPromptOpen(false);
    setSaveEditsError("");
  }

  // Exit Edit Mode: ask Save / Cancel only if something changed.
  function requestExitEditMode() {
    if (pendingCount === 0 && Object.keys(cellErrors).length === 0) leaveEditMode();
    else { setSaveEditsError(""); setExitPromptOpen(true); }
  }

  async function saveAllEdits() {
    setSavingEdits(true);
    setSaveEditsError("");
    const failed: Record<string, Partial<Product>> = {};
    const messages: string[] = [];
    for (const [id, patch] of Object.entries(pendingEdits)) {
      const { error } = await supabase.from("brand_products").update(patch).eq("id", id);
      if (error) { failed[id] = patch; messages.push(error.message); continue; }
      setProducts((prev) => prev.map((p) => (p.id === id ? { ...p, ...patch } : p)));
    }
    setSavingEdits(false);
    if (messages.length) {
      // Keep only the failed edits so the user can retry or cancel them.
      setPendingEdits(failed);
      setSaveEditsError(`${Object.keys(failed).length} SKU(s) not saved: ${[...new Set(messages)].join("; ")}`);
      return;
    }
    leaveEditMode();
  }

  function editCell(product: Product, field: EditableField, kind: CellKind) {
    const key = `${product.id}|${field}`;
    const staged = pendingEdits[product.id];
    const isChanged = !!staged && field in staged;
    const shown = isChanged ? staged[field] : product[field];
    const err = cellErrors[key];
    const changedStyle = isChanged ? { background: "#fef9c3" } : {};
    if (kind === "bool") {
      return (
        <input
          type="checkbox"
          checked={!!shown}
          onChange={(e) => stageCell(product, field, kind, e.target.checked)}
          style={isChanged ? { outline: "2px solid #facc15" } : undefined}
        />
      );
    }
    const initial = shown == null ? "" : String(shown);
    return (
      <input
        key={`${key}|${initial}`}
        type="text"
        defaultValue={initial}
        title={err}
        inputMode={kind === "text" ? undefined : "decimal"}
        onBlur={(e) => { if (e.target.value !== initial || err) stageCell(product, field, kind, e.target.value); }}
        onKeyDown={(e) => {
          if (e.key === "Enter") (e.target as HTMLInputElement).blur();
          if (e.key === "Escape") { (e.target as HTMLInputElement).value = initial; (e.target as HTMLInputElement).blur(); }
        }}
        className={`w-full min-w-[70px] rounded px-1.5 py-0.5 text-xs ${field === "retail_upc" ? "font-mono" : ""}`}
        style={{
          border: `1px solid ${err ? "#ef4444" : isChanged ? "#facc15" : "var(--border)"}`,
          background: "var(--background)",
          color: "var(--foreground)",
          ...changedStyle,
        }}
      />
    );
  }

  function mkSelStyle(rowIdx: number, col: string, base?: CSSProperties): CSSProperties {
    if (!copyMode) return base ?? {};
    const isSel = selectedCells.has(`${rowIdx}-${col}`);
    return { ...(base ?? {}), cursor: "pointer", ...(isSel ? { background: "#ccfbf1", outline: "2px solid #2dd4bf", outlineOffset: "-2px" } : {}) };
  }

  function mkSelClick(rowIdx: number, col: string): (() => void) | undefined {
    return copyMode ? () => toggleCell(rowIdx, col) : undefined;
  }

  // Sub-tab row icon button; its name shows right under it on hover.
  const iconBtn = (title: string, on: boolean, onClick: () => void, path: React.ReactNode, badge?: number, disabled?: boolean) => (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={title}
      aria-pressed={on}
      className="group relative self-center ml-1 flex h-8 w-8 items-center justify-center rounded-md transition hover:opacity-90 disabled:opacity-50"
      style={on ? { background: "#0d9488", color: "#fff" } : { background: "#123b52", color: "#fff" }}
    >
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{path}</svg>
      {badge ? <span className="absolute -top-1.5 -right-1.5 rounded-full px-1 text-[9px] font-bold" style={{ background: "#78f5cd", color: "#123b52" }}>{badge}</span> : null}
      <span role="tooltip" className="pointer-events-none absolute left-1/2 top-full z-40 mt-1.5 -translate-x-1/2 whitespace-nowrap rounded-md px-2 py-1 text-[11px] font-medium opacity-0 shadow-md transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100" style={{ background: "#123b52", color: "#fff" }}>{title}</span>
    </button>
  );

  // Sub-tab row search box with a magnifier.
  const searchBox = (value: string, onChange: (v: string) => void, placeholder: string, label: string) => (
    <div className="relative self-center ml-2">
      <svg className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#64748b" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" />
      </svg>
      <input
        type="search"
        placeholder={placeholder}
        aria-label={label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-8 w-64 rounded-md pl-8 pr-2 text-xs focus:outline-none focus:ring-2"
        style={{ border: "1px solid var(--border)", background: "var(--card)", color: "var(--foreground)" }}
      />
    </div>
  );

  return (
    <div className="space-y-6">
      {error && <p className="text-sm text-red-600">{error}</p>}

      {/* Tab bar, with the SKU count on the right */}
      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-border">
        <div className="flex">
          <button onClick={() => switchTab("products")} className={tabCls("products")}>Products</button>
          <button onClick={() => switchTab("apl")} className={tabCls("apl")}>APL</button>
          <button onClick={() => switchTab("dc")} className={tabCls("dc")}>DC Assortment</button>
          <div className="relative self-center ml-1">
            <button
              type="button"
              onClick={() => { setExportOpen((o) => !o); setExportError(""); }}
              disabled={products.length === 0}
              data-tour="products-export"
              aria-label="Export"
              aria-haspopup="menu"
              aria-expanded={exportOpen}
              className="group relative flex h-8 w-8 items-center justify-center rounded-md transition hover:opacity-90 disabled:opacity-40"
              style={{ background: "#123b52", color: "#fff" }}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M12 3v12" /><path d="m7 10 5 5 5-5" /><path d="M5 21h14" />
              </svg>
              {!exportOpen && <><span role="tooltip" className="pointer-events-none absolute left-1/2 top-full z-40 mt-1.5 -translate-x-1/2 whitespace-nowrap rounded-md px-2 py-1 text-[11px] font-medium opacity-0 shadow-md transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100" style={{ background: "#123b52", color: "#fff" }}>Export</span></>}
            </button>
            {exportOpen && (
              <div className="absolute left-0 mt-1 z-30 w-64 rounded-lg border bg-background shadow-lg p-3 text-sm space-y-2">
                <div className="text-xs text-muted-foreground">
                  Exporting <span className="font-medium text-foreground">{brand?.name ?? "this brand"}</span> (active SKUs). Choose what to include:
                </div>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={exportSel.products && exportSel.apl && exportSel.dcKehe && exportSel.dcUnfi}
                    onChange={(e) => setExportSel({ products: e.target.checked, apl: e.target.checked, dcKehe: e.target.checked, dcUnfi: e.target.checked })}
                  />
                  <span className="font-medium">All</span>
                </label>
                {([["products", "Products"], ["apl", "APL"], ["dcKehe", "DC Assortment — KeHE"], ["dcUnfi", "DC Assortment — UNFI"]] as const).map(([key, label]) => (
                  <label key={key} className="flex items-center gap-2 cursor-pointer pl-4">
                    <input
                      type="checkbox"
                      checked={exportSel[key]}
                      onChange={(e) => setExportSel((sel) => ({ ...sel, [key]: e.target.checked }))}
                    />
                    {label}
                  </label>
                ))}
                {exportError && <p className="text-xs text-red-600">{exportError}</p>}
                <div className="flex gap-2 pt-1">
                  <button
                    type="button"
                    onClick={exportBrand}
                    disabled={exporting || !(exportSel.products || exportSel.apl || exportSel.dcKehe || exportSel.dcUnfi)}
                    className="px-3 py-1.5 rounded-lg text-sm font-medium disabled:opacity-50"
                    style={{ background: "var(--foreground)", color: "var(--background)" }}
                  >
                    {exporting ? "Exporting…" : "Download"}
                  </button>
                  <button type="button" onClick={() => setExportOpen(false)} className="px-3 py-1.5 rounded-lg text-sm text-muted-foreground hover:text-foreground">
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </div>
          {/* Products sub-tab: Add, Copy Mode and Edit Mode as icons beside the export icon */}
          {activeTab === "products" && (() => {
            return (
              <>
                {isRepOrAdmin && iconBtn("Add product", addOpen, () => setAddOpen((v) => !v), <path d="M12 5v14M5 12h14" />)}
                {isRepOrAdmin && iconBtn(csvUploading ? "Uploading CSV…" : "CSV upload", false, () => csvRef.current?.click(),
                  <><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" /><path d="M14 3v5h5" /><path d="M12 18v-6" /><path d="m9.5 14.5 2.5-2.5 2.5 2.5" /></>,
                  undefined, csvUploading)}
                {iconBtn(copyMode ? "Exit Copy Mode" : "Copy Mode", copyMode,
                  () => { if (editMode) { requestExitEditMode(); return; } setCopyMode((v) => { if (v) setSelectedCells(new Set()); return !v; }); },
                  <><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M5 15V5a2 2 0 0 1 2-2h10" /></>)}
                {isRepOrAdmin && iconBtn(editMode ? `Exit Edit Mode${pendingCount ? ` (${pendingCount} unsaved)` : ""}` : "Edit Mode", editMode,
                  () => {
                    if (editMode) { requestExitEditMode(); return; }
                    setCopyMode(false); setSelectedCells(new Set());
                    setEditMode(true);
                  },
                  <><path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" /></>, editMode ? pendingCount : undefined)}
                {iconBtn(showArchived ? "Hide archived" : "Show archived", showArchived, () => setShowArchived((v) => !v),
                  <><rect x="3" y="4" width="18" height="5" rx="1" /><path d="M5 9v10a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9M10 13h4" /></>)}
                {searchBox(query, setQuery, "Search description or UPC…", "Search products")}
              </>
            );
          })()}
          {/* APL sub-tab: Bulk add as an icon, search, and the authorized-only tick box */}
          {activeTab === "apl" && (
            <>
              {isRepOrAdmin && iconBtn("Bulk Add Authorization", aplAddOpen,
                () => { setAplAddOpen((v) => !v); setAplAddError(""); setAplAddResult(""); },
                <path d="M12 5v14M5 12h14" />, undefined, !aplLoaded)}
              {searchBox(aplSearch, setAplSearch, "Search description or UPC…", "Search APL SKUs")}
              <label className="self-center ml-3 flex items-center gap-1.5 text-xs text-muted-foreground cursor-pointer whitespace-nowrap">
                <input type="checkbox" checked={!aplShowAll} onChange={(e) => setAplShowAll(!e.target.checked)} />
                Authorized retailers only
              </label>
            </>
          )}
          {/* DC sub-tab: Bulk add as an icon, KeHE / UNFI switch, search */}
          {activeTab === "dc" && (
            <>
              {isRepOrAdmin && iconBtn("Bulk Add DC Listing", dcAddOpen,
                () => { setDcAddOpen((v) => !v); setDcAddError(""); setDcAddResult(""); },
                <path d="M12 5v14M5 12h14" />, undefined, !dcLoaded)}
              {dcLoaded && (
                <div role="radiogroup" aria-label="Distributor" className="self-center ml-2 inline-flex items-center gap-0.5 rounded-md p-0.5" style={{ background: "#e2e8f0", border: "1px solid #c9d4dc" }}>
                  {(["KeHE", "UNFI"] as const).map((d) => (
                    <button
                      key={d}
                      type="button"
                      role="radio"
                      aria-checked={dcDist === d}
                      onClick={() => { setDcDist(d); setDcAddTargets([]); setDcAddDistributor(d); }}
                      className="rounded px-2.5 py-1 text-xs font-semibold transition"
                      style={dcDist === d ? { background: "#123b52", color: "#78f5cd" } : { background: "transparent", color: "#334155" }}
                    >
                      {d} ({d === "KeHE" ? keheCodes.length : unfiCodes.length})
                    </button>
                  ))}
                </div>
              )}
              {searchBox(dcSearch, setDcSearch, "Search description or UPC…", "Search DC SKUs")}
            </>
          )}
        </div>
        {activeTab === "products" && (
          <div className="flex flex-wrap items-center justify-end gap-2 pb-2 [&_button]:!py-1.5">
            {isRepOrAdmin && (
              <>
                <input ref={csvRef} type="file" accept=".csv" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) handleCsvUpload(f); e.target.value = ""; }} />
              </>
            )}
            {copyMode && selectedCells.size > 0 && (
              <>
                <button
                  onClick={copyForExcel}
                  className="px-3 py-2 rounded-lg text-sm font-medium border transition-colors whitespace-nowrap"
                  style={{ background: copyConfirm ? "#0d9488" : "var(--card)", color: copyConfirm ? "#fff" : "var(--foreground)", borderColor: copyConfirm ? "#0d9488" : "var(--border)" }}
                >
                  {copyConfirm ? "Copied!" : "Copy for Excel"}
                </button>
                <button
                  onClick={openTableModal}
                  className="px-3 py-2 rounded-lg text-sm font-medium border transition-colors whitespace-nowrap"
                  style={{ border: "1px solid var(--border)", background: "var(--card)", color: "var(--foreground)" }}
                >
                  Open as Table
                </button>
                <button
                  onClick={() => setSelectedCells(new Set())}
                  className="px-3 py-2 rounded-lg text-sm font-medium border transition-colors whitespace-nowrap"
                  style={{ border: "1px solid var(--border)", background: "var(--card)", color: "var(--muted-foreground)" }}
                >
                  Clear
                </button>
              </>
            )}
          </div>
        )}
      </div>

      {/* ─────────────── PRODUCTS TAB ─────────────── */}
      {activeTab === "products" && (
        <>
          {/* Search and the other Products controls sit in the sub-tab row above. */}

          <div data-tour="products-request-update" className="flex items-center gap-3 rounded-lg px-3 py-2 text-sm" style={{ background: "rgba(18, 59, 82, 0.05)", borderLeft: "4px solid #123b52", color: "var(--foreground)" }}>
            <p className="flex-1">
              <span className="font-semibold">A Quick Note:</span> If you notice any information that needs updating or changes on your Price Spec Sheet that aren&apos;t yet reflected in The HUB, just click <span className="font-semibold">Request an Update</span> and we&apos;ll be notified right away. We&apos;re happy to make those updates on your behalf and ensure everything stays accurate and in sync!
            </p>
            <RequestUpdateButton brandId={brandId} />
          </div>

          {editMode && (
            <div className="rounded-lg px-3 py-2 text-xs" style={{ background: "var(--accent)", border: "1px solid var(--border)", color: "var(--accent-foreground)" }}>
              Edit Mode is on — click a cell and type. Changed cells turn yellow; nothing is saved until you click Exit Edit Mode → Save Changes. Esc undoes the cell you&apos;re typing in.
              {pendingCount > 0 && <span className="ml-2 font-medium">{pendingCount} unsaved change{pendingCount !== 1 ? "s" : ""}</span>}
              {Object.keys(cellErrors).length > 0 && (
                <span className="ml-2 font-medium text-red-600">{Object.values(cellErrors)[0]}</span>
              )}
            </div>
          )}

          {exitPromptOpen && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
              <div className="w-full max-w-sm rounded-xl border bg-background p-5 shadow-xl space-y-3">
                <h2 className="text-base font-semibold text-foreground">Save your changes?</h2>
                <p className="text-sm text-muted-foreground">
                  {pendingCount > 0
                    ? `You have ${pendingCount} unsaved change${pendingCount !== 1 ? "s" : ""} across ${Object.keys(pendingEdits).length} SKU${Object.keys(pendingEdits).length !== 1 ? "s" : ""}.`
                    : "Some cells have invalid values and can't be saved."}
                  {" "}Cancel discards them.
                </p>
                {Object.keys(cellErrors).length > 0 && (
                  <p className="text-xs text-red-600">{Object.keys(cellErrors).length} cell(s) with invalid values will not be saved.</p>
                )}
                {saveEditsError && <p className="text-xs text-red-600">{saveEditsError}</p>}
                <div className="flex justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={leaveEditMode}
                    disabled={savingEdits}
                    className="px-3 py-1.5 rounded-lg text-sm border disabled:opacity-50"
                    style={{ borderColor: "var(--border)", color: "var(--muted-foreground)" }}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={saveAllEdits}
                    disabled={savingEdits || pendingCount === 0}
                    className="px-3 py-1.5 rounded-lg text-sm font-medium disabled:opacity-50"
                    style={{ background: "var(--sidebar)", color: "var(--sidebar-foreground)" }}
                  >
                    {savingEdits ? "Saving…" : "Save Changes"}
                  </button>
                </div>
              </div>
            </div>
          )}

          {copyMode && (
            <div className="flex items-center gap-4 rounded-lg px-3 py-2 text-xs text-teal-700" style={{ background: "#f0fdfa", border: "1px solid #99f6e4" }}>
              <span>{selectedCells.size === 0 ? "Click cells to select them, then click Copy Selected." : `${selectedCells.size} cell${selectedCells.size !== 1 ? "s" : ""} selected`}</span>
              <label className="flex items-center gap-1.5 cursor-pointer ml-auto whitespace-nowrap">
                <input type="checkbox" checked={includeHeaders} onChange={(e) => setIncludeHeaders(e.target.checked)} />
                Include headers
              </label>
            </div>
          )}

          {csvStatus && <p className="text-sm text-muted-foreground">{csvStatus}</p>}

          {addOpen && isRepOrAdmin && (
            <AddProductsSheet
              brandId={brandId}
              productSelect={PRODUCT_SELECT}
              onCancel={() => setAddOpen(false)}
              onSaved={(rows) => {
                setProducts((prev) => [...prev, ...(rows as Product[])].sort((a, b) => a.description.localeCompare(b.description)));
                setAddOpen(false);
              }}
            />
          )}

          {displayProducts.length === 0 ? (
            <p className="text-sm text-muted-foreground">{query ? "No products match your search." : "No products yet. Add one above or upload a CSV."}</p>
          ) : (
            <>
            {copyMode && (
              <style>{`.copy-mode-table td[data-sel] { pointer-events: auto !important; cursor: pointer !important; } .copy-mode-table td[data-sel] span.cell-hit { display: block; width: 100%; pointer-events: auto; } .copy-mode-table td[data-sel]:not([data-selected="true"]) span.cell-hit:hover { background: rgba(20,184,166,0.06); }`}</style>
            )}
            <div className="overflow-auto rounded-xl" style={{ border: "2px solid #123b52", maxHeight: "72vh" }}>
              <table className={copyMode ? "text-sm copy-mode-table" : "text-sm"} style={{ minWidth: "max-content", width: "100%", userSelect: copyMode ? "none" : undefined }}>
                <thead className="sticky top-0 z-10">
                  <tr style={{ background: "#123b52" }}>
                    {/* Description / UPC are frozen (sticky) when scrolling sideways */}
                    <th className={prodGroupTh} colSpan={2} style={{ position: "sticky", left: 0, zIndex: 3, background: "#123b52", borderRight: "2px solid #78f5cd" }}>Identity</th>
                    <th className={prodGroupTh} colSpan={2} style={{ borderRight: "1px solid rgba(120,245,205,0.35)" }} />
                    <th className={prodGroupTh} colSpan={3} style={{ borderRight: "1px solid rgba(120,245,205,0.35)" }}>Distributor Items</th>
                    <th className={prodGroupTh} colSpan={5} style={{ borderRight: "1px solid rgba(120,245,205,0.35)" }}>Pricing</th>
                    <th className={prodGroupTh} colSpan={5} style={{ borderRight: "1px solid rgba(120,245,205,0.35)" }}>Pack Info</th>
                    <th className={prodGroupTh} colSpan={5} style={{ borderRight: "1px solid rgba(120,245,205,0.35)" }}>Certifications</th>
                    <th className={prodGroupTh} colSpan={1}>Auth.</th>
                    <th className={prodGroupTh} colSpan={1}>Status</th>
                  </tr>
                  <tr className="text-left [&>th]:!text-[#123b52] [&>th]:!font-semibold" style={{ background: "#CCFBF1", borderBottom: "2px solid #123b52" }}>
                    <th className={thStyle} style={{ ...stickyDescBody("#CCFBF1"), zIndex: 3 }}>Description</th>
                    <th className={thStyle} style={{ ...stickyUpcBody("#CCFBF1"), zIndex: 3 }}>UPC</th>
                    <th className={thStyle}>Size</th>
                    <th className={thStyle} style={{ borderRight: "1px solid var(--border)" }}>UOM</th>
                    <th className={thStyle}>KeHE</th>
                    <th className={thStyle}>UNFI East</th>
                    <th className={thStyle} style={{ borderRight: "1px solid var(--border)" }}>UNFI West</th>
                    <th className={thStyle}>Unit Cost</th>
                    <th className={thStyle}>KeHE Cost</th>
                    <th className={thStyle}>UNFI Cost</th>
                    <th className={thStyle}>Case Cost</th>
                    <th className={thStyle} style={{ borderRight: "1px solid var(--border)" }}>SRP</th>
                    <th className={thStyle}>Unit Pack</th>
                    <th className={thStyle}>Inner Pack</th>
                    <th className={thStyle}>Master Case</th>
                    <th className={thStyle}>TI</th>
                    <th className={thStyle} style={{ borderRight: "1px solid var(--border)" }}>HI</th>
                    <th className={thStyle}>Non-GMO</th>
                    <th className={thStyle}>Organic</th>
                    <th className={thStyle}>GF</th>
                    <th className={thStyle}>Kosher</th>
                    <th className={thStyle} style={{ borderRight: "1px solid var(--border)" }}>Vegan</th>
                    <th className={thStyle}>Auth.</th>
                    <th className={thStyle}>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {displayProducts.map((product, idx) => {
                    const isEven = idx % 2 === 0;
                    const authCount = product.retail_upc ? (authorizedCounts[product.retail_upc] ?? 0) : 0;
                    const rowBg = isEven ? "var(--card)" : "var(--secondary)";

                    return (
                      <tr key={product.id} className="border-b border-border last:border-0" style={{ background: rowBg }}>
                        <td className="px-3 py-2 text-xs text-foreground font-medium" data-sel={copyMode ? "1" : undefined} data-selected={selectedCells.has(`${idx}-description`) ? "true" : undefined} style={mkSelStyle(idx, "description", stickyDescBody(rowBg))}>
                          {editMode ? editCell(product, "description", "text") : <span className="cell-hit" onClick={mkSelClick(idx, "description")}>{product.description}</span>}
                        </td>
                        <td className={`${tdStyle} font-mono text-muted-foreground`} data-sel={copyMode ? "1" : undefined} data-selected={selectedCells.has(`${idx}-retail_upc`) ? "true" : undefined} style={mkSelStyle(idx, "retail_upc", stickyUpcBody(rowBg))}>
                          {editMode ? editCell(product, "retail_upc", "text") : <span className="cell-hit" onClick={mkSelClick(idx, "retail_upc")}>{product.retail_upc ?? "—"}</span>}
                        </td>
                        <td className={`${tdStyle} text-muted-foreground`} data-sel={copyMode ? "1" : undefined} data-selected={selectedCells.has(`${idx}-size`) ? "true" : undefined} style={mkSelStyle(idx, "size")}>
                          {editMode ? editCell(product, "size", "text") : <span className="cell-hit" onClick={mkSelClick(idx, "size")}>{product.size ?? "—"}</span>}
                        </td>
                        <td className={`${tdStyle} text-muted-foreground`} data-sel={copyMode ? "1" : undefined} data-selected={selectedCells.has(`${idx}-uom`) ? "true" : undefined} style={mkSelStyle(idx, "uom", { borderRight: "1px solid var(--border)" })}>
                          {editMode ? editCell(product, "uom", "text") : <span className="cell-hit" onClick={mkSelClick(idx, "uom")}>{product.uom ?? "—"}</span>}
                        </td>
                        <td className={`${tdStyle} text-muted-foreground`} data-sel={copyMode ? "1" : undefined} data-selected={selectedCells.has(`${idx}-kehe_item`) ? "true" : undefined} style={mkSelStyle(idx, "kehe_item")}>
                          {editMode ? editCell(product, "kehe_item", "text") : <span className="cell-hit" onClick={mkSelClick(idx, "kehe_item")}>{product.kehe_item ?? "—"}</span>}
                        </td>
                        <td className={`${tdStyle} text-muted-foreground`} data-sel={copyMode ? "1" : undefined} data-selected={selectedCells.has(`${idx}-unfi_east_item`) ? "true" : undefined} style={mkSelStyle(idx, "unfi_east_item")}>
                          {editMode ? editCell(product, "unfi_east_item", "text") : <span className="cell-hit" onClick={mkSelClick(idx, "unfi_east_item")}>{product.unfi_east_item ?? "—"}</span>}
                        </td>
                        <td className={`${tdStyle} text-muted-foreground`} data-sel={copyMode ? "1" : undefined} data-selected={selectedCells.has(`${idx}-unfi_west_item`) ? "true" : undefined} style={mkSelStyle(idx, "unfi_west_item", { borderRight: "1px solid var(--border)" })}>
                          {editMode ? editCell(product, "unfi_west_item", "text") : <span className="cell-hit" onClick={mkSelClick(idx, "unfi_west_item")}>{product.unfi_west_item ?? "—"}</span>}
                        </td>
                        <td className={`${tdStyle} text-muted-foreground`} data-sel={copyMode ? "1" : undefined} data-selected={selectedCells.has(`${idx}-cost`) ? "true" : undefined} style={mkSelStyle(idx, "cost")}>
                          {editMode ? editCell(product, "cost", "money") : <span className="cell-hit" onClick={mkSelClick(idx, "cost")}>{fmt$(product.cost)}</span>}
                        </td>
                        <td className={`${tdStyle} text-muted-foreground`}>{editMode ? editCell(product, "kehe_cost", "money") : fmt$(product.kehe_cost)}</td>
                        <td className={`${tdStyle} text-muted-foreground`}>{editMode ? editCell(product, "unfi_cost", "money") : fmt$(product.unfi_cost)}</td>
                        <td className={`${tdStyle} text-muted-foreground`} data-sel={copyMode ? "1" : undefined} data-selected={selectedCells.has(`${idx}-case_cost`) ? "true" : undefined} style={mkSelStyle(idx, "case_cost")}>
                          {editMode ? editCell(product, "case_cost", "money") : <span className="cell-hit" onClick={mkSelClick(idx, "case_cost")}>{fmt$(product.case_cost)}</span>}
                        </td>
                        <td className={`${tdStyle} text-muted-foreground`} data-sel={copyMode ? "1" : undefined} data-selected={selectedCells.has(`${idx}-srp`) ? "true" : undefined} style={mkSelStyle(idx, "srp", { borderRight: "1px solid var(--border)" })}>
                          {editMode ? editCell(product, "srp", "money") : <span className="cell-hit" onClick={mkSelClick(idx, "srp")}>{fmt$(product.srp)}</span>}
                        </td>
                        <td className={`${tdStyle} text-muted-foreground`}>{editMode ? editCell(product, "unit_pack", "text") : product.unit_pack ?? "—"}</td>
                        <td className={`${tdStyle} text-muted-foreground`}>{editMode ? editCell(product, "inner_pack", "text") : product.inner_pack ?? "—"}</td>
                        <td className={`${tdStyle} text-muted-foreground`}>{editMode ? editCell(product, "master_case_pack", "text") : product.master_case_pack ?? "—"}</td>
                        <td className={`${tdStyle} text-muted-foreground`}>{editMode ? editCell(product, "ti", "number") : fmtN(product.ti)}</td>
                        <td className={`${tdStyle} text-muted-foreground`} style={{ borderRight: "1px solid var(--border)" }}>{editMode ? editCell(product, "hi", "number") : fmtN(product.hi)}</td>
                        <td className={`${tdStyle} text-center`}>{editMode ? editCell(product, "cert_non_gmo", "bool") : <Check v={product.cert_non_gmo} />}</td>
                        <td className={`${tdStyle} text-center`}>{editMode ? editCell(product, "cert_organic", "bool") : <Check v={product.cert_organic} />}</td>
                        <td className={`${tdStyle} text-center`}>{editMode ? editCell(product, "cert_gluten_free", "bool") : <Check v={product.cert_gluten_free} />}</td>
                        <td className={`${tdStyle} text-center`}>{editMode ? editCell(product, "cert_kosher", "bool") : <Check v={product.cert_kosher} />}</td>
                        <td className={`${tdStyle} text-center`} style={{ borderRight: "1px solid var(--border)" }}>{editMode ? editCell(product, "cert_vegan", "bool") : <Check v={product.cert_vegan} />}</td>
                        <td className={tdStyle}>
                          {authCount > 0
                            ? <span className="inline-flex items-center rounded-full bg-green-100 px-2 py-0.5 text-xs font-medium text-green-800">{authCount}</span>
                            : <span className="text-muted-foreground">—</span>}
                        </td>
                        <td className={tdStyle}>
                          {isRepOrAdmin && !copyMode ? (
                            <select
                              value={product.status === "archived" ? "archived" : "active"}
                              onChange={(e) => setProductStatus(product.id, e.target.value as "active" | "archived")}
                              className={`rounded-full px-2 py-0.5 text-xs font-medium cursor-pointer border-0 focus:outline-none focus:ring-2 focus:ring-teal-400 ${
                                product.status === "archived" ? "bg-gray-100 text-gray-600" : "bg-teal-100 text-teal-700"}`}
                            >
                              <option value="active">Active</option>
                              <option value="archived">Archived</option>
                            </select>
                          ) : product.status === "archived"
                            ? <span className="inline-flex items-center rounded-full bg-gray-100 px-2 py-0.5 text-xs text-gray-500">Archived</span>
                            : <span className="inline-flex items-center rounded-full bg-teal-100 px-2 py-0.5 text-xs text-teal-700">Active</span>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            </>
          )}
          <p className="text-xs text-muted-foreground">CSV format: description, upc, size, srp, cost (header row required)</p>
        </>
      )}

      {/* ─────────────── APL TAB ─────────────── */}
      {activeTab === "apl" && (
        <div className="space-y-4">
          {aplAddResult && !aplAddOpen && <p className="text-xs" style={{ color: "#0F6E56" }}>{aplAddResult}</p>}

          {/* Add Authorization form */}
          {aplAddOpen && isRepOrAdmin && (
            <div className="rounded-xl border border-border bg-card p-4 space-y-3">
              <div className="text-sm font-semibold text-foreground">Bulk Add Authorization</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-muted-foreground mb-1">Retailer</label>
                  <MultiSelect
                    options={[...aplRetailers]
                      .sort((x, y) => (x.banner ?? x.name ?? "").localeCompare(y.banner ?? y.name ?? "", undefined, { sensitivity: "base" }))
                      .map((r) => ({ value: r.id, label: r.banner ?? r.name ?? "" }))}
                    selected={aplAddRetailerIds}
                    onChange={setAplAddRetailerIds}
                    placeholder="— Select retailers —"
                    searchPlaceholder="Search retailers…"
                    noun="retailers"
                  />
                </div>
                <div>
                  <label className="block text-xs text-muted-foreground mb-1">SKU</label>
                  <MultiSelect
                    options={products
                      .filter((p) => p.status === "active" && p.retail_upc)
                      .map((p) => ({ value: p.id, label: p.description, hint: p.retail_upc ?? undefined }))}
                    selected={aplAddProductIds}
                    onChange={setAplAddProductIds}
                    placeholder="— Select SKUs —"
                    searchPlaceholder="Search SKU or UPC…"
                    noun="SKUs"
                  />
                </div>
              </div>
              {aplAddRetailerIds.length > 0 && aplAddProductIds.length > 0 && (
                <p className="text-xs text-muted-foreground">
                  {aplAddRetailerIds.length} retailer{aplAddRetailerIds.length !== 1 ? "s" : ""} × {aplAddProductIds.length} SKU{aplAddProductIds.length !== 1 ? "s" : ""} = up to {aplAddRetailerIds.length * aplAddProductIds.length} authorization{aplAddRetailerIds.length * aplAddProductIds.length !== 1 ? "s" : ""}
                </p>
              )}
              {aplAddError && <p className="text-xs text-red-600">{aplAddError}</p>}
              <div className="flex gap-2">
                <button
                  onClick={addAplAuthorization} disabled={aplAddSaving}
                  className="px-3 py-1.5 rounded text-xs font-medium disabled:opacity-50"
                  style={{ background: "var(--foreground)", color: "var(--background)" }}
                >
                  {aplAddSaving ? "Saving…" : "Save"}
                </button>
                <button onClick={() => { setAplAddOpen(false); setAplAddError(""); }} className="text-xs text-muted-foreground hover:text-foreground">
                  Cancel
                </button>
              </div>
            </div>
          )}

          {aplLoading && <p className="text-sm text-muted-foreground">Loading APL data…</p>}

          {aplLoaded && aplProducts.length === 0 && (
            <p className="text-sm text-muted-foreground">No active SKUs found.</p>
          )}

          {aplLoaded && aplProducts.length > 0 && aplVisibleRetailers.length === 0 && !aplShowAll && (
            <p className="text-sm text-muted-foreground">No authorized retailers for these SKUs. Toggle &quot;Authorized retailers only&quot; off to see all retailers.</p>
          )}

          {aplLoaded && aplProducts.length > 0 && aplVisibleRetailers.length > 0 && (
            <div style={{ overflowX: "auto", overflowY: "auto", maxHeight: "72vh", borderRadius: "0.75rem", border: "1px solid var(--border)" }}>
              <table style={{ borderCollapse: "separate", borderSpacing: 0, fontSize: "0.75rem" }}>
                <thead>
                  <tr style={{ background: "#1e3a4a" }}>
                    <th style={{ ...stickyDescHead, padding: "8px 12px", fontWeight: 500, color: "rgba(255,255,255,0.8)", textAlign: "left" }}>
                      Description
                    </th>
                    <th style={{ ...stickyUpcHead, padding: "8px 12px", fontWeight: 500, color: "rgba(255,255,255,0.8)", textAlign: "left" }}>
                      UPC
                    </th>
                    <RetailerHeaders retailers={aplVisibleRetailers.map((r) => ({ id: r.id, name: r.banner ?? r.name }))} />
                  </tr>
                </thead>
                <tbody>
                  {aplProducts.map((p, idx) => {
                    const rowBg = idx % 2 === 0 ? "var(--card)" : "var(--secondary)";
                    return (
                      <tr key={p.id} style={{ borderBottom: "1px solid var(--border)" }}>
                        <td style={{ ...stickyDescBody(rowBg), padding: "6px 12px", fontWeight: 500, color: "var(--foreground)" }}>
                          <div style={{ maxWidth: FROZEN_DESC_W - 24, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={p.description}>
                            {p.description}
                          </div>
                        </td>
                        <td style={{ ...stickyUpcBody(rowBg), padding: "6px 12px", fontFamily: "monospace", color: "var(--muted-foreground)" }}>
                          {p.retail_upc ?? "—"}
                        </td>
                        {aplVisibleRetailers.map((r) => {
                          const key = `${p.retail_upc}|${r.id}`;
                          const isAuth = !!p.retail_upc && aplAuthorized.has(key);
                          const canToggle = !!p.retail_upc && isRepOrAdmin;
                          return (
                            <td
                              key={r.id}
                              onClick={() => canToggle && toggleApl(p.retail_upc!, r.id)}
                              style={{
                                textAlign: "center",
                                padding: "6px 4px",
                                cursor: canToggle ? "pointer" : "default",
                                background: isAuth ? "rgba(22,163,74,0.12)" : rowBg,
                                borderLeft: "1px solid var(--border)",
                                minWidth: 30,
                                transition: "background 0.1s",
                              }}
                              title={`${r.banner ?? r.name} — ${isAuth ? "Authorized (click to remove)" : "Not authorized (click to add)"}`}
                            >
                              {isAuth
                                ? <span style={{ color: "#16a34a", fontWeight: 700, fontSize: "0.85rem" }}>✓</span>
                                : <span style={{ color: "var(--muted-foreground)", fontSize: "0.7rem" }}>·</span>}
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {aplLoaded && isRepOrAdmin && (
            <p className="text-xs text-muted-foreground">Click any cell to toggle authorization for that SKU × retailer.</p>
          )}
        </div>
      )}

      {/* ─────────────── DC ASSORTMENT TAB ─────────────── */}
      {activeTab === "dc" && (
        <div className="space-y-4">
          {dcAddResult && !dcAddOpen && <p className="text-xs" style={{ color: "#0F6E56" }}>{dcAddResult}</p>}

          {/* Bulk Add DC Listing form */}
          {dcAddOpen && isRepOrAdmin && (
            <div className="rounded-xl border border-border bg-card p-4 space-y-3">
              <div className="text-sm font-semibold text-foreground">Bulk Add {dcDist} DC Listing</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-muted-foreground mb-1">DC</label>
                  <MultiSelect
                    options={(dcDist === "KeHE" ? keheCodes : unfiCodes)
                      .map((dc) => ({ value: `${dcDist}|${dc.code}`, label: dcLabel(dc) }))
                      .sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: "base" }))}
                    selected={dcAddTargets}
                    onChange={setDcAddTargets}
                    placeholder={`— Select ${dcDist} DCs —`}
                    searchPlaceholder="Search DC code or name…"
                    noun="DCs"
                  />
                  <div className="mt-1.5 flex items-center gap-1.5">
                    <span className="text-xs text-muted-foreground whitespace-nowrap">New {dcDist} DC:</span>
                    <input
                      type="text" placeholder="code, e.g. DEN (optional)" value={dcAddCustomCode}
                      onChange={(e) => setDcAddCustomCode(e.target.value.toUpperCase())}
                      className="min-w-0 flex-1 rounded-md px-2 py-1 text-xs font-mono"
                      style={{ border: "1px solid var(--border)", background: "var(--secondary)", color: "var(--foreground)" }}
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs text-muted-foreground mb-1">SKU</label>
                  <MultiSelect
                    options={products
                      .filter((p) => p.status === "active")
                      .map((p) => ({ value: p.id, label: p.description, hint: p.retail_upc ?? undefined }))}
                    selected={dcAddProductIds}
                    onChange={setDcAddProductIds}
                    placeholder="— Select SKUs —"
                    searchPlaceholder="Search SKU or UPC…"
                    noun="SKUs"
                  />
                </div>
              </div>
              {(() => {
                const nDc = dcAddTargets.length + (dcAddCustomCode.trim() && !dcAddTargets.includes(`${dcAddDistributor}|${dcAddCustomCode.trim()}`) ? 1 : 0);
                const nSku = dcAddProductIds.length;
                return nDc > 0 && nSku > 0 ? (
                  <p className="text-xs text-muted-foreground">
                    {nDc} DC{nDc !== 1 ? "s" : ""} × {nSku} SKU{nSku !== 1 ? "s" : ""} = up to {nDc * nSku} listing{nDc * nSku !== 1 ? "s" : ""}
                  </p>
                ) : null;
              })()}
              {dcAddError && <p className="text-xs text-red-600">{dcAddError}</p>}
              <div className="flex gap-2">
                <button
                  onClick={addDcListing} disabled={dcAddSaving}
                  className="px-3 py-1.5 rounded text-xs font-medium disabled:opacity-50"
                  style={{ background: "var(--foreground)", color: "var(--background)" }}
                >
                  {dcAddSaving ? "Saving…" : "Save"}
                </button>
                <button onClick={() => { setDcAddOpen(false); setDcAddError(""); }} className="text-xs text-muted-foreground hover:text-foreground">
                  Cancel
                </button>
              </div>
            </div>
          )}

          {dcLoading && <p className="text-sm text-muted-foreground">Loading DC data…</p>}

          {dcLoaded && (() => {
            // KeHE group then UNFI group, each A–Z by the header text (the DC name).
            const byLabel = (a: DcCode, b: DcCode) =>
              dcLabel(a).localeCompare(dcLabel(b), undefined, { sensitivity: "base" });
            // Only the distributor picked in the KeHE / UNFI tabs.
            const allDcCodes = dcDist === "KeHE"
              ? [...keheCodes].sort(byLabel).map((dc) => ({ ...dc, distributor: "KeHE" as const }))
              : [...unfiCodes].sort(byLabel).map((dc) => ({ ...dc, distributor: "UNFI" as const }));
            if (allDcCodes.length === 0) {
              return (
                <div className="space-y-2">
                  <p className="text-sm text-muted-foreground">No {dcDist} DC listings yet. Use &quot;Bulk Add DC Listing&quot; to add one.</p>
                </div>
              );
            }

            const itemNumStyle = (bg: string, editable: boolean) => ({
              padding: "6px 12px", color: "var(--muted-foreground)", fontFamily: "monospace",
              borderLeft: "1px solid var(--border)", background: bg, whiteSpace: "nowrap" as const,
              cursor: editable ? "text" : "default", minWidth: 100,
            });

            return (
              <>
                <div style={{ overflowX: "auto", overflowY: "auto", maxHeight: "72vh", borderRadius: "0.75rem", border: "1px solid var(--border)" }}>
                  <table style={{ borderCollapse: "separate", borderSpacing: 0, fontSize: "0.75rem" }}>
                    <thead>
                      <tr style={{ background: "#1e3a4a" }}>
                        <th style={{ ...stickyDescHead, padding: "8px 12px", fontWeight: 500, color: "rgba(255,255,255,0.8)", textAlign: "left" }}>Description</th>
                        <th style={{ ...stickyUpcHead, padding: "8px 12px", fontWeight: 500, color: "rgba(255,255,255,0.8)", textAlign: "left" }}>UPC</th>
                        {dcDist === "KeHE" ? (
                          <th style={{ position: "sticky", top: 0, zIndex: 1, background: "#1e3a4a", padding: "8px 12px", fontWeight: 500, color: "rgba(255,255,255,0.8)", textAlign: "left", whiteSpace: "nowrap", minWidth: 100, borderLeft: "2px solid rgba(16,163,74,0.4)" }}>KeHE Item #</th>
                        ) : (
                          <>
                            <th style={{ position: "sticky", top: 0, zIndex: 1, background: "#1e3a4a", padding: "8px 12px", fontWeight: 500, color: "rgba(255,255,255,0.8)", textAlign: "left", whiteSpace: "nowrap", minWidth: 100, borderLeft: "2px solid rgba(59,130,246,0.4)" }}>UNFI East #</th>
                            <th style={{ position: "sticky", top: 0, zIndex: 1, background: "#1e3a4a", padding: "8px 12px", fontWeight: 500, color: "rgba(255,255,255,0.8)", textAlign: "left", whiteSpace: "nowrap", minWidth: 100, borderLeft: "1px solid rgba(255,255,255,0.1)" }}>UNFI West #</th>
                          </>
                        )}
                        <RetailerHeaders retailers={allDcCodes.map((dc) => ({
                          id: `${dc.distributor}-${dc.code}`,
                          name: dcLabel(dc),
                          color: dc.distributor === "KeHE" ? "rgba(134,239,172,0.85)" : "rgba(147,197,253,0.85)",
                                                }))} />
                      </tr>
                    </thead>
                    <tbody>
                      {dcProducts.map((p, idx) => {
                        const rowBg = idx % 2 === 0 ? "var(--card)" : "var(--secondary)";

                        const ItemNumCell = ({ field, value }: { field: "unfi_east_item" | "unfi_west_item" | "kehe_item"; value: string | null }) => {
                          const isEditing = editItemNum?.productId === p.id && editItemNum?.field === field;
                          if (isEditing) {
                            return (
                              <td style={itemNumStyle(rowBg, true)}>
                                <input autoFocus type="text" value={editItemNumVal}
                                  onChange={(e) => setEditItemNumVal(e.target.value)}
                                  onBlur={() => saveItemNum(p.id, field, editItemNumVal)}
                                  onKeyDown={(e) => { if (e.key === "Enter") saveItemNum(p.id, field, editItemNumVal); if (e.key === "Escape") setEditItemNum(null); }}
                                  style={{ fontFamily: "monospace", fontSize: "0.75rem", background: "transparent", outline: "1px solid var(--border)", borderRadius: 3, padding: "1px 4px", width: "100%", color: "var(--foreground)" }} />
                              </td>
                            );
                          }
                          return (
                            <td style={itemNumStyle(rowBg, isRepOrAdmin)}
                              onClick={() => { if (!isRepOrAdmin) return; setEditItemNum({ productId: p.id, field }); setEditItemNumVal(value ?? ""); }}
                              title={isRepOrAdmin ? "Click to edit" : undefined}>
                              {value ?? <span style={{ color: "var(--muted-foreground)", opacity: 0.4 }}>—</span>}
                            </td>
                          );
                        };

                        return (
                          <tr key={p.id} style={{ borderBottom: "1px solid var(--border)" }}>
                            <td style={{ ...stickyDescBody(rowBg), padding: "6px 12px", fontWeight: 500, color: "var(--foreground)" }}>
                              <div style={{ maxWidth: FROZEN_DESC_W - 24, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={p.description}>{p.description}</div>
                            </td>
                            <td style={{ ...stickyUpcBody(rowBg), padding: "6px 12px", fontFamily: "monospace", color: "var(--muted-foreground)" }}>{p.retail_upc ?? "—"}</td>
                            {dcDist === "KeHE" ? (
                              <ItemNumCell field="kehe_item" value={p.kehe_item} />
                            ) : (
                              <>
                                <ItemNumCell field="unfi_east_item" value={p.unfi_east_item} />
                                <ItemNumCell field="unfi_west_item" value={p.unfi_west_item} />
                              </>
                            )}
                            {allDcCodes.map((dc) => {
                              const key = `${p.id}|${dc.distributor.toUpperCase()}|${dc.code}`;
                              const isListed = dcListings.get(key) ?? false;
                              return (
                                <td key={`${dc.distributor}-${dc.code}`}
                                  onClick={() => isRepOrAdmin && toggleDc(p.id, dc.distributor, dc.code)}
                                  style={{ textAlign: "center", padding: "6px 4px", cursor: isRepOrAdmin ? "pointer" : "default", background: isListed ? "rgba(22,163,74,0.12)" : rowBg, borderLeft: "1px solid var(--border)", minWidth: 30, transition: "background 0.1s" }}
                                  title={`[${dc.distributor}] ${dcLabel(dc)} — ${isListed ? "Listed (click to remove)" : "Not listed (click to add)"}`}>
                                  {isListed
                                    ? <span style={{ color: "#16a34a", fontWeight: 700, fontSize: "0.85rem" }}>✓</span>
                                    : <span style={{ color: "var(--muted-foreground)", fontSize: "0.7rem" }}>·</span>}
                                </td>
                              );
                            })}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                {isRepOrAdmin && (
                  <p className="text-xs text-muted-foreground">Click DC cells to toggle listing · Click item # cells to edit inline</p>
                )}
              </>
            );
          })()}
        </div>
      )}
      {tableModalHtml && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ background: "rgba(0,0,0,0.55)" }}
          onClick={() => { setTableModalHtml(null); window.getSelection()?.removeAllRanges(); }}
        >
          <div
            className="bg-white rounded-xl shadow-2xl flex flex-col max-h-[85vh] w-auto max-w-[90vw]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-6 pt-5 pb-3 border-b border-gray-200">
              <h2 className="text-base font-semibold text-gray-900">Copy this table into your email</h2>
              <p className="text-xs text-gray-500 mt-1">Select all (Ctrl+A / Cmd+A), copy (Ctrl+C / Cmd+C), then paste into your email.</p>
            </div>
            <div className="overflow-auto px-6 py-4 flex-1">
              <div ref={tableModalRef} dangerouslySetInnerHTML={{ __html: tableModalHtml }} />
            </div>
            <div className="px-6 py-4 border-t border-gray-200 flex justify-end">
              <button
                onClick={() => { setTableModalHtml(null); window.getSelection()?.removeAllRanges(); }}
                className="px-4 py-2 rounded-lg text-sm font-medium"
                style={{ background: "#1e3a4a", color: "#fff" }}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
