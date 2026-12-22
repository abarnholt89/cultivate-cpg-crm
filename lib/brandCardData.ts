"use client";

import { supabase } from "@/lib/supabaseClient";

// Data behind the dark brand card (brand header on the brand pages, and each card on the
// All Brands page). Loaded for many brands at once with one set of queries, so the
// All Brands page runs ~11 queries in total instead of ~11 per brand.

export type BrandCardInfo = {
  id: string;
  name: string;
  monthly_sales_folder_url: string | null;
  gdrive_folder_url: string | null;
  cultivate_lead: string | null;
  tier: string | null;
  brand_status: string | null;
};

export type BrandCardSummary = {
  upcomingReviews: number;
  awaitingSubmission: number;
  inProcess: number;
  submittedAccounts: number;
  recentUpdates: number;
};

// Active SKUs, retailers they're authorized in, and KeHE / UNFI DCs they're listed in.
export type BrandCardReach = { skus: number; retailers: number; kehe: number; unfi: number };

export type BrandCardData = {
  brand: BrandCardInfo;
  categories: string[];
  summary: BrandCardSummary | null; // null when loaded "light"
  reach: BrandCardReach | null; // null when loaded "light"
};

const AWAITING = new Set(["awaiting_submission_opportunity", "active_account", "upcoming_review", "waiting_for_retailer_to_publish_review"]);
const IN_PROCESS = new Set(["in_process", "open_review", "under_review"]);
const PAGE = 1000; // Supabase returns at most 1000 rows per request
const ID_CHUNK = 150; // keep `.in(...)` lists short enough for the request URL

function isoDay(offsetDays = 0) {
  const d = new Date(Date.now() + offsetDays * 86400000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function chunks<T>(list: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

type Page<T> = PromiseLike<{ data: T[] | null; error: { message: string } | null }>;

// Every row of a query, a page at a time.
async function fetchAll<T>(page: (from: number, to: number) => Page<T>): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await page(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    const got = data ?? [];
    rows.push(...got);
    if (got.length < PAGE) break;
  }
  return rows;
}

// Every row for a long list of ids: split into chunks, each chunk paged.
async function fetchByIds<T>(ids: string[], page: (chunk: string[], from: number, to: number) => Page<T>): Promise<T[]> {
  const parts = await Promise.all(chunks(ids, ID_CHUNK).map((chunk) => fetchAll<T>((from, to) => page(chunk, from, to))));
  return parts.flat();
}

function groupBy<T>(rows: T[], key: (r: T) => string | null | undefined): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const r of rows) {
    const k = key(r);
    if (!k) continue;
    const list = m.get(k);
    if (list) list.push(r); else m.set(k, [r]);
  }
  return m;
}

// light: only the brand info and categories (2 queries) — for the All Brands admin list,
// which doesn't show the Brand Summary or the reach line.
// Category names without repeats (case-insensitive), A–Z.
function uniqueCategories(rows: { universal_category: string | null }[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const r of rows) {
    const c = r.universal_category?.trim();
    if (!c || seen.has(c.toLowerCase())) continue;
    seen.add(c.toLowerCase());
    out.push(c);
  }
  return out.sort((a, b) => a.localeCompare(b));
}

