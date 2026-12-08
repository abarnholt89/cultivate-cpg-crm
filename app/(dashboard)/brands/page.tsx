"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabaseClient";
import { getBlockedBrandIds } from "@/lib/brandTeamAccess";
import ViewAsToggle from "@/components/brands/ViewAsToggle";
import { BrandCard } from "@/components/brands/BrandHeader";
import { useViewAsClient, effectiveRole } from "@/lib/viewAsClient";
import {
  loadBrandCardData, readBrandCardCache, writeBrandCardCache, loadBrandSignals, loadMyBrandIds,
  type BrandCardData, type BrandSignals,
} from "@/lib/brandCardData";
type Brand = { id: string; name: string; gdrive_folder_url?: string | null };
type Role = "admin" | "rep" | "client" | null;
type SortKey = "name" | "lead" | "tier" | "status" | "open" | "overdue" | "reviews" | "activity";



export default function BrandsPage() {
  const [brands, setBrands] = useState<Brand[]>([]);
  const [realRole, setRole] = useState<Role>(null);
  // Admin | Client toggle (same switch as on the brand pages; admins only).
  const [viewAsClient] = useViewAsClient();
  const role = effectiveRole(realRole, viewAsClient);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const router = useRouter();
  const [userId, setUserId] = useState<string | null>(null);
  // Card data for every brand, loaded in one batch. Admin view loads it "light" (brand info
  // and categories only — no Brand Summary or reach line), Client view loads everything.
  const light = role !== "client";
  const [loadedCards, setLoadedCards] = useState<{ light: boolean; data: Record<string, BrandCardData> } | null>(null);
  const cardData = useMemo(
    () => (loadedCards && loadedCards.light === light ? loadedCards.data : userId ? readBrandCardCache(userId, light) : {}),
    [loadedCards, light, userId]
  );
  useEffect(() => {
    if (!userId || brands.length === 0 || !light) return; // Client view opens the brand page instead
    let cancelled = false;
    loadBrandCardData(brands.map((b) => b.id), { light })
      .then((fresh) => {
        if (cancelled) return;
        setLoadedCards({ light, data: fresh });
        writeBrandCardCache(userId, fresh, light);
      })
      .catch((e) => { if (!cancelled) setError(e instanceof Error ? e.message : "Couldn't load brand cards."); });
    return () => { cancelled = true; };
    // Brand ids only: a rename shouldn't reload every card.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, light, brands.map((b) => b.id).join(",")]);

  useEffect(() => {
    load();
  }, []);

  async function load() {
    setLoading(true);
    setError("");

    const { data: authData, error: authError } = await supabase.auth.getUser();
    if (authError || !authData?.user) {
      setError(authError?.message || "No authenticated user found.");
      setLoading(false);
      return;
    }

    const userId = authData.user.id;

    const { data: profile, error: profileError } = await supabase
      .from("profiles")
      .select("role")
      .eq("id", userId)
      .single();

    if (profileError) { setError(profileError.message); setLoading(false); return; }

    const userRole = (profile?.role as Role) ?? "client";
    setRole(userRole);

    let loadedBrands: Brand[] = [];

    if (userRole === "admin" || userRole === "rep") {
      const { data, error } = await supabase
        .from("brands")
        .select("id,name,gdrive_folder_url")
        .eq("archived", false)
        .order("name", { ascending: true });
      if (error) { setError(error.message); setLoading(false); return; }
      // Brand Access: reps only see open brands and the ones they're on the team for.
      const blocked = await getBlockedBrandIds();
      loadedBrands = ((data as Brand[]) ?? []).filter((b) => !blocked.has(b.id));
    } else {
      const { data, error } = await supabase
        .from("brand_users")
        .select("brand_id, brands(id,name,gdrive_folder_url)")
        .eq("user_id", userId);
      if (error) { setError(error.message); setLoading(false); return; }
      loadedBrands = (data ?? [])
        .map((row: any) => row.brands)
        .filter(Boolean)
        .sort((a: Brand, b: Brand) => a.name.localeCompare(b.name));
    }

    setBrands(loadedBrands);
    setUserId(userId);
    setLoading(false);
  }

  const filtered = useMemo(() => {
    if (!search.trim()) return brands;
    const q = search.trim().toLowerCase();
    return brands.filter((b) => b.name.toLowerCase().includes(q));
  }, [brands, search]);

  // Admin / rep extras: at-a-glance numbers per brand, "My brands", Cards / Table view.
  const [signals, setSignals] = useState<Record<string, BrandSignals>>({});
  const [myIds, setMyIds] = useState<Set<string> | null>(null);
  const [myOnly, setMyOnly] = useState(false);
  const [view, setView] = useState<"cards" | "table">("cards");
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "name", dir: 1 });
  useEffect(() => {
    if (!light || brands.length === 0) return;
    let cancelled = false;
    loadBrandSignals(brands.map((b) => b.id)).then((d) => { if (!cancelled) setSignals(d); }).catch(() => {});
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [light, brands.map((b) => b.id).join(",")]);
  useEffect(() => {
    if (!myOnly || myIds) return;
    let cancelled = false;
    loadMyBrandIds().then((ids) => { if (!cancelled) setMyIds(ids); }).catch(() => {});
    return () => { cancelled = true; };
  }, [myOnly, myIds]);

  const shown = useMemo(() => {
    const list = myOnly && myIds ? filtered.filter((b) => myIds.has(b.id)) : filtered;
    if (view !== "table") return list;
    const val = (b: Brand): string | number => {
      const d = cardData[b.id]?.brand;
      const sg = signals[b.id];
      switch (sort.key) {
        case "lead": return (d?.cultivate_lead ?? "").toLowerCase();
        case "tier": return (d?.tier ?? "").toLowerCase();
        case "status": return (d?.brand_status ?? "").toLowerCase();
        case "open": return sg?.openTasks ?? 0;
        case "overdue": return sg?.overdue ?? 0;
        case "reviews": return sg?.reviewsSoon ?? 0;
        case "activity": return sg?.lastActivity ?? "";
        default: return b.name.toLowerCase();
      }
    };
    return [...list].sort((a, b) => {
      const x = val(a), y = val(b);
      return (x < y ? -1 : x > y ? 1 : 0) * sort.dir;
    });
  }, [filtered, myOnly, myIds, view, sort, cardData, signals]);

  // Client view: the home page is the brand page itself (first brand by default; the brand
  // header has a picker when there's more than one).
  const goTo = role === "client" && !loading && !error ? brands[0]?.id ?? null : null;
  useEffect(() => {
    if (goTo) router.replace(`/brands/${goTo}`);
  }, [goTo, router]);
  if (goTo) return <div className="p-6 text-sm text-muted-foreground">Opening your brand…</div>;

  return (
    <div className="space-y-6 p-6">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-3xl font-bold text-foreground">Brands</h1>
            {(role === "admin" || role === "rep") && (
              <Link
                href="/brands/new"
                aria-label="Add Brand"
                title="Add Brand"
                className="flex h-9 w-9 items-center justify-center rounded-lg transition hover:opacity-90"
                style={{ background: "#123b52", color: "#78f5cd" }}
              >
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
              </Link>
            )}
            <ViewAsToggle realRole={realRole} />
          </div>
          <p className="mt-1 text-muted-foreground">
            {role === "client" ? "Your assigned brands" : "All brands"}
          </p>
        </div>

      </div>

      {/* Stats + search row */}
      <div className="flex flex-wrap items-center gap-4">
        <div className="rounded-xl border border-primary/30 bg-primary/10 px-5 py-3">
          <div className="text-2xl font-bold text-foreground">{brands.length}</div>
          <div className="mt-0.5 text-sm text-muted-foreground">Total Brands</div>
        </div>

        <input
          type="text"
          placeholder="Search brands…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="w-full max-w-sm rounded-lg px-4 py-2 text-sm focus:outline-none focus:ring-2"
          style={{ border: "1px solid var(--border)", background: "var(--card)", color: "var(--foreground)" }}
        />

        {light && (
          <>
            <div role="radiogroup" aria-label="View" className="inline-flex items-center gap-0.5 rounded-md p-0.5" style={{ background: "#e2e8f0", border: "1px solid #c9d4dc" }}>
              {(["cards", "table"] as const).map((v) => (
                <button key={v} type="button" role="radio" aria-checked={view === v} onClick={() => setView(v)}
                  className="rounded px-3 py-1 text-sm font-semibold capitalize transition"
                  style={view === v ? { background: "#123b52", color: "#78f5cd" } : { background: "transparent", color: "#334155" }}>
                  {v}
                </button>
              ))}
            </div>
            <label className="flex items-center gap-1.5 text-sm text-muted-foreground cursor-pointer select-none whitespace-nowrap" title="Only brands where you own at least one of their retailers">
              <input type="checkbox" checked={myOnly} onChange={(e) => setMyOnly(e.target.checked)} />
              My brands
              {myOnly && myIds && <span className="text-xs">({filtered.filter((b) => myIds.has(b.id)).length})</span>}
            </label>
          </>
        )}
      </div>

      {loading && <p className="text-sm text-muted-foreground">Loading brands...</p>}
      {error && <p className="text-sm text-red-600">Error: {error}</p>}
      {!loading && !error && filtered.length === 0 && (
        <p className="text-sm text-muted-foreground">
          {search ? "No brands match your search." : "No brands available."}
        </p>
      )}

      {myOnly && myIds && shown.length === 0 && !loading && (
        <p className="text-sm text-muted-foreground">You don&apos;t own retailers for any of these brands.</p>
      )}

      {/* Table view: one row per brand, sortable */}
      {!loading && !error && shown.length > 0 && view === "table" && light && (
        <div className="overflow-auto rounded-xl" style={{ border: "2px solid #123b52", maxHeight: "75vh" }}>
          <table className="w-full text-sm">
            <thead className="sticky top-0 z-10">
              <tr style={{ background: "#123b52", color: "#fff" }}>
                {([
                  ["name", "Brand"], ["lead", "Lead"], ["tier", "Tier"], ["status", "Status"], [null, "Categories"],
                  ["open", "My Open Tasks"], ["overdue", "My Overdue"], ["reviews", "Reviews · 30d"], ["activity", "Last Activity"],
                ] as [SortKey | null, string][]).map(([key, label]) => (
                  <th key={label} className="px-3 py-2.5 text-left text-xs font-semibold uppercase tracking-wide whitespace-nowrap">
                    {key ? (
                      <button type="button" className="inline-flex items-center gap-1 uppercase hover:text-[#78f5cd]"
                        onClick={() => setSort((s0) => ({ key, dir: s0.key === key ? (s0.dir === 1 ? -1 : 1) : 1 }))}>
                        {label}
                        {sort.key === key && <span aria-hidden="true">{sort.dir === 1 ? "▲" : "▼"}</span>}
                      </button>
                    ) : label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {shown.map((b, i) => {
                const d = cardData[b.id];
                const sg = signals[b.id];
                return (
                  <tr key={b.id} onClick={() => router.push(`/brands/${b.id}`)}
                    className={`cursor-pointer transition-colors hover:bg-[#e6f7f3] ${i % 2 ? "bg-[#f8fafc]" : "bg-white"}`}
                    style={{ borderBottom: "1px solid #e2e8f0" }}>
                    <td className="px-3 py-2">
                      <span className="inline-flex items-center gap-2 font-semibold" style={{ color: "#123b52" }}>
                        {b.name}
                      </span>
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">{d?.brand.cultivate_lead ?? "—"}</td>
                    <td className="px-3 py-2">{d?.brand.tier ?? "—"}</td>
                    <td className="px-3 py-2">
                      {d?.brand.brand_status === "Inactive"
                        ? <span className="rounded px-1.5 py-0.5 text-xs font-bold uppercase" style={{ background: "#fecaca", color: "#991b1b" }}>Inactive</span>
                        : d?.brand.brand_status === "Active"
                          ? <span className="rounded px-1.5 py-0.5 text-xs" style={{ background: "#dcfce7", color: "#15803d" }}>Active</span>
                          : "—"}
                    </td>
                    <td className="px-3 py-2 text-xs text-muted-foreground">{d?.categories.join(", ") || "—"}</td>
                    <td className="px-3 py-2 text-center">{sg?.openTasks ?? "–"}</td>
                    <td className="px-3 py-2 text-center" style={{ color: sg?.overdue ? "#E5484D" : undefined, fontWeight: sg?.overdue ? 700 : undefined }}>{sg?.overdue ?? "–"}</td>
                    <td className="px-3 py-2 text-center" style={{ color: sg?.reviewsSoon ? "#D97706" : undefined, fontWeight: sg?.reviewsSoon ? 700 : undefined }}>{sg?.reviewsSoon ?? "–"}</td>
                    <td className="px-3 py-2 whitespace-nowrap text-muted-foreground">{sg?.lastActivity ? new Date(sg.lastActivity).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Cards view: each brand shown as the same card that heads its brand page, one per row */}
      {!loading && !error && shown.length > 0 && (view === "cards" || !light) && (
        <div className="space-y-4">
          {shown.map((b) => (
            cardData[b.id] ? (
              <BrandCard key={b.id} brandId={b.id} realRole={null} role={role} data={cardData[b.id]} hideSummary={light} signals={light ? signals[b.id] : undefined} openHref={`/brands/${b.id}`}
                onRenamed={(name) => setBrands((prev) => prev.map((x) => (x.id === b.id ? { ...x, name } : x)).sort((x, y) => x.name.localeCompare(y.name)))} />
            ) : (
              <div key={b.id} className="rounded-xl p-4 text-xl font-bold text-white animate-pulse" style={{ background: "#123b52", borderLeft: "5px solid #78f5cd", minHeight: light ? 90 : 150 }}>{b.name}</div>
            )
          ))}
        </div>
      )}
    </div>
  );
}
