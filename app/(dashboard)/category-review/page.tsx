"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabaseClient";
import { getBlockedBrandIds, withoutBlocked } from "@/lib/brandTeamAccess";
import { ColumnFilter, type FilterOption } from "@/components/ui/ColumnFilter";
import { exportCategoryReviewExcel } from "@/lib/categoryReviewExport";

type Role = "admin" | "rep" | "client" | null;

type CategoryReviewRow = {
  brand_id: string;
  retailer_id: string | null;
  retailer_name: string;
  retailer_category_review_name: string | null;
  universal_department: string | null;
  universal_category: string;
  review_date: string | null;
  reset_date: string | null;
  category_review_id: string | null;
};

// One displayed line = one distinct review. `ids` are every
// category_review_calendar row behind it (the view repeats a review per brand,
// and the calendar itself may hold true duplicates), so an edit updates them all.
type ReviewLine = CategoryReviewRow & { key: string; ids: string[] };

type EditField = "retailer_name" | "retailer_category_review_name" | "universal_department" | "universal_category" | "review_date" | "reset_date";
const EDIT_COLS: { field: EditField; label: string; kind: "text" | "date"; required?: boolean }[] = [
  { field: "retailer_name", label: "Retailer", kind: "text", required: true },
  { field: "retailer_category_review_name", label: "Review", kind: "text" },
  { field: "universal_department", label: "Department", kind: "text" },
  { field: "universal_category", label: "Category", kind: "text", required: true },
  { field: "review_date", label: "Review Date", kind: "date" },
  { field: "reset_date", label: "Reset Date", kind: "date" },
];

type BrandChoice = {
  brand_id: string;
  brand_name: string;
};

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

// Pages through a Supabase query 1,000 rows at a time (the API's per-request cap).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function fetchAllRows<T>(makeQuery: (from: number, to: number) => any): Promise<T[]> {
  const pageSize = 1000;
  let from = 0;
  let allRows: T[] = [];
  while (true) {
    const { data, error } = await makeQuery(from, from + pageSize - 1);
    if (error) throw error;
    const rows = (data ?? []) as T[];
    allRows = allRows.concat(rows);
    if (rows.length < pageSize) break;
    from += pageSize;
  }
  return allRows;
}

const norm = (v: string | null | undefined) => (v ?? "").trim().toLowerCase();
const WINDOW_DAYS = 90;

type CalendarRow = {
  id: string;
  retailer_name: string;
  retailer_category_review_name: string | null;
  universal_department: string | null;
  universal_category: string;
  review_date: string | null;
  reset_date: string | null;
};
type RetailerLite = { id: string; name: string | null; banner: string | null; rep_owner_user_id: string | null };
type MappingRow = { retailer_id: string | null; retailer_name: string | null; retailer_category_review_name: string | null; universal_category: string | null };

// Lookups loaded once per visit; used to rebuild what brand_category_review_view
// computes (retailer link + "some brand carries this category") without its
// per-brand repeats, which made this page download tens of thousands of rows.
type Lookups = {
  retailerByName: Map<string, string>;   // normalized retailer name or banner → retailer id
  retailerByMapping: Map<string, string>; // normalized retailer|review|category → retailer id
  brandsByCategory: Map<string, Set<string>>; // normalized category → brand ids
  ownedRetailerIds: Set<string> | null;   // reps only: retailers they own
};

const SELECT_CAL = "id,retailer_name,retailer_category_review_name,universal_department,universal_category,review_date,reset_date";

// Column filters: each column's value for a line. Dates filter by month.
type FilterCol = "retailer" | "review" | "department" | "category" | "review_month" | "reset_month";
const FILTER_COLS: FilterCol[] = ["retailer", "review", "department", "category", "review_month", "reset_month"];
const BLANK = "__blank__";
function monthKey(iso: string | null) { return iso ? iso.slice(0, 7) : BLANK; }
function monthLabel(key: string) {
  if (key === BLANK) return "(No date)";
  const [y, m] = key.split("-").map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: "short", year: "numeric" });
}
function filterValue(line: CategoryReviewRow, col: FilterCol): string {
  switch (col) {
    case "retailer": return line.retailer_name.trim() || BLANK;
    case "review": return (line.retailer_category_review_name ?? "").trim() || BLANK;
    case "department": return (line.universal_department ?? "").trim() || BLANK;
    case "category": return line.universal_category.trim() || BLANK;
    case "review_month": return monthKey(line.review_date);
    case "reset_month": return monthKey(line.reset_date);
  }
}

// Which review dates to fetch: from/to are inclusive review dates; missing = no review date.
type DateRange = { from?: string; to?: string; missing?: boolean };

async function fetchCalendar(range: DateRange): Promise<CalendarRow[]> {
  return fetchAllRows<CalendarRow>((f, t) => {
    let q = supabase.from("category_review_calendar").select(SELECT_CAL);
    if (range.missing) q = q.is("review_date", null);
    else {
      if (range.from) q = q.gte("review_date", range.from);
      if (range.to) q = q.lte("review_date", range.to);
    }
    return q.order("review_date", { ascending: true, nullsFirst: false }).order("id").range(f, t);
  });
}

