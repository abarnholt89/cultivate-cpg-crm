"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { supabase } from "@/lib/supabaseClient";
import BrandCategoryTags from "@/components/brands/BrandCategoryTags";
import BrandNameEditor from "@/components/brands/BrandNameEditor";

// Slide-in panel (from the right) on the All Brands page: a compact, vertical
// version of the brand Overview, plus buttons to jump to the other sections.
// Counts use the same rules as the brand Overview page's summary cards.

type Brand = { id: string; name: string };

// "Products" opens a small menu: Products / APL / DC Assortment (the brand's Products page tabs).
const PRODUCT_TABS: { label: string; path: string }[] = [
  { label: "Products", path: "/products" },
  { label: "APL", path: "/products?tab=apl" },
  { label: "DC Assortment", path: "/products?tab=dc" },
];

const OTHER_SECTIONS: { label: string; path: string; menu?: typeof PRODUCT_TABS }[] = [
  { label: "Retailers", path: "/retailers" },
  { label: "Products", path: "/products", menu: PRODUCT_TABS },
  { label: "Category Review", path: "/category-review" },
  { label: "Promotions", path: "/promotions" },
];

type UpcomingItem = { key: string; retailer: string; category: string; date: string };

// Updates tab — same rules as the brand Overview page's four cards.
type HappeningItem = { retailerId: string; retailer: string; status: string; latestAt: string; msgSender: string | null; msgBody: string | null; notes: string | null };
type ReviewItem = { key: string; retailer: string; category: string; date: string; isPast: boolean };
type AuthorizedItem = { retailerId: string; retailer: string; items: number };
type SubmittedItem = { retailerId: string; retailer: string; category: string | null; date: string };
type PromoItem = { key: string; retailer: string; name: string | null; type: string | null; start: string; end: string | null; skus: number };
type Updates = { happening: HappeningItem[]; reviews: ReviewItem[]; authorized: AuthorizedItem[]; submitted: SubmittedItem[]; promos: PromoItem[] };

function statusLabel(status: string) {
  switch (status) {
    case "awaiting_submission_opportunity": return "Awaiting Submission Opportunity";
    case "in_process": return "In Process";
    case "retailer_declined": return "Retailer Declined";
    case "not_a_target_account": return "Not a Target Account";
    case "working_to_secure_anchor_account": return "Distributor Required";
    case "active_account": return "Active Account";
    case "open_review": return "In Progress";
    case "under_review": return "Under Review";
    case "waiting_for_retailer_to_publish_review": return "Awaiting Retailer Decision";
    case "upcoming_review": return "Upcoming Review";
    case "cultivate_does_not_rep": return "Not Managed by Cultivate";
    default: return status;
  }
}

type PanelData = {
  upcomingReviews: number;
  awaitingSubmission: number;
  inProcess: number;
  submittedAccounts: number;
  authorizedAccounts: number;
  recentUpdates: number;
  upcoming: UpcomingItem[];
  categories: string[];
  updates: Updates;
};

