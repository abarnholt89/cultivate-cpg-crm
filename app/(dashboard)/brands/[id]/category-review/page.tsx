"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { supabase } from "@/lib/supabaseClient";
import { useViewAsClient, effectiveRole } from "@/lib/viewAsClient";
import { exportCategoryReviewExcel } from "@/lib/categoryReviewExport";

type Role = "admin" | "rep" | "client" | null;

type Brand = {
  id: string;
  name: string;
};

type CategoryReviewRow = {
  brand_id: string;
  retailer_id: string | null;
  retailer_name: string;
  retailer_category_review_name: string | null;
  universal_department: string | null;
  universal_category: string;
  review_date: string | null;
  reset_date: string | null;
  category_review_id: string;
};

type DateOverrideRow = {
  retailer_name: string;
  universal_category: string;
  retailer_category_review_name: string;
  review_date: string | null;
  reset_date: string | null;
};

// Stable key identifying a review row across all three tables
function rowKey(
  retailerName: string,
  universalCategory: string,
  reviewName: string | null
) {
  return `${retailerName}||${universalCategory}||${reviewName ?? ""}`;
}

function prettyDate(value: string | null) {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

function todayISO(): string {
  const d = new Date();
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

function addDaysISO(iso: string, days: number) {
  const d = new Date(`${iso}T00:00:00`);
  d.setDate(d.getDate() + days);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

export default function BrandCategoryReviewPage() {
  const params = useParams();
  const idParam = params?.id;
  const brandId = (Array.isArray(idParam) ? idParam[0] : idParam) as string;

  const [realRole, setRole] = useState<Role>(null);
  // Admins can flip the brand pages to the client view (toggle next to the brand name).
  const [viewAsClient] = useViewAsClient();
  const role: Role = effectiveRole(realRole, viewAsClient);
  const [userId, setUserId] = useState<string | null>(null);
  const [brand, setBrand] = useState<Brand | null>(null);
  const [rows, setRows] = useState<CategoryReviewRow[]>([]);
  const [dismissedIds, setDismissedIds] = useState<Set<string>>(new Set());
  const [dateOverrides, setDateOverrides] = useState<Record<string, DateOverrideRow>>({});
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [dateFilter, setDateFilter] = useState("all");
  // Deep link from the All Brands "Reviews · 30 days" chip: ?range=next30
  useEffect(() => {
    const range = new URLSearchParams(window.location.search).get("range");
    if (range && ["next30", "next90", "past", "missing"].includes(range)) setDateFilter(range);
  }, []);
  // Inline edit state: key → { field: "review_date"|"reset_date", value: string }
  const [dismissedSectionOpen, setDismissedSectionOpen] = useState(false);

  // Inline edit state: key → { field: "review_date"|"reset_date", value: string }
  const [editingCell, setEditingCell] = useState<{
    key: string;
    field: "review_date" | "reset_date";
    value: string;
  } | null>(null);
  const [savingCell, setSavingCell] = useState(false);

  const isRepOrAdmin = role === "admin" || role === "rep";

  useEffect(() => {
    if (!brandId) return;
    load();
  }, [brandId]);

  async function load() {
    setError("");

    // Auth + role
    const { data: authData } = await supabase.auth.getUser();
    const uid = authData?.user?.id ?? null;
    setUserId(uid);

    if (uid) {
      const { data: profile } = await supabase
        .from("profiles")
        .select("role")
        .eq("id", uid)
        .single();
      setRole((profile?.role as Role) ?? "client");
    }

    // Brand
    const { data: brandData, error: brandError } = await supabase
      .from("brands")
      .select("id,name")
      .eq("id", brandId)
      .maybeSingle();

    if (brandError) { setError(brandError.message); return; }
    if (!brandData) { setError("Brand not found."); return; }
    setBrand(brandData);

    // Category review rows
    const { data, error: reviewError } = await supabase
      .from("brand_category_review_view")
      .select(
        "brand_id,retailer_id,retailer_name,retailer_category_review_name,universal_department,universal_category,review_date,reset_date,category_review_id"
      )
      .eq("brand_id", brandId)
      .order("review_date", { ascending: true, nullsFirst: false });

    if (reviewError) { setError(reviewError.message); return; }
    setRows((data as CategoryReviewRow[]) ?? []);

    // Dismissals
    const { data: dismissalData, error: dismissalError } = await supabase
      .from("brand_category_review_dismissals")
      .select("category_review_id")
      .eq("brand_id", brandId);

    if (dismissalError) { setError((prev) => prev || dismissalError.message); }

    setDismissedIds(
      new Set(
        ((dismissalData ?? []) as { category_review_id: string }[])
          .map((d) => d.category_review_id)
          .filter(Boolean)
      )
    );

    // Date overrides
    const { data: overrideData } = await supabase
      .from("brand_category_review_date_overrides")
      .select(
        "retailer_name,universal_category,retailer_category_review_name,review_date,reset_date"
      )
      .eq("brand_id", brandId);

    const overrideMap: Record<string, DateOverrideRow> = {};
    ((overrideData as DateOverrideRow[]) ?? []).forEach((o) => {
      overrideMap[rowKey(o.retailer_name, o.universal_category, o.retailer_category_review_name)] = o;
    });
    setDateOverrides(overrideMap);
  }

  async function dismiss(row: CategoryReviewRow) {
    if (!userId) return;
    const calId = row.category_review_id;

    const { error } = await supabase
      .from("brand_category_review_dismissals")
      .upsert(
        { brand_id: brandId, category_review_id: calId, dismissed_by_user_id: userId },
        { onConflict: "brand_id,category_review_id" }
      );

    if (error) { setError(error.message); return; }
    setDismissedIds((prev) => new Set([...prev, calId]));
  }

  async function undismiss(row: CategoryReviewRow) {
    const calId = row.category_review_id;

    const { error } = await supabase
      .from("brand_category_review_dismissals")
      .delete()
      .eq("brand_id", brandId)
      .eq("category_review_id", calId);

    if (error) { setError(error.message); return; }
    setDismissedIds((prev) => {
      const next = new Set(prev);
      next.delete(calId);
      return next;
    });
  }

  function startEdit(row: CategoryReviewRow, field: "review_date" | "reset_date") {
    if (!isRepOrAdmin) return;
    const key = rowKey(row.retailer_name, row.universal_category, row.retailer_category_review_name);
    const override = dateOverrides[key];
    const currentValue =
      field === "review_date"
        ? (override?.review_date ?? row.review_date ?? "")
        : (override?.reset_date ?? row.reset_date ?? "");
    setEditingCell({ key, field, value: currentValue });
  }

  async function commitEdit(row: CategoryReviewRow) {
    if (!editingCell || !userId) return;
    setSavingCell(true);

    const key = rowKey(row.retailer_name, row.universal_category, row.retailer_category_review_name);
    const existing = dateOverrides[key];

    const patch: Record<string, any> = {
      brand_id: brandId,
      retailer_name: row.retailer_name,
      retailer_id: row.retailer_id ?? null,
      universal_category: row.universal_category,
      retailer_category_review_name: row.retailer_category_review_name ?? "",
      updated_by_user_id: userId,
      updated_at: new Date().toISOString(),
      // preserve the other date from existing override or original row
      review_date: editingCell.field === "review_date"
        ? (editingCell.value || null)
        : (existing?.review_date ?? row.review_date ?? null),
      reset_date: editingCell.field === "reset_date"
        ? (editingCell.value || null)
        : (existing?.reset_date ?? row.reset_date ?? null),
    };

    const { error } = await supabase
      .from("brand_category_review_date_overrides")
      .upsert(patch, {
        onConflict: "brand_id,retailer_name,universal_category,retailer_category_review_name",
      });

    setSavingCell(false);

    if (error) { setError(error.message); setEditingCell(null); return; }

    setDateOverrides((prev) => ({
      ...prev,
      [key]: {
        retailer_name: row.retailer_name,
        universal_category: row.universal_category,
        retailer_category_review_name: row.retailer_category_review_name ?? "",
        review_date: patch.review_date,
        reset_date: patch.reset_date,
      },
    }));
    setEditingCell(null);
  }

  // Merge view data with overrides
  const mergedRows = useMemo<CategoryReviewRow[]>(() => {
    return rows.map((row) => {
      const key = rowKey(row.retailer_name, row.universal_category, row.retailer_category_review_name);
      const override = dateOverrides[key];
      if (!override) return row;
      return {
        ...row,
        review_date: override.review_date ?? row.review_date,
        reset_date: override.reset_date ?? row.reset_date,
      };
    });
  }, [rows, dateOverrides]);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const today = todayISO();
    const next30 = addDaysISO(today, 30);
    const next90 = addDaysISO(today, 90);

    return mergedRows.filter((row) => {
      if (dismissedIds.has(row.category_review_id)) return false;

      const matchesSearch =
        !q ||
        row.retailer_name.toLowerCase().includes(q) ||
        (row.retailer_category_review_name ?? "").toLowerCase().includes(q) ||
        row.universal_category.toLowerCase().includes(q) ||
        (row.universal_department ?? "").toLowerCase().includes(q);

      if (!matchesSearch) return false;
      if (dateFilter === "all") return true;
      if (dateFilter === "missing") return !row.review_date;
      if (!row.review_date) return false;
      if (dateFilter === "next30") return row.review_date >= today && row.review_date <= next30;
      if (dateFilter === "next90") return row.review_date >= today && row.review_date <= next90;
      if (dateFilter === "past") return row.review_date < today;
      return true;
    });
  }, [mergedRows, dismissedIds, search, dateFilter]);

  const dismissedRows = useMemo(() => {
    if (!isRepOrAdmin) return [];
    return mergedRows.filter((row) => dismissedIds.has(row.category_review_id));
  }, [mergedRows, dismissedIds, isRepOrAdmin]);

  // Dismissed tab follows the search box too.
  const shownDismissedRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return dismissedRows;
    return dismissedRows.filter((row) =>
      row.retailer_name.toLowerCase().includes(q) ||
      (row.retailer_category_review_name ?? "").toLowerCase().includes(q) ||
      row.universal_category.toLowerCase().includes(q) ||
      (row.universal_department ?? "").toLowerCase().includes(q)
    );
  }, [dismissedRows, search]);
  const activeCount = filteredRows.length;

  // Active tab only (dismissed reviews left out), with the search + date filter applied.
  const [exporting, setExporting] = useState(false);
  async function exportActive() {
    if (filteredRows.length === 0) return;
    setExporting(true);
    try {
      const FILTER_LABELS: Record<string, string> = {
        all: "All Dates", next30: "Next 30 Days", next90: "Next 90 Days", past: "Past Due", missing: "Missing Review Date",
      };
      const safeName = (brand?.name ?? "brand").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "");
      await exportCategoryReviewExcel({
        title: `${brand?.name ?? "Brand"} · Category Reviews`,
        filterLabel: `Active · ${FILTER_LABELS[dateFilter] ?? "All Dates"}${search.trim() ? ` · "${search.trim()}"` : ""}`,
        rows: filteredRows.map((row) => ({
          retailer: row.retailer_name,
          reviewName: row.retailer_category_review_name ?? "",
          department: row.universal_department ?? "",
          category: row.universal_category,
          reviewDate: row.review_date,
          resetDate: row.reset_date,
        })),
        fileName: `${safeName}-category-reviews-${todayISO()}.xlsx`,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Export failed.");
    } finally {
      setExporting(false);
    }
  }

  const stats = useMemo(() => {
    const today = todayISO();
    const next30 = addDaysISO(today, 30);
    const next90 = addDaysISO(today, 90);
    let next30Count = 0, next90Count = 0, pastDueCount = 0, missingCount = 0;

    const activeRows = mergedRows.filter((r) => !dismissedIds.has(r.category_review_id));

    activeRows.forEach((row) => {
      if (!row.review_date) { missingCount++; return; }
      if (row.review_date < today) pastDueCount++;
      if (row.review_date >= today && row.review_date <= next30) next30Count++;
      if (row.review_date >= today && row.review_date <= next90) next90Count++;
    });

    return { total: activeRows.length, next30: next30Count, next90: next90Count, pastDue: pastDueCount, missing: missingCount };
  }, [mergedRows, dismissedIds]);

  if (!brandId) return <div className="p-6">No brand ID in URL.</div>;

  return (
    <div className="space-y-6">
      {error ? <div className="text-red-600 text-sm">{error}</div> : null}

      {/* Active / Dismissed file tabs over the table; dark summary stacked on the left (Dismissed is team only) */}
      <div className="grid grid-cols-1 lg:grid-cols-[130px_minmax(0,1fr)] gap-3 items-start">
        <div className="grid grid-cols-2 sm:grid-cols-5 lg:grid-cols-1 gap-2 lg:sticky lg:top-16" aria-label="Review summary">
          <StatCard label="Total Rows" value={stats.total} />
          <StatCard label="Next 30 Days" value={stats.next30} accent="#78f5cd" />
          <StatCard label="Next 90 Days" value={stats.next90} accent="#93c5fd" />
          <StatCard label="Past Due" value={stats.pastDue} accent="#fca5a5" />
          <StatCard label="Missing Date" value={stats.missing} accent="#fde047" />
        </div>
        <div className="min-w-0">
        <div role="tablist" aria-label="Reviews" className="flex flex-wrap items-end gap-1">
          {([
            [false, "Active", activeCount],
            ...(isRepOrAdmin ? [[true, "Dismissed", dismissedRows.length] as const] : []),
          ] as const).map(([isDismissed, label, count]) => {
            const on = (isRepOrAdmin ? dismissedSectionOpen : false) === isDismissed;
            return (
              <button
                key={label}
                type="button"
                role="tab"
                aria-selected={on}
                onClick={() => setDismissedSectionOpen(isDismissed)}
                className="inline-flex items-center gap-2 rounded-t-[6px] px-4 text-sm font-semibold transition"
                style={on
                  ? { background: "#123b52", color: "#fff", borderTop: "3px solid #78f5cd", paddingTop: 9, paddingBottom: 10 }
                  : { background: "#2f5f78", color: "#d3ebe6", borderTop: "3px solid transparent", paddingTop: 7, paddingBottom: 7 }}
              >
                {label}
                <span className="rounded px-1.5 text-[11px] font-bold"
                  style={on ? { background: "#78f5cd", color: "#123b52" } : { background: "rgba(255,255,255,0.15)", color: "#fff" }}>{count}</span>
              </button>
            );
          })}
          {/* Search + date filter sit right after the Dismissed tab */}
          <div className="ml-2 mb-1 flex flex-wrap items-center gap-2 self-center">
            <div className="relative">
              <svg className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#64748b" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
              <input
                className="h-8 w-64 rounded-lg pl-8 pr-3 text-xs focus:outline-none focus:ring-2"
                style={{ border: "1px solid var(--border)", background: "var(--card)", color: "var(--foreground)" }}
                placeholder="Search retailer, review, department, category…"
                aria-label="Search reviews"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            <select
              className="h-8 rounded-lg px-2 text-xs"
              style={{ border: "1px solid var(--border)", background: "var(--card)", color: "var(--foreground)" }}
              aria-label="Filter by review date"
              value={dateFilter}
              onChange={(e) => setDateFilter(e.target.value)}
            >
              <option value="all">All Dates</option>
              <option value="next30">Next 30 Days</option>
              <option value="next90">Next 90 Days</option>
              <option value="past">Past Due</option>
              <option value="missing">Missing Review Date</option>
            </select>
            <button
              type="button"
              data-tour="catrev-export"
              onClick={exportActive}
              disabled={filteredRows.length === 0 || exporting}
              title="Download the Active reviews shown"
              className="h-8 rounded-lg px-3 text-xs font-semibold disabled:opacity-50"
              style={{ background: "#123b52", color: "#fff" }}
            >
              {exporting ? "Exporting…" : "Export"}
            </button>
          </div>
        </div>

      {/* Review table */}
      <div
        className="rounded-xl rounded-tl-none p-4 space-y-4"
        style={{ border: "1px solid var(--border)", borderTop: "3px solid #123b52", background: "var(--card)" }}
      >
        {isRepOrAdmin && dismissedSectionOpen ? (
          shownDismissedRows.length === 0 ? (
            <p className="text-sm" style={{ color: "var(--muted-foreground)" }}>
              {dismissedRows.length === 0 ? "No dismissed reviews." : "No dismissed reviews match your search."}
            </p>
          ) : (
            <div className="overflow-auto rounded-lg" style={{ border: "2px solid #123b52", maxHeight: "72vh" }}>
              <table className="w-full text-xs [&_td+td]:border-l [&_td+td]:border-[#e2e8f0] [&_th+th]:border-l [&_th+th]:border-white/15">
                <thead className="sticky top-0 z-10">
                  <tr style={{ background: "#123b52", color: "#fff" }}>
                    <th className="w-[110px] text-left px-2 py-2 text-[11px] font-semibold uppercase leading-tight">Retailer</th>
                    <th className="w-[150px] text-left px-2 py-2 text-[11px] font-semibold uppercase leading-tight">Retailer Review Name</th>
                    <th className="w-[100px] text-left px-2 py-2 text-[11px] font-semibold uppercase leading-tight">Department</th>
                    <th className="text-left px-2 py-2 text-[11px] font-semibold uppercase leading-tight">Universal Category</th>
                    <th className="w-[1%] whitespace-nowrap text-left px-2 py-2 text-[11px] font-semibold uppercase leading-tight">Review Date</th>
                    <th className="w-[1%] whitespace-nowrap text-left px-2 py-2 text-[11px] font-semibold uppercase leading-tight">Reset Date</th>
                    <th className="w-8" />
                  </tr>
                </thead>
                <tbody>
                  {shownDismissedRows.map((row, idx) => (
                    <tr
                      key={`dismissed-${row.category_review_id}-${idx}`}
                      className="bg-white transition-colors hover:bg-[#f8fafc]"
                      style={{ borderBottom: idx < shownDismissedRows.length - 1 ? "1px solid #e2e8f0" : undefined }}
                    >
                      <td className="px-2 py-2 align-middle" style={{ color: "var(--foreground)" }}>{row.retailer_name}</td>
                      <td className="px-2 py-2 align-middle" style={{ color: "var(--foreground)" }}>{row.retailer_category_review_name || "—"}</td>
                      <td className="px-2 py-2 align-middle" style={{ color: "var(--muted-foreground)" }}>{row.universal_department || "—"}</td>
                      <td className="px-2 py-2 align-middle" style={{ color: "var(--foreground)" }}>{row.universal_category}</td>
                      <td className="whitespace-nowrap px-2 py-2 align-middle" style={{ color: "var(--foreground)" }}>{prettyDate(row.review_date)}</td>
                      <td className="whitespace-nowrap px-2 py-2 align-middle" style={{ color: "var(--foreground)" }}>{prettyDate(row.reset_date)}</td>
                      <td className="px-2 py-2 text-right align-middle">
                        <button className="text-xs underline" style={{ color: "var(--foreground)" }} onClick={() => undismiss(row)}>
                          Restore
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : filteredRows.length === 0 ? (
          <p className="text-sm" style={{ color: "var(--muted-foreground)" }}>
            No category review rows match your current filters.
          </p>
        ) : (
          <div className="overflow-auto rounded-lg" style={{ border: "2px solid #123b52", maxHeight: "72vh" }}>
            <table className="w-full text-xs [&_td+td]:border-l [&_td+td]:border-[#e2e8f0] [&_th+th]:border-l [&_th+th]:border-white/15">
              <thead className="sticky top-0 z-10">
                <tr style={{ background: "#123b52", color: "#fff" }}>
                  <th className="w-[110px] text-left px-2 py-2 text-[11px] font-semibold uppercase leading-tight">Retailer</th>
                  <th className="w-[150px] text-left px-2 py-2 text-[11px] font-semibold uppercase leading-tight">Retailer Review Name</th>
                  <th className="w-[100px] text-left px-2 py-2 text-[11px] font-semibold uppercase leading-tight">Department</th>
                  <th className="text-left px-2 py-2 text-[11px] font-semibold uppercase leading-tight">Universal Category</th>
                  <th className="w-[1%] whitespace-nowrap text-left px-2 py-2 text-[11px] font-semibold uppercase leading-tight">
                    Review Date
                  </th>
                  <th className="w-[1%] whitespace-nowrap text-left px-2 py-2 text-[11px] font-semibold uppercase leading-tight">
                    Reset Date
                  </th>
                  {isRepOrAdmin && <th className="w-8" />}
                </tr>
              </thead>
              <tbody>
                {filteredRows.map((row, idx) => {
                  const key = rowKey(row.retailer_name, row.universal_category, row.retailer_category_review_name);
                  const hasOverride = !!dateOverrides[key];
                  const editingReview = editingCell?.key === key && editingCell.field === "review_date";
                  const editingReset = editingCell?.key === key && editingCell.field === "reset_date";

                  return (
                    <tr
                      key={`${key}-${idx}`}
                      className="bg-white transition-colors hover:bg-[#f8fafc]"
                      style={{ borderBottom: idx < filteredRows.length - 1 ? "1px solid #e2e8f0" : undefined }}
                    >
                      {/* Retailer */}
                      <td className="px-2 py-2 font-semibold" style={{ color: "#123b52" }}>
                        {row.retailer_id ? (
                          <Link
                            href={`/brands/${brandId}/retailers/${row.retailer_id}`}
                            className="font-semibold hover:underline"
                            style={{ color: "#123b52" }}
                          >
                            {row.retailer_name}
                          </Link>
                        ) : (
                          row.retailer_name
                        )}
                      </td>

                      {/* Retailer review name */}
                      <td className="px-2 py-2" style={{ color: "var(--foreground)" }}>
                        {row.retailer_category_review_name || "—"}
                      </td>

                      {/* Department */}
                      <td className="px-2 py-2" style={{ color: "var(--muted-foreground)" }}>
                        {row.universal_department || "—"}
                      </td>

                      {/* Universal category */}
                      <td className="px-2 py-2" style={{ color: "var(--foreground)" }}>
                        {row.universal_category}
                      </td>

                      {/* Review date — inline editable */}
                      <td className="whitespace-nowrap px-2 py-2">
                        {editingReview ? (
                          <input
                            autoFocus
                            type="date"
                            className="w-32 rounded px-1.5 py-0.5 text-xs"
                            style={{ border: "1px solid var(--border)", background: "var(--card)", color: "var(--foreground)" }}
                            value={editingCell.value}
                            onChange={(e) =>
                              setEditingCell((c) => c ? { ...c, value: e.target.value } : c)
                            }
                            onBlur={() => commitEdit(row)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") commitEdit(row);
                              if (e.key === "Escape") setEditingCell(null);
                            }}
                            disabled={savingCell}
                          />
                        ) : (
                          <span
                            onClick={() => startEdit(row, "review_date")}
                            className={isRepOrAdmin ? "cursor-pointer hover:underline" : ""}
                            style={{
                              color: hasOverride && dateOverrides[key]?.review_date !== row.review_date
                                ? "var(--primary)"
                                : "var(--foreground)",
                            }}
                            title={isRepOrAdmin ? "Click to edit" : undefined}
                          >
                            {prettyDate(row.review_date)}
                          </span>
                        )}
                      </td>

                      {/* Reset date — inline editable */}
                      <td className="whitespace-nowrap px-2 py-2">
                        {editingReset ? (
                          <input
                            autoFocus
                            type="date"
                            className="w-32 rounded px-1.5 py-0.5 text-xs"
                            style={{ border: "1px solid var(--border)", background: "var(--card)", color: "var(--foreground)" }}
                            value={editingCell.value}
                            onChange={(e) =>
                              setEditingCell((c) => c ? { ...c, value: e.target.value } : c)
                            }
                            onBlur={() => commitEdit(row)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") commitEdit(row);
                              if (e.key === "Escape") setEditingCell(null);
                            }}
                            disabled={savingCell}
                          />
                        ) : (
                          <span
                            onClick={() => startEdit(row, "reset_date")}
                            className={isRepOrAdmin ? "cursor-pointer hover:underline" : ""}
                            style={{
                              color: hasOverride && dateOverrides[key]?.reset_date !== row.reset_date
                                ? "var(--primary)"
                                : "var(--foreground)",
                            }}
                            title={isRepOrAdmin ? "Click to edit" : undefined}
                          >
                            {prettyDate(row.reset_date)}
                          </span>
                        )}
                      </td>

                      {/* Dismiss */}
                      {isRepOrAdmin && (
                        <td className="px-2 py-2 text-right">
                          <button
                            className="text-xs"
                            style={{ color: "var(--muted-foreground)" }}
                            title="Dismiss from this brand's view"
                            onClick={() => dismiss(row)}
                          >
                            ✕
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      </div>
      </div>
    </div>
  );
}

function StatCard({ label, value, accent }: { label: string; value: number; accent?: string }) {
  const lit = value > 0 && accent;
  return (
    <div className="rounded-xl px-3 py-3.5" style={{ background: "#123b52", borderLeft: `4px solid ${lit ? accent : "#2f5f78"}` }}>
      <div className="text-3xl font-bold leading-none" style={{ color: lit ? accent : "#fff" }}>{value}</div>
      <div className="mt-1.5 text-xs font-semibold uppercase leading-tight" style={{ color: "#cfe9e1" }}>{label}</div>
    </div>
  );
}
