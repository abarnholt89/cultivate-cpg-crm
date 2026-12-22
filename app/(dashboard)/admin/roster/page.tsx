"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import * as XLSX from "xlsx";
import { supabase } from "@/lib/supabaseClient";
import { loadBrandDistributors, type BrandDistributors } from "@/lib/brandCardData";
import { BrandAccessPanel, fetchBrandAccessSummary, prefetchBrandAccess, type AccessSummary } from "@/components/brands/BrandAccess";

type Role = "admin" | "rep" | "client" | null;

type BrandRow = {
  id: string;
  name: string;
  cultivate_lead: string | null;
  tier: string | null;
  brand_status: string | null;
  status_note: string | null;
  end_date: string | null; // YYYY-MM-DD; the brand turns Inactive the day after (daily pg_cron job)
  archived: boolean;
  in_unfi: boolean | null; // hand-set In UNFI; null = automatic from DC listings
};

type Draft = {
  cultivate_lead: string;
  tier: string;
  brand_status: string;
  status_note: string;
  end_date: string;
};

type SortCol = "name" | "lead" | "tier" | "status" | "end" | "unfi" | "kehe";
type SortDir = "asc" | "desc";
type FilterTab = "all" | "active" | "inactive";

function rowDraft(b: BrandRow): Draft {
  return {
    cultivate_lead: b.cultivate_lead ?? "",
    tier: b.tier ?? "",
    brand_status: b.brand_status ?? "Active",
    status_note: b.status_note ?? "",
    end_date: b.end_date ?? "",
  };
}

// Today as YYYY-MM-DD in local time.
const todayISO = () => new Date().toLocaleDateString("en-CA");
const fmtDate = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

const inputCls =
  "w-full border-0 bg-transparent text-sm focus:outline-none focus:ring-1 focus:ring-blue-300 rounded px-1 py-0.5";

function SortIcon({ col, sortCol, sortDir }: { col: SortCol; sortCol: SortCol; sortDir: SortDir }) {
  if (col !== sortCol) return <span className="ml-1 opacity-30" aria-hidden="true">↕</span>;
  return <span className="ml-1" aria-hidden="true">{sortDir === "asc" ? "▲" : "▼"}</span>;
}