function isoDay(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function addDays(iso: string, days: number) {
  const d = new Date(`${iso}T00:00:00`);
  d.setDate(d.getDate() + days);
  return isoDay(d);
}
function shortDate(iso: string) {
  const d = new Date(`${iso.slice(0, 10)}T00:00:00`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

const AWAITING = new Set(["awaiting_submission_opportunity", "active_account", "upcoming_review", "waiting_for_retailer_to_publish_review"]);
const IN_PROCESS = new Set(["in_process", "open_review", "under_review"]);

async function loadPanelData(brandId: string): Promise<PanelData> {
  const today = isoDay(new Date());
  const next90 = addDays(today, 90);
  const sevenDaysAgo = new Date(Date.now() - 7 * 86400000).toISOString();
  const thirtyDaysAgo = new Date(Date.now() - 30 * 86400000).toISOString();

  const [pipeline, calendar, manual, submissions, authorized, msgs, cats, dismissals, promos] = await Promise.all([
    supabase.from("brand_retailer_timing")
      .select("retailer_id,account_status,submitted_date,notes,last_activity_at,last_status_change_at")
      .eq("brand_id", brandId),
    supabase
      .from("brand_category_review_view")
      .select("retailer_id,retailer_name,retailer_category_review_name,universal_category,review_date,category_review_id")
      .eq("brand_id", brandId),
    supabase.from("brand_retailer_category_timing").select("id,retailer_id,category,category_review_date").eq("brand_id", brandId).is("dismissed_at", null),
    supabase.from("submissions").select("retailer_id,submitted_at,category,retailers(name,banner)").eq("brand_id", brandId),
    supabase.from("authorized_accounts_with_brand_id").select("retailer_id,retailer_name,authorized_item_count").eq("brand_id", brandId),
    supabase
      .from("brand_retailer_messages")
      .select("retailer_id,created_at,sender_name,body")
      .eq("brand_id", brandId)
      .eq("visibility", "client")
      .order("created_at", { ascending: false }),
    supabase.from("brand_category_access").select("universal_category").eq("brand_id", brandId),
    supabase.from("brand_category_review_dismissals").select("category_review_id").eq("brand_id", brandId),
    supabase.from("promotions_stage")
      .select("id,retailer_name,promo_name,promo_type,start_date,end_date")
      .eq("brand_id", brandId)
      .gte("start_date", today)
      .lte("start_date", addDays(today, 60))
      .order("start_date", { ascending: true }),
  ]);

  // Categories: trimmed, no duplicates (case-insensitive), A–Z — same as the brand Overview.
  const seenCats = new Set<string>();
  const categories: string[] = [];
  for (const row of (cats.data ?? []) as { universal_category: string | null }[]) {
    const c = row.universal_category?.trim();
    if (!c || seenCats.has(c.toLowerCase())) continue;
    seenCats.add(c.toLowerCase());
    categories.push(c);
  }
  categories.sort((a, b) => a.localeCompare(b));

  const inWindow = (d: string | null) => !!d && d.slice(0, 10) >= today && d.slice(0, 10) <= next90;

  type PipeRow = { retailer_id: string; account_status: string; submitted_date: string | null; notes: string | null; last_activity_at: string | null; last_status_change_at: string | null };
  const pipeRows = (pipeline.data ?? []) as PipeRow[];
  const manualAll = (manual.data ?? []) as { id: string; retailer_id: string; category: string | null; category_review_date: string | null }[];

  // Retailer display names (banner, else name) for timing / manual review rows.
  const retailerIds = [...new Set([...pipeRows.map((r) => r.retailer_id), ...manualAll.map((r) => r.retailer_id)].filter(Boolean))];
  const retailerName = new Map<string, string>();
  if (retailerIds.length > 0) {
    const { data: rets } = await supabase.from("retailers").select("id,name,banner").in("id", retailerIds);
    for (const r of (rets ?? []) as { id: string; name: string | null; banner: string | null }[]) {
      retailerName.set(r.id, r.banner?.trim() || r.name || "Retailer");
    }
  }

  let awaitingSubmission = 0;
  let inProcess = 0;
  for (const r of pipeRows) {
    if (AWAITING.has(r.account_status)) awaitingSubmission++;
    if (IN_PROCESS.has(r.account_status)) inProcess++;
  }

  const upcoming: UpcomingItem[] = [];
  const calRows = (calendar.data ?? []) as {
    retailer_id: string | null; retailer_name: string | null; retailer_category_review_name: string | null;
    universal_category: string | null; review_date: string | null;
  }[];
  calRows.forEach((r, i) => {
    if (inWindow(r.review_date)) {
      upcoming.push({
        key: `c${i}`,
        retailer: r.retailer_name ?? "Retailer",
        category: r.retailer_category_review_name || r.universal_category || "",
        date: r.review_date!.slice(0, 10),
      });
    }
  });

  manualAll
    .filter((r) => inWindow(r.category_review_date))
    .forEach((r) =>
      upcoming.push({ key: `m${r.id}`, retailer: retailerName.get(r.retailer_id) ?? "Retailer", category: r.category ?? "", date: r.category_review_date!.slice(0, 10) })
    );
  upcoming.sort((a, b) => a.date.localeCompare(b.date));

  // ── Updates tab ────────────────────────────────────────────────────────────
  type Msg = { retailer_id: string; created_at: string; sender_name: string | null; body: string | null };
  const allMsgs = (msgs.data ?? []) as Msg[];
  const latestMsg = new Map<string, Msg>(); // newest first, so the first seen is the latest
  for (const m of allMsgs) if (!latestMsg.has(m.retailer_id)) latestMsg.set(m.retailer_id, m);

  // What's Happening Now: one row per retailer (latest activity), with activity, notes or messages.
  const latestOf = (r: PipeRow) =>
    [latestMsg.get(r.retailer_id)?.created_at, r.last_activity_at, r.last_status_change_at].filter((v): v is string => !!v).sort().reverse()[0] ?? "";
  const byRetailer = new Map<string, PipeRow>();
  for (const r of pipeRows) {
    const cur = byRetailer.get(r.retailer_id);
    if (!cur || latestOf(r) > latestOf(cur)) byRetailer.set(r.retailer_id, r);
  }
  const twentyOneDaysAgo = new Date(Date.now() - 21 * 86400000).toISOString();
  const priority = (r: PipeRow) => { const l = latestOf(r); return !l || l < twentyOneDaysAgo ? 3 : l >= sevenDaysAgo ? 1 : 2; };
  const happening: HappeningItem[] = [...byRetailer.values()]
    .filter((r) => r.submitted_date || r.notes || latestMsg.has(r.retailer_id)
      || (r.last_activity_at && r.last_activity_at >= thirtyDaysAgo)
      || (r.last_status_change_at && r.last_status_change_at >= thirtyDaysAgo))
    .sort((a, b) => priority(a) - priority(b) || latestOf(b).localeCompare(latestOf(a)))
    .map((r) => {
      const m = latestMsg.get(r.retailer_id);
      return {
        retailerId: r.retailer_id, retailer: retailerName.get(r.retailer_id) ?? "Retailer", status: statusLabel(r.account_status),
        latestAt: latestOf(r), msgSender: m?.sender_name ?? null, msgBody: m?.body ?? null, notes: r.notes,
      };
    });

  // Upcoming Reviews: last 30 days through the next 90, minus dismissed reviews.
  const prev30 = addDays(today, -30);
  const dismissed = new Set(((dismissals.data ?? []) as { category_review_id: string }[]).map((d) => d.category_review_id));
  const reviewWindow = (d: string | null) => !!d && d.slice(0, 10) >= prev30 && d.slice(0, 10) <= next90;
  const reviews: ReviewItem[] = [
    ...((calendar.data ?? []) as (typeof calRows[number] & { category_review_id: string | null })[])
      .filter((r) => reviewWindow(r.review_date) && !(r.category_review_id && dismissed.has(r.category_review_id)))
      .map((r, i) => ({
        key: `c${i}`, retailer: r.retailer_name ?? "Retailer",
        category: r.retailer_category_review_name || r.universal_category || "", date: r.review_date!.slice(0, 10), isPast: r.review_date!.slice(0, 10) < today,
      })),
    ...manualAll.filter((r) => reviewWindow(r.category_review_date)).map((r) => ({
      key: `m${r.id}`, retailer: retailerName.get(r.retailer_id) ?? "Retailer",
      category: r.category || "Category Review", date: r.category_review_date!.slice(0, 10), isPast: r.category_review_date!.slice(0, 10) < today,
    })),
  ].sort((a, b) => a.date.localeCompare(b.date));

  // Authorized Accounts: most authorized items first.
  const authorizedList: AuthorizedItem[] = ((authorized.data ?? []) as { retailer_id: string; retailer_name: string | null; authorized_item_count: number | null }[])
    .map((r) => ({ retailerId: r.retailer_id, retailer: r.retailer_name ?? "Retailer", items: r.authorized_item_count ?? 0 }))
    .sort((a, b) => b.items - a.items);

  // Submitted Accounts: latest submission per retailer, newest first.
  type SubRow = { retailer_id: string; submitted_at: string; category: string | null; retailers: { name: string | null; banner: string | null } | null };
  const latestSub = new Map<string, SubRow>();
  for (const r of (submissions.data ?? []) as unknown as SubRow[]) {
    const cur = latestSub.get(r.retailer_id);
    if (!cur || r.submitted_at > cur.submitted_at) latestSub.set(r.retailer_id, r);
  }
  const submitted: SubmittedItem[] = [...latestSub.values()]
    .sort((a, b) => b.submitted_at.localeCompare(a.submitted_at))
    .map((r) => ({ retailerId: r.retailer_id, retailer: r.retailers?.banner?.trim() || r.retailers?.name || "Retailer", category: r.category, date: r.submitted_at }));

  // Upcoming Promotions: starting in the next 60 days (same window as the brand Overview).
  // promotions_stage has one row per SKU, so rows of the same promotion are grouped with a SKU count.
  type PromoRow = { id: string; retailer_name: string | null; promo_name: string | null; promo_type: string | null; start_date: string; end_date: string | null };
  const promoMap = new Map<string, PromoItem>();
  for (const p of (promos.data ?? []) as PromoRow[]) {
    const key = [p.retailer_name, p.promo_name, p.promo_type, p.start_date, p.end_date].join("|");
    const cur = promoMap.get(key);
    if (cur) cur.skus += 1;
    else promoMap.set(key, { key, retailer: p.retailer_name || "Retailer", name: p.promo_name, type: p.promo_type, start: p.start_date, end: p.end_date, skus: 1 });
  }
  const promoList = [...promoMap.values()].sort((a, b) => a.start.localeCompare(b.start) || a.retailer.localeCompare(b.retailer));

  return {
    upcomingReviews: upcoming.length,
    awaitingSubmission,
    inProcess,
    submittedAccounts: new Set(((submissions.data ?? []) as { retailer_id: string }[]).map((r) => r.retailer_id)).size,
    authorizedAccounts: new Set(((authorized.data ?? []) as { retailer_id: string }[]).map((r) => r.retailer_id)).size,
    recentUpdates: new Set(allMsgs.filter((m) => m.created_at >= sevenDaysAgo).map((m) => m.retailer_id)).size,
    upcoming,
    categories,
    updates: { happening, reviews, authorized: authorizedList, submitted, promos: promoList },
  };
}

export default function BrandQuickPanel({ brand, open, onClose, canEdit = false, isAdmin = false, onRenamed }: {
  brand: Brand | null;
  open: boolean;
  onClose: () => void;
  canEdit?: boolean;
  isAdmin?: boolean; // admins can rename the brand
  onRenamed?: (brandId: string, name: string) => void;
}) {
  // Loaded data is tagged with its brand id, so switching brands shows "loading" until it arrives.
  const [loaded, setLoaded] = useState<{ brandId: string; data: PanelData } | null>(null);
  const data = brand && loaded?.brandId === brand.id ? loaded.data : null;
  // Overview / Updates tabs (back to Overview whenever another brand is opened).
  const [tabFor, setTabFor] = useState<{ id: string; tab: "overview" | "updates" } | null>(null);
  const tab = brand && tabFor?.id === brand.id ? tabFor.tab : "overview";
  // Updates sections: all open by default, each showing its most recent item until "Show all".
  const [closedSections, setClosedSections] = useState<Record<string, boolean>>({});
  const [showAll, setShowAll] = useState<Record<string, boolean>>({});
  const [productsMenuFor, setProductsMenuFor] = useState<string | null>(null);
  const productsMenuOpen = !!brand && open && productsMenuFor === brand.id;
  const productsMenuRef = useRef<HTMLDivElement>(null);

  // Click outside the Products menu closes it.
  useEffect(() => {
    if (!productsMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (productsMenuRef.current && !productsMenuRef.current.contains(e.target as Node)) setProductsMenuFor(null);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [productsMenuOpen]);
  const loading = !!brand && !data;

  useEffect(() => {
    if (!brand) return;
    let cancelled = false;
    const id = brand.id;
    loadPanelData(id).then((d) => { if (!cancelled) setLoaded({ brandId: id, data: d }); });
    return () => { cancelled = true; };
  }, [brand]);

  // Esc closes the panel.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (productsMenuOpen) setProductsMenuFor(null);
      else onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose, productsMenuOpen]);

  const base = brand ? `/brands/${brand.id}` : "#";
  const stats: { label: string; value: number | undefined; href: string }[] = [
    { label: "Upcoming Reviews", value: data?.upcomingReviews, href: base },
    { label: "Awaiting Submission Opportunity", value: data?.awaitingSubmission, href: `${base}/retailers` },
    { label: "In Process", value: data?.inProcess, href: `${base}/retailers` },
    { label: "Submitted Accounts", value: data?.submittedAccounts, href: base },
    { label: "Authorized Accounts", value: data?.authorizedAccounts, href: `${base}/authorized-accounts` },
    { label: "Recent Updates", value: data?.recentUpdates, href: base },
  ];

  return (
    <>
      {/* Backdrop */}
      <div
        onClick={onClose}
        className={`fixed inset-0 z-40 bg-black/30 transition-opacity duration-300 ${open ? "opacity-100" : "pointer-events-none opacity-0"}`}
        aria-hidden="true"
      />

      {/* Panel */}
      <aside
        role="dialog"
        aria-modal="true"
        aria-label={brand ? `${brand.name} overview` : "Brand overview"}
        className={`fixed right-0 top-0 z-50 flex h-full w-full max-w-lg flex-col border-l border-border bg-card shadow-2xl transition-transform duration-300 ease-out ${open ? "translate-x-0" : "translate-x-full"}`}
      >
        {/* Header */}
        <div className="px-5 py-4" style={{ background: "#123b52" }}>
          <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <div className="text-[11px] font-medium uppercase tracking-wide" style={{ color: "#78f5cd" }}>Overview</div>
            {/* Brand name with its category tags (+ / 🗑 for admins and reps) right next to it */}
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              {brand && (
                <BrandNameEditor
                  key={brand.id}
                  brandId={brand.id}
                  name={brand.name}
                  canEdit={isAdmin}
                  onSaved={(name) => onRenamed?.(brand.id, name)}
                  className="text-lg font-semibold"
                  onDark
                />
              )}
              {brand && data && (
                <BrandCategoryTags
                  key={brand.id}
                  brandId={brand.id}
                  brandName={brand.name}
                  categories={data.categories}
                  onChange={(next) => setLoaded((cur) => (cur && cur.brandId === brand.id ? { ...cur, data: { ...cur.data, categories: next } } : cur))}
                  canEdit={canEdit}
                  className=""
                  onDark
                />
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            title="Close"
            aria-label="Close"
            className="flex h-8 w-8 items-center justify-center rounded-md text-xl leading-none text-white transition hover:bg-white/15"
          >
            ×
          </button>
          </div>

          <div className="mt-3 flex gap-2">
            {OTHER_SECTIONS.map((s) =>
              s.menu ? (
                <div key={s.label} className="relative flex-1" ref={productsMenuRef}>
                  <button
                    type="button"
                    onClick={() => setProductsMenuFor((cur) => (cur === brand?.id ? null : brand?.id ?? null))}
                    aria-haspopup="menu"
                    aria-expanded={productsMenuOpen}
                    className="flex w-full items-center justify-center gap-1 whitespace-nowrap rounded-md px-2 py-2 text-sm font-medium transition hover:opacity-90"
                    style={{ background: "#78f5cd", color: "#123b52" }}
                  >
                    {s.label}
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"
                      className={`transition-transform ${productsMenuOpen ? "rotate-180" : ""}`}>
                      <path d="M6 9l6 6 6-6" />
                    </svg>
                  </button>
                  {productsMenuOpen && (
                    <div role="menu" className="absolute left-0 top-full z-10 mt-1 w-44 overflow-hidden rounded-lg border border-border bg-card py-1 shadow-lg">
                      {s.menu.map((m) => (
                        <Link
                          key={m.label}
                          role="menuitem"
                          href={`${base}${m.path}`}
                          className="block px-4 py-2 text-sm text-foreground transition hover:bg-secondary"
                        >
                          {m.label}
                        </Link>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <Link
                  key={s.label}
                  href={`${base}${s.path}`}
                  className="flex-1 whitespace-nowrap rounded-md px-2 py-2 text-center text-sm font-medium transition hover:opacity-90"
                  style={{ background: "#78f5cd", color: "#123b52" }}
                >
                  {s.label}
                </Link>
              )
            )}
          </div>
        </div>

        {/* Overview / Updates tabs */}
        <div className="flex gap-1 border-b border-border px-5 pt-3">
          {(["overview", "updates"] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => brand && setTabFor({ id: brand.id, tab: t })}
              className="rounded-t-lg px-4 py-2 text-sm font-medium transition"
              style={tab === t ? { background: "#123b52", color: "#78f5cd" } : { background: "#e2e8f0", color: "#334155" }}
            >
              {t === "overview" ? "Overview" : "Updates"}
            </button>
          ))}
        </div>

        {/* Body */}
        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4">
          {tab === "overview" ? (
          <>

          <div className="grid grid-cols-2 gap-2">
            {stats.map((s) => (
              <Link
                key={s.label}
                href={s.href}
                className="flex items-center gap-3 rounded-lg px-3 py-2.5 shadow-sm transition hover:brightness-95"
                style={{ background: "#f3f6f8", border: "1px solid #c9d4dc" }}
              >
                <span className="w-10 text-right text-2xl font-bold leading-none text-foreground">
                  {loading || s.value === undefined ? "–" : s.value}
                </span>
                <span className="text-sm leading-tight text-muted-foreground">{s.label}</span>
              </Link>
            ))}
          </div>

          <div>
            <div className="mb-2 text-sm font-semibold text-foreground">Next Reviews</div>
            {loading && <p className="text-sm text-muted-foreground">Loading…</p>}
            {!loading && data && data.upcoming.length === 0 && (
              <p className="text-sm text-muted-foreground">No reviews in the next 90 days.</p>
            )}
            {!loading && data && data.upcoming.length > 0 && (
              <ul className="divide-y divide-border rounded-lg border border-border">
                {data.upcoming.slice(0, 8).map((u) => (
                  <li key={u.key} className="flex items-center gap-3 px-3 py-2">
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-medium text-foreground">{u.retailer}</div>
                      {u.category && <div className="truncate text-xs text-muted-foreground">{u.category}</div>}
                    </div>
                    <span className="shrink-0 text-xs font-medium text-muted-foreground">{shortDate(u.date)}</span>
                  </li>
                ))}
              </ul>
            )}
            {!loading && data && data.upcoming.length > 8 && (
              <p className="mt-1 text-xs text-muted-foreground">+{data.upcoming.length - 8} more on the Overview</p>
            )}
          </div>
          </>
          ) : (
            <UpdatesTab data={data} loading={loading} closedSections={closedSections} showAll={showAll}
              onToggle={(key) => setClosedSections((cur) => ({ ...cur, [key]: !cur[key] }))}
              onShowAll={(key) => setShowAll((cur) => ({ ...cur, [key]: !cur[key] }))} />
          )}
        </div>

        {/* Footer */}
        <div className="border-t border-border px-5 py-3">
          <Link
            href={base}
            className="block rounded-lg px-4 py-2 text-center text-sm font-medium transition hover:opacity-90"
            style={{ background: "#123b52", color: "#78f5cd" }}
          >
            Open Full Overview
          </Link>
        </div>
      </aside>
    </>
  );
}

// ── Updates tab: four collapsible sections ────────────────────────────────────

function relTime(iso: string) {
  const mins = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
  if (Number.isNaN(mins)) return "";
  if (mins < 2) return "just now";
  if (mins < 60) return `${mins}m ago`;
  if (mins < 1440) return `${Math.floor(mins / 60)}h ago`;
  const days = Math.floor(mins / 1440);
  if (days < 7) return `${days}d ago`;
  if (days < 30) return `${Math.floor(days / 7)}w ago`;
  return shortDate(iso);
}

// A collapsible section. Open by default; shows only its most recent item until "Show all".
function Section<T>({ title, items, featured, open, all, onToggle, onShowAll, empty, renderItem }: {
  title: string;
  items: T[];
  featured?: number; // index of the item to show while collapsed to one (default: the first)
  open: boolean;
  all: boolean;
  onToggle: () => void;
  onShowAll: () => void;
  empty: string;
  renderItem: (item: T, i: number) => React.ReactNode;
}) {
  const shown = all || items.length <= 1 ? items : [items[featured ?? 0]];
  return (
    <div className="overflow-hidden rounded-xl shadow-sm" style={{ border: "1px solid #c9d4dc", background: "#f3f6f8" }}>
      <button type="button" onClick={onToggle} aria-expanded={open}
        className="flex w-full items-center gap-2 px-3 py-2.5 text-left transition hover:brightness-95"
        style={{ background: "#e6edf1" }}>
        <span className="text-sm font-semibold" style={{ color: "#123b52" }}>{title}</span>
        <span className="rounded-full px-2 py-0.5 text-[11px] font-semibold" style={{ background: "#fff", color: "#334155" }}>
          {items.length}
        </span>
        <span className="ml-auto flex h-5 w-5 items-center justify-center rounded" style={{ background: "#78f5cd", color: "#123b52" }} aria-hidden="true">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round"
            className={`transition-transform ${open ? "rotate-180" : ""}`}>
            <path d="M6 9l6 6 6-6" />
          </svg>
        </span>
      </button>
      {open && (
        <div style={{ borderTop: "1px solid #c9d4dc" }}>
          {items.length === 0 ? (
            <p className="px-3 py-3 text-sm text-muted-foreground">{empty}</p>
          ) : (
            <ul className="m-2 divide-y divide-border overflow-hidden rounded-lg border border-border bg-white">{shown.map((item, i) => renderItem(item, i))}</ul>
          )}
          {items.length > 1 && (
            <button type="button" onClick={onShowAll}
              className="w-full px-3 pb-2 text-left text-xs font-medium transition hover:underline"
              style={{ color: "#123b52" }}>
              {all ? "Show less" : `Show all ${items.length}`}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function UpdatesTab({ data, loading, closedSections, showAll, onToggle, onShowAll }: {
  data: PanelData | null; loading: boolean;
  closedSections: Record<string, boolean>; showAll: Record<string, boolean>;
  onToggle: (key: string) => void; onShowAll: (key: string) => void;
}) {
  if (loading || !data) return <p className="text-sm text-muted-foreground">Loading…</p>;
  const u = data.updates;
  const props = (key: string) => ({ open: !closedSections[key], all: !!showAll[key], onToggle: () => onToggle(key), onShowAll: () => onShowAll(key) });
  // Upcoming Reviews: while collapsed to one, show the next upcoming review (not one already past).
  const nextReview = u.reviews.findIndex((r) => !r.isPast);
  return (
    <div className="space-y-3">
      <Section title="What's Happening Now" items={u.happening} {...props("happening")} empty="No recent activity."
        renderItem={(h) => (
          <li key={h.retailerId} className="px-3 py-2.5">
            <div className="flex items-start gap-2">
              <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">{h.retailer}</span>
              {h.latestAt && <span className="shrink-0 text-xs text-muted-foreground">{relTime(h.latestAt)}</span>}
            </div>
            <div className="mt-0.5 text-xs text-muted-foreground">{h.status}</div>
            {h.msgBody ? (
              <p className="mt-1 line-clamp-2 text-xs text-foreground">
                {h.msgSender && <span className="font-medium">{h.msgSender}: </span>}{h.msgBody}
              </p>
            ) : h.notes ? (
              <p className="mt-1 line-clamp-2 text-xs text-foreground">{h.notes}</p>
            ) : null}
          </li>
        )} />

      <Section title="Upcoming Reviews" items={u.reviews} featured={nextReview >= 0 ? nextReview : u.reviews.length - 1} {...props("reviews")}
        empty="No reviews from the last 30 days through the next 90."
        renderItem={(r) => (
          <li key={r.key} className="flex items-center gap-3 px-3 py-2">
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-medium text-foreground">{r.retailer}</div>
              {r.category && <div className="truncate text-xs text-muted-foreground">{r.category}</div>}
            </div>
            <span className={`shrink-0 text-xs font-medium ${r.isPast ? "text-muted-foreground/70" : "text-muted-foreground"}`}>
              {r.isPast ? "Past · " : ""}{shortDate(r.date)}
            </span>
          </li>
        )} />

      <Section title="Submitted Accounts" items={u.submitted} {...props("submitted")} empty="No submissions yet."
        renderItem={(r) => (
          <li key={r.retailerId} className="flex items-center gap-3 px-3 py-2">
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-medium text-foreground">{r.retailer}</div>
              {r.category && <div className="truncate text-xs text-muted-foreground">{r.category}</div>}
            </div>
            <span className="shrink-0 text-xs text-muted-foreground">{shortDate(r.date)}</span>
          </li>
        )} />

      <Section title="Upcoming Promotions" items={u.promos} {...props("promos")} empty="No promotions starting in the next 60 days."
        renderItem={(p) => (
          <li key={p.key} className="px-3 py-2" style={{ borderLeft: "3px solid #f59e0b" }}>
            <div className="flex items-start gap-2">
              <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">{p.retailer}</span>
              <span className="shrink-0 text-xs text-muted-foreground">
                {shortDate(p.start)}{p.end ? ` – ${shortDate(p.end)}` : ""}
              </span>
            </div>
            <div className="mt-0.5 truncate text-xs text-muted-foreground">
              {[p.name, p.type, `${p.skus} SKU${p.skus === 1 ? "" : "s"}`].filter(Boolean).join(" · ")}
            </div>
          </li>
        )} />

      <Section title="Authorized Accounts" items={u.authorized} {...props("authorized")} empty="No authorized accounts yet."
        renderItem={(a) => (
          <li key={a.retailerId} className="flex items-center gap-3 px-3 py-2">
            <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">{a.retailer}</span>
            <span className="shrink-0 text-xs text-muted-foreground">{a.items} item{a.items === 1 ? "" : "s"}</span>
          </li>
        )} />
    </div>
  );
}
