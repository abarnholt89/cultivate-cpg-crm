"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { supabase } from "@/lib/supabaseClient";
import { loadBrandCardData, type BrandCardData, type BrandSignals } from "@/lib/brandCardData";
import BrandCategoryTags from "@/components/brands/BrandCategoryTags";
import BrandNameEditor from "@/components/brands/BrandNameEditor";
import ViewAsToggle from "@/components/brands/ViewAsToggle";
import AddBrandUsersButton from "@/components/brands/AddBrandUsersButton";
import { BrandAccessButton } from "@/components/brands/BrandAccess";
import { Combobox } from "@/components/ui/combobox";

// Shared brand header for the brand pages: the dark brand card across the top (name,
// Admin | Client toggle, categories, Brand Summary), then the file tabs, then the open
// tab's content (children). Loads its own brand info and summary counts.

export type BrandTab = "activity" | "retailers" | "products" | "category-review" | "promotions" | "contacts";

// The dark brand card on its own (name, Drive folder, toggle, categories, reach line,
// Brand Summary). Used by the brand header and by the All Brands page in Client view.
export function BrandCard({
  brandId,
  realRole,
  role,
  onRecentUpdatesClick,
  onRenamed,
  note,
  openHref,
  data,
  hideSummary,
  signals,
}: {
  brandId: string;
  realRole: string | null; // signed-in role (shows the Admin | Client toggle to admins)
  role: string | null; // role the page is shown as (client when an admin views as client)
  onRecentUpdatesClick?: () => void; // Activity tab: open What's Happening Now
  onRenamed?: (name: string) => void;
  note?: ReactNode; // small extra line under the brand name
  openHref?: string; // clicking anywhere on the card opens this (All Brands page)
  data?: BrandCardData; // already loaded (All Brands page loads every card at once)
  hideSummary?: boolean; // leave out the Brand Summary column (All Brands admin list)
  signals?: BrandSignals; // All Brands admin list: open / overdue tasks, reviews soon, last activity
}) {
  const router = useRouter();
  // Loads its own data unless the page passed it in.
  const [fetched, setFetched] = useState<BrandCardData | null>(null);
  useEffect(() => {
    if (!brandId || data) return;
    let cancelled = false;
    loadBrandCardData([brandId]).then((d) => { if (!cancelled) setFetched(d[brandId] ?? null); }).catch(() => {});
    return () => { cancelled = true; };
  }, [brandId, data]);
  const base = data ?? fetched;
  // Edits made on the card (rename, categories) show straight away.
  const [nameEdit, setNameEdit] = useState<string | null>(null);
  const [catEdit, setCatEdit] = useState<string[] | null>(null);
  const brand = base ? { ...base.brand, name: nameEdit ?? base.brand.name } : null;
  const categories = catEdit ?? base?.categories ?? [];
  const summary = base?.summary ?? null;
  const reach = base?.reach ?? null;

  const isTeam = role === "admin" || role === "rep";

  return (
      <div
        data-tour="brand-card"
        className={`rounded-xl p-4 flex flex-col lg:flex-row lg:items-start gap-5 ${openHref ? "cursor-pointer transition hover:brightness-110" : ""}`}
        style={{ background: "#123b52", color: "#fff", borderLeft: "5px solid #78f5cd" }}
        onClick={openHref ? (e) => {
          // Open the brand, unless the click was on a control, a pop-up or a dialog inside the card.
          const t = e.target as HTMLElement;
          if (t.closest("a,button,input,select,textarea,label,[role=dialog],[role=menu],[role=listbox],.fixed,.absolute")) return;
          router.push(openHref);
        } : undefined}
      >
        <div className={`min-w-0 space-y-3 ${hideSummary ? "flex-1" : "lg:w-[380px] lg:shrink-0"}`}>
          <div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                {brand ? (
                  <BrandNameEditor
                    brandId={brandId}
                    name={brand.name}
                    canEdit={role === "admin"}
                    onSaved={(name) => { setNameEdit(name); onRenamed?.(name); }}
                    className="text-xl font-bold leading-tight"
                    onDark
                  />
                ) : (
                  <h1 className="text-xl font-bold leading-tight text-white">Brand</h1>
                )}
                {/* Admin view: add client users to this brand (same as on Add Brand) */}
                {role === "admin" && brand && <AddBrandUsersButton brandId={brandId} brandName={brand.name} />}
                {/* Admin view: who can see this brand and who works it */}
                {role === "admin" && brand && <BrandAccessButton brandId={brandId} brandName={brand.name} />}
                {brand?.gdrive_folder_url && (
                  <a
                    href={brand.gdrive_folder_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label="Open the brand's Google Drive folder"
                    className="group relative flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-white transition hover:opacity-90"
                  >
                    {/* Google Drive mark */}
                    <svg width="16" height="14" viewBox="0 0 87.3 78" aria-hidden="true">
                      <path d="m6.6 66.85 3.85 6.65c.8 1.4 1.95 2.5 3.3 3.3l13.75-23.8h-27.5c0 1.55.4 3.1 1.2 4.5z" fill="#0066da" />
                      <path d="m43.65 25-13.75-23.8c-1.35.8-2.5 1.9-3.3 3.3l-25.4 44a9.06 9.06 0 0 0 -1.2 4.5h27.5z" fill="#00ac47" />
                      <path d="m73.55 76.8c1.35-.8 2.5-1.9 3.3-3.3l1.6-2.75 7.65-13.25c.8-1.4 1.2-2.95 1.2-4.5h-27.502l5.852 11.5z" fill="#ea4335" />
                      <path d="m43.65 25 13.75-23.8c-1.35-.8-2.9-1.2-4.5-1.2h-18.5c-1.6 0-3.15.45-4.5 1.2z" fill="#00832d" />
                      <path d="m59.8 53h-32.3l-13.75 23.8c1.35.8 2.9 1.2 4.5 1.2h50.8c1.6 0 3.15-.45 4.5-1.2z" fill="#2684fc" />
                      <path d="m73.4 26.5-12.7-22c-.8-1.4-1.95-2.5-3.3-3.3l-13.75 23.8 16.15 28h27.45c0-1.55-.4-3.1-1.2-4.5z" fill="#ffba00" />
                    </svg>
                    <span role="tooltip" className="pointer-events-none absolute left-1/2 bottom-full z-40 mb-1.5 -translate-x-1/2 whitespace-nowrap rounded-md px-2 py-1 text-xs font-semibold opacity-0 shadow-lg transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100" style={{ background: "#fff", color: "#123b52", border: "1px solid #78f5cd" }}>Brand Folder</span>
                  </a>
                )}
                {/* Everyone: ask for logins for new people; Zyrah or Siobhan approves from Sales Ops */}
                {brand && <AddBrandUsersButton brandId={brandId} brandName={brand.name} mode="request" />}
                {role === "client" && <BrandSwitcher brandId={brandId} />}
                <ViewAsToggle realRole={realRole} />
              </div>
              {(() => {
                // Only the parts above zero; nothing at all when every count is zero.
                const parts = reach ? [
                  reach.skus > 0 && `${reach.skus} active SKU${reach.skus !== 1 ? "s" : ""}`,
                  reach.retailers > 0 && `In ${reach.retailers} retailer${reach.retailers !== 1 ? "s" : ""}`,
                  reach.kehe > 0 && `${reach.kehe} KeHE DC${reach.kehe !== 1 ? "s" : ""}`,
                  reach.unfi > 0 && `${reach.unfi} UNFI DC${reach.unfi !== 1 ? "s" : ""}`,
                ].filter(Boolean) : [];
                return parts.length > 0 ? (
                  <div className="mt-1 text-xs font-medium" style={{ color: "#78f5cd" }}>{parts.join(" · ")}</div>
                ) : null;
              })()}
              {note && <div className="mt-0.5 text-xs font-medium" style={{ color: "#cfe9e1" }}>{note}</div>}
            </div>
          </div>
          <BrandCategoryTags
            brandId={brandId}
            brandName={brand?.name ?? ""}
            categories={categories}
            onChange={setCatEdit}
            canEdit={isTeam}
            className=""
            onDark
            compact
          />
          {/* Internal-only status — never visible to client role */}
          {/* On the All Brands admin list (hideSummary) the Active tag is hidden; Inactive still shows. */}
          {isTeam && (brand?.brand_status === "Inactive" || (brand?.brand_status && !hideSummary) || brand?.cultivate_lead || brand?.tier) && (
            <div className="flex items-center gap-2 flex-wrap text-xs">
              <span className="font-medium" style={{ color: "#78f5cd" }}>Cultivate:</span>
              {brand?.cultivate_lead && <span style={{ color: "#fff" }}>{brand.cultivate_lead}</span>}
              {brand?.tier && (
                <span className="px-1.5 py-0.5 rounded font-medium" style={{ background: "rgba(255,255,255,0.12)", color: "#fff" }}>Tier {brand.tier}</span>
              )}
              {brand?.brand_status === "Inactive" ? (
                <span className="px-2 py-0.5 rounded font-bold uppercase" style={{ background: "#fecaca", color: "#991b1b" }}>Inactive</span>
              ) : brand?.brand_status === "Active" && !hideSummary ? (
                <span className="px-1.5 py-0.5 rounded" style={{ background: "#dcfce7", color: "#15803d" }}>Active</span>
              ) : null}
            </div>
          )}
        </div>

        {hideSummary && signals && (
          <div className="flex shrink-0 flex-wrap items-start gap-2 lg:justify-end">
            <SignalChip label="My open tasks" value={signals.openTasks} href={`/brands/${brandId}/retailers?filter=open_tasks`} />
            <SignalChip label="My overdue" value={signals.overdue} alert={signals.overdue > 0} href={`/brands/${brandId}/retailers?filter=overdue_tasks`} />
            <SignalChip label="Reviews · 30 days" value={signals.reviewsSoon} alert={signals.reviewsSoon > 0} href={`/brands/${brandId}/category-review?range=next30`} />
            <SignalChip label="Last activity" value={signals.lastActivity ? new Date(signals.lastActivity).toLocaleDateString(undefined, { month: "short", day: "numeric" }) : "—"} href={`/brands/${brandId}`} />
          </div>
        )}
        {!hideSummary && <div className="min-w-0 flex-1" data-tour="brand-summary">
          <div className="mb-2 text-xs font-semibold uppercase tracking-wider" style={{ color: "#78f5cd" }}>Brand Summary</div>
          <div className="grid grid-cols-2 sm:grid-cols-3 2xl:grid-cols-6 gap-2">
            <BrandStat label="Upcoming Reviews" value={summary?.upcomingReviews} href={`/brands/${brandId}/category-review`} />
            <BrandStat label="Awaiting Submission" value={summary?.awaitingSubmission} href={`/brands/${brandId}/retailers?filter=awaiting_submission_opportunity`} accent="#fde047" />
            <BrandStat label="In Process" value={summary?.inProcess} href={`/brands/${brandId}/retailers?filter=in_process`} accent="#86efac" />
            <BrandStat label="Submitted Accounts" value={summary?.submittedAccounts} href={`/brands/${brandId}/retailers?filter=submitted_any`} accent="#93c5fd" />
            <BrandStat
              label="Recent Updates"
              value={summary?.recentUpdates}
              isNew={(summary?.recentUpdates ?? 0) > 0}
              onClick={onRecentUpdatesClick}
              href={`/brands/${brandId}`}
            />
            {brand?.monthly_sales_folder_url && (
              <a
                href={brand.monthly_sales_folder_url}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-2.5 rounded-lg px-3 py-2 transition hover:opacity-90"
                style={{ background: "#78f5cd", color: "#123b52" }}
              >
                <span className="text-xl leading-none">↗</span>
                <span className="flex flex-col min-w-0">
                  <span className="text-sm font-semibold leading-tight">Monthly Reports</span>
                  <span className="text-xs leading-tight opacity-75">View Folder</span>
                </span>
              </a>
            )}
          </div>
        </div>}
      </div>
  );
}

export default function BrandHeader({
  brandId,
  realRole,
  role,
  activeTab,
  onRecentUpdatesClick,
  onRenamed,
  note,
  children,
}: {
  brandId: string;
  realRole: string | null;
  role: string | null;
  activeTab: BrandTab;
  onRecentUpdatesClick?: () => void;
  onRenamed?: (name: string) => void;
  note?: ReactNode;
  children: ReactNode;
}) {
  const tabs: { key: BrandTab; label: string; href: string }[] = [
    { key: "activity", label: "Activity", href: `/brands/${brandId}` },
    { key: "retailers", label: "Retailers", href: `/brands/${brandId}/retailers` },
    { key: "products", label: "Products", href: `/brands/${brandId}/products` },
    { key: "category-review", label: "Category Review", href: `/brands/${brandId}/category-review` },
    { key: "promotions", label: "Promotions", href: `/brands/${brandId}/promotions` },
    // Team only: brand contacts are hidden from clients (RLS too).
    ...(role === "admin" || role === "rep" ? [{ key: "contacts" as BrandTab, label: "Contacts", href: `/brands/${brandId}/contacts` }] : []),
  ];

  return (
    <div className="space-y-5">
      <BrandCard key={brandId} brandId={brandId} realRole={realRole} role={role} onRecentUpdatesClick={onRecentUpdatesClick} onRenamed={onRenamed} note={note} />

      {/* ── File tabs ────────────────────────────────────────────────── */}
      <div className="min-w-0">
        <div role="tablist" aria-label="Brand sections" data-tour="brand-tabs" className="flex flex-wrap items-end gap-1">
          {tabs.map((t) => {
            const on = t.key === activeTab;
            const style = on
              ? { background: "#123b52", color: "#fff", borderTop: "3px solid #78f5cd", paddingTop: 9, paddingBottom: 10 }
              : { background: "#2f5f78", color: "#d3ebe6", borderTop: "3px solid transparent", paddingTop: 7, paddingBottom: 7 };
            const cls = "inline-flex items-center gap-2 rounded-t-[6px] px-4 text-sm font-semibold transition hover:opacity-95";
            return on ? (
              <span key={t.key} role="tab" aria-selected className={cls} style={style}>{t.label}</span>
            ) : (
              <Link key={t.key} href={t.href} role="tab" aria-selected={false} className={cls} style={style}>{t.label}</Link>
            );
          })}
        </div>
        <section className="space-y-6 rounded-xl rounded-tl-none border border-border bg-card p-4" style={{ borderTop: "3px solid #123b52" }}>
          {children}
        </section>
      </div>
    </div>
  );
}

function BrandStat({ label, value, href, accent, isNew, onClick }: {
  label: string;
  value: number | undefined;
  href: string;
  accent?: string; // number colour when above zero
  isNew?: boolean;
  onClick?: () => void;
}) {
  const n = value ?? 0;
  const inner = (
    <>
      <div className="text-2xl font-bold leading-none" style={{ color: n > 0 && accent ? accent : "#fff" }}>{value === undefined ? "–" : n}</div>
      <div className="mt-1 flex items-center gap-1.5 text-[11px] leading-tight" style={{ color: "#cfe9e1" }}>
        {label}
        {isNew && <span className="rounded-full px-1.5 text-[9px] font-bold" style={{ background: "#78f5cd", color: "#123b52" }}>NEW</span>}
      </div>
    </>
  );
  const cls = "block rounded-lg px-3 py-2.5 text-left transition hover:bg-white/15";
  const style = { background: "rgba(255,255,255,0.08)", border: "1px solid rgba(255,255,255,0.12)" };
  return onClick ? (
    <button type="button" onClick={onClick} className={cls} style={style}>{inner}</button>
  ) : (
    <Link href={href} className={cls} style={style}>{inner}</Link>
  );
}

// Client view: pick which of the client's brands to show (only when there are 2 or more).
// Keeps the same tab when switching. An admin previewing as client can pick any brand.
function BrandSwitcher({ brandId }: { brandId: string }) {
  const router = useRouter();
  const pathname = usePathname() ?? "";
  const [options, setOptions] = useState<{ id: string; name: string }[]>([]);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { data: sess } = await supabase.auth.getSession();
      const uid = sess.session?.user.id;
      if (!uid) return;
      const { data: prof } = await supabase.from("profiles").select("role").eq("id", uid).maybeSingle();
      const realRole = (prof as { role: string | null } | null)?.role ?? "client";
      let list: { id: string; name: string }[] = [];
      if (realRole === "client") {
        const { data } = await supabase.from("brand_users").select("brands(id,name)").eq("user_id", uid);
        list = ((data ?? []) as unknown as { brands: { id: string; name: string } | null }[]).map((r) => r.brands).filter((b): b is { id: string; name: string } => !!b);
      } else {
        const { data } = await supabase.from("brands").select("id,name").eq("archived", false);
        list = (data ?? []) as { id: string; name: string }[];
      }
      if (!cancelled) setOptions(list.sort((a, b) => a.name.localeCompare(b.name)));
    })();
    return () => { cancelled = true; };
  }, []);
  if (options.length < 2) return null;
  // Searchable: type to narrow the list.
  return (
    <Combobox
      className="w-48"
      value={brandId}
      onSelect={(id) => { if (id && id !== brandId) router.push(pathname.replace(`/brands/${brandId}`, `/brands/${id}`)); }}
      options={options.map((o) => ({ value: o.id, label: o.name }))}
      placeholder="Search brands…"
      emptyText="No matching brands"
      inputClassName="h-7 rounded-md pl-2 pr-6 text-xs md:text-xs font-semibold shadow-none border-0"
      inputStyle={{
        background: "#78f5cd url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='6'%3E%3Cpath d='M1 1l4 4 4-4' fill='none' stroke='%23123b52' stroke-width='1.6'/%3E%3C/svg%3E\") no-repeat right 8px center",
        color: "#123b52",
      }}
    />
  );
}

function SignalChip({ label, value, alert, href }: { label: string; value: number | string; alert?: boolean; href: string }) {
  return (
    <Link href={href} title={`Show ${label.toLowerCase()}`} className="block min-w-[84px] rounded-lg px-3 py-1.5 text-center transition hover:brightness-125 hover:ring-1 hover:ring-[#78f5cd]" style={{ background: alert ? "rgba(229,72,77,0.18)" : "rgba(255,255,255,0.08)", border: `1px solid ${alert ? "rgba(229,72,77,0.55)" : "rgba(255,255,255,0.12)"}` }}>
      <div className="text-lg font-bold leading-none" style={{ color: alert ? "#fecaca" : "#fff" }}>{value}</div>
      <div className="mt-1 text-[10px] leading-tight" style={{ color: "#cfe9e1" }}>{label}</div>
    </Link>
  );
}