export async function loadBrandCardData(brandIds: string[], opts: { light?: boolean } = {}): Promise<Record<string, BrandCardData>> {
  const ids = [...new Set(brandIds.filter(Boolean))];
  if (ids.length === 0) return {};
  if (opts.light) {
    const [brands, cats] = await Promise.all([
      fetchByIds<BrandCardInfo>(ids, (c, f, t) =>
        supabase.from("brands").select("id,name,monthly_sales_folder_url,gdrive_folder_url,cultivate_lead,tier,brand_status").in("id", c).order("id").range(f, t)),
      fetchByIds<{ brand_id: string; universal_category: string | null }>(ids, (c, f, t) =>
        supabase.from("brand_category_access").select("brand_id,universal_category").in("brand_id", c).order("brand_id").range(f, t)),
    ]);
    const catsBy = groupBy(cats, (r) => r.brand_id);
    const out: Record<string, BrandCardData> = {};
    for (const brand of brands) out[brand.id] = { brand, categories: uniqueCategories(catsBy.get(brand.id) ?? []), summary: null, reach: null };
    return out;
  }
  const today = isoDay(0);
  const next90 = isoDay(90);
  const sevenDaysAgo = new Date(Date.now() - 7 * 86400000).toISOString();

  type Bid = { brand_id: string };
  const [brands, cats, pipe, cal, manual, subs, msgs, prods] = await Promise.all([
    fetchByIds<BrandCardInfo>(ids, (c, f, t) =>
      supabase.from("brands").select("id,name,monthly_sales_folder_url,gdrive_folder_url,cultivate_lead,tier,brand_status").in("id", c).order("id").range(f, t)),
    fetchByIds<Bid & { universal_category: string | null }>(ids, (c, f, t) =>
      supabase.from("brand_category_access").select("brand_id,universal_category").in("brand_id", c).order("brand_id").range(f, t)),
    fetchByIds<Bid & { account_status: string | null }>(ids, (c, f, t) =>
      supabase.from("brand_retailer_timing").select("brand_id,account_status").in("brand_id", c).order("brand_id").range(f, t)),
    fetchByIds<Bid>(ids, (c, f, t) =>
      supabase.from("brand_category_review_view").select("brand_id").in("brand_id", c).gte("review_date", today).lte("review_date", next90).order("brand_id").range(f, t)),
    fetchByIds<Bid>(ids, (c, f, t) =>
      supabase.from("brand_retailer_category_timing").select("brand_id").in("brand_id", c).is("dismissed_at", null).gte("category_review_date", today).lte("category_review_date", next90).order("brand_id").range(f, t)),
    fetchByIds<Bid & { retailer_id: string }>(ids, (c, f, t) =>
      supabase.from("submissions").select("brand_id,retailer_id").in("brand_id", c).order("brand_id").range(f, t)),
    fetchByIds<Bid & { retailer_id: string }>(ids, (c, f, t) =>
      supabase.from("brand_retailer_messages").select("brand_id,retailer_id").in("brand_id", c).eq("visibility", "client").gte("created_at", sevenDaysAgo).order("brand_id").range(f, t)),
    fetchByIds<Bid & { id: string; retail_upc: string | null }>(ids, (c, f, t) =>
      supabase.from("brand_products").select("brand_id,id,retail_upc").in("brand_id", c).eq("status", "active").order("id").range(f, t)),
  ]);

  // Authorized retailers: rows tagged with the brand id, plus older rows that only carry
  // the brand's name in client_name. One brand: ask by name. Many: load the untagged rows
  // once and match names here.
  type Auth = { brand_id: string | null; upc: string; retailer_id: string; client_name: string | null };
  const productIds = prods.map((p) => p.id);
  const [authById, authByName, dcRows] = await Promise.all([
    fetchByIds<Auth>(ids, (c, f, t) =>
      supabase.from("authorized_products").select("brand_id,upc,retailer_id,client_name").in("brand_id", c).order("upc").range(f, t)),
    ids.length === 1
      ? (brands[0]?.name
          ? fetchAll<Auth>((f, t) => supabase.from("authorized_products").select("brand_id,upc,retailer_id,client_name").ilike("client_name", `%${brands[0].name}%`).order("upc").range(f, t))
          : Promise.resolve([] as Auth[]))
      : fetchAll<Auth>((f, t) => supabase.from("authorized_products").select("brand_id,upc,retailer_id,client_name").is("brand_id", null).order("upc").range(f, t)),
    productIds.length
      ? fetchByIds<{ brand_product_id: string; distributor: string | null; dc_code: string }>(productIds, (c, f, t) =>
          supabase.from("distributor_dc_listings").select("brand_product_id,distributor,dc_code").in("brand_product_id", c).eq("listed", true).order("brand_product_id").range(f, t))
      : Promise.resolve([]),
  ]);

  const catsBy = groupBy(cats, (r) => r.brand_id);
  const pipeBy = groupBy(pipe, (r) => r.brand_id);
  const calBy = groupBy(cal, (r) => r.brand_id);
  const manualBy = groupBy(manual, (r) => r.brand_id);
  const subsBy = groupBy(subs, (r) => r.brand_id);
  const msgsBy = groupBy(msgs, (r) => r.brand_id);
  const prodsBy = groupBy(prods, (r) => r.brand_id);
  const authBy = groupBy(authById, (r) => r.brand_id);
  const brandOfProduct = new Map(prods.map((p) => [p.id, p.brand_id]));
  const dcBy = groupBy(dcRows, (r) => brandOfProduct.get(r.brand_product_id));

  const out: Record<string, BrandCardData> = {};
  for (const brand of brands) {
    const id = brand.id;

    const categories = uniqueCategories(catsBy.get(id) ?? []);

    const statuses = (pipeBy.get(id) ?? []).map((r) => r.account_status ?? "");
    const summary: BrandCardSummary = {
      upcomingReviews: (calBy.get(id) ?? []).length + (manualBy.get(id) ?? []).length,
      awaitingSubmission: statuses.filter((s) => AWAITING.has(s)).length,
      inProcess: statuses.filter((s) => IN_PROCESS.has(s)).length,
      submittedAccounts: new Set((subsBy.get(id) ?? []).map((r) => r.retailer_id)).size,
      recentUpdates: new Set((msgsBy.get(id) ?? []).map((r) => r.retailer_id)).size,
    };

    const active = prodsBy.get(id) ?? [];
    const upcs = new Set(active.map((p) => p.retail_upc).filter(Boolean) as string[]);
    const name = brand.name.toLowerCase();
    const byName = ids.length === 1 ? authByName : authByName.filter((r) => (r.client_name ?? "").toLowerCase().includes(name));
    const retailerIds = new Set<string>();
    for (const r of [...(authBy.get(id) ?? []), ...byName]) {
      if (r.retailer_id && upcs.has(r.upc)) retailerIds.add(r.retailer_id);
    }
    const kehe = new Set<string>(), unfi = new Set<string>();
    for (const r of dcBy.get(id) ?? []) {
      const d = (r.distributor ?? "").toUpperCase();
      if (d === "KEHE") kehe.add(r.dc_code); else if (d === "UNFI") unfi.add(r.dc_code);
    }

    out[id] = {
      brand,
      categories,
      summary,
      reach: { skus: active.length, retailers: retailerIds.size, kehe: kehe.size, unfi: unfi.size },
    };
  }
  return out;
}

