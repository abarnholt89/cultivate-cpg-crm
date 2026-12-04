"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { supabase } from "@/lib/supabaseClient";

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

type PanelData = {
  upcomingReviews: number;
  awaitingSubmission: number;
  inProcess: number;
  submittedAccounts: number;
  authorizedAccounts: number;
  recentUpdates: number;
  upcoming: UpcomingItem[];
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

  const [pipeline, calendar, manual, submissions, authorized, msgs] = await Promise.all([
    supabase.from("brand_retailer_timing").select("account_status").eq("brand_id", brandId),
    supabase
      .from("brand_category_review_view")
      .select("retailer_id,retailer_name,retailer_category_review_name,universal_category,review_date")
      .eq("brand_id", brandId),
    supabase.from("brand_retailer_category_timing").select("id,retailer_id,category,category_review_date").eq("brand_id", brandId),
    supabase.from("submissions").select("retailer_id").eq("brand_id", brandId),
    supabase.from("authorized_accounts_with_brand_id").select("retailer_id").eq("brand_id", brandId),
    supabase
      .from("brand_retailer_messages")
      .select("retailer_id,created_at")
      .eq("brand_id", brandId)
      .eq("visibility", "client")
      .gte("created_at", sevenDaysAgo),
  ]);

  const inWindow = (d: string | null) => !!d && d.slice(0, 10) >= today && d.slice(0, 10) <= next90;

  let awaitingSubmission = 0;
  let inProcess = 0;
  for (const r of (pipeline.data ?? []) as { account_status: string }[]) {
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

  const manualRows = ((manual.data ?? []) as { id: string; retailer_id: string; category: string | null; category_review_date: string | null }[])
    .filter((r) => inWindow(r.category_review_date));
  if (manualRows.length > 0) {
    const ids = [...new Set(manualRows.map((r) => r.retailer_id))];
    const { data: rets } = await supabase.from("retailers").select("id,name").in("id", ids);
    const names = new Map(((rets ?? []) as { id: string; name: string | null }[]).map((r) => [r.id, r.name ?? "Retailer"]));
    manualRows.forEach((r) =>
      upcoming.push({ key: `m${r.id}`, retailer: names.get(r.retailer_id) ?? "Retailer", category: r.category ?? "", date: r.category_review_date!.slice(0, 10) })
    );
  }
  upcoming.sort((a, b) => a.date.localeCompare(b.date));

  return {
    upcomingReviews: upcoming.length,
    awaitingSubmission,
    inProcess,
    submittedAccounts: new Set(((submissions.data ?? []) as { retailer_id: string }[]).map((r) => r.retailer_id)).size,
    authorizedAccounts: new Set(((authorized.data ?? []) as { retailer_id: string }[]).map((r) => r.retailer_id)).size,
    recentUpdates: new Set(((msgs.data ?? []) as { retailer_id: string }[]).map((r) => r.retailer_id)).size,
    upcoming,
  };
}

export default function BrandQuickPanel({ brand, open, onClose }: { brand: Brand | null; open: boolean; onClose: () => void }) {
  // Loaded data is tagged with its brand id, so switching brands shows "loading" until it arrives.
  const [loaded, setLoaded] = useState<{ brandId: string; data: PanelData } | null>(null);
  const data = brand && loaded?.brandId === brand.id ? loaded.data : null;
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
            <div className="truncate text-lg font-semibold text-white">{brand?.name}</div>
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

        {/* Body */}
        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4">
          <div className="space-y-2">
            {stats.map((s) => (
              <Link
                key={s.label}
                href={s.href}
                className="flex items-center gap-3 rounded-lg border border-border px-3 py-2.5 transition hover:bg-secondary"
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