export default function BrandRosterPage() {
  const router = useRouter();
  const [authChecked, setAuthChecked] = useState(false);
  const [authorized, setAuthorized] = useState(false);
  const [brands, setBrands] = useState<BrandRow[]>([]);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [saving, setSaving] = useState<Record<string, boolean>>({});
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});
  const [archiveConfirm, setArchiveConfirm] = useState<string | null>(null); // brand id pending confirm
  const [exportOpen, setExportOpen] = useState(false);
  // Brand Access (admins): counts per brand + the brand whose access panel is open.
  const [isAdmin, setIsAdmin] = useState(false);
  const [access, setAccess] = useState<Record<string, AccessSummary>>({});
  const [accessFor, setAccessFor] = useState<BrandRow | null>(null);
  // In UNFI / In KeHE: Yes when any active product is listed in one of that distributor's DCs.
  const [dist, setDist] = useState<Record<string, BrandDistributors> | null>(null);

  // Filter / search / sort
  const [filterTab, setFilterTab] = useState<FilterTab>("all");
  const [search, setSearch] = useState("");
  const [sortCol, setSortCol] = useState<SortCol>("name");
  const [sortDir, setSortDir] = useState<SortDir>("asc");

  useEffect(() => {
    async function init() {
      const { data: authData } = await supabase.auth.getUser();
      const uid = authData?.user?.id;
      if (!uid) { router.replace("/login"); return; }
      const { data: profile } = await supabase
        .from("profiles").select("role").eq("id", uid).maybeSingle();
      const role = (profile as { role: Role } | null)?.role;
      if (role !== "admin" && role !== "rep") { router.replace("/brands"); return; }
      setAuthorized(true);
      setAuthChecked(true);
      if (role === "admin") {
        setIsAdmin(true);
        fetchBrandAccessSummary().then(setAccess);
      }
      loadBrandDistributors().then(setDist).catch(() => setDist({}));
      await loadBrands();
    }
    init();
  }, [router]);

  async function loadBrands() {
    const { data, error: err } = await supabase
      .from("brands")
      .select("id,name,cultivate_lead,tier,brand_status,status_note,end_date,archived,in_unfi")
      .order("name");
    if (err) { setRowErrors({ _global: err.message }); return; }
    const rows = (data ?? []) as BrandRow[];
    setBrands(rows);
    const d: Record<string, Draft> = {};
    rows.forEach((b) => { d[b.id] = rowDraft(b); });
    setDrafts(d);
  }

  function setField(brandId: string, field: keyof Draft, value: string) {
    setDrafts((prev) => ({ ...prev, [brandId]: { ...prev[brandId], [field]: value } }));
    setRowErrors((prev) => { const next = { ...prev }; delete next[brandId]; return next; });
  }

  async function saveRow(brandId: string, override?: Partial<Draft>) {
    const draft = drafts[brandId] ? { ...drafts[brandId], ...override } : undefined;
    if (!draft) return;
    setSaving((prev) => ({ ...prev, [brandId]: true }));

    const patch: Record<string, unknown> = {
      cultivate_lead: draft.cultivate_lead.trim() || null,
      tier: draft.tier.trim() || null,
      brand_status: draft.brand_status || null,
      status_note: draft.status_note.trim() || null,
      end_date: draft.end_date || null,
    };
    const prevStatus = brands.find((b) => b.id === brandId)?.brand_status ?? "Active";
    const endPassed = !!draft.end_date && draft.end_date < todayISO();
    if (endPassed && draft.brand_status === "Active" && prevStatus === "Inactive") {
      // Switched back to Active by hand: drop the past end date so the daily job doesn't undo it.
      patch.end_date = null;
    } else if (endPassed) {
      // End date already passed: mark Inactive now instead of waiting for tonight's job.
      patch.brand_status = "Inactive";
    }
    if (patch.brand_status === "Inactive") patch.archived = true;
    else if (patch.brand_status === "Active") patch.archived = false;

    const { error: err } = await supabase.from("brands").update(patch).eq("id", brandId);

    if (err) {
      const msg = err.message ?? "";
      // check_brand_active trigger fires on paused/archived brands — surface a clear action.
      if (msg.toLowerCase().includes("paused") || msg.toLowerCase().includes("cannot be edited")) {
        setRowErrors((prev) => ({
          ...prev,
          [brandId]: "This brand is paused by a DB trigger. Use Reactivate to restore it first.",
        }));
      } else {
        setRowErrors((prev) => ({ ...prev, [brandId]: msg }));
      }
    } else {
      setBrands((prev) =>
        prev.map((b) =>
          b.id === brandId
            ? {
                ...b,
                cultivate_lead: (patch.cultivate_lead as string | null),
                tier: (patch.tier as string | null),
                brand_status: (patch.brand_status as string | null),
                status_note: (patch.status_note as string | null),
                end_date: (patch.end_date as string | null),
                archived: patch.archived !== undefined ? (patch.archived as boolean) : b.archived,
              }
            : b
        )
      );
      setDrafts((prev) => ({ ...prev, [brandId]: { ...prev[brandId], brand_status: (patch.brand_status as string) || "Active", end_date: (patch.end_date as string | null) ?? "" } }));
      setRowErrors((prev) => { const next = { ...prev }; delete next[brandId]; return next; });
    }
    setSaving((prev) => ({ ...prev, [brandId]: false }));
  }

  async function archiveBrand(brandId: string) {
    setArchiveConfirm(null);
    const patch = { brand_status: "Inactive", archived: true };
    const { error: err } = await supabase.from("brands").update(patch).eq("id", brandId);
    if (err) {
      setRowErrors((prev) => ({ ...prev, [brandId]: err.message }));
    } else {
      setBrands((prev) => prev.map((b) => b.id === brandId ? { ...b, brand_status: "Inactive", archived: true } : b));
      setDrafts((prev) => ({ ...prev, [brandId]: { ...prev[brandId], brand_status: "Inactive" } }));
    }
  }

  async function reactivateBrand(brandId: string) {
    // Explicit reactivate — if check_brand_active trigger allows it when setting Active,
    // this succeeds. If the trigger blocks ALL updates on paused brands, you'll need to
    // modify the trigger to add: IF NEW.brand_status = 'Active' THEN RETURN NEW; END IF;
    const cur = brands.find((b) => b.id === brandId);
    const clearEnd = !!cur?.end_date && cur.end_date < todayISO(); // otherwise tonight's job would set it Inactive again
    const patch = { brand_status: "Active", archived: false, ...(clearEnd ? { end_date: null } : {}) };
    const { error: err } = await supabase.from("brands").update(patch).eq("id", brandId);
    if (err) {
      setRowErrors((prev) => ({
        ...prev,
        [brandId]: `Reactivate blocked: ${err.message}. The check_brand_active trigger may need to allow Active transitions — share the trigger SQL to fix.`,
      }));
    } else {
      setBrands((prev) => prev.map((b) => b.id === brandId ? { ...b, brand_status: "Active", archived: false, end_date: clearEnd ? null : b.end_date } : b));
      setDrafts((prev) => ({ ...prev, [brandId]: { ...prev[brandId], brand_status: "Active", end_date: clearEnd ? "" : prev[brandId].end_date } }));
      setRowErrors((prev) => { const next = { ...prev }; delete next[brandId]; return next; });
    }
  }

  function toggleSort(col: SortCol) {
    if (sortCol === col) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else { setSortCol(col); setSortDir("asc"); }
  }

  // Unified inactive definition: brand_status='Inactive' OR archived=true.
  // Trigger-paused brands (archived=true, status may differ) count as inactive.
  const isInactiveBrand = (b: BrandRow) => b.brand_status === "Inactive" || b.archived;

  const autoHas = (b: BrandRow, d: keyof BrandDistributors) => !!dist?.[b.id]?.[d];
  const has = (b: BrandRow, d: keyof BrandDistributors) => (d === "unfi" && b.in_unfi !== null ? b.in_unfi : autoHas(b, d));
  const yesNo = (b: BrandRow, d: keyof BrandDistributors) => (has(b, d) ? "Yes" : "No");

  // In UNFI by hand: true/false, or null to go back to automatic.
  async function setInUnfi(brandId: string, value: boolean | null) {
    const prev = brands.find((b) => b.id === brandId)?.in_unfi ?? null;
    setBrands((rows) => rows.map((b) => (b.id === brandId ? { ...b, in_unfi: value } : b)));
    const { error: err } = await supabase.from("brands").update({ in_unfi: value }).eq("id", brandId);
    if (err) {
      setBrands((rows) => rows.map((b) => (b.id === brandId ? { ...b, in_unfi: prev } : b)));
      setRowErrors((m) => ({ ...m, [brandId]: err.message }));
    }
  }

  const activeCount = brands.filter((b) => !isInactiveBrand(b)).length;
  const inactiveCount = brands.filter((b) => isInactiveBrand(b)).length;

  // Exports saved values (not unsaved edits), sorted by brand name.
  // Ignores the on-screen tab/search — the export prompt decides the scope.
  // withId: CSV file with a Brand ID column first (for uploads / matching in other tools).
  function exportRoster(scope: "all" | "active", withId = false) {
    setExportOpen(false);
    const rows = brands
      .filter((b) => scope === "all" || !isInactiveBrand(b))
      .sort((a, b) => a.name.localeCompare(b.name));
    const data = [
      [...(withId ? ["Brand ID"] : []), "Brand", "Cultivate Lead", "Tier", "Status", "End Date", "w/ UNFI Insights", "In KeHE", "Note"],
      ...rows.map((b) => [
        ...(withId ? [b.id] : []),
        b.name,
        b.cultivate_lead ?? "",
        b.tier ?? "",
        isInactiveBrand(b) ? "Inactive" : "Active",
        b.end_date ?? "",
        yesNo(b, "unfi"),
        yesNo(b, "kehe"),
        b.status_note ?? "",
      ]),
    ];
    const ws = XLSX.utils.aoa_to_sheet(data);
    ws["!cols"] = [...(withId ? [{ wch: 38 }] : []), { wch: 32 }, { wch: 20 }, { wch: 8 }, { wch: 10 }, { wch: 12 }, { wch: 9 }, { wch: 9 }, { wch: 50 }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Brand Roster");
    const today = new Date().toLocaleDateString("en-CA"); // YYYY-MM-DD, local time
    if (withId) XLSX.writeFile(wb, `brand-roster-ids-${scope}-${today}.csv`, { bookType: "csv" });
    else XLSX.writeFile(wb, `brand-roster-${scope}-${today}.xlsx`);
  }

  const visible = useMemo(() => {
    let rows = [...brands];

    // Filter — uses unified inactive definition so archived=true rows go to "Inactive" tab
    if (filterTab === "active") rows = rows.filter((b) => !isInactiveBrand(b));
    else if (filterTab === "inactive") rows = rows.filter((b) => isInactiveBrand(b));

    // Search
    const q = search.trim().toLowerCase();
    if (q) rows = rows.filter((b) => b.name.toLowerCase().includes(q));

    // Sort — status column normalizes to "Active"/"Inactive" so archived=true rows
    // cluster with brand_status='Inactive' rows regardless of their raw status value.
    rows.sort((a, b) => {
      let va = "";
      let vb = "";
      if (sortCol === "name") { va = a.name; vb = b.name; }
      else if (sortCol === "lead") { va = a.cultivate_lead ?? ""; vb = b.cultivate_lead ?? ""; }
      else if (sortCol === "tier") { va = a.tier ?? ""; vb = b.tier ?? ""; }
      else if (sortCol === "end") {
        // Blank end dates sort last either way.
        if (!a.end_date || !b.end_date) return (a.end_date ? 0 : 1) - (b.end_date ? 0 : 1);
        va = a.end_date; vb = b.end_date;
      }
      else if (sortCol === "unfi" || sortCol === "kehe") { va = yesNo(a, sortCol); vb = yesNo(b, sortCol); }
      else if (sortCol === "status") {
        va = isInactiveBrand(a) ? "Inactive" : "Active";
        vb = isInactiveBrand(b) ? "Inactive" : "Active";
      }
      const cmp = va.localeCompare(vb);
      return sortDir === "asc" ? cmp : -cmp;
    });

    return rows;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [brands, filterTab, search, sortCol, sortDir, dist]);

  if (!authChecked) return <div className="p-6 text-sm text-muted-foreground">Checking access…</div>;
  if (!authorized) return null;

  const thCls = "px-3 py-2.5 text-left text-xs font-semibold uppercase tracking-wide whitespace-nowrap cursor-pointer select-none hover:text-[#78f5cd] transition-colors";
  const thPlain = "px-3 py-2.5 text-left text-xs font-semibold uppercase tracking-wide whitespace-nowrap";

  return (
    <div className="p-6 space-y-5 max-w-6xl mx-auto">
      <div>
        <h1 className="text-2xl font-bold" style={{ color: "#123b52" }}>Brand Roster</h1>
        <p className="text-sm text-muted-foreground mt-1">
          Cultivate internal — never shown to clients.{" "}
          <span className="font-medium">{activeCount} active</span>
          {inactiveCount > 0 && (
            <> · <span className="font-medium text-red-600">{inactiveCount} inactive</span></>
          )}
        </p>
      </div>

      {rowErrors._global && <p className="text-sm text-red-600">{rowErrors._global}</p>}

      {/* Controls */}
      <div className="flex flex-wrap items-center gap-3">
        {/* Filter tabs */}
        <div className="flex rounded-lg overflow-hidden text-sm" style={{ border: "1px solid #123b52" }}>
          {(["all", "active", "inactive"] as FilterTab[]).map((tab) => {
            const count = tab === "all" ? brands.length : tab === "active" ? activeCount : inactiveCount;
            return (
              <button
                key={tab}
                onClick={() => setFilterTab(tab)}
                className="px-3 py-1.5 transition-colors capitalize"
                style={
                  filterTab === tab
                    ? { background: "#123b52", color: "#fff" }
                    : { color: "var(--muted-foreground)" }
                }
              >
                {tab} <span className="opacity-60">{count}</span>
              </button>
            );
          })}
        </div>

        {/* Search */}
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search brand name…"
          className="border rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-1 focus:ring-blue-400 w-56"
        />

        <span className="text-xs text-muted-foreground ml-auto">{visible.length} shown</span>

        {/* Export */}
        <div className="relative">
          <button
            type="button"
            onClick={() => setExportOpen((o) => !o)}
            disabled={brands.length === 0}
            className="rounded-lg px-3 py-1.5 text-sm font-medium text-white transition hover:opacity-90 disabled:opacity-50"
            style={{ background: "#123b52" }}
          >
            Export
          </button>
          {exportOpen && (
            <div className="absolute right-0 mt-1 z-20 w-60 rounded-lg border bg-background shadow-lg p-2 text-sm">
              <div className="px-2 py-1 text-xs text-muted-foreground">Excel</div>
              <button type="button" onClick={() => exportRoster("all")} className="w-full text-left px-2 py-1.5 rounded hover:bg-muted">
                All brands <span className="opacity-60">({brands.length})</span>
              </button>
              <button type="button" onClick={() => exportRoster("active")} className="w-full text-left px-2 py-1.5 rounded hover:bg-muted">
                Active brands only <span className="opacity-60">({activeCount})</span>
              </button>
              <div className="border-t my-1" />
              <div className="px-2 py-1 text-xs text-muted-foreground">With Brand ID (CSV)</div>
              <button type="button" onClick={() => exportRoster("all", true)} className="w-full text-left px-2 py-1.5 rounded hover:bg-muted">
                All brands <span className="opacity-60">({brands.length})</span>
              </button>
              <button type="button" onClick={() => exportRoster("active", true)} className="w-full text-left px-2 py-1.5 rounded hover:bg-muted">
                Active brands only <span className="opacity-60">({activeCount})</span>
              </button>
              <div className="border-t my-1" />
              <button type="button" onClick={() => setExportOpen(false)} className="w-full text-left px-2 py-1.5 rounded text-muted-foreground hover:bg-muted">
                Cancel
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Table */}
      <div className="rounded-xl overflow-hidden" style={{ border: "2px solid #123b52" }}>
        <div className="overflow-auto" style={{ maxHeight: "75vh" }}>
          <table className="w-full text-sm [&_td+td]:border-l [&_td+td]:border-[#e2e8f0] [&_th+th]:border-l [&_th+th]:border-white/15">
            <thead className="sticky top-0 z-10">
              <tr style={{ background: "#123b52", color: "#fff" }}>
                <th className={thCls} onClick={() => toggleSort("name")}>
                  Brand <SortIcon col="name" sortCol={sortCol} sortDir={sortDir} />
                </th>
                <th className={thCls} onClick={() => toggleSort("lead")}>
                  Cultivate Lead <SortIcon col="lead" sortCol={sortCol} sortDir={sortDir} />
                </th>
                <th className={`${thCls} w-24`} onClick={() => toggleSort("tier")}>
                  Tier <SortIcon col="tier" sortCol={sortCol} sortDir={sortDir} />
                </th>
                <th className={`${thCls} w-36`} onClick={() => toggleSort("status")}>
                  Status <SortIcon col="status" sortCol={sortCol} sortDir={sortDir} />
                </th>
                <th className={`${thCls} w-40`} onClick={() => toggleSort("end")} title="The brand turns Inactive the day after this date">
                  End Date <SortIcon col="end" sortCol={sortCol} sortDir={sortDir} />
                </th>
                <th className={`${thCls} w-24 whitespace-nowrap`} onClick={() => toggleSort("unfi")} title="Automatic: Yes when any active product is listed in a UNFI DC. You can change it by hand.">
                  w/ UNFI Insights <SortIcon col="unfi" sortCol={sortCol} sortDir={sortDir} />
                </th>
                <th className={`${thCls} w-24 whitespace-nowrap`} onClick={() => toggleSort("kehe")} title="Yes when any active product is listed in a KeHE DC">
                  In KeHE <SortIcon col="kehe" sortCol={sortCol} sortDir={sortDir} />
                </th>
                <th className={thPlain}>Note</th>
                {isAdmin && <th className={`${thPlain} w-44`}>Access</th>}
                <th className={`${thPlain} w-28`}></th>
              </tr>
            </thead>
            <tbody>
              {visible.map((brand, i) => {
                const draft = drafts[brand.id];
                if (!draft) return null;
                const isInactive = isInactiveBrand(brand);
                const isSaving = saving[brand.id] ?? false;
                const rowErr = rowErrors[brand.id];
                const pendingArchive = archiveConfirm === brand.id;

                return (
                  <>
                    <tr
                      key={brand.id}
                      className={`transition-colors ${isInactive ? "" : `hover:bg-[#e6f7f3] ${i % 2 ? "bg-[#f8fafc]" : "bg-white"}`}`}
                      style={
                        isInactive
                          ? { background: "#fff1f2", borderLeft: "3px solid #f87171", borderBottom: "1px solid #e2e8f0" }
                          : { borderLeft: "3px solid transparent", borderBottom: "1px solid #e2e8f0" }
                      }
                    >
                      <td className="px-3 py-2">
                        <span className={`font-semibold ${isInactive ? "text-red-700" : "text-[#123b52]"}`}>
                          {brand.name}
                        </span>
                        {isInactive && (
                          <span className="ml-2 text-[10px] font-bold uppercase px-1.5 py-0.5 rounded"
                            style={{ background: "#fecaca", color: "#991b1b" }}>
                            Inactive
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-1.5">
                        <input type="text" className={inputCls}
                          value={draft.cultivate_lead}
                          onChange={(e) => setField(brand.id, "cultivate_lead", e.target.value)}
                          onBlur={() => saveRow(brand.id)}
                          onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
                          placeholder="—" />
                      </td>
                      <td className="px-3 py-1.5">
                        <input type="text" className={inputCls}
                          value={draft.tier}
                          onChange={(e) => setField(brand.id, "tier", e.target.value)}
                          onBlur={() => saveRow(brand.id)}
                          onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
                          placeholder="—" />
                      </td>
                      <td className="px-3 py-1.5">
                        <select
                          className={`${inputCls} cursor-pointer`}
                          value={draft.brand_status}
                          onChange={(e) => setField(brand.id, "brand_status", e.target.value)}
                          onBlur={() => saveRow(brand.id)}
                          style={isInactive ? { color: "#dc2626", fontWeight: 600 } : undefined}
                        >
                          <option value="Active">Active</option>
                          <option value="Inactive">Inactive</option>
                        </select>
                      </td>
                      <td className="px-3 py-1.5">
                        <div className="flex items-center gap-1">
                          <input type="date" className={inputCls}
                            value={draft.end_date}
                            onChange={(e) => setField(brand.id, "end_date", e.target.value)}
                            onBlur={() => saveRow(brand.id)}
                            title={draft.end_date ? `Turns Inactive after ${fmtDate(draft.end_date)}` : "Set a date and the brand turns Inactive the day after"}
                            style={!isInactive && draft.end_date && draft.end_date >= todayISO() ? { color: "#b45309", fontWeight: 600 } : undefined} />
                          {draft.end_date && (
                            <button type="button" title="Clear end date" aria-label="Clear end date"
                              className="text-xs text-muted-foreground hover:text-red-600"
                              onClick={() => { setField(brand.id, "end_date", ""); saveRow(brand.id, { end_date: "" }); }}>
                              ✕
                            </button>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-1.5">
                        <div className="flex items-center gap-1">
                          <select
                            className={`${inputCls} cursor-pointer w-auto appearance-none pr-4 bg-no-repeat bg-[length:8px] bg-[right_2px_center] bg-[url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 10 6'%3E%3Cpath d='M0 0l5 6 5-6z' fill='%2394a3b8'/%3E%3C/svg%3E")]`}
                            value={has(brand, "unfi") ? "yes" : "no"}
                            onChange={(e) => {
                              const v = e.target.value === "yes";
                              setInUnfi(brand.id, v === autoHas(brand, "unfi") && dist !== null ? null : v);
                            }}
                            title={brand.in_unfi === null ? "Automatic from UNFI DC listings. Pick to set it by hand." : "Set by hand"}
                            style={has(brand, "unfi") ? { color: "#123b52", fontWeight: 600 } : { color: "var(--muted-foreground)" }}
                          >
                            <option value="yes">Yes</option>
                            <option value="no">No</option>
                          </select>
                          {brand.in_unfi !== null && (
                            <button type="button" title="Set by hand. Click to go back to automatic (from UNFI DC listings)" aria-label="Back to automatic"
                              className="text-xs text-muted-foreground hover:text-foreground"
                              onClick={() => setInUnfi(brand.id, null)}>
                              ↺
                            </button>
                          )}
                        </div>
                      </td>
                      {(["kehe"] as const).map((d) => (
                        <td key={d} className="px-3 py-1.5">
                          {dist === null ? (
                            <span className="px-1 text-sm text-muted-foreground">…</span>
                          ) : dist[brand.id]?.[d] ? (
                            <span className="px-1 text-sm font-semibold" style={{ color: "#123b52" }}>Yes</span>
                          ) : (
                            <span className="px-1 text-sm text-muted-foreground">No</span>
                          )}
                        </td>
                      ))}
                      <td className="px-3 py-1.5">
                        <input type="text" className={inputCls}
                          value={draft.status_note}
                          onChange={(e) => setField(brand.id, "status_note", e.target.value)}
                          onBlur={() => saveRow(brand.id)}
                          onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
                          placeholder="—" />
                      </td>
                      {isAdmin && (
                        <td className="px-3 py-1.5">
                          <button type="button" onClick={() => setAccessFor(brand)} onMouseEnter={() => { prefetchBrandAccess(brand.id).catch(() => {}); }} title="See and change who can see and work this brand"
                            className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium whitespace-nowrap transition hover:opacity-85"
                            style={{ background: "#e3f8f0", color: "#123b52", border: "1px solid #b8ead8" }}>
                            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                              <circle cx="8" cy="15" r="4" /><path d="m10.8 12.2 8.2-8.2M17 6l2 2M14 9l2 2" />
                            </svg>
                            {access[brand.id]?.clients ?? 0} client{(access[brand.id]?.clients ?? 0) === 1 ? "" : "s"} ·{" "}
                            {access[brand.id]?.teamOnly
                              ? `🔒 ${access[brand.id]?.reps ?? 0} rep${(access[brand.id]?.reps ?? 0) === 1 ? "" : "s"}`
                              : "All"}
                          </button>
                        </td>
                      )}
                      <td className="px-3 py-1.5 text-right whitespace-nowrap">
                        {isSaving ? (
                          <span className="text-xs text-muted-foreground">saving…</span>
                        ) : isInactive ? (
                          <button
                            onClick={() => reactivateBrand(brand.id)}
                            className="text-xs font-medium text-green-700 hover:underline"
                          >
                            Reactivate →
                          </button>
                        ) : pendingArchive ? (
                          <span className="flex items-center gap-1.5 justify-end">
                            <button
                              onClick={() => archiveBrand(brand.id)}
                              className="text-xs font-medium text-red-600 hover:underline"
                            >
                              Confirm
                            </button>
                            <button
                              onClick={() => setArchiveConfirm(null)}
                              className="text-xs text-muted-foreground hover:text-foreground"
                            >
                              Cancel
                            </button>
                          </span>
                        ) : (
                          <button
                            onClick={() => setArchiveConfirm(brand.id)}
                            className="text-xs text-muted-foreground hover:text-red-600 transition-colors"
                          >
                            Archive →
                          </button>
                        )}
                      </td>
                    </tr>
                    {rowErr && (
                      <tr key={`${brand.id}-err`} style={isInactive ? { background: "#fff1f2" } : undefined}>
                        <td colSpan={isAdmin ? 10 : 9} className="px-4 pb-2 text-xs text-red-600">{rowErr}</td>
                      </tr>
                    )}
                  </>
                );
              })}
              {visible.length === 0 && (
                <tr>
                  <td colSpan={isAdmin ? 10 : 9} className="px-4 py-8 text-center text-sm text-muted-foreground">
                    No brands match.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Archive confirm note */}
      {archiveConfirm && (() => {
        const b = brands.find((x) => x.id === archiveConfirm);
        return b ? (
          <p className="text-xs text-muted-foreground">
            Archive <strong>{b.name}</strong>? It will be hidden from rep surfaces but not deleted — reversible via Reactivate. Click Confirm in the row above.
          </p>
        ) : null;
      })()}
      {accessFor && (
        <BrandAccessPanel brandId={accessFor.id} brandName={accessFor.name} onClose={() => setAccessFor(null)}
          onSaved={(c) => setAccess((m) => ({ ...m, [accessFor.id]: c }))} />
      )}
    </div>
  );
}