// Last loaded cards, kept for this browser tab so the All Brands page shows them
// straight away on return while fresh numbers load.
const CACHE_KEY = "hub:brandCards:v1";

export function readBrandCardCache(userId: string, light = false): Record<string, BrandCardData> {
  try {
    const raw = sessionStorage.getItem(CACHE_KEY + (light ? ":light" : ""));
    if (!raw) return {};
    const parsed = JSON.parse(raw) as { userId: string; data: Record<string, BrandCardData> };
    return parsed.userId === userId ? parsed.data : {};
  } catch {
    return {};
  }
}

export function writeBrandCardCache(userId: string, data: Record<string, BrandCardData>, light = false) {
  try { sessionStorage.setItem(CACHE_KEY + (light ? ":light" : ""), JSON.stringify({ userId, data })); } catch { /* full or blocked: skip */ }
}

// ── All Brands (admin / rep view) extras ────────────────────────────────────

// Small at-a-glance numbers per brand: open / overdue tasks, reviews in the next 30 days,
// and the last message date. Loaded for every brand at once (4 queries in total).
export type BrandSignals = { openTasks: number; overdue: number; reviewsSoon: number; lastActivity: string | null };

export async function loadBrandSignals(brandIds: string[]): Promise<Record<string, BrandSignals>> {
  const ids = [...new Set(brandIds.filter(Boolean))];
  if (ids.length === 0) return {};
  const today = isoDay(0);
  const next30 = isoDay(30);
  const since = new Date(Date.now() - 180 * 86400000).toISOString();
  // Open tasks / Overdue count only the signed-in person's own tasks (assigned to them).
  const { data: sess } = await supabase.auth.getSession();
  const me = sess.session?.user.id ?? "";
  type Bid = { brand_id: string };
  const [tasks, cal, manual, msgs] = await Promise.all([
    me
      ? fetchByIds<Bid & { due_date: string | null }>(ids, (c, f, t) =>
          supabase.from("tasks").select("brand_id,due_date").in("brand_id", c).eq("status", "open").eq("assigned_to", me).order("brand_id").range(f, t))
      : Promise.resolve([] as (Bid & { due_date: string | null })[]),
    fetchByIds<Bid>(ids, (c, f, t) =>
      supabase.from("brand_category_review_view").select("brand_id").in("brand_id", c).gte("review_date", today).lte("review_date", next30).order("brand_id").range(f, t)),
    fetchByIds<Bid>(ids, (c, f, t) =>
      supabase.from("brand_retailer_category_timing").select("brand_id").in("brand_id", c).is("dismissed_at", null).gte("category_review_date", today).lte("category_review_date", next30).order("brand_id").range(f, t)),
    fetchByIds<Bid & { created_at: string }>(ids, (c, f, t) =>
      supabase.from("brand_retailer_messages").select("brand_id,created_at").in("brand_id", c).gte("created_at", since).order("brand_id").range(f, t)),
  ]);
  const out: Record<string, BrandSignals> = {};
  const get = (id: string) => (out[id] ??= { openTasks: 0, overdue: 0, reviewsSoon: 0, lastActivity: null });
  for (const id of ids) get(id);
  for (const t of tasks) { const s = get(t.brand_id); s.openTasks++; if (t.due_date && t.due_date < today) s.overdue++; }
  for (const r of [...cal, ...manual]) get(r.brand_id).reviewsSoon++;
  for (const m of msgs) { const s = get(m.brand_id); if (!s.lastActivity || m.created_at > s.lastActivity) s.lastActivity = m.created_at; }
  return out;
}