// Calendar rows → table rows: only categories some brand carries; reps only their retailers.
function toReviewRows(cal: CalendarRow[], lookups: Lookups): CategoryReviewRow[] {
  const out: CategoryReviewRow[] = [];
  for (const c of cal) {
    if (!lookups.brandsByCategory.has(norm(c.universal_category))) continue;
    const retailerId =
      lookups.retailerByName.get(norm(c.retailer_name)) ??
      lookups.retailerByMapping.get([norm(c.retailer_name), norm(c.retailer_category_review_name), norm(c.universal_category)].join("|")) ??
      null;
    if (lookups.ownedRetailerIds && (!retailerId || !lookups.ownedRetailerIds.has(retailerId))) continue;
    out.push({
      brand_id: "",
      retailer_id: retailerId,
      retailer_name: c.retailer_name,
      retailer_category_review_name: c.retailer_category_review_name,
      universal_department: c.universal_department,
      universal_category: c.universal_category,
      review_date: c.review_date,
      reset_date: c.reset_date,
      category_review_id: c.id,
    });
  }
  return out;
}

// The same review can repeat (per brand, or true duplicates): show each distinct review once.
function dedupeLines(rows: CategoryReviewRow[]): ReviewLine[] {
  const byKey = new Map<string, ReviewLine>();
  for (const row of rows) {
    const key = [
      row.retailer_id ?? norm(row.retailer_name),
      norm(row.retailer_category_review_name),
      norm(row.universal_department),
      norm(row.universal_category),
      row.review_date ?? "",
      row.reset_date ?? "",
    ].join("|");
    const line = byKey.get(key);
    if (line) {
      if (row.category_review_id && !line.ids.includes(row.category_review_id)) line.ids.push(row.category_review_id);
    } else {
      byKey.set(key, { ...row, key, ids: row.category_review_id ? [row.category_review_id] : [] });
    }
  }
  return [...byKey.values()];
}

// Search + column filters + sort.
function applyFilters(lines: ReviewLine[], search: string, colFilters: Partial<Record<FilterCol, Set<string>>>, sortBy: string): ReviewLine[] {
  const q = search.trim().toLowerCase();
  const activeCols = FILTER_COLS.filter((c) => colFilters[c]);
  const filtered = lines.filter((row) =>
    activeCols.every((c) => colFilters[c]!.has(filterValue(row, c))) && (!q ||
    row.retailer_name.toLowerCase().includes(q) ||
    (row.retailer_category_review_name ?? "").toLowerCase().includes(q) ||
    row.universal_category.toLowerCase().includes(q) ||
    (row.universal_department ?? "").toLowerCase().includes(q))
  );
  if (sortBy === "category") return [...filtered].sort((a, b) => a.universal_category.localeCompare(b.universal_category));
  if (sortBy === "retailer") return [...filtered].sort((a, b) => a.retailer_name.localeCompare(b.retailer_name));
  if (sortBy === "review_date") return [...filtered].sort((a, b) => (a.review_date || "9999-12-31").localeCompare(b.review_date || "9999-12-31"));
  return filtered;
}

// Each column's checklist only offers values that go with the other columns' filters
// (pick a Review Name → Category, Department, etc. narrow to match).
function buildFilterOptions(lines: ReviewLine[], filters: Partial<Record<FilterCol, Set<string>>> = {}): Record<FilterCol, FilterOption[]> {
  const out = {} as Record<FilterCol, FilterOption[]>;
  for (const col of FILTER_COLS) {
    const isMonth = col === "review_month" || col === "reset_month";
    const others = FILTER_COLS.filter((c) => c !== col && filters[c]);
    const seen = new Map<string, string>();
    for (const line of lines) {
      if (!others.every((c) => filters[c]!.has(filterValue(line, c)))) continue;
      const v = filterValue(line, col);
      if (!seen.has(v)) seen.set(v, isMonth ? monthLabel(v) : v === BLANK ? "(Blank)" : v);
    }
    out[col] = [...seen.entries()]
      .sort(([a, la], [b, lb]) => {
        if (a === BLANK) return 1;
        if (b === BLANK) return -1;
        return isMonth ? a.localeCompare(b) : la.localeCompare(lb);
      })
      .map(([value, label]) => ({ value, label }));
  }
  return out;
}

const COL_NAMES: Record<FilterCol, string> = {
  retailer: "Retailer", review: "Retailer Review Name", department: "Department", category: "Universal Category",
  review_month: "Review Date", reset_month: "Reset Date",
};

type ExportChoice = "shown" | "next30" | "next90" | "past" | "missing" | "custom";

function prettyRange(fromISO: string, toISO: string) {
  const f = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
  return `${f(fromISO)} – ${f(toISO)}`;
}

