"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabaseClient";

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

export default function GlobalCategoryReviewPage() {
  const router = useRouter();
  const [rows, setRows] = useState<CategoryReviewRow[]>([]);
  const [error, setError] = useState("");
  const [role, setRole] = useState<Role>(null);
  const [search, setSearch] = useState("");
  const [dateFilter, setDateFilter] = useState("all");
  const [sortBy, setSortBy] = useState("none");
  const [loading, setLoading] = useState(true);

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

  useEffect(() => {
    async function load() {
      setLoading(true);
      setError("");

      try {
        const {
          data: { user },
          error: authError,
        } = await supabase.auth.getUser();

        if (authError) {
          setError(authError.message);
          setLoading(false);
          return;
        }

        if (!user) {
          setError("You must be signed in.");
          setLoading(false);
          return;
        }

        const { data: profile, error: profileError } = await supabase
          .from("profiles")
          .select("role")
          .eq("id", user.id)
          .single();

        if (profileError) {
          setError(profileError.message);
          setLoading(false);
          return;
        }

        const nextRole = (profile?.role as Role) ?? null;
        setRole(nextRole);

        if (nextRole === "client") {
          router.replace("/brands");
          return;
        }

        let query = supabase
          .from("brand_category_review_view")
          .select(
            "brand_id,retailer_id,retailer_name,retailer_category_review_name,universal_department,universal_category,review_date,reset_date,category_review_id"
          )
          .order("review_date", { ascending: true, nullsFirst: false });

        if (nextRole === "rep") {
          const { data: ownedRetailers, error: ownedRetailersError } = await supabase
            .from("retailers")
            .select("id")
            .eq("rep_owner_user_id", user.id);

          if (ownedRetailersError) {
            setError(ownedRetailersError.message);
            setLoading(false);
            return;
          }

          const retailerIds = (ownedRetailers ?? []).map((row) => row.id);

          if (retailerIds.length === 0) {
            setRows([]);
            setLoading(false);
            return;
          }

          query = query.in("retailer_id", retailerIds);
        }

        const data = await fetchAllRows<CategoryReviewRow>(query);
        setRows(data ?? []);
      } catch (err: any) {
        setError(err?.message || "Failed to load category reviews.");
      } finally {
        setLoading(false);
      }
    }

    load();
  }, []);

  useEffect(() => {
    if (role === "rep") {
      setDateFilter("next90");
    }
  }, [role]);

  async function handleRowClick(row: CategoryReviewRow) {
    if (!row.retailer_id) return;

    setSelectedRow(row);
    setSelectedBrands([]);
    setShowModal(true);
    setModalLoading(true);

    try {
      const { data: reviewRows, error: reviewError } = await supabase
        .from("brand_category_review_view")
        .select("brand_id")
        .eq("retailer_id", row.retailer_id)
        .eq("retailer_category_review_name", row.retailer_category_review_name);

      if (reviewError) {
        setError(reviewError.message);
        setModalLoading(false);
        return;
      }

      const brandIds = Array.from(
        new Set((reviewRows ?? []).map((r: any) => r.brand_id).filter(Boolean))
      );

      if (brandIds.length === 0) {
        setModalLoading(false);
        return;
      }

      const { data: brandRows, error: brandError } = await supabase
        .from("brands")
        .select("id,name")
        .eq("archived", false)
        .in("id", brandIds)
        .order("name", { ascending: true });

      if (brandError) {
        setError(brandError.message);
        setModalLoading(false);
        return;
      }

      setSelectedBrands(
        (brandRows ?? []).map((b: any) => ({
          brand_id: b.id,
          brand_name: b.name,
        }))
      );
    } finally {
      setModalLoading(false);
    }
  }

  // The view has one row per brand, so the same review (retailer + review +
  // department + category + dates) repeats for every brand in it. Show each
  // distinct review once; clicking the retailer still lists all its brands.
  const uniqueLines = useMemo(() => {
    const norm = (v: string | null) => (v ?? "").trim().toLowerCase();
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
  }, [rows]);

  const finalRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const today = todayISO();
    const next90 = addDaysISO(today, 90);
    const last180 = addDaysISO(today, -180);

    let filtered = uniqueLines.filter((row) => {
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

      if (dateFilter === "next90") {
        return row.review_date >= today && row.review_date <= next90;
      }

      if (dateFilter === "past") {
        return row.review_date >= last180 && row.review_date < today;
      }

      return true;
    });

    if (sortBy === "category") {
      filtered = [...filtered].sort((a, b) =>
        a.universal_category.localeCompare(b.universal_category)
      );
    }

    if (sortBy === "retailer") {
      filtered = [...filtered].sort((a, b) =>
        a.retailer_name.localeCompare(b.retailer_name)
      );
    }

    if (sortBy === "review_date") {
      filtered = [...filtered].sort((a, b) =>
        (a.review_date || "9999-12-31").localeCompare(b.review_date || "9999-12-31")
      );
    }

    return filtered;
  }, [uniqueLines, search, dateFilter, sortBy]);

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

      <div className="flex flex-col md:flex-row gap-3">
        <input
          className="border rounded px-3 py-2 w-full"
          placeholder="Search retailer, review, category..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />

        <select
          className="border rounded px-3 py-2 bg-white"
          value={dateFilter}
          onChange={(e) => setDateFilter(e.target.value)}
        >
          <option value="all">All Dates</option>
          <option value="next90">Next 90 Days</option>
          <option value="past">Past Due</option>
          <option value="missing">Missing Review Date</option>
        </select>

        <select
          className="border rounded px-3 py-2 bg-white"
          value={sortBy}
          onChange={(e) => setSortBy(e.target.value)}
        >
          <option value="none">Sort</option>
          <option value="retailer">Retailer</option>
          <option value="category">Category</option>
          <option value="review_date">Review Date</option>
        </select>
      </div>

      {loading ? (
        <div>Loading…</div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left border-b">
                <th className="py-2 pr-4">Retailer</th>
                <th className="py-2 pr-4">Review</th>
                <th className="py-2 pr-4">Department</th>
                <th className="py-2 pr-4">Category</th>
                <th className="py-2 pr-4">Review Date</th>
                <th className="py-2 pr-4">Reset Date</th>
              </tr>
            </thead>
            <tbody>
              {finalRows.map((row) => (
                <tr
                  key={row.key}
                  className="border-b last:border-b-0"
                >
                  {editMode ? (
                    EDIT_COLS.map((c) => (
                      <td key={c.field} className="py-2 pr-3">{editCell(row, c.field, c.kind)}</td>
                    ))
                  ) : (<>
                  <td className="py-3 pr-4">
                    {row.retailer_id ? (
                      <span
                        onClick={() => handleRowClick(row)}
                        className="underline hover:text-black cursor-pointer"
                      >
                        {row.retailer_name}
                      </span>
                    ) : (
                      row.retailer_name
                    )}
                  </td>
                  <td className="py-3 pr-4">
                    {row.retailer_category_review_name || "—"}
                  </td>
                  <td className="py-3 pr-4">
                    {row.universal_department || "—"}
                  </td>
                  <td className="py-3 pr-4">{row.universal_category}</td>
                  <td className="py-3 pr-4">{prettyDate(row.review_date)}</td>
                  <td className="py-3 pr-4">{prettyDate(row.reset_date)}</td>
                  </>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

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