export const needsAttention = (s: BrandSignals | undefined) => !!s && (s.overdue > 0 || s.reviewsSoon > 0);

// Brands where the signed-in person owns at least one of the brand's retailers ("My brands").
export async function loadMyBrandIds(): Promise<Set<string>> {
  const { data: sess } = await supabase.auth.getSession();
  const me = sess.session?.user.id;
  if (!me) return new Set();
  const retailers = await fetchAll<{ id: string }>((f, t) =>
    supabase.from("retailers").select("id").eq("rep_owner_user_id", me).order("id").range(f, t));
  if (retailers.length === 0) return new Set();
  const rows = await fetchByIds<{ brand_id: string }>(retailers.map((r) => r.id), (c, f, t) =>
    supabase.from("brand_retailer_timing").select("brand_id").in("retailer_id", c).order("brand_id").range(f, t));
  return new Set(rows.map((r) => r.brand_id));
}

// Which brands have an active product listed in any UNFI / KeHE DC (Brand Roster columns).
export type BrandDistributors = { unfi: boolean; kehe: boolean };
export async function loadBrandDistributors(): Promise<Record<string, BrandDistributors>> {
  const prods = await fetchAll<{ id: string; brand_id: string }>((f, t) =>
    supabase.from("brand_products").select("id,brand_id").eq("status", "active").order("id").range(f, t));
  const brandOfProduct = new Map(prods.map((p) => [p.id, p.brand_id]));
  const rows = prods.length
    ? await fetchByIds<{ brand_product_id: string; distributor: string | null }>(prods.map((p) => p.id), (c, f, t) =>
        supabase.from("distributor_dc_listings").select("brand_product_id,distributor").in("brand_product_id", c).eq("listed", true).order("brand_product_id").range(f, t))
    : [];
  const out: Record<string, BrandDistributors> = {};
  for (const r of rows) {
    const brandId = brandOfProduct.get(r.brand_product_id);
    if (!brandId) continue;
    const d = (r.distributor ?? "").toUpperCase();
    const cur = (out[brandId] ??= { unfi: false, kehe: false });
    if (d === "UNFI") cur.unfi = true; else if (d === "KEHE") cur.kehe = true;
  }
  return out;
}