export default function GlobalCategoryReviewPage() {
  const router = useRouter();
  const [rows, setRows] = useState<CategoryReviewRow[]>([]);
  const [error, setError] = useState("");
  const [role, setRole] = useState<Role>(null);
  const [search, setSearch] = useState("");
  // "window" = a 90-day range moved with Previous / Next; the others load their own set.
  const [dateFilter, setDateFilter] = useState<"window" | "past" | "missing" | "all">("window");
  const [windowStart, setWindowStart] = useState(todayISO());
  const windowEnd = addDaysISO(windowStart, WINDOW_DAYS - 1);
  const [sortBy, setSortBy] = useState("none");
  const [loading, setLoading] = useState(true);
  const [lookups, setLookups] = useState<Lookups | null>(null);
  const allLinesRef = useRef<ReviewLine[] | null>(null);
  const [colFilters, setColFilters] = useState<Partial<Record<FilterCol, Set<string>>>>({});
  const [exporting, setExporting] = useState(false);

  const [showModal, setShowModal] = useState(false);
  const [selectedBrands, setSelectedBrands] = useState<BrandChoice[]>([]);
  const [selectedRow, setSelectedRow] = useState<CategoryReviewRow | null>(null);
  const [modalLoading, setModalLoading] = useState(false);

  // Edit mode: staged per displayed line (key → changed fields), saved on exit.
  const [editMode, setEditMode] = useState(false);
  const [pendingEdits, setPendingEdits] = useState<Record<string, Partial<Record<EditField, string | null>>>>({});
  const [exitPromptOpen, setExitPromptOpen] = useState(false);
  const [savingEdits, setSavingEdits] = useState(false);
  const [saveEditsError, setSaveEditsError] = useState("");

  // Step 1 (once): who is signed in, plus the small lookup lists, all in parallel.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      setError("");
      try {
        const { data: { user }, error: authError } = await supabase.auth.getUser();
        if (authError) throw authError;
        if (!user) { setError("You must be signed in."); setLoading(false); return; }

        const [profileRes, retailers, mappings, access] = await Promise.all([
          supabase.from("profiles").select("role").eq("id", user.id).single(),
          fetchAllRows<RetailerLite>((f, t) => supabase.from("retailers").select("id,name,banner,rep_owner_user_id").order("id").range(f, t)),
          fetchAllRows<MappingRow>((f, t) => supabase.from("retailer_review_mapping")
            .select("retailer_id,retailer_name,retailer_category_review_name,universal_category").order("retailer_name").range(f, t)).catch(() => [] as MappingRow[]),
          fetchAllRows<{ brand_id: string; universal_category: string | null }>((f, t) => supabase.from("brand_category_access")
            .select("brand_id,universal_category").order("brand_id").range(f, t)),
        ]);
        if (cancelled) return;
        if (profileRes.error) throw profileRes.error;

        const nextRole = (profileRes.data?.role as Role) ?? null;
        setRole(nextRole);
        if (nextRole === "client") { router.replace("/brands"); return; }

        // Same matching as the view: exact retailer name first, then banner, then the review mapping.
        const retailerByName = new Map<string, string>();
        for (const r of retailers) { const k = norm(r.name); if (k && !retailerByName.has(k)) retailerByName.set(k, r.id); }
        for (const r of retailers) { const k = norm(r.banner); if (k && !retailerByName.has(k)) retailerByName.set(k, r.id); }
        const retailerByMapping = new Map<string, string>();
        for (const m of mappings) {
          if (!m.retailer_id) continue;
          const k = [norm(m.retailer_name), norm(m.retailer_category_review_name), norm(m.universal_category)].join("|");
          if (!retailerByMapping.has(k)) retailerByMapping.set(k, m.retailer_id);
        }
        // Brand Access: brands this rep isn't on the team for are left out.
        const blockedBrands = await getBlockedBrandIds();
        const brandsByCategory = new Map<string, Set<string>>();
        for (const a of withoutBlocked(access, blockedBrands)) {
          const k = norm(a.universal_category);
          if (!k) continue;
          if (!brandsByCategory.has(k)) brandsByCategory.set(k, new Set());
          brandsByCategory.get(k)!.add(a.brand_id);
        }
        const ownedRetailerIds = nextRole === "rep"
          ? new Set(retailers.filter((r) => r.rep_owner_user_id === user.id).map((r) => r.id))
          : null;
        setLookups({ retailerByName, retailerByMapping, brandsByCategory, ownedRetailerIds });
      } catch (err) {
        if (!cancelled) { setError(err instanceof Error ? err.message : "Failed to load category reviews."); setLoading(false); }
      }
    })();
    return () => { cancelled = true; };
  }, [router]);

  // Step 2: load only the reviews for the chosen range, one row per review.
  useEffect(() => {
    if (!lookups) return;
    // All Dates already loaded for the filters: reuse it.
    if (dateFilter === "all" && allLinesRef.current) { setRows(allLinesRef.current); setLoading(false); return; }
    let cancelled = false;
    (async () => {
      setLoading(true);
      setError("");
      try {
        const today = todayISO();
        const range: DateRange =
          dateFilter === "window" ? { from: windowStart, to: windowEnd } :
          dateFilter === "past" ? { from: addDaysISO(today, -180), to: addDaysISO(today, -1) } :
          dateFilter === "missing" ? { missing: true } : {};
        const cal = await fetchCalendar(range);
        if (cancelled) return;
        setRows(toReviewRows(cal, lookups));
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : "Failed to load category reviews.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [lookups, dateFilter, windowStart, windowEnd]);

  // Brands for a retailer's review: every brand carrying a category that this
  // retailer reviews under the same review name (any date, not just this range).
  async function handleRowClick(row: CategoryReviewRow) {
    if (!row.retailer_id || !lookups) return;

    setSelectedRow(row);
    setSelectedBrands([]);
    setShowModal(true);
    setModalLoading(true);

    try {
      const esc = (v: string) => v.replace(/[\\%_]/g, (m) => `\\${m}`);
      const { data: calRows, error: calError } = await supabase
        .from("category_review_calendar")
        .select("retailer_name,retailer_category_review_name,universal_category")
        .ilike("retailer_name", esc(row.retailer_name.trim()));
      if (calError) { setError(calError.message); return; }

      const brandIds = new Set<string>();
      for (const c of (calRows ?? []) as Pick<CalendarRow, "retailer_name" | "retailer_category_review_name" | "universal_category">[]) {
        if (norm(c.retailer_category_review_name) !== norm(row.retailer_category_review_name)) continue;
        lookups.brandsByCategory.get(norm(c.universal_category))?.forEach((id) => brandIds.add(id));
      }
      if (brandIds.size === 0) return;

      const { data: brandRows, error: brandError } = await supabase
        .from("brands")
        .select("id,name")
        .eq("archived", false)
        .in("id", [...brandIds])
        .order("name", { ascending: true });
      if (brandError) { setError(brandError.message); return; }

      setSelectedBrands(((brandRows ?? []) as { id: string; name: string }[]).map((b) => ({ brand_id: b.id, brand_name: b.name })));
    } finally {
      setModalLoading(false);
    }
  }

  const uniqueLines = useMemo(() => dedupeLines(rows), [rows]);

  // Dates are already narrowed when loading; here search + column filters + sort apply.
  const finalRows = useMemo(() => applyFilters(uniqueLines, search, colFilters, sortBy), [uniqueLines, search, sortBy, colFilters]);

  // Every review across all dates, loaded once when first needed (filters and export use it).
  const [allLines, setAllLines] = useState<ReviewLine[] | null>(null);
  const [allLoading, setAllLoading] = useState(false);
  useEffect(() => {
    if (dateFilter === "all" && !loading && !allLinesRef.current) { allLinesRef.current = uniqueLines; setAllLines(uniqueLines); }
  }, [dateFilter, loading, uniqueLines]);
  async function ensureAllLines(): Promise<ReviewLine[] | null> {
    if (allLines) return allLines;
    if (!lookups) return null;
    setAllLoading(true);
    try {
      const lines = dedupeLines(toReviewRows(await fetchCalendar({}), lookups));
      allLinesRef.current = lines;
      setAllLines(lines);
      return lines;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load reviews.");
      return null;
    } finally {
      setAllLoading(false);
    }
  }

  // Checklist choices per column come from ALL dates, narrowed by the other columns' filters.
  const filterOptions = useMemo(() => buildFilterOptions(allLines ?? uniqueLines, colFilters), [allLines, uniqueLines, colFilters]);

  // Column filters search all dates: the first filter switches the view to All Dates,
  // clearing them all goes back to the view you were on.
  const [viewBeforeFilters, setViewBeforeFilters] = useState<typeof dateFilter | null>(null);
  const activeFilterCount = FILTER_COLS.filter((c) => colFilters[c]).length;
  function setColFilter(col: FilterCol) {
    return (next: Set<string> | null) => {
      const copy = { ...colFilters };
      if (next) copy[col] = next; else delete copy[col];
      const anyOn = FILTER_COLS.some((c) => copy[c]);
      if (anyOn && dateFilter !== "all") { setViewBeforeFilters(dateFilter); setDateFilter("all"); }
      if (!anyOn) restoreView();
      setColFilters(copy);
    };
  }
  function restoreView() {
    if (viewBeforeFilters) {
      if (viewBeforeFilters === "window") setWindowStart(todayISO());
      setDateFilter(viewBeforeFilters);
    }
    setViewBeforeFilters(null);
  }
  function clearAllFilters() {
    setColFilters({});
    restoreView();
  }

  // Export menu: what's in the table (filters + search), narrowed to the dates picked here.
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [exDates, setExDates] = useState<ExportChoice>("shown");
  const [customFrom, setCustomFrom] = useState(todayISO());
  const [customTo, setCustomTo] = useState(addDaysISO(todayISO(), 89));
  const [exportNote, setExportNote] = useState("");

  const shownLabel = dateFilter === "window" ? prettyRange(windowStart, windowEnd)
    : dateFilter === "past" ? "Past Due (180 days)" : dateFilter === "missing" ? "Missing Review Date" : "All Dates";

  function exRange(choice: ExportChoice): { range: DateRange | null; label: string; scope: string } | null {
    const today = todayISO();
    switch (choice) {
      case "shown": return { range: null, label: shownLabel, scope: dateFilter === "window" ? `${windowStart}_to_${windowEnd}` : dateFilter === "all" ? "all-dates" : dateFilter };
      case "next30": return { range: { from: today, to: addDaysISO(today, 29) }, label: `Next 30 Days (${prettyRange(today, addDaysISO(today, 29))})`, scope: "next-30-days" };
      case "next90": return { range: { from: today, to: addDaysISO(today, 89) }, label: `Next 90 Days (${prettyRange(today, addDaysISO(today, 89))})`, scope: "next-90-days" };
      case "past": return { range: { from: addDaysISO(today, -180), to: addDaysISO(today, -1) }, label: "Past Due (180 days)", scope: "past-due" };
      case "missing": return { range: { missing: true }, label: "Missing Review Date", scope: "missing-date" };
      case "custom":
        if (!customFrom || !customTo || customFrom > customTo) return null;
        return { range: { from: customFrom, to: customTo }, label: prettyRange(customFrom, customTo), scope: `${customFrom}_to_${customTo}` };
    }
  }
  const inRange = (line: ReviewLine, r: DateRange) => {
    if (r.missing) return !line.review_date;
    const d = line.review_date?.slice(0, 10);
    if (!d) return false;
    return (!r.from || d >= r.from) && (!r.to || d <= r.to);
  };

  function filterSummary(): string[] {
    return FILTER_COLS.filter((c) => colFilters[c]).map((c) => {
      const opts = filterOptions[c];
      const picked = opts.filter((o) => colFilters[c]!.has(o.value)).map((o) => o.label);
      return `${COL_NAMES[c]}: ${picked.length <= 3 ? picked.join(", ") || "none" : `${picked.slice(0, 3).join(", ")} +${picked.length - 3} more`}`;
    });
  }

  async function runExport() {
    const r = exRange(exDates);
    if (!r) { setExportNote("Pick a From date on or before the To date."); return; }
    setExporting(true);
    setExportNote("");
    try {
      let lines: ReviewLine[] = finalRows;
      if (r.range) {
        const all = await ensureAllLines();
        if (!all) return;
        lines = applyFilters(all, search, colFilters, sortBy).filter((l) => inRange(l, r.range!));
      }
      if (lines.length === 0) { setExportNote("No reviews match those dates and filters."); return; }
      const parts = [r.label];
      if (search.trim()) parts.push(`"${search.trim()}"`);
      parts.push(...filterSummary());
      await exportCategoryReviewExcel({
        title: "Reviews Universe",
        filterLabel: parts.join(" · "),
        rows: lines.map((x) => ({
          retailer: x.retailer_name,
          reviewName: x.retailer_category_review_name ?? "",
          department: x.universal_department ?? "",
          category: x.universal_category,
          reviewDate: x.review_date,
          resetDate: x.reset_date,
        })),
        fileName: `reviews-universe-${r.scope}${activeFilterCount || search.trim() ? "-filtered" : ""}.xlsx`,
      });
      setExportMenuOpen(false);
    } catch (err) {
      setExportNote(err instanceof Error ? err.message : "Export failed.");
    } finally {
      setExporting(false);
    }
  }

  const pendingCount = Object.values(pendingEdits).reduce((n, p) => n + Object.keys(p).length, 0);

  function stageEdit(line: ReviewLine, field: EditField, raw: string) {
    const value = raw.trim() === "" ? null : raw.trim();
    setPendingEdits((prev) => {
      const patch = { ...(prev[line.key] ?? {}) };
      if ((line[field] ?? null) === value) delete patch[field];
      else patch[field] = value;
      const next = { ...prev };
      if (Object.keys(patch).length) next[line.key] = patch;
      else delete next[line.key];
      return next;
    });
  }

  function leaveEditMode() {
    setEditMode(false);
    setPendingEdits({});
    setExitPromptOpen(false);
    setSaveEditsError("");
  }

  function requestExitEditMode() {
    if (pendingCount === 0) leaveEditMode();
    else { setSaveEditsError(""); setExitPromptOpen(true); }
  }

  // Writes to category_review_calendar (the view itself is read-only).
  async function saveAllEdits() {
    setSavingEdits(true);
    setSaveEditsError("");
    const lineByKey = new Map(uniqueLines.map((l) => [l.key, l]));
    const failed: typeof pendingEdits = {};
    const messages: string[] = [];
    for (const [key, patch] of Object.entries(pendingEdits)) {
      const line = lineByKey.get(key);
      if (!line) continue;
      const missing = EDIT_COLS.find((c) => c.required && c.field in patch && !patch[c.field]);
      if (missing) { failed[key] = patch; messages.push(`${missing.label} can't be empty`); continue; }
      if (line.ids.length === 0) { failed[key] = patch; messages.push("a row has no calendar id"); continue; }
      const { data, error: err } = await supabase
        .from("category_review_calendar").update(patch).in("id", line.ids).select("id");
      if (err || !data || data.length === 0) {
        failed[key] = patch;
        messages.push(err ? err.message : "not allowed to edit category_review_calendar (check its RLS update policy)");
        continue;
      }
      const ids = new Set(line.ids);
      setRows((prev) => prev.map((r) => (r.category_review_id && ids.has(r.category_review_id) ? { ...r, ...patch } as CategoryReviewRow : r)));
    }
    setSavingEdits(false);
    if (messages.length) {
      setPendingEdits(failed);
      setSaveEditsError(`${Object.keys(failed).length} review(s) not saved: ${[...new Set(messages)].join("; ")}`);
      return;
    }
    // Edited reviews: reload the all-dates copy next time it's needed.
    allLinesRef.current = null;
    setAllLines(null);
    leaveEditMode();
  }

  function editCell(line: ReviewLine, field: EditField, kind: "text" | "date") {
    const staged = pendingEdits[line.key];
    const changed = !!staged && field in staged;
    const shown = (changed ? staged[field] : line[field]) ?? "";
    return (
      <input
        key={`${line.key}|${field}|${shown}`}
        type={kind}
        defaultValue={kind === "date" ? shown.slice(0, 10) : shown}
        onBlur={(e) => { if (e.target.value !== (kind === "date" ? shown.slice(0, 10) : shown)) stageEdit(line, field, e.target.value); }}
        onKeyDown={(e) => {
          if (e.key === "Enter") (e.target as HTMLInputElement).blur();
          if (e.key === "Escape") { (e.target as HTMLInputElement).value = kind === "date" ? shown.slice(0, 10) : shown; (e.target as HTMLInputElement).blur(); }
        }}
        className="w-full min-w-[110px] rounded border px-2 py-1 text-sm"
        style={{ borderColor: changed ? "#facc15" : "var(--border)", background: changed ? "#fef9c3" : "var(--background)", color: "var(--foreground)" }}
      />
    );
  }

  return (
    <div className="p-6 space-y-6">
      <div>
        <div className="flex items-center gap-3">
          <h1 className="text-3xl font-bold">Category Review</h1>
          {(role === "admin" || role === "rep") && (
            <button
              type="button"
              onClick={() => (editMode ? requestExitEditMode() : setEditMode(true))}
              disabled={loading}
              className="px-3 py-1.5 rounded-lg text-sm font-medium border transition-colors whitespace-nowrap disabled:opacity-50"
              style={editMode
                ? { background: "var(--sidebar)", color: "var(--sidebar-foreground)", borderColor: "var(--sidebar)" }
                : { border: "1px solid var(--border)", background: "var(--card)", color: "var(--muted-foreground)" }}
            >
              {editMode ? `Exit Edit Mode${pendingCount ? ` (${pendingCount})` : ""}` : "Edit"}
            </button>
          )}
        </div>
        {error ? <div className="text-red-600 text-sm mt-2">{error}</div> : null}
      </div>

      {editMode && (
        <div className="rounded-lg px-3 py-2 text-xs" style={{ background: "var(--accent)", border: "1px solid var(--border)", color: "var(--accent-foreground)" }}>
          Edit Mode is on — click a cell and type. Changed cells turn yellow; nothing is saved until you click Exit Edit Mode → Save Changes.
          Changes update the review calendar for every brand in that review. Changing Retailer or Category changes which retailer/brands it matches.
          {pendingCount > 0 && <span className="ml-2 font-medium">{pendingCount} unsaved change{pendingCount !== 1 ? "s" : ""}</span>}
        </div>
      )}

      {exitPromptOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-sm rounded-xl border bg-background p-5 shadow-xl space-y-3">
            <h2 className="text-base font-semibold text-foreground">Save your changes?</h2>
            <p className="text-sm text-muted-foreground">
              You have {pendingCount} unsaved change{pendingCount !== 1 ? "s" : ""} across {Object.keys(pendingEdits).length} review{Object.keys(pendingEdits).length !== 1 ? "s" : ""}. Cancel discards them.
            </p>
            {saveEditsError && <p className="text-xs text-red-600">{saveEditsError}</p>}
            <div className="flex justify-end gap-2 pt-1">
              <button type="button" onClick={leaveEditMode} disabled={savingEdits}
                className="px-3 py-1.5 rounded-lg text-sm border disabled:opacity-50"
                style={{ borderColor: "var(--border)", color: "var(--muted-foreground)" }}>
                Cancel
              </button>
              <button type="button" onClick={saveAllEdits} disabled={savingEdits || pendingCount === 0}
                className="px-3 py-1.5 rounded-lg text-sm font-medium disabled:opacity-50"
                style={{ background: "var(--sidebar)", color: "var(--sidebar-foreground)" }}>
                {savingEdits ? "Saving…" : "Save Changes"}
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="flex flex-col md:flex-row gap-2">
        <input
          className="h-9 w-full rounded-lg px-3 text-sm"
          style={{ border: "1px solid var(--border)", background: "var(--card)", color: "var(--foreground)" }}
          placeholder="Search retailer, review, category..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />

        <select
          className="h-9 rounded-lg px-2 text-sm"
          style={{ border: "1px solid var(--border)", background: "var(--card)", color: "var(--foreground)" }}
          value={dateFilter}
          onChange={(e) => {
            const v = e.target.value as typeof dateFilter;
            if (v === "window") setWindowStart(todayISO());
            setDateFilter(v);
          }}
          disabled={editMode || activeFilterCount > 0}
          title={activeFilterCount > 0 ? "Column filters search all dates. Clear the filters to change the view." : undefined}
        >
          <option value="window">90-Day View</option>
          <option value="past">Past Due (180 days)</option>
          <option value="missing">Missing Review Date</option>
          <option value="all">All Dates</option>
        </select>

        <select
          className="h-9 rounded-lg px-2 text-sm"
          style={{ border: "1px solid var(--border)", background: "var(--card)", color: "var(--foreground)" }}
          value={sortBy}
          onChange={(e) => setSortBy(e.target.value)}
        >
          <option value="none">Sort</option>
          <option value="retailer">Retailer</option>
          <option value="category">Category</option>
          <option value="review_date">Review Date</option>
        </select>

        {activeFilterCount > 0 && (
          <button
            type="button"
            onClick={clearAllFilters}
            className="h-9 whitespace-nowrap rounded-lg px-3 text-sm"
            style={{ border: "1px solid var(--border)", background: "var(--card)", color: "var(--muted-foreground)" }}
          >
            Clear filters ({activeFilterCount})
          </button>
        )}
        <div className="relative">
          <button
            type="button"
            onClick={() => { setExportNote(""); setExDates("shown"); setExportMenuOpen((o) => !o); }}
            disabled={loading || !lookups || finalRows.length === 0}
            title="Export the reviews in the table; choose which dates"
            data-tour="reviews-export"
            className="h-9 whitespace-nowrap rounded-lg px-4 text-sm font-semibold disabled:opacity-50"
            style={{ background: "#123b52", color: "#fff" }}
          >
            Export ▾
          </button>
          {exportMenuOpen && (
            <>
              <div className="fixed inset-0 z-40" onClick={() => !exporting && setExportMenuOpen(false)} />
              <div className="absolute right-0 z-50 mt-1 w-80 rounded-lg border bg-white p-3 text-sm shadow-xl" style={{ borderColor: "#cbd5e1", color: "#0f172a" }}>
                <p className="mb-2 text-xs font-semibold uppercase tracking-wide" style={{ color: "#123b52" }}>Export which dates?</p>
                <div className="space-y-1">
                  {([
                    ["shown", `Everything in the table (${shownLabel}) · ${finalRows.length}`],
                    ["next30", "Next 30 Days"],
                    ["next90", "Next 90 Days"],
                    ["past", "Past Due (180 days)"],
                    ["missing", "Missing Review Date"],
                    ["custom", "Custom range"],
                  ] as const).map(([value, text]) => (
                    <label key={value} className="flex cursor-pointer items-start gap-2 rounded px-1 py-1 hover:bg-slate-50">
                      <input type="radio" name="export-dates" className="mt-0.5" checked={exDates === value} onChange={() => setExDates(value)} />
                      <span>{text}</span>
                    </label>
                  ))}
                </div>
                {exDates === "custom" && (
                  <div className="mt-2 flex items-center gap-2 pl-6 text-xs">
                    <input type="date" value={customFrom} onChange={(e) => setCustomFrom(e.target.value)} className="h-8 min-w-0 flex-1 rounded border px-2" style={{ borderColor: "#cbd5e1" }} aria-label="From review date" />
                    <span>to</span>
                    <input type="date" value={customTo} onChange={(e) => setCustomTo(e.target.value)} className="h-8 min-w-0 flex-1 rounded border px-2" style={{ borderColor: "#cbd5e1" }} aria-label="To review date" />
                  </div>
                )}
                <p className="mt-2 text-[11px] text-slate-500">
                  {activeFilterCount || search.trim()
                    ? "Your filters and search are kept; only the dates change."
                    : "No filters on, so every review in those dates is exported."}
                </p>
                {exportNote && <p className="mt-2 text-xs text-red-600">{exportNote}</p>}
                <div className="mt-3 flex justify-end gap-2">
                  <button type="button" onClick={() => setExportMenuOpen(false)} disabled={exporting} className="px-3 py-1.5 text-xs text-slate-600 hover:underline disabled:opacity-50">Cancel</button>
                  <button type="button" onClick={runExport} disabled={exporting}
                    className="rounded-lg px-3 py-1.5 text-xs font-semibold disabled:opacity-50" style={{ background: "#123b52", color: "#fff" }}>
                    {exporting ? "Exporting…" : "Download Excel"}
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      </div>

      {activeFilterCount > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg px-3 py-2 text-xs" style={{ background: "#CCFBF1", border: "1px solid #78f5cd", color: "#123b52" }}>
          <span className="font-semibold">Filtered (all dates):</span>
          {FILTER_COLS.filter((c) => colFilters[c]).map((c, i) => (
            <span key={c} className="inline-flex items-center gap-1 rounded-full bg-white px-2 py-0.5" style={{ border: "1px solid #78f5cd" }}>
              {filterSummary()[i]}
              <button type="button" onClick={() => setColFilter(c)(null)} aria-label={`Remove ${COL_NAMES[c]} filter`} className="ml-0.5 font-bold hover:text-red-600">×</button>
            </span>
          ))}
          <span className="ml-auto">{finalRows.length} review{finalRows.length !== 1 ? "s" : ""}</span>
          <button type="button" onClick={clearAllFilters} className="underline">Clear all</button>
        </div>
      )}

      {dateFilter === "window" && (
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => setWindowStart((d) => addDaysISO(d, -WINDOW_DAYS))}
            disabled={loading || editMode}
            className="rounded-lg px-3 py-1.5 text-sm font-semibold disabled:opacity-50"
            style={{ background: "#123b52", color: "#fff" }}
          >
            ‹ Previous 90 days
          </button>
          <div className="text-sm font-semibold" style={{ color: "#123b52" }}>
            {prettyRange(windowStart, windowEnd)}
            {!loading && <span className="ml-2 font-normal text-muted-foreground">({finalRows.length} review{finalRows.length !== 1 ? "s" : ""})</span>}
          </div>
          <button
            type="button"
            onClick={() => setWindowStart((d) => addDaysISO(d, WINDOW_DAYS))}
            disabled={loading || editMode}
            className="rounded-lg px-3 py-1.5 text-sm font-semibold disabled:opacity-50"
            style={{ background: "#123b52", color: "#fff" }}
          >
            Next 90 days ›
          </button>
          {windowStart !== todayISO() && (
            <button type="button" onClick={() => setWindowStart(todayISO())} disabled={loading || editMode}
              className="text-sm underline text-muted-foreground hover:text-foreground disabled:opacity-50">
              Back to today
            </button>
          )}
        </div>
      )}

      <div
        className="rounded-xl p-4"
        style={{ border: "1px solid var(--border)", borderTop: "3px solid #123b52", background: "var(--card)" }}
      >
      {loading && activeFilterCount === 0 ? (
        <div className="text-sm" style={{ color: "var(--muted-foreground)" }}>Loading…</div>
      ) : (
        // Keep the table (and its ▾ filters) on screen while column filters are on, even with no rows.
        finalRows.length === 0 && activeFilterCount === 0 ? (
          <p className="text-sm" style={{ color: "var(--muted-foreground)" }}>No reviews match your current filters.</p>
        ) : (
        <div className="overflow-auto rounded-lg" style={{ border: "2px solid #123b52", maxHeight: "72vh" }}>
          <table className="w-full text-xs [&_td+td]:border-l [&_td+td]:border-[#e2e8f0] [&_th+th]:border-l [&_th+th]:border-white/15">
            <thead className="sticky top-0 z-10">
              <tr style={{ background: "#123b52", color: "#fff" }}>
                <th className="w-[130px] text-left px-2 py-2 text-[11px] font-semibold uppercase leading-tight">Retailer<ColumnFilter label="Retailer" options={filterOptions.retailer} selected={colFilters.retailer ?? null} onOpen={ensureAllLines} loading={allLoading} onChange={setColFilter("retailer")} /></th>
                <th className="w-[200px] text-left px-2 py-2 text-[11px] font-semibold uppercase leading-tight">Retailer Review Name<ColumnFilter label="Retailer Review Name" options={filterOptions.review} selected={colFilters.review ?? null} onOpen={ensureAllLines} loading={allLoading} onChange={setColFilter("review")} /></th>
                <th className="w-[110px] text-left px-2 py-2 text-[11px] font-semibold uppercase leading-tight">Department<ColumnFilter label="Department" options={filterOptions.department} selected={colFilters.department ?? null} onOpen={ensureAllLines} loading={allLoading} onChange={setColFilter("department")} /></th>
                <th className="text-left px-2 py-2 text-[11px] font-semibold uppercase leading-tight">Universal Category<ColumnFilter label="Universal Category" options={filterOptions.category} selected={colFilters.category ?? null} onOpen={ensureAllLines} loading={allLoading} onChange={setColFilter("category")} /></th>
                <th className="w-[1%] whitespace-nowrap text-left px-2 py-2 text-[11px] font-semibold uppercase leading-tight">Review Date<ColumnFilter label="Review Date" options={filterOptions.review_month} selected={colFilters.review_month ?? null} onOpen={ensureAllLines} loading={allLoading} onChange={setColFilter("review_month")} /></th>
                <th className="w-[1%] whitespace-nowrap text-left px-2 py-2 text-[11px] font-semibold uppercase leading-tight">Reset Date<ColumnFilter label="Reset Date" options={filterOptions.reset_month} selected={colFilters.reset_month ?? null} onOpen={ensureAllLines} loading={allLoading} onChange={setColFilter("reset_month")} /></th>
              </tr>
            </thead>
            <tbody>
              {finalRows.map((row, idx) => (
                <tr
                  key={row.key}
                  className="bg-white transition-colors hover:bg-[#f8fafc]"
                  style={{ borderBottom: idx < finalRows.length - 1 ? "1px solid #e2e8f0" : undefined }}
                >
                  {editMode ? (
                    EDIT_COLS.map((c) => (
                      <td key={c.field} className="px-2 py-1.5 align-middle">{editCell(row, c.field, c.kind)}</td>
                    ))
                  ) : (<>
                  <td className="px-2 py-2 align-middle font-semibold" style={{ color: "#123b52" }}>
                    {row.retailer_id ? (
                      <button type="button" onClick={() => handleRowClick(row)} className="text-left font-semibold hover:underline" style={{ color: "#123b52" }}>
                        {row.retailer_name}
                      </button>
                    ) : (
                      row.retailer_name
                    )}
                  </td>
                  <td className="px-2 py-2 align-middle" style={{ color: "var(--foreground)" }}>{row.retailer_category_review_name || "—"}</td>
                  <td className="px-2 py-2 align-middle" style={{ color: "var(--muted-foreground)" }}>{row.universal_department || "—"}</td>
                  <td className="px-2 py-2 align-middle" style={{ color: "var(--foreground)" }}>{row.universal_category}</td>
                  <td className="whitespace-nowrap px-2 py-2 align-middle" style={{ color: "var(--foreground)" }}>{prettyDate(row.review_date)}</td>
                  <td className="whitespace-nowrap px-2 py-2 align-middle" style={{ color: "var(--foreground)" }}>{prettyDate(row.reset_date)}</td>
                  </>)}
                </tr>
              ))}
              {finalRows.length === 0 && (
                <tr className="bg-white">
                  <td colSpan={6} className="px-3 py-6 text-center text-sm" style={{ color: "var(--muted-foreground)" }}>
                    Nothing picked yet. Tick the values you want in the ▾ filters, or
                    <button type="button" onClick={clearAllFilters} className="ml-1 underline">clear all filters</button>.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        )
      )}
      </div>

      {showModal && selectedRow ? (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl p-6 w-[520px] max-h-[70vh] overflow-y-auto">
            <h3 className="font-semibold mb-4">
              Select Brand ({selectedBrands.length})
            </h3>

            {modalLoading ? (
              <div className="text-sm text-gray-600">Loading brands…</div>
            ) : (
              <div className="space-y-2">
                {selectedBrands.map((b) => (
                  <Link
                    key={b.brand_id}
                    href={`/brands/${b.brand_id}/retailers/${selectedRow.retailer_id}`}
                    className="block border rounded-lg p-3 hover:bg-gray-50"
                  >
                    <div className="font-medium">{b.brand_name}</div>
                  </Link>
                ))}
              </div>
            )}

            <button
              onClick={() => setShowModal(false)}
              className="mt-4 text-sm"
            >
              Close
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}