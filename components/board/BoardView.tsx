"use client";

import { useEffect, useState, useMemo, useRef } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { supabase } from "@/lib/supabaseClient";
import { imageFromPaste, messageAttachmentPath } from "@/lib/pasteImage";
import FileThumb from "@/components/messages/FileThumb";
import FileDropZone from "@/components/messages/FileDropZone";
import { AttachmentList, hideAttachmentPlaceholder, useMessageAttachments } from "@/components/messages/MessageAttachments";
import { getBlockedBrandIds } from "@/lib/brandTeamAccess";
import { notInBrandIdsFilter } from "@/lib/activeBrands";
import { Combobox } from "@/components/ui/combobox";
import { CostOfBusinessBoardButton } from "@/components/brands/CostOfBusiness";
import { MultiPicker } from "@/components/ui/multi-picker";

type Role = "admin" | "rep" | "client" | "owner" | null;

type Brand = { id: string; name: string };

type TimingRow = {
  id: string;
  brand_id: string;
  retailer_id: string;
  account_status: string;
  submitted_date: string | null;
  universal_category: string | null;
};

type CategoryEntry = {
  timingId: string;
  accountStatus: string;
  universal_category: string | null;
  submittedDate: string | null;
  // Universe dates from category_review_calendar (read-only unless overridden)
  calendarReviewDate: string | null;
  calendarResetDate: string | null;
  // Rep-specific dates from brand_retailer_category_timing (override the universe dates)
  manualTimingId: string | null;
  manualReviewDate: string | null;
  manualResetDate: string | null;
};

type Retailer = {
  id: string;
  name: string;
  banner: string | null;
};

type Message = {
  id: string;
  retailer_id: string;
  body: string;
  created_at: string;
  sender_name: string | null;
  sender_id: string | null;
};

type CatDateEntry = {
  key: string;           // "${retailerId}__${category.toLowerCase()}" — used for state keying
  category: string;      // display name
  calendarReviewDate: string | null;
  calendarResetDate: string | null;
  manualTimingId: string | null;
  manualReviewDate: string | null;
  manualResetDate: string | null;
};

type BoardRetailerRow = {
  retailerId: string;
  banner: string;
  categories: CategoryEntry[];   // sorted: null/primary first, then alpha
  catDateEntries: CatDateEntry[];
  latestClientNote: string | null;
  latestClientNoteId: string | null;
  latestClientNoteDate: string | null;
  latestClientNoteBy: string | null;
  latestInternalNote: string | null;
  latestInternalNoteId: string | null;
  latestInternalNoteDate: string | null;
  latestInternalNoteBy: string | null;
};

type BrandSummary = {
  id: string;
  name: string;
  retailerCount: number;
  lastActivity: string | null;
  cultivate_lead: string | null;
  tier: string | null;
  brand_status: string | null;
};

type RepProfile = {
  id: string;
  full_name: string | null;
};

type WorkedEntry = {
  brand_id: string;
  rep_id: string;
  retailer_id: string | null;
  worked_at: string;
};

const MY_TEAM = "__my_team__";

// Every member of a team is a key here mapped to the full team list, so the
// MY_TEAM auto-init and the teamIds lookup both work for any teammate — not
// just the manager. Previously only the manager (Keenan, 623753df) was a key,
// so teammates fell through to "show only mine" and missed retailers owned by
// the manager.
const KEENAN_TEAM = [
  "623753df-291c-4aa5-85fd-5af37efd0297", // Keenan Smith (manager)
  "16078d4d-90f4-4a9e-b9c3-3c27a48f35ec",
  "ecd0e056-3f26-48f1-9556-026c7e909b8f",
  "e3fb436b-8ad0-4381-8f3f-e84db607bf10",
];

const MANAGER_MAP: Record<string, string[]> = {
  "623753df-291c-4aa5-85fd-5af37efd0297": KEENAN_TEAM,
  "16078d4d-90f4-4a9e-b9c3-3c27a48f35ec": KEENAN_TEAM,
  "ecd0e056-3f26-48f1-9556-026c7e909b8f": KEENAN_TEAM,
  "e3fb436b-8ad0-4381-8f3f-e84db607bf10": KEENAN_TEAM,
};

type Submission = {
  id: string;
  brand_id: string;
  retailer_id: string;
  category: string | null;
  submitted_at: string | null;
  notes: string | null;
  created_by: string | null;
  created_at: string;
};

const STATUS_OPTIONS = [
  { value: "", label: "— No Status —" },
  { value: "active_maintain_and_grow", label: "Active - Maintain & Grow" },
  { value: "awaiting_submission_opportunity", label: "Awaiting Submission Opportunity" },
  { value: "in_process", label: "In Process" },
  { value: "retailer_declined", label: "Retailer Said No" },
  { value: "not_a_target_account", label: "Not Our Target" },
  { value: "working_to_secure_anchor_account", label: "Distributor Required" },
];

function statusLeftBorderColor(status: string | undefined): string {
  switch (status) {
    case "active_maintain_and_grow": return "#16a34a"; // green
    case "awaiting_submission_opportunity": return "#f59e0b"; // amber
    case "in_process":           return "#3b82f6"; // blue
    case "retailer_declined":    return "#f43f5e"; // rose
    case "not_a_target_account":
    case "working_to_secure_anchor_account": return "#94a3b8"; // slate
    default:                     return "#e2e8f0"; // light gray
  }
}

function toEpoch(s: string | null | undefined): number | null {
  if (!s) return null;
  // Normalize Postgres space-separated timestamps ("2026-06-15 00:00:00+00" → "…T…")
  // and bare dates ("2026-06-15" → "…T00:00:00") before parsing.
  const normalized = s.includes("T") ? s : s.includes(" ") ? s.replace(" ", "T") : s + "T00:00:00";
  const t = new Date(normalized).getTime();
  return isNaN(t) ? null : t;
}

function daysAgo(iso: string): number {
  const s = iso.includes("T") ? iso : iso + "T00:00:00";
  return Math.floor((Date.now() - new Date(s).getTime()) / 86400000);
}

function workedBadge(workedAt: string | null): { label: string; bg: string; fg: string } {
  if (!workedAt) return { label: "No Activity", bg: "#ef4444", fg: "#fff" };
  const d = daysAgo(workedAt);
  if (!isFinite(d)) return { label: "No Activity", bg: "#ef4444", fg: "#fff" };
  const label = d === 0 ? "Today" : d === 1 ? "1d ago" : `${d}d ago`;
  if (d <= 14) return { label, bg: "#15803d", fg: "#fff" };
  if (d <= 30) return { label, bg: "#86efac", fg: "#14532d" };
  if (d <= 45) return { label, bg: "#fde047", fg: "#713f12" };
  if (d <= 60) return { label, bg: "#fb923c", fg: "#431407" };
  return { label, bg: "#ef4444", fg: "#fff" };
}

function formatReviewDate(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso + "T00:00:00");
  if (isNaN(d.getTime())) return null;
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function relativeTime(ts: string | null) {
  if (!ts) return "—";
  const mins = Math.floor((Date.now() - new Date(ts).getTime()) / 60000);
  if (mins < 2) return "just now";
  if (mins < 60) return `${mins}m ago`;
  if (mins < 1440) return `${Math.floor(mins / 60)}h ago`;
  const days = Math.floor(mins / 1440);
  if (days < 7) return `${days}d ago`;
  if (days < 30) return `${Math.floor(days / 7)}w ago`;
  return `${Math.floor(days / 30)}mo ago`;
}

function statusShortLabel(status: string): string {
  switch (status) {
    case "active_maintain_and_grow":       return "Active M&G";
    case "awaiting_submission_opportunity": return "Awaiting";
    case "in_process":                     return "In Process";
    case "retailer_declined":              return "Said No";
    case "not_a_target_account":           return "Not Our Target";
    case "working_to_secure_anchor_account": return "Distributor";
    default:                               return "—";
  }
}

function statusPillBg(status: string): string {
  switch (status) {
    case "active_maintain_and_grow":        return "#dcfce7";
    case "awaiting_submission_opportunity": return "#fef9c3";
    case "in_process":                     return "#dbeafe";
    case "retailer_declined":              return "#ffe4e6";
    case "not_a_target_account":
    case "working_to_secure_anchor_account": return "#f1f5f9";
    default:                               return "#f1f5f9";
  }
}

function statusPillFg(status: string): string {
  switch (status) {
    case "active_maintain_and_grow":        return "#14532d";
    case "awaiting_submission_opportunity": return "#713f12";
    case "in_process":                     return "#1e3a8a";
    case "retailer_declined":              return "#881337";
    case "not_a_target_account":
    case "working_to_secure_anchor_account": return "#475569";
    default:                               return "#64748b";
  }
}

// Loads every row of a query. The first request also returns the total count, then the
// remaining 1,000-row pages are fetched side by side (six at a time) instead of one by one.
// buildQuery(withCount) must return a fresh query with a stable .order() so pages don't overlap.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function fetchAll<T>(buildQuery: (withCount: boolean) => any): Promise<{ data: T[]; error: string | null }> {
  const PAGE = 1000;
  const first = await buildQuery(true).range(0, PAGE - 1);
  if (first.error) return { data: [], error: first.error.message };
  const all: T[] = [...((first.data ?? []) as T[])];
  const total: number = typeof first.count === "number" ? first.count : all.length;
  if (all.length < PAGE || total <= PAGE) {
    // No count returned but a full page came back: fall back to paging one by one.
    if (all.length === PAGE && typeof first.count !== "number") {
      let from = PAGE;
      while (true) {
        const { data, error } = await buildQuery(false).range(from, from + PAGE - 1);
        if (error) return { data: [], error: error.message };
        all.push(...((data ?? []) as T[]));
        if ((data ?? []).length < PAGE) break;
        from += PAGE;
      }
    }
    return { data: all, error: null };
  }
  const starts: number[] = [];
  for (let from = PAGE; from < total; from += PAGE) starts.push(from);
  for (let i = 0; i < starts.length; i += 6) {
    const batch = await Promise.all(starts.slice(i, i + 6).map((from) => buildQuery(false).range(from, from + PAGE - 1)));
    for (const res of batch) {
      if (res.error) return { data: [], error: res.error.message };
      all.push(...((res.data ?? []) as T[]));
    }
  }
  return { data: all, error: null };
}

type RetailerLite = { id: string; rep_owner_user_id: string | null; name: string | null; banner: string | null };

// Like fetchAll, but when `ids` is given the query is run per 150-id slice (keeps the URL
// short) and the results are merged. ids = null → one unscoped query.
async function fetchAllScoped<T>(
  ids: string[] | null,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  build: (withCount: boolean, chunk: string[] | null) => any,
): Promise<{ data: T[]; error: string | null }> {
  if (ids === null) return fetchAll<T>((wc) => build(wc, null));
  if (ids.length === 0) return { data: [], error: null };
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += 150) chunks.push(ids.slice(i, i + 150));
  const parts = await Promise.all(chunks.map((c) => fetchAll<T>((wc) => build(wc, c))));
  const bad = parts.find((r) => r.error);
  if (bad) return { data: [], error: bad.error };
  return { data: parts.flatMap((r) => r.data), error: null };
}

// Messages and "date worked" history older than this doesn't change any badge
// (everything past 60 days is already red), so the Board doesn't download it.
const HISTORY_DAYS = 365;

// Shared by /board (full page) and the Rep Inbox "Brand Board" tab.
// lockedRepId: show only that person's retailers and brands (rep picker hidden).
export default function BoardView({ embedded = false, lockedRepId = null }: { embedded?: boolean; lockedRepId?: string | null } = {}) {
  const router = useRouter();

  const [role, setRole] = useState<Role>(null);
  const [userId, setUserId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [reps, setReps] = useState<RepProfile[]>([]);
  const [repFilter, setRepFilter] = useState<string>("");
  const [retailerRepMap, setRetailerRepMap] = useState<Record<string, string>>({});
  const repFilterInitialized = useRef(false);

  const [brandSummaries, setBrandSummaries] = useState<BrandSummary[]>([]);
  // Per-retailer per-sender last client message: brand_id → retailer_id → sender_id → latest ISO
  const [msgByBrandRetailerSenderMap, setMsgByBrandRetailerSenderMap] = useState<Record<string, Record<string, Record<string, string>>>>({});
  const [timingByBrand, setTimingByBrand] = useState<Record<string, TimingRow[]>>({});

  const [brandRows, setBrandRows] = useState<Record<string, BoardRetailerRow[]>>({});
  const [loadingBrand, setLoadingBrand] = useState<Record<string, boolean>>({});

  const [search, setSearch] = useState("");
  // Filters drop-down: one brand and/or one retailer (both searchable pickers).
  // Any number of brands / retailers (empty = all).
  const [brandFilter, setBrandFilter] = useState<string[]>([]);
  const [retailerFilter, setRetailerFilter] = useState<string[]>([]);
  const brandSet = useMemo(() => new Set(brandFilter), [brandFilter]);

  // Attachments on each retailer's latest client / internal note (shown as file links).
  const latestNoteIds = useMemo(
    () => Object.values(brandRows).flat().flatMap((r) => [r.latestClientNoteId, r.latestInternalNoteId]).filter((id): id is string => !!id),
    [brandRows]
  );
  const { byMessage: noteAttachments } = useMessageAttachments(latestNoteIds);
  // A file-only note's text is "[Attachment]": show the file name instead.
  const noteText = (body: string | null, id: string | null) => {
    if (!body) return body;
    const files = id ? noteAttachments[id] : undefined;
    return hideAttachmentPlaceholder(body, files) ? `📎 ${files![0].file_name}` : body;
  };
  const retailerSet = useMemo(() => new Set(retailerFilter), [retailerFilter]);
  // Inbox (embedded) layout: short brand list → retailers side panel → edit side panel.
  const [panelBrandId, setPanelBrandId] = useState<string | null>(null);
  const [showAllBrands, setShowAllBrands] = useState(false);
  const [panelRetailerSearch, setPanelRetailerSearch] = useState("");
  const [retailerNames, setRetailerNames] = useState<Record<string, string>>({});
  const [expandedBrandIds, setExpandedBrandIds] = useState<Set<string>>(new Set());

  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const [clientNoteText, setClientNoteText] = useState("");
  const [internalNoteText, setInternalNoteText] = useState("");
  // File attached (📎, pasted or dropped) to the client / internal note box.
  const [noteFile, setNoteFile] = useState<{ client: File | null; internal: File | null }>({ client: null, internal: null });
  const [saving, setSaving] = useState<"client" | "internal" | null>(null);
  const [saveStatus, setSaveStatus] = useState<Record<string, string>>({});
  // Task form state — key is `${brandId}__${retailerId}`
  const [taskFormKey, setTaskFormKey] = useState<string | null>(null);
  const [taskForm, setTaskForm] = useState({ title: "", notes: "", due_date: "", assigned_to: "" });
  const [taskSaving, setTaskSaving] = useState(false);

  // Date Worked — raw entries kept for per-retailer "all touched" check
  const [workedEntries, setWorkedEntries] = useState<WorkedEntry[]>([]);
  const [snoozeSaving, setSnoozeSaving] = useState<Record<string, boolean>>({});

  // Inline status editing — no intermediate edit-mode; select is always visible
  const [statusOverrides, setStatusOverrides] = useState<Record<string, string>>({});
  const [statusSaving, setStatusSaving] = useState<Record<string, boolean>>({});
  // brand_retailer_category_timing inline editor (keyed by brand_retailer_timing.id)
  const [catTimingOverrideActive, setCatTimingOverrideActive] = useState<Record<string, boolean>>({});
  const [catTimingDateEdits, setCatTimingDateEdits] = useState<Record<string, { reviewDate: string; resetDate: string }>>({});
  const [catTimingSaving, setCatTimingSaving] = useState<Record<string, boolean>>({});

  // Submissions cache + inline-add form. Cache is keyed by `${brandId}__${retailerId}`.
  // Only one editor row is open at a time, so the form itself is single-instance state.
  const [submissionsByKey, setSubmissionsByKey] = useState<Record<string, Submission[]>>({});
  const [submissionFormOpen, setSubmissionFormOpen] = useState(false);
  const [submissionForm, setSubmissionForm] = useState({ submitted_at: "", category: "", notes: "" });
  const [submissionSaving, setSubmissionSaving] = useState(false);

  // Client-only per-brand controls: status filter and last-activity sort direction.
  const [clientStatusFilter, setClientStatusFilter] = useState<Record<string, string>>({});
  const [clientActivitySort, setClientActivitySort] = useState<Record<string, "newest" | "oldest">>({});

  const [errorToast, setErrorToast] = useState<string | null>(null);
  const errorToastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const prevSearchRef = useRef("");
  // Keep a ref of expanded brand IDs so mode-change effect can read without stale closure
  const expandedBrandIdsRef = useRef<Set<string>>(new Set());
  useEffect(() => { expandedBrandIdsRef.current = expandedBrandIds; }, [expandedBrandIds]);

  useEffect(() => { loadSummaries(); }, []);

  useEffect(() => {
    // /board always shows every rep's accounts (the Inbox Brand Board is the per-rep view),
    // so there is no rep picker and no default-to-self any more.
    if (lockedRepId || !userId || !role || repFilterInitialized.current) return;
    repFilterInitialized.current = true;
  }, [userId, role, lockedRepId]);

  useEffect(() => {
    if (lockedRepId) setRepFilter(lockedRepId);
  }, [lockedRepId]);

  // Auto-expand matching brands when search has text; collapse all when cleared
  useEffect(() => {
    const q = search.trim().toLowerCase();
    const prev = prevSearchRef.current.trim().toLowerCase();
    prevSearchRef.current = search;
    if (embedded || (role !== null && role !== "client")) return; // card layout opens brands in a side panel instead

    if (q) {
      const matchIds = brandSummaries
        .filter((b) => brandMatchesSearch(b, q))
        .map((b) => b.id);

      setExpandedBrandIds((cur) => {
        const next = new Set(cur);
        matchIds.forEach((id) => next.add(id));
        return next;
      });

      matchIds.forEach((id) => {
        if (!brandRows[id]) loadBrandRows(id);
      });
    } else if (prev && !q) {
      setExpandedBrandIds(new Set());
      setExpandedKey(null);
    }
  }, [search, brandSummaries]);

  // Auto-expand all brands for client users once summaries are loaded
  useEffect(() => {
    if (role !== "client" || brandSummaries.length === 0) return;
    setExpandedBrandIds(new Set(brandSummaries.map((b) => b.id)));
    brandSummaries.forEach((b) => loadBrandRows(b.id));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [role, brandSummaries.length]);

  // Fetch submissions whenever a new retailer editor opens; reset the add-form too.
  useEffect(() => {
    setSubmissionFormOpen(false);
    setSubmissionForm({ submitted_at: "", category: "", notes: "" });
    if (!expandedKey) return;
    const [brandId, retailerId] = expandedKey.split("__");
    if (!brandId || !retailerId) return;
    let cancelled = false;
    (async () => {
      const { data, error } = await supabase
        .from("submissions")
        .select("id, brand_id, retailer_id, category, submitted_at, notes, created_by, created_at")
        .eq("brand_id", brandId)
        .eq("retailer_id", retailerId)
        .order("submitted_at", { ascending: false, nullsFirst: false })
        .order("created_at", { ascending: false });
      if (cancelled || error) return;
      setSubmissionsByKey((s) => ({ ...s, [expandedKey]: (data ?? []) as Submission[] }));
    })();
    return () => { cancelled = true; };
  }, [expandedKey]);

  // ── Initial summary load ──────────────────────────────────────────────────

  async function loadSummaries() {
    setLoading(true);
    setError("");

    const { data: authData } = await supabase.auth.getUser();
    const uid = authData?.user?.id ?? null;
    setUserId(uid);

    if (!uid) { router.replace("/login"); return; }

    // Role, brand list and (Inbox only) the rep's own retailers don't depend on each other — fetch together.
    const [{ data: profileData }, { data: allBrandsData, error: brandsError }, ownedRes] = await Promise.all([
      supabase.from("profiles").select("role").eq("id", uid).maybeSingle(),
      // NOTE: brand_status="Inactive" (but archived=false) brands are intentionally kept here —
      // the board renders a distinct "Inactive" badge for them, so only archived=true brands
      // are excluded. Activity queries below use the same archived set.
      supabase.from("brands").select("id,name,cultivate_lead,tier,brand_status,archived").order("name", { ascending: true }),
      // Inbox Brand Board: only this person's retailers, so every query below can be narrowed to them.
      lockedRepId
        ? fetchAll<RetailerLite>((withCount) =>
            supabase.from("retailers").select("id, rep_owner_user_id, name, banner", withCount ? { count: "exact" } : undefined)
              .eq("rep_owner_user_id", lockedRepId).order("id"))
        : Promise.resolve(null),
    ]);
    if (ownedRes?.error) { setError(ownedRes.error); setLoading(false); return; }
    const scopeIds: string[] | null = ownedRes ? ownedRes.data.map((r) => r.id) : null;

    const resolvedRole = (profileData?.role as Role) ?? "client";
    setRole(resolvedRole);

    if (brandsError) { setError(brandsError.message); setLoading(false); return; }
    const allBrands = (allBrandsData as (Brand & { archived: boolean | null })[]) ?? [];
    const archivedBrandIds = new Set(allBrands.filter((b) => b.archived).map((b) => b.id));
    const archivedBrandFilter = notInBrandIdsFilter(archivedBrandIds);
    let brands = allBrands.filter((b) => !b.archived);

    // Clients only see brands they are explicitly associated with via brand_users
    if (resolvedRole === "client" || resolvedRole === "owner") {
      const { data: clientBrands } = await supabase
        .from("brand_users")
        .select("brand_id")
        .eq("user_id", uid);
      if (clientBrands && clientBrands.length > 0) {
        const allowed = new Set((clientBrands as { brand_id: string }[]).map((r) => r.brand_id));
        brands = brands.filter((b) => allowed.has(b.id));
      } else {
        brands = [];
      }
    }

    // Brand Access: reps only see open brands and the ones they're on the team for.
    const blockedBrands = await getBlockedBrandIds();
    if (blockedBrands.size) brands = brands.filter((b) => !blockedBrands.has(b.id));

    const sinceISO = new Date(Date.now() - HISTORY_DAYS * 86400000).toISOString();
    const sinceDay = sinceISO.slice(0, 10);

    // Everything else in one parallel round. In the Inbox (scopeIds set) each query only
    // asks for the rep's own retailers instead of the whole company's.
    const [timingRes, workedResult, repsRes, retailerRepRes, msgActivityRes] = await Promise.all([
      fetchAllScoped<TimingRow>(scopeIds, (withCount, chunk) => {
        let q = supabase
          .from("brand_retailer_timing")
          .select("id, brand_id, retailer_id, account_status, submitted_date, universal_category", withCount ? { count: "exact" } : undefined);
        if (chunk) q = q.in("retailer_id", chunk);
        if (archivedBrandFilter) q = q.not("brand_id", "in", archivedBrandFilter);
        return q.order("id");
      }),
      fetchAllScoped<WorkedEntry>(scopeIds, (withCount, chunk) => {
        let q = supabase
          .from("brand_date_worked")
          .select("brand_id, rep_id, worked_at, retailer_id", withCount ? { count: "exact" } : undefined)
          .gte("worked_at", sinceDay);
        if (chunk) q = q.in("retailer_id", chunk);
        if (archivedBrandFilter) q = q.not("brand_id", "in", archivedBrandFilter);
        return q.order("id");
      }),
      supabase
        .from("profiles")
        .select("id, full_name")
        .in("role", ["rep", "admin"])
        .order("full_name"),
      // Retailer owners + names: already loaded in the Inbox; otherwise one plain list.
      ownedRes
        ? Promise.resolve(ownedRes)
        : fetchAll<RetailerLite>((withCount) =>
            supabase
              .from("retailers")
              .select("id, rep_owner_user_id, name, banner", withCount ? { count: "exact" } : undefined)
              .order("id")),
      // Client messages only — for the "Last activity" label and the per-retailer clock.
      fetchAllScoped<{ brand_id: string; retailer_id: string; created_at: string; sender_id: string | null }>(scopeIds, (withCount, chunk) => {
        let q = supabase
          .from("brand_retailer_messages")
          .select("brand_id, retailer_id, created_at, sender_id", withCount ? { count: "exact" } : undefined)
          .eq("visibility", "client")
          .gte("created_at", sinceISO);
        if (chunk) q = q.in("retailer_id", chunk);
        if (archivedBrandFilter) q = q.not("brand_id", "in", archivedBrandFilter);
        return q.order("id");
      }),
    ]);

    if (timingRes.error) { setError(timingRes.error); setLoading(false); return; }
    const timing = timingRes.data;

    const byBrand: Record<string, TimingRow[]> = {};
    timing.forEach((t) => {
      if (!byBrand[t.brand_id]) byBrand[t.brand_id] = [];
      byBrand[t.brand_id].push(t);
    });
    setTimingByBrand(byBrand);

    // Client messages — "Last activity" label and per-retailer clock
    const msgLastActivity: Record<string, string> = {};
    const msgByBrandRetailerSender: Record<string, Record<string, Record<string, string>>> = {};
    (msgActivityRes.data ?? []).forEach((m) => {
      if (!msgLastActivity[m.brand_id] || m.created_at > msgLastActivity[m.brand_id]) {
        msgLastActivity[m.brand_id] = m.created_at;
      }
      if (m.sender_id && m.retailer_id) {
        if (!msgByBrandRetailerSender[m.brand_id]) msgByBrandRetailerSender[m.brand_id] = {};
        if (!msgByBrandRetailerSender[m.brand_id][m.retailer_id]) msgByBrandRetailerSender[m.brand_id][m.retailer_id] = {};
        const existing = msgByBrandRetailerSender[m.brand_id][m.retailer_id][m.sender_id];
        if (!existing || m.created_at > existing) {
          msgByBrandRetailerSender[m.brand_id][m.retailer_id][m.sender_id] = m.created_at;
        }
      }
    });

    const summaries: BrandSummary[] = brands
      .map((brand) => {
        const rows = byBrand[brand.id] ?? [];
        const uniqueRetailers = new Set(rows.map((r) => r.retailer_id)).size;
        return {
          id: brand.id,
          name: brand.name,
          retailerCount: uniqueRetailers,
          lastActivity: msgLastActivity[brand.id] ?? null,
          cultivate_lead: (brand as any).cultivate_lead ?? null,
          tier: (brand as any).tier ?? null,
          brand_status: (brand as any).brand_status ?? null,
        };
      })
;

    // Set all state in one synchronous block so the first render has everything
    setBrandSummaries(summaries);
    setWorkedEntries(workedResult.data);
    setMsgByBrandRetailerSenderMap(msgByBrandRetailerSender);

    if (!repsRes.error) setReps((repsRes.data ?? []) as RepProfile[]);

    if (!retailerRepRes.error) {
      const map: Record<string, string> = {};
      const names: Record<string, string> = {};
      (retailerRepRes.data ?? []).forEach((r) => {
        if (r.rep_owner_user_id) map[r.id] = r.rep_owner_user_id;
        names[r.id] = r.banner?.trim() || r.name || "Unknown Retailer";
      });
      setRetailerRepMap(map);
      setRetailerNames(names);
    }

    setLoading(false);
  }

  // ── On-demand brand detail load ───────────────────────────────────────────

  async function loadBrandRows(brandId: string) {
    console.log("[loadBrandRows] called for", brandId, "| loadingBrand:", loadingBrand[brandId], "| brandRows exists:", !!brandRows[brandId]);
    if (loadingBrand[brandId]) {
      console.log("[loadBrandRows] bailing — already loading");
      return;
    }
    setLoadingBrand((s) => ({ ...s, [brandId]: true }));

    const allTiming = timingByBrand[brandId] ?? [];
    const timing = allTiming;

    const retailerIds = [...new Set(timing.map((t) => t.retailer_id))];

    if (retailerIds.length === 0) {
      setBrandRows((s) => ({ ...s, [brandId]: [] }));
      setLoadingBrand((s) => ({ ...s, [brandId]: false }));
      return;
    }

    // Derive brand categories from already-loaded timing rows
    const brandCats: string[] = [
      ...new Set(timing.map((t) => t.universal_category).filter((c): c is string => !!c)),
    ];

    // Fetch brand_category_access for fallback categories (may return [] due to RLS — handled gracefully)
    const { data: brandCatAccessData } = await supabase
      .from("brand_category_access")
      .select("universal_category")
      .eq("brand_id", brandId);
    const accessCats = ((brandCatAccessData ?? []) as { universal_category: string }[])
      .map((r) => r.universal_category)
      .filter(Boolean);

    const effectiveBrandCats: string[] = [...new Set([...brandCats, ...accessCats])];
    const calendarOrFilter = effectiveBrandCats.map((c) => `universal_category.ilike.${c}`).join(",");
    console.log("[calendar] brandId:", brandId);
    console.log("[calendar] effectiveBrandCats:", effectiveBrandCats, "(timing:", brandCats, "+ access:", accessCats, ")");
    console.log("[calendar] or filter string:", calendarOrFilter || "(empty — skipping query)");

    const [retailerRes, clientMsgsRes, internalMsgsRes, calendarRes, catTimingRes] = await Promise.all([
      supabase.from("retailers").select("id, name, banner").in("id", retailerIds),
      supabase
        .from("brand_retailer_messages")
        .select("id, retailer_id, body, created_at, sender_name, sender_id")
        .eq("brand_id", brandId)
        .eq("visibility", "client")
        .order("created_at", { ascending: false }),
      supabase
        .from("brand_retailer_messages")
        .select("id, retailer_id, body, created_at, sender_name, sender_id")
        .eq("brand_id", brandId)
        .eq("visibility", "internal")
        .order("created_at", { ascending: false }),
      effectiveBrandCats.length > 0
        ? supabase
            .from("category_review_calendar")
            .select("retailer_name, universal_category, review_date, reset_date")
            .or(calendarOrFilter)
        : Promise.resolve({ data: [], error: null }),
      supabase
        .from("brand_retailer_category_timing")
        .select("id, retailer_id, category, category_review_date, reset_date")
        .eq("brand_id", brandId)
        .is("dismissed_at", null),
    ]);

    if (retailerRes.error) {
      setLoadingBrand((s) => ({ ...s, [brandId]: false }));
      return;
    }

    const retailerMap: Record<string, Retailer> = {};
    ((retailerRes.data as Retailer[]) ?? []).forEach((r) => { retailerMap[r.id] = r; });

    const latestClientMap: Record<string, Message> = {};
    ((clientMsgsRes.data as Message[]) ?? []).forEach((m) => {
      if (!latestClientMap[m.retailer_id]) latestClientMap[m.retailer_id] = m;
    });

    // Who wrote a note: saved name, else the sender's profile name.
    const senderIds = [...new Set(
      [...((clientMsgsRes.data as Message[]) ?? []), ...((internalMsgsRes.data as Message[]) ?? [])]
        .filter((m) => !m.sender_name?.trim() && m.sender_id).map((m) => m.sender_id as string)
    )];
    const profileNames: Record<string, string> = {};
    if (senderIds.length) {
      const { data: profs } = await supabase.from("profiles").select("id, full_name").in("id", senderIds);
      ((profs ?? []) as { id: string; full_name: string | null }[]).forEach((p) => { if (p.full_name) profileNames[p.id] = p.full_name; });
    }
    const nameOf = (m: Message | null): string | null =>
      !m ? null : m.sender_name?.trim() || (m.sender_id ? profileNames[m.sender_id] ?? null : null);

    const latestInternalMap: Record<string, Message> = {};
    ((internalMsgsRes.data as Message[]) ?? []).forEach((m) => {
      if (!latestInternalMap[m.retailer_id]) latestInternalMap[m.retailer_id] = m;
    });

    // Strip everything except a-z and 0-9 for retailer name comparison.
    // "Sprouts Farmers Market" → "sproutsfarmersmarket", "MOM'S" → "moms", "Nugget" → "nugget"
    function normalizeStr(s: string): string {
      return s.toLowerCase().trim().replace(/[^a-z0-9]/g, "");
    }

    // Build calendarMap: `${normCat}__${normRetailerName}` → soonest upcoming CalEntry
    // All calendar rows for the brand's categories are fetched upfront; fuzzy retailer
    // matching is done entirely client-side, so short names like "Nugget" match "Nugget Markets".
    const today = new Date().toISOString().split("T")[0];
    type CalEntry = { reviewDate: string | null; resetDate: string | null };
    const calendarMap: Record<string, CalEntry> = {};
    ((calendarRes.data ?? []) as {
      retailer_name: string;
      universal_category: string;
      review_date: string | null;
      reset_date: string | null;
    }[]).forEach((row) => {
      const mapKey = `${normalizeStr(row.universal_category ?? "")}__${normalizeStr(row.retailer_name ?? "")}`;
      const incoming: CalEntry = { reviewDate: row.review_date ?? null, resetDate: row.reset_date ?? null };
      const existing = calendarMap[mapKey];
      // Prefer soonest upcoming date; fall back to latest past date
      const inUpcoming = incoming.reviewDate && incoming.reviewDate >= today;
      const exUpcoming = existing?.reviewDate && existing.reviewDate >= today;
      if (
        !existing ||
        (inUpcoming && (!exUpcoming || incoming.reviewDate! < existing.reviewDate!)) ||
        (!inUpcoming && !exUpcoming && (incoming.reviewDate ?? "") > (existing.reviewDate ?? ""))
      ) {
        calendarMap[mapKey] = incoming;
      }
    });

    // Look up a calendar entry for a board retailer + category.
    // For each candidate name (retailer name, then banner), tries:
    //   a. Exact normalized match
    //   b. One normalized string contains the other
    //      ("nugget" ⊂ "nuggetmarkets", "sprouts" ⊂ "sproutsfarmersmarket")
    let fuzzyMatchLogged = false;
    function lookupCalendar(retailerName: string, banner: string, category: string): CalEntry | null {
      const nCat = normalizeStr(category);
      const candidates = [...new Set([retailerName, banner].filter(Boolean).map(normalizeStr))];

      for (const candidate of candidates) {
        // a. Exact match
        const exactKey = `${nCat}__${candidate}`;
        if (calendarMap[exactKey]) return calendarMap[exactKey];

        // b. Fuzzy: find a calendar key for this category where the retailer parts contain each other
        const fuzzyKey = Object.keys(calendarMap).find((k) => {
          if (!k.startsWith(`${nCat}__`)) return false;
          const kRetailer = k.slice(nCat.length + 2);
          return candidate.includes(kRetailer) || kRetailer.includes(candidate);
        });

        if (fuzzyKey) {
          if (!fuzzyMatchLogged) {
            console.log(`[calendar][${brandId}] fuzzy retailer match: "${retailerName}" → key "${fuzzyKey}"`, calendarMap[fuzzyKey]);
            fuzzyMatchLogged = true;
          }
          return calendarMap[fuzzyKey];
        }
      }

      return null;
    }

    // Build catTimingMap: retailer_id → category_lower → manual timing entry
    type CatTimingEntry = { id: string; reviewDate: string | null; resetDate: string | null };
    const catTimingMap: Record<string, Record<string, CatTimingEntry>> = {};
    ((catTimingRes.data ?? []) as {
      id: string; retailer_id: string; category: string;
      category_review_date: string | null; reset_date: string | null;
    }[]).forEach((row) => {
      if (!catTimingMap[row.retailer_id]) catTimingMap[row.retailer_id] = {};
      catTimingMap[row.retailer_id][(row.category ?? "").toLowerCase()] = {
        id: row.id,
        reviewDate: row.category_review_date ?? null,
        resetDate: row.reset_date ?? null,
      };
    });

    // Group timing rows by retailer_id — one BoardRetailerRow per retailer
    const byRetailer = new Map<string, TimingRow[]>();
    for (const t of timing) {
      if (!byRetailer.has(t.retailer_id)) byRetailer.set(t.retailer_id, []);
      byRetailer.get(t.retailer_id)!.push(t);
    }

    const rows: BoardRetailerRow[] = [...byRetailer.entries()]
      .map(([retailerId, timingRows]) => {
        const retailer = retailerMap[retailerId];
        const banner = retailer?.banner?.trim() || retailer?.name || "Unknown Retailer";
        const retailerName = retailer?.name || banner;
        const latestClient = latestClientMap[retailerId] ?? null;
        const latestInternal = latestInternalMap[retailerId] ?? null;

        // Sort categories: null/primary first, then alphabetical
        const sortedTiming = [...timingRows].sort((a, b) => {
          if (!a.universal_category && b.universal_category) return -1;
          if (a.universal_category && !b.universal_category) return 1;
          return (a.universal_category ?? "").localeCompare(b.universal_category ?? "");
        });

        // Build catDateEntries from effectiveBrandCats (timing rows + brand_category_access)
        // Union with categories already in catTimingMap for this retailer
        const catTimingKeysForRetailer = Object.keys(catTimingMap[retailerId] ?? {});
        const timingRowCatKeys = sortedTiming
          .filter((t) => t.universal_category)
          .map((t) => (t.universal_category as string).toLowerCase());
        const effectiveCatKeys = [
          ...new Set([
            ...timingRowCatKeys,
            ...catTimingKeysForRetailer,
            ...effectiveBrandCats.map((c) => c.toLowerCase()),
          ]),
        ].sort();

        const catDateEntries: CatDateEntry[] = effectiveCatKeys.map((catLower) => {
          const displayCat =
            effectiveBrandCats.find((c) => c.toLowerCase() === catLower) ??
            sortedTiming.find((t) => t.universal_category?.toLowerCase() === catLower)?.universal_category ??
            catLower;
          const cal = lookupCalendar(retailerName, banner, displayCat);
          const manual = catTimingMap[retailerId]?.[catLower] ?? null;
          return {
            key: `${retailerId}__${catLower}`,
            category: displayCat,
            calendarReviewDate: cal?.reviewDate ?? null,
            calendarResetDate: cal?.resetDate ?? null,
            manualTimingId: manual?.id ?? null,
            manualReviewDate: manual?.reviewDate ?? null,
            manualResetDate: manual?.resetDate ?? null,
          };
        });

        return {
          retailerId,
          banner,
          categories: sortedTiming.map((t) => {
            const cal = t.universal_category
              ? lookupCalendar(retailerName, banner, t.universal_category)
              : null;
            const manual = t.universal_category
              ? (catTimingMap[t.retailer_id]?.[(t.universal_category ?? "").toLowerCase()] ?? null)
              : null;
            return {
              timingId: t.id,
              accountStatus: t.account_status,
              universal_category: t.universal_category ?? null,
              submittedDate: t.submitted_date,
              calendarReviewDate: cal?.reviewDate ?? null,
              calendarResetDate: cal?.resetDate ?? null,
              manualTimingId: manual?.id ?? null,
              manualReviewDate: manual?.reviewDate ?? null,
              manualResetDate: manual?.resetDate ?? null,
            };
          }),
          catDateEntries,
          latestClientNote: latestClient?.body ?? null,
          latestClientNoteId: latestClient?.id ?? null,
          latestClientNoteDate: latestClient?.created_at ?? null,
          latestClientNoteBy: nameOf(latestClient),
          latestInternalNote: latestInternal?.body ?? null,
          latestInternalNoteId: latestInternal?.id ?? null,
          latestInternalNoteDate: latestInternal?.created_at ?? null,
          latestInternalNoteBy: nameOf(latestInternal),
        };
      })
      .sort((a, b) => a.banner.localeCompare(b.banner));

    setBrandRows((s) => ({ ...s, [brandId]: rows }));
    setLoadingBrand((s) => ({ ...s, [brandId]: false }));
  }

  // ── Expand / collapse brand ───────────────────────────────────────────────

  function toggleBrand(brandId: string) {
    const isExpanding = !expandedBrandIds.has(brandId);
    setExpandedBrandIds((prev) => {
      const next = new Set(prev);
      if (next.has(brandId)) {
        next.delete(brandId);
      } else {
        next.add(brandId);
      }
      return next;
    });
    if (!isExpanding) {
      // collapsing — clear note editor if open for this brand
      if (expandedKey?.startsWith(`${brandId}__`)) {
        setExpandedKey(null);
        setClientNoteText("");
        setInternalNoteText("");
      }
    } else {
      // expanding — load rows outside the state updater so it always runs
      loadBrandRows(brandId);
    }
  }

  // ── Note editor ───────────────────────────────────────────────────────────

  function toggleNoteEditor(brandId: string, retailerId: string) {
    const key = `${brandId}__${retailerId}`;
    if (expandedKey === key) {
      setExpandedKey(null);
      setClientNoteText("");
      setInternalNoteText("");
    } else {
      setExpandedKey(key);
      setClientNoteText("");
      setInternalNoteText("");
    }
  }

  // 📎 attach control + thumbnail for a note box.
  function noteAttach(visibility: "client" | "internal") {
    const f = noteFile[visibility];
    return (
      <span className="inline-flex min-w-0 items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
        <label title="Attach a file — or drag it onto the box, or paste an image (⌘V)"
          className="flex min-w-0 cursor-pointer items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
          <input type="file" className="hidden"
            onChange={(e) => { const file = e.target.files?.[0] ?? null; setNoteFile((p) => ({ ...p, [visibility]: file })); e.target.value = ""; }} />
          📎 <span className="max-w-[140px] truncate">{f ? f.name : "Attach file"}</span>
        </label>
        <FileThumb file={f} size={26} />
        {f && (
          <button type="button" className="text-xs text-muted-foreground hover:text-foreground"
            onClick={() => setNoteFile((p) => ({ ...p, [visibility]: null }))}>✕</button>
        )}
      </span>
    );
  }

  async function saveNote(brandId: string, retailerId: string, visibility: "client" | "internal") {
    const typed = (visibility === "client" ? clientNoteText : internalNoteText).trim();
    const file = noteFile[visibility];
    if ((!typed && !file) || !userId) return;
    const text = typed || "[Attachment]";
    const key = `${brandId}__${retailerId}`;

    setSaving(visibility);
    setSaveStatus((s) => ({ ...s, [key]: "" }));

    const { data: profileData } = await supabase
      .from("profiles")
      .select("full_name")
      .eq("id", userId)
      .single();
    const senderName = profileData?.full_name ?? null;

    const { data: inserted, error } = await supabase.from("brand_retailer_messages").insert({
      brand_id: brandId,
      retailer_id: retailerId,
      visibility,
      sender_id: userId,
      sender_name: senderName,
      body: text,
    }).select("id").single();

    if (error || !inserted) { setSaving(null); setSaveStatus((s) => ({ ...s, [key]: error?.message ?? "Couldn't save." })); return; }

    // Attach the file to the message, the same way the retailer card does.
    if (file) {
      const filePath = messageAttachmentPath(brandId, retailerId, file.name);
      const { error: upErr } = await supabase.storage.from("brand-message-attachments").upload(filePath, file);
      if (upErr) {
        setSaveStatus((s) => ({ ...s, [key]: `Saved, but the file didn't upload: ${upErr.message}` }));
      } else {
        await supabase.from("brand_retailer_attachments").insert({
          brand_id: brandId,
          retailer_id: retailerId,
          message_id: (inserted as { id: string }).id,
          visibility,
          bucket_name: "brand-message-attachments",
          storage_path: filePath,
          file_name: file.name,
          mime_type: file.type || null,
          file_size: file.size,
          uploaded_by_user_id: userId,
        });
      }
      setNoteFile((f) => ({ ...f, [visibility]: null }));
    }

    setSaving(null);

    if (visibility === "client") setClientNoteText("");
    else setInternalNoteText("");

    if (visibility === "client") {
      try {
        const bName = brandSummaries.find((b) => b.id === brandId)?.name ?? "Brand";
        const rRow = brandRows[brandId]?.find((r) => r.retailerId === retailerId);
        const rName = rRow?.banner?.trim() || "Retailer";
        const { data: brandData } = await supabase
          .from("brands").select("message_notifications_enabled").eq("id", brandId).maybeSingle();
        const notificationsEnabled =
          (brandData as { message_notifications_enabled: boolean | null } | null)
            ?.message_notifications_enabled ?? false;
        if (notificationsEnabled) {
          const { data: clientEmailRows } = await supabase.rpc("get_brand_client_emails", { p_brand_id: brandId });
          const recipients = ((clientEmailRows ?? []) as { email: string }[]).map((r) => r.email).filter(Boolean);
          if (recipients.length > 0) {
            await fetch("/api/send-client-email", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                brand_name: bName,
                retailer_name: rName,
                message_body: text,
                recipients,
                actor_name: senderName,
                event_type: "message",
                brand_id: brandId,
                retailer_id: retailerId,
              }),
            });
          }
        }
      } catch (emailErr) {
        console.error("Email notification failed", emailErr);
      }
    }

    // Auto-stamp date worked (silent — no extra UI feedback)
    const today = new Date().toISOString().split("T")[0];
    supabase.from("brand_date_worked").insert({
      brand_id: brandId,
      rep_id: userId,
      retailer_id: retailerId,
      worked_at: today,
    }).then(({ error: stampErr }) => {
      if (!stampErr) {
        setWorkedEntries((prev) => [...prev, { brand_id: brandId, rep_id: userId!, retailer_id: retailerId, worked_at: today }]);
      }
    });

    setBrandRows((s) => { const next = { ...s }; delete next[brandId]; return next; });
    loadBrandRows(brandId);
  }

  async function saveBoardTask(brandId: string, retailerId: string) {
    if (!taskForm.title.trim() || !userId) return;
    setTaskSaving(true);
    try {
      await fetch("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: taskForm.title.trim(),
          notes: taskForm.notes || null,
          due_date: taskForm.due_date || null,
          assigned_to: taskForm.assigned_to || userId,
          created_by: userId,
          brand_id: brandId,
          retailer_id: retailerId,
        }),
      });
      setTaskFormKey(null);
      setTaskForm({ title: "", notes: "", due_date: "", assigned_to: "" });
    } finally {
      setTaskSaving(false);
    }
  }

  async function saveSubmission(brandId: string, retailerId: string) {
    if (!userId) return;
    const key = `${brandId}__${retailerId}`;
    const submitted_at = submissionForm.submitted_at || new Date().toISOString().split("T")[0];
    const category = submissionForm.category.trim() || "General";
    const notes = submissionForm.notes.trim() || null;

    setSubmissionSaving(true);
    const { data, error } = await supabase
      .from("submissions")
      .insert({
        brand_id: brandId,
        retailer_id: retailerId,
        category,
        submitted_at,
        notes,
        created_by: userId,
      })
      .select("id, brand_id, retailer_id, category, submitted_at, notes, created_by, created_at")
      .single();
    setSubmissionSaving(false);

    if (error) {
      if (errorToastTimer.current) clearTimeout(errorToastTimer.current);
      setErrorToast("Failed to log submission.");
      errorToastTimer.current = setTimeout(() => setErrorToast(null), 4000);
      return;
    }

    setSubmissionsByKey((s) => ({
      ...s,
      [key]: [data as Submission, ...(s[key] ?? [])],
    }));
    setSubmissionFormOpen(false);
    setSubmissionForm({ submitted_at: "", category: "", notes: "" });
  }

  // ── Inline status update ──────────────────────────────────────────────────

  async function updateStatus(timingId: string, prevStatus: string, newStatus: string) {
    if (newStatus === prevStatus) return;

    setStatusOverrides((s) => ({ ...s, [timingId]: newStatus }));
    setStatusSaving((s) => ({ ...s, [timingId]: true }));

    const { error } = await supabase
      .from("brand_retailer_timing")
      .update({ account_status: newStatus })
      .eq("id", timingId);

    setStatusSaving((s) => ({ ...s, [timingId]: false }));

    if (error) {
      setStatusOverrides((s) => ({ ...s, [timingId]: prevStatus }));
      if (errorToastTimer.current) clearTimeout(errorToastTimer.current);
      setErrorToast("Failed to update status. You may not have permission.");
      errorToastTimer.current = setTimeout(() => setErrorToast(null), 4000);
    }
  }

  // ── Category timing override (brand_retailer_category_timing) ───────────

  async function saveCatTiming(
    key: string,  // CatDateEntry.key — used for state tracking
    brandId: string,
    retailerId: string,
    category: string,
    reviewDate: string,
    resetDate: string
  ) {
    setCatTimingSaving((s) => ({ ...s, [key]: true }));
    const { error } = await supabase
      .from("brand_retailer_category_timing")
      .upsert(
        {
          brand_id: brandId,
          retailer_id: retailerId,
          category,
          category_review_date: reviewDate || null,
          reset_date: resetDate || null,
          dismissed_at: null, // saving dates again brings a dismissed review back
        },
        { onConflict: "brand_id,retailer_id,category" }
      );
    setCatTimingSaving((s) => ({ ...s, [key]: false }));
    if (!error) {
      setBrandRows((prev) => {
        const updated: typeof prev = {};
        for (const bid of Object.keys(prev)) {
          updated[bid] = prev[bid].map((row) => ({
            ...row,
            catDateEntries: row.catDateEntries.map((entry) => {
              if (entry.key !== key) return entry;
              return {
                ...entry,
                manualReviewDate: reviewDate || null,
                manualResetDate: resetDate || null,
              };
            }),
          }));
        }
        return updated;
      });
      setCatTimingOverrideActive((s) => { const n = { ...s }; delete n[key]; return n; });
      setCatTimingDateEdits((s) => { const n = { ...s }; delete n[key]; return n; });
    } else {
      if (errorToastTimer.current) clearTimeout(errorToastTimer.current);
      setErrorToast("Failed to save review date.");
      errorToastTimer.current = setTimeout(() => setErrorToast(null), 4000);
    }
  }

  // ── Date Worked ───────────────────────────────────────────────────────────

  async function snoozeRetailer(brandId: string, retailerId: string) {
    if (!userId) return;
    const snoozeKey = `${brandId}__${retailerId}`;
    setSnoozeSaving((s) => ({ ...s, [snoozeKey]: true }));
    const today = new Date().toISOString().split("T")[0];
    const { error } = await supabase.from("brand_date_worked").insert({
      brand_id: brandId,
      rep_id: userId,
      retailer_id: retailerId,
      worked_at: today,
    });
    if (!error) {
      setWorkedEntries((prev) => [...prev, { brand_id: brandId, rep_id: userId!, retailer_id: retailerId, worked_at: today }]);
    }
    setSnoozeSaving((s) => ({ ...s, [snoozeKey]: false }));
  }


  // ── Filter ────────────────────────────────────────────────────────────────

  // Per-retailer activity clock: brand×retailer → epoch ms of the OWNING rep's
  // most recent touch = MAX(brand_date_worked, client message) for that owner.
  // Null when the owning rep has no recorded activity on this account.
  // Note: brand-level brand_date_worked entries (null retailer_id) are not
  // included here — they don't map to a specific account.
  const perRetailerClockMap = useMemo<Map<string, number | null>>(() => {
    // Build brand×retailer×rep → max worked_at epoch
    const workedMax = new Map<string, number>();
    for (const e of workedEntries) {
      if (!e.retailer_id) continue;
      const epoch = toEpoch(e.worked_at);
      if (epoch === null) continue;
      const k = `${e.brand_id}:${e.retailer_id}:${e.rep_id}`;
      const cur = workedMax.get(k);
      if (cur === undefined || epoch > cur) workedMax.set(k, epoch);
    }

    const map = new Map<string, number | null>();
    for (const [brandId, rows] of Object.entries(timingByBrand)) {
      for (const t of rows) {
        const key = `${brandId}:${t.retailer_id}`;
        if (map.has(key)) continue; // dedupe — multiple timing rows per retailer
        const ownerRepId = retailerRepMap[t.retailer_id];
        if (!ownerRepId) { map.set(key, null); continue; }
        const workedEpoch = workedMax.get(`${brandId}:${t.retailer_id}:${ownerRepId}`) ?? null;
        const msgStr = msgByBrandRetailerSenderMap[brandId]?.[t.retailer_id]?.[ownerRepId] ?? null;
        const msgEpoch = toEpoch(msgStr);
        const clock =
          workedEpoch !== null && msgEpoch !== null ? Math.max(workedEpoch, msgEpoch)
          : workedEpoch !== null ? workedEpoch
          : msgEpoch;
        map.set(key, clock);
      }
    }
    return map;
  }, [workedEntries, timingByBrand, retailerRepMap, msgByBrandRetailerSenderMap]);

  // Per-brand rollup of per-retailer clocks, mode-aware.
  // Excludes not_a_target_account and retailer_declined from all clock math
  // (those are parked by decision, not neglect).
  // touchedCount/untouchedCount drive the specific-rep tier sort.
  // oldestEpoch: min of non-null clocks (all-reps sort).
  // newestEpoch: max clock (tier-1/all-reps badge).
  const INACTIVE_STATUSES = new Set(["not_a_target_account", "retailer_declined"]);
  const activityByBrand = useMemo<Record<string, { newestEpoch: number | null; oldestEpoch: number | null; touchedCount: number; untouchedCount: number }>>(() => {
    const teamIds = repFilter === MY_TEAM
      ? new Set(MANAGER_MAP[userId ?? ""] ?? [])
      : null;
    const ownerMatches = (repOwnerId: string | undefined): boolean =>
      repFilter === MY_TEAM
        ? !!repOwnerId && teamIds!.has(repOwnerId)
        : repFilter
          ? repOwnerId === repFilter
          : true;

    const result: Record<string, { newestEpoch: number | null; oldestEpoch: number | null; touchedCount: number; untouchedCount: number }> = {};
    for (const brand of brandSummaries) {
      const ownedRetailerIds = [...new Set(
        (timingByBrand[brand.id] ?? [])
          .filter((t) => !INACTIVE_STATUSES.has(t.account_status))
          .map((t) => t.retailer_id)
          .filter((rid) => ownerMatches(retailerRepMap[rid]))
      )];

      let newestEpoch: number | null = null;
      let oldestEpoch: number | null = null;
      let touchedCount = 0;
      let untouchedCount = 0;

      for (const rid of ownedRetailerIds) {
        const clock = perRetailerClockMap.get(`${brand.id}:${rid}`) ?? null;
        if (clock === null) {
          untouchedCount++;
        } else {
          touchedCount++;
          if (newestEpoch === null || clock > newestEpoch) newestEpoch = clock;
          if (oldestEpoch === null || clock < oldestEpoch) oldestEpoch = clock;
        }
      }

      result[brand.id] = {
        newestEpoch,
        oldestEpoch,
        touchedCount,
        untouchedCount,
      };
    }
    return result;
  }, [brandSummaries, perRetailerClockMap, repFilter, userId, timingByBrand, retailerRepMap]);

  // Retailers that count for the current rep scope (all / my team / one rep).
  const retailerInScope = (retailerId: string) => {
    if (repFilter === MY_TEAM) return new Set(MANAGER_MAP[userId ?? ""] ?? []).has(retailerRepMap[retailerId]);
    if (repFilter) return retailerRepMap[retailerId] === repFilter;
    return true;
  };
  const brandMatchesSearch = (b: BrandSummary, q: string) =>
    b.name.toLowerCase().includes(q) ||
    (timingByBrand[b.id] ?? []).some((t) => retailerInScope(t.retailer_id) && (retailerNames[t.retailer_id] ?? "").toLowerCase().includes(q));

  const filteredSummaries = useMemo(() => {
    let result = brandSummaries;
    if (brandSet.size) result = result.filter((b) => brandSet.has(b.id));
    if (retailerSet.size) result = result.filter((b) => (timingByBrand[b.id] ?? []).some((t) => retailerSet.has(t.retailer_id)));
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      result = result.filter((b) => brandMatchesSearch(b, q));
    }
    if (repFilter === MY_TEAM) {
      const teamIds = new Set(MANAGER_MAP[userId ?? ""] ?? []);
      result = result.filter((b) => {
        const brandTiming = timingByBrand[b.id] ?? [];
        return brandTiming.some((t) => teamIds.has(retailerRepMap[t.retailer_id]));
      });
    } else if (repFilter) {
      result = result.filter((b) => {
        const brandTiming = timingByBrand[b.id] ?? [];
        return brandTiming.some((t) => retailerRepMap[t.retailer_id] === repFilter);
      });
    }
    // Specific rep — 4-tier sort (most needs-attention at top):
    //   Tier 0: untouched in-scope accounts, none touched → red "No Activity" (top)
    //   Tier 1: some touched, some untouched → sort by newestEpoch ASC (oldest last-touch first)
    //   Tier 2: all in-scope accounts touched → sort by oldestEpoch ASC (weakest link first)
    //   Tier 3: zero in-scope accounts (all owned are parked) → gray "Not a target" (bottom)
    // All reps / MY_TEAM — oldestEpoch ascending, null at top, name tiebreak.
    const specificRep = !!(repFilter && repFilter !== MY_TEAM);
    result = [...result].sort((a, b) => {
      const aD = activityByBrand[a.id] ?? { newestEpoch: null, oldestEpoch: null, touchedCount: 0, untouchedCount: 0 };
      const bD = activityByBrand[b.id] ?? { newestEpoch: null, oldestEpoch: null, touchedCount: 0, untouchedCount: 0 };
      if (specificRep) {
        const tier = (d: typeof aD) =>
          d.untouchedCount > 0 && d.newestEpoch === null ? 0 :
          d.newestEpoch === null ? 3 :
          d.untouchedCount > 0 ? 1 :
          2;
        const aTier = tier(aD), bTier = tier(bD);
        if (aTier !== bTier) return aTier - bTier;
        if (aTier === 1 && aD.newestEpoch !== bD.newestEpoch) return aD.newestEpoch! - bD.newestEpoch!;
        if (aTier === 2 && aD.oldestEpoch !== bD.oldestEpoch) return aD.oldestEpoch! - bD.oldestEpoch!;
      } else {
        const aE = aD.oldestEpoch ?? null;
        const bE = bD.oldestEpoch ?? null;
        if (aE === null && bE !== null) return -1;
        if (bE === null && aE !== null) return 1;
        if (aE !== null && bE !== null && aE !== bE) return aE - bE;
      }
      return a.name.localeCompare(b.name);
    });
    return result;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [brandSummaries, search, brandSet, retailerSet, retailerNames, repFilter, retailerRepMap, timingByBrand, userId, activityByBrand]);

  // Picker options: brands in the current rep scope; retailers of the picked brand (or all in scope).
  const brandOptions = useMemo(() => brandSummaries
    .filter((b) => !repFilter || (timingByBrand[b.id] ?? []).some((t) => retailerInScope(t.retailer_id)))
    .map((b) => ({ value: b.id, label: b.name })),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [brandSummaries, repFilter, timingByBrand, retailerRepMap, userId]);
  const retailerOptions = useMemo(() => {
    const ids = new Set<string>();
    for (const b of brandSummaries) {
      if (brandSet.size && !brandSet.has(b.id)) continue;
      for (const t of timingByBrand[b.id] ?? []) if (retailerInScope(t.retailer_id)) ids.add(t.retailer_id);
    }
    return [...ids].map((id) => ({ value: id, label: retailerNames[id] ?? "Unknown Retailer" })).sort((a, b) => a.label.localeCompare(b.label));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [brandSummaries, brandSet, timingByBrand, retailerNames, repFilter, retailerRepMap, userId]);

  // Picking a brand or retailer opens the matching brands; clearing both closes them again.
  const prevPickRef = useRef("");
  useEffect(() => {
    if (embedded || (role !== null && role !== "client")) return;
    const pick = `${brandFilter.join(",")}|${retailerFilter.join(",")}`;
    const hadPick = prevPickRef.current !== "" && prevPickRef.current !== "|";
    prevPickRef.current = pick;
    if (brandFilter.length || retailerFilter.length) {
      const ids = filteredSummaries.map((b) => b.id);
      setExpandedBrandIds(new Set(ids));
      ids.forEach((id) => { if (!brandRows[id]) loadBrandRows(id); });
    } else if (hadPick) {
      setExpandedBrandIds(new Set());
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [brandFilter, retailerFilter]);

  // ── Inbox (embedded) layout ─────────────────────────────────────────────
  // Same badge rules as the full Board's brand rows.
  function brandBadge(brandId: string) {
    const { newestEpoch = null, oldestEpoch = null, untouchedCount = 0 } = activityByBrand[brandId] ?? {};
    const isSpecificRep = !!(repFilter && repFilter !== MY_TEAM);
    if (isSpecificRep && newestEpoch === null && untouchedCount === 0) return { label: "Not a target", bg: "#94a3b8", fg: "#fff" };
    const epoch = isSpecificRep ? (newestEpoch === null ? null : untouchedCount > 0 ? newestEpoch : oldestEpoch) : newestEpoch;
    return workedBadge(epoch != null ? new Date(epoch).toISOString() : null);
  }

  function openBrandPanel(brandId: string) {
    setPanelBrandId(brandId);
    setPanelRetailerSearch("");
    if (!brandRows[brandId]) loadBrandRows(brandId);
  }

  // Team members get the card layout on /board too; clients keep the expanded list below.
  const cardLayout = embedded || role === "admin" || role === "rep";
  const BRAND_PREVIEW = 4; // Inbox tab only; /board lists every brand
  const narrowed = !!(search.trim() || brandFilter.length || retailerFilter.length);
  const shownBrands = !embedded || narrowed || showAllBrands ? filteredSummaries : filteredSummaries.slice(0, BRAND_PREVIEW);

  const embeddedView = loading ? (
    <p style={{ color: "var(--muted-foreground)" }}>Loading…</p>
  ) : filteredSummaries.length === 0 ? (
    <p style={{ color: "var(--muted-foreground)" }}>{narrowed ? "No brands match your search or filter." : embedded ? "No brands with your retailers yet." : "No retailer data found."}</p>
  ) : (
    <div className="space-y-2">
      <style>{`@keyframes boardPanelIn { from { transform: translateX(100%); } to { transform: translateX(0); } }`}</style>
      <div className={`grid grid-cols-1 gap-2 sm:grid-cols-2 ${embedded ? "" : "lg:grid-cols-3"}`}>
        {shownBrands.map((brand) => {
          const badge = brandBadge(brand.id);
          const mine = (timingByBrand[brand.id] ?? []).filter((t) => retailerInScope(t.retailer_id));
          const myRetailers = new Set(mine.map((t) => t.retailer_id)).size;
          return (
            <button
              key={brand.id}
              type="button"
              onClick={() => openBrandPanel(brand.id)}
              className="flex items-center justify-between gap-3 rounded-lg px-3 py-2.5 text-left transition hover:brightness-110"
              style={{ background: "#123b52", color: "#fff", borderLeft: "4px solid #78f5cd" }}
            >
              <div className="min-w-0">
                <div className="truncate font-semibold">{brand.name}</div>
                <div className="mt-0.5 text-[11px]" style={{ color: "#cfe9e1" }}>
                  {myRetailers} retailer{myRetailers !== 1 ? "s" : ""}
                  {brand.tier ? ` · Tier ${brand.tier}` : ""}
                  {brand.brand_status === "Inactive" ? " · Inactive" : ""}
                </div>
              </div>
              <span className="shrink-0 rounded px-2 py-0.5 text-[11px] font-medium" style={{ background: badge.bg, color: badge.fg }}>{badge.label}</span>
            </button>
          );
        })}
      </div>
      {embedded && !narrowed && filteredSummaries.length > BRAND_PREVIEW && (
        <button type="button" onClick={() => setShowAllBrands((v) => !v)} className="text-xs font-semibold underline" style={{ color: "#123b52" }}>
          {showAllBrands ? "Show fewer" : `Show all ${filteredSummaries.length} brands`}
        </button>
      )}

      {/* Retailers side panel (the edit panel opens on top of it) */}
      {panelBrandId && (() => {
        const brand = brandSummaries.find((b) => b.id === panelBrandId);
        if (!brand) return null;
        const raw = brandRows[brand.id] ?? null;
        const sq = search.trim().toLowerCase();
        const pq = panelRetailerSearch.trim().toLowerCase();
        const scoped = raw === null ? null : raw.filter((r) =>
          retailerInScope(r.retailerId) &&
          (!retailerSet.size || retailerSet.has(r.retailerId)) &&
          (!sq || brand.name.toLowerCase().includes(sq) || r.banner.toLowerCase().includes(sq)));
        // Panel search box: retailer name or category.
        const rows = scoped === null ? null : !pq ? scoped : scoped.filter((r) =>
          r.banner.toLowerCase().includes(pq) ||
          r.categories.some((c) => (c.universal_category ?? "").toLowerCase().includes(pq)));
        return (
          <div className="fixed inset-0 z-40 flex justify-end bg-black/30" onClick={() => { setPanelBrandId(null); setExpandedKey(null); }}>
            <div role="dialog" aria-label={`${brand.name} retailers`}
              className="h-full w-full max-w-xl overflow-y-auto shadow-2xl"
              style={{ background: "var(--background)", animation: "boardPanelIn 180ms ease-out" }}
              onClick={(e) => e.stopPropagation()}>
              <div className="sticky top-0 z-10 flex items-center justify-between gap-3 px-4 py-3" style={{ background: "#123b52", borderBottom: "3px solid #78f5cd" }}>
                <div className="min-w-0">
                  <div className="truncate text-sm font-semibold text-white">{brand.name}</div>
                  <div className="text-[11px]" style={{ color: "#cfe9e1" }}>{rows ? `${rows.length}${pq && scoped ? ` of ${scoped.length}` : ""} retailer${(scoped?.length ?? rows.length) !== 1 ? "s" : ""}` : "Loading…"} · click one to edit</div>
                </div>
                <div className="flex shrink-0 items-center gap-3">
                  <Link href={`/brands/${brand.id}`} className="text-[11px] font-semibold underline" style={{ color: "#78f5cd" }}>Open brand →</Link>
                  <button type="button" aria-label="Close" onClick={() => { setPanelBrandId(null); setExpandedKey(null); }} className="text-base leading-none text-white/80 hover:text-white">✕</button>
                </div>
              </div>
              <div className="space-y-1.5 p-3">
                {scoped !== null && scoped.length > 0 && (
                  <div className="sticky top-[60px] z-[5] -mx-3 -mt-3 mb-1 px-3 pb-2 pt-3" style={{ background: "var(--background)" }}>
                    <div className="relative">
                      <svg className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#64748b" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
                      <input
                        type="text"
                        autoFocus
                        value={panelRetailerSearch}
                        onChange={(e) => setPanelRetailerSearch(e.target.value)}
                        placeholder={`Search ${scoped.length} retailer${scoped.length !== 1 ? "s" : ""} or category…`}
                        className="w-full rounded-lg py-2 pl-8 pr-8 text-sm focus:outline-none focus:ring-2 focus:ring-[#78f5cd]"
                        style={{ border: "1px solid var(--border)", background: "var(--card)", color: "var(--foreground)" }}
                      />
                      {panelRetailerSearch && (
                        <button type="button" aria-label="Clear search" onClick={() => setPanelRetailerSearch("")}
                          className="absolute right-2 top-1/2 -translate-y-1/2 text-sm" style={{ color: "var(--muted-foreground)" }}>✕</button>
                      )}
                    </div>
                  </div>
                )}
                {rows === null || loadingBrand[brand.id] ? (
                  <p style={{ color: "var(--muted-foreground)" }}>Loading retailers…</p>
                ) : rows.length === 0 ? (
                  <p className="italic" style={{ color: "var(--muted-foreground)" }}>{pq ? "No retailers match your search." : "No retailers for this brand."}</p>
                ) : rows.map((row) => {
                  const primary = statusOverrides[row.categories[0]?.timingId] ?? row.categories[0]?.accountStatus ?? "";
                  const clock = perRetailerClockMap.get(`${brand.id}:${row.retailerId}`) ?? null;
                  const active = expandedKey === `${brand.id}__${row.retailerId}`;
                  return (
                    <button key={row.retailerId} type="button" onClick={() => toggleNoteEditor(brand.id, row.retailerId)}
                      className="w-full rounded-lg px-3 py-2 text-left transition hover:bg-[#f1f7f6]"
                      style={{ border: "1px solid var(--border)", borderLeft: `4px solid ${statusLeftBorderColor(primary)}`, background: active ? "#e8f1ef" : "var(--card)" }}>
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate font-semibold" style={{ color: "#123b52" }}>{row.banner}</span>
                        <span className="shrink-0 text-[11px]" style={{ color: "var(--muted-foreground)" }}>{relativeTime(clock != null ? new Date(clock).toISOString() : null)}</span>
                      </div>
                      <div className="mt-1 flex flex-wrap gap-1">
                        {row.categories.map((cat) => {
                          const st = statusOverrides[cat.timingId] ?? cat.accountStatus;
                          return (
                            <span key={cat.timingId} className="rounded-full px-2 py-0.5 text-[11px] font-medium" style={{ background: statusPillBg(st), color: statusPillFg(st) }}>
                              {cat.universal_category ? `${cat.universal_category} · ${statusShortLabel(st)}` : statusShortLabel(st)}
                            </span>
                          );
                        })}
                      </div>
                      {row.latestClientNote && (
                        <div className="mt-1 line-clamp-1 text-[11px]" style={{ color: "var(--muted-foreground)" }}>{noteText(row.latestClientNote, row.latestClientNoteId)}</div>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );

  // ── Render ────────────────────────────────────────────────────────────────

  return (
    <div className={embedded
      ? "space-y-3 text-xs [&_.text-sm]:!text-xs [&_.text-xs]:!text-[11px] [&_.text-base]:!text-sm [&_.text-lg]:!text-base"
      : "p-6 space-y-5 min-h-screen"}>
      {/* Error toast */}
      {errorToast && (
        <div
          className="fixed bottom-5 right-5 z-50 rounded-lg px-4 py-3 text-sm font-medium shadow-lg"
          style={{ background: "#fee2e2", color: "#991b1b", border: "1px solid #fca5a5" }}
        >
          {errorToast}
        </div>
      )}

      {!embedded && <div>
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-3xl font-bold" style={{ color: "var(--foreground)" }}>
            {role === "client"
              ? (brandSummaries.length === 1 ? brandSummaries[0].name : "My Board")
              : "All Brands Board"}
          </h1>
          {/* Cost of Business: one note per retailer, shared by every brand (team only). */}
          {(role === "admin" || role === "rep") && <CostOfBusinessBoardButton />}
        </div>
        {role !== "client" && (
          <p className="mt-1 text-sm" style={{ color: "var(--muted-foreground)" }}>
            Click a brand to see its retailers · click a retailer to edit it.
          </p>
        )}
      </div>}

      {/* Filter row — hidden for client users */}
      {role !== "client" && (
      <div className="flex flex-wrap items-center gap-3">
        {/* Filters: one visible, searchable picker per filter (empty = all) */}
        {(() => {
          const pickStyle = (active: boolean): React.CSSProperties => ({
            border: `1px solid ${active ? "#123b52" : "var(--border)"}`,
            background: active ? "#CCFBF1" : "var(--card)",
            color: "#123b52",
            fontWeight: active ? 600 : 400,
          });
          const pickCls = "h-9 w-48 rounded-lg px-3 text-sm focus:outline-none focus:ring-2 focus:ring-[#78f5cd]";
          return (
            <>
              {!lockedRepId && (
                <Combobox
                  options={[
                    ...(userId && MANAGER_MAP[userId] ? [{ value: MY_TEAM, label: "My Team" }] : []),
                    ...reps.map((r) => ({ value: r.id, label: r.full_name ?? r.id })),
                  ]}
                  value={repFilter}
                  placeholder="All reps"
                  emptyText="No reps"
                  inputClassName={pickCls}
                  inputStyle={pickStyle(!!repFilter)}
                  onSelect={(v) => { setRepFilter(v); setBrandFilter([]); setRetailerFilter([]); }}
                />
              )}
              <MultiPicker
                options={brandOptions}
                values={brandFilter}
                noun="brand"
                placeholder="All brands"
                className={pickCls}
                buttonStyle={pickStyle(brandFilter.length > 0)}
                onChange={(v) => {
                  setBrandFilter(v);
                  // Drop picked retailers that none of the picked brands carry.
                  if (v.length && retailerFilter.length) {
                    const keep = new Set(v.flatMap((bid) => (timingByBrand[bid] ?? []).map((t) => t.retailer_id)));
                    setRetailerFilter((cur) => cur.filter((rid) => keep.has(rid)));
                  }
                }}
              />
              {!embedded && (
                <MultiPicker
                  options={retailerOptions}
                  values={retailerFilter}
                  noun="retailer"
                  placeholder="All retailers"
                  className={pickCls}
                  buttonStyle={pickStyle(retailerFilter.length > 0)}
                  onChange={setRetailerFilter}
                />
              )}
            </>
          );
        })()}

        <input
          type="text"
          placeholder={embedded ? "Search brands…" : "Search brands or retailers…"}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="w-full max-w-sm rounded-lg px-4 py-2 text-sm focus:outline-none focus:ring-2"
          style={{ border: "1px solid var(--border)", background: "var(--card)", color: "var(--foreground)" }}
        />

      </div>
      )} {/* end role !== "client" filter row */}

      {/* What's filtered: one removable chip per active filter */}
      {role !== "client" && (brandFilter.length > 0 || retailerFilter.length > 0 || search.trim() || (!lockedRepId && repFilter)) && (() => {
        const chip = (label: string, value: string, clear: () => void, key = label) => (
          <span key={key} className="inline-flex items-center gap-1.5 rounded-full py-1 pl-3 pr-1.5 text-xs font-medium"
            style={{ background: "#CCFBF1", color: "#123b52", border: "1px solid #78f5cd" }}>
            <span className="opacity-70">{label}:</span>
            <span className="max-w-[220px] truncate font-semibold">{value}</span>
            <button type="button" aria-label={`Remove ${label} filter`} onClick={clear}
              className="flex h-4 w-4 items-center justify-center rounded-full text-[10px] hover:bg-[#123b52] hover:text-white">✕</button>
          </span>
        );
        return (
          <div className="flex flex-wrap items-center gap-2">
            {!lockedRepId && repFilter && chip("Rep", repFilter === MY_TEAM ? "My Team" : reps.find((r) => r.id === repFilter)?.full_name ?? "—", () => setRepFilter(""))}
            {brandFilter.map((id) => chip("Brand", brandSummaries.find((b) => b.id === id)?.name ?? "—", () => setBrandFilter((cur) => cur.filter((x) => x !== id)), `b-${id}`))}
            {retailerFilter.map((id) => chip("Retailer", retailerNames[id] ?? "—", () => setRetailerFilter((cur) => cur.filter((x) => x !== id)), `r-${id}`))}
            {search.trim() && chip("Search", `“${search.trim()}”`, () => setSearch(""))}
            <button type="button" className="text-xs underline" style={{ color: "var(--muted-foreground)" }}
              onClick={() => { setBrandFilter([]); setRetailerFilter([]); setSearch(""); if (!lockedRepId) setRepFilter(""); }}>
              Clear all
            </button>
            <span className="text-xs" style={{ color: "var(--muted-foreground)" }}>
              {filteredSummaries.length} brand{filteredSummaries.length !== 1 ? "s" : ""}
            </span>
          </div>
        );
      })()}


      {error && <p className="text-sm text-red-600">{error}</p>}

      {cardLayout ? embeddedView : loading ? (
        <p className="text-sm" style={{ color: "var(--muted-foreground)" }}>Loading…</p>
      ) : filteredSummaries.length === 0 ? (
        <p className="text-sm" style={{ color: "var(--muted-foreground)" }}>
          {search || brandFilter.length || retailerFilter.length ? "No brands match your search or filters." : "No retailer data found."}
        </p>
      ) : (
        <div className="space-y-2">
          {filteredSummaries.map((brand) => {
            const isOpen = expandedBrandIds.has(brand.id);
            // Badge = newest per-retailer clock across the brand's owned accounts.
            // Badge epoch — must match the sort key so the visible age and order agree.
            // Specific rep:
            // Specific rep: badge matches the tier sort key.
            //   Tier 0 (none touched) → null → "No Activity"
            //   Tier 1 (some untouched) → newestEpoch (last-touch date)
            //   Tier 2 (all touched) → oldestEpoch (weakest-link date)
            // All reps / MY_TEAM: always newestEpoch.
            const { newestEpoch = null, oldestEpoch = null, untouchedCount = 0 } = activityByBrand[brand.id] ?? {};
            const isSpecificRep = !!(repFilter && repFilter !== MY_TEAM);
            const isParked = isSpecificRep && newestEpoch === null && untouchedCount === 0;
            const badgeEpoch = isSpecificRep
              ? (newestEpoch === null ? null : untouchedCount > 0 ? newestEpoch : oldestEpoch)
              : newestEpoch;
            const badge = isParked
              ? { label: "Not a target", bg: "#94a3b8", fg: "#fff" }
              : workedBadge(badgeEpoch != null ? new Date(badgeEpoch).toISOString() : null);

            const rawRows = brandRows[brand.id] ?? null;
            const rowsByRep = rawRows === null
              ? null
              : repFilter === MY_TEAM
                ? (() => {
                    const teamIds = new Set(MANAGER_MAP[userId ?? ""] ?? []);
                    return rawRows.filter((r) => teamIds.has(retailerRepMap[r.retailerId]));
                  })()
                : repFilter
                  ? rawRows.filter((r) => retailerRepMap[r.retailerId] === repFilter)
                  : rawRows;
            const sq = search.trim().toLowerCase();
            const rows = rowsByRep === null ? null : rowsByRep.filter((r) =>
              (!retailerSet.size || retailerSet.has(r.retailerId)) &&
              // Search: a brand-name match shows all its retailers; otherwise only matching retailers.
              (!sq || brand.name.toLowerCase().includes(sq) || r.banner.toLowerCase().includes(sq)));
            const isFetching = loadingBrand[brand.id] ?? false;

            // Client-only: derive filtered + sorted rows. Non-client roles pass through unchanged.
            const statusFilterVal = role === "client" ? (clientStatusFilter[brand.id] ?? "") : "";
            const activitySortDir = role === "client" ? (clientActivitySort[brand.id] ?? "newest") : "newest";
            const displayRows: BoardRetailerRow[] = (() => {
              if (!rows || role !== "client") return rows ?? [];
              let r = rows;
              if (statusFilterVal) {
                r = r.filter((row) =>
                  row.categories.some((cat) => {
                    const s = statusOverrides[cat.timingId] ?? cat.accountStatus;
                    return s === statusFilterVal;
                  })
                );
              }
              return [...r].sort((a, b) => {
                const aE = perRetailerClockMap.get(`${brand.id}:${a.retailerId}`) ?? null;
                const bE = perRetailerClockMap.get(`${brand.id}:${b.retailerId}`) ?? null;
                if (aE === null && bE === null) return a.banner.localeCompare(b.banner);
                if (aE === null) return 1;
                if (bE === null) return -1;
                return activitySortDir === "newest" ? bE - aE : aE - bE;
              });
            })();

            return (
              <div
                key={brand.id}
                className="rounded-xl overflow-hidden"
                style={{ border: "1px solid var(--border)" }}
              >
                {/* ── Collapsed summary row ── */}
                <button
                  type="button"
                  className="w-full flex items-center justify-between px-4 py-3 text-left"
                  style={{
                    background: isOpen ? "var(--accent)" : "var(--muted)",
                    cursor: "pointer",
                  }}
                  onClick={() => toggleBrand(brand.id)}
                >
                  <div className="flex items-center gap-4 min-w-0 flex-wrap">
                    <span className="font-semibold text-sm truncate" style={{ color: "var(--foreground)" }}>
                      {brand.name}
                    </span>
                    <span className="text-xs shrink-0" style={{ color: "var(--muted-foreground)" }}>
                      {brand.retailerCount} retailer{brand.retailerCount !== 1 ? "s" : ""}
                    </span>
                    {/* Internal roster badge — lead/tier/status, admin+rep only, never shown to clients */}
                    {((role as Role) === "admin" || (role as Role) === "rep") && (brand.tier || brand.brand_status === "Inactive") && (
                      brand.brand_status === "Inactive" ? (
                        <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded shrink-0"
                          style={{ background: "#fecaca", color: "#991b1b" }}>
                          Inactive
                        </span>
                      ) : brand.tier ? (
                        <span className="text-[10px] px-1.5 py-0.5 rounded shrink-0"
                          style={{ background: "var(--muted)", color: "var(--muted-foreground)" }}>
                          Tier {brand.tier}
                          {brand.cultivate_lead ? ` · ${brand.cultivate_lead}` : ""}
                        </span>
                      ) : null
                    )}
                    {/* Staleness badge — shows in every mode. Hidden for clients
                        so it doesn't show up on /board for brand owners. */}
                    {role !== "client" && (
                      <span
                        className="text-xs font-medium rounded px-2 py-0.5 shrink-0"
                        style={{ background: badge.bg, color: badge.fg }}
                      >
                        {badge.label}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-3 shrink-0 ml-4">
                    <Link
                      href={`/brands/${brand.id}`}
                      className="text-xs underline"
                      style={{ color: "var(--muted-foreground)" }}
                      onClick={(e) => e.stopPropagation()}
                    >
                      Open brand dashboard →
                    </Link>
                    <span style={{ color: "var(--muted-foreground)", fontSize: "0.65rem" }}>
                      {isOpen ? "▲" : "▼"}
                    </span>
                  </div>
                </button>

                {/* ── Expanded retailer table ── */}
                {isOpen && (
                  isFetching || rows === null ? (
                    <div
                      className="px-4 py-3 text-sm"
                      style={{ borderTop: "1px solid var(--border)", color: "var(--muted-foreground)" }}
                    >
                      Loading retailers…
                    </div>
                  ) : rows.length === 0 ? (
                    <div
                      className="px-4 py-3 text-sm italic"
                      style={{ borderTop: "1px solid var(--border)", color: "var(--muted-foreground)" }}
                    >
                      No retailers added yet.
                    </div>
                  ) : (
                    <>
                      {role === "client" && (
                        <div
                          className="flex items-center gap-3 px-4 py-2"
                          style={{ borderTop: "1px solid var(--border)", background: "var(--card)" }}
                        >
                          <select
                            value={statusFilterVal}
                            onChange={(e) => setClientStatusFilter((p) => ({ ...p, [brand.id]: e.target.value }))}
                            className="text-xs rounded px-2 py-1"
                            style={{ border: "1px solid var(--border)", background: "var(--muted)", color: "var(--foreground)" }}
                          >
                            <option value="">All statuses</option>
                            <option value="awaiting_submission_opportunity">Awaiting</option>
                            <option value="in_process">In Process</option>
                            <option value="active_maintain_and_grow">Active M&amp;G</option>
                            <option value="working_to_secure_anchor_account">Anchor</option>
                            <option disabled>────────────</option>
                            <option value="retailer_declined">Said No</option>
                            <option value="not_a_target_account">Not Our Target</option>
                          </select>
                          <button
                            type="button"
                            onClick={() => setClientActivitySort((p) => ({
                              ...p,
                              [brand.id]: (p[brand.id] ?? "newest") === "newest" ? "oldest" : "newest",
                            }))}
                            className="text-xs rounded px-2 py-1"
                            style={{ border: "1px solid var(--border)", background: "var(--muted)", color: "var(--foreground)" }}
                          >
                            {activitySortDir === "newest" ? "↓ Newest first" : "↑ Oldest first"}
                          </button>
                        </div>
                      )}
                      {displayRows.length === 0 ? (
                        <div
                          className="px-4 py-3 text-sm italic"
                          style={{ borderTop: "1px solid var(--border)", color: "var(--muted-foreground)" }}
                        >
                          No retailers match the selected filter.
                        </div>
                      ) : (
                    <table className="w-full text-sm" style={{ boxShadow: "0 1px 2px rgba(0,0,0,0.04)" }}>
                      <thead>
                        <tr style={{
                          background: "var(--secondary)",
                          color: "var(--muted-foreground)",
                          borderTop: "1px solid var(--border)",
                        }}>
                          <th className="text-left px-4 py-2 font-medium">Retailer</th>
                          <th className="text-left px-4 py-2 font-medium">Account Status</th>
                          <th className="text-left px-4 py-2 font-medium">Last Activity</th>
                          <th className="text-left px-4 py-2 font-medium">Latest Note</th>
                          <th className="w-8" />
                        </tr>
                      </thead>
                      <tbody>
                        {displayRows.map((row, idx) => {
                          const key = `${brand.id}__${row.retailerId}`;
                          const isNoteOpen = expandedKey === key;
                          const isEven = idx % 2 === 0;
                          // Use primary (first) category's status for the left border color
                          const primaryStatus = statusOverrides[row.categories[0]?.timingId] ?? row.categories[0]?.accountStatus ?? "";
                          return (
                            <>
                              <tr
                                key={key}
                                style={{
                                  background: isNoteOpen
                                    ? "var(--accent)"
                                    : isEven
                                      ? "var(--card)"
                                      : "var(--secondary)",
                                  borderTop: "1px solid var(--border)",
                                  cursor: "pointer",
                                }}
                                onClick={() => toggleNoteEditor(brand.id, row.retailerId)}
                              >
                                {/* Retailer name */}
                                <td
                                  className="px-4 py-2.5 font-medium"
                                  style={{
                                    color: "var(--foreground)",
                                    borderLeft: `4px solid ${statusLeftBorderColor(primaryStatus)}`,
                                  }}
                                >
                                  <Link
                                    href={`/brands/${brand.id}/retailers#retailer-${row.retailerId}`}
                                    className="underline"
                                    style={{ color: "var(--foreground)" }}
                                    onClick={(e) => e.stopPropagation()}
                                  >
                                    {row.banner}
                                  </Link>
                                </td>

                                {/* Category + status pills + soonest review date */}
                                <td className="px-4 py-2.5">
                                  <div className="flex flex-wrap items-center gap-1">
                                    {(() => {
                                      const today = new Date().toISOString().split("T")[0];
                                      // Soonest upcoming review date — manual overrides calendar
                                      const soonest = row.categories
                                        .map((cat) => cat.manualReviewDate ?? cat.calendarReviewDate)
                                        .filter((d): d is string => !!d && d >= today)
                                        .sort()[0] ?? null;
                                      const soonestLabel = formatReviewDate(soonest);
                                      return (
                                        <>
                                          {row.categories.map((cat) => {
                                            const status = statusOverrides[cat.timingId] ?? cat.accountStatus;
                                            const label = cat.universal_category
                                              ? `${cat.universal_category} · ${statusShortLabel(status)}`
                                              : statusShortLabel(status);
                                            return (
                                              <span
                                                key={cat.timingId}
                                                className="inline-block text-xs px-2 py-0.5 rounded-full font-medium whitespace-nowrap"
                                                style={{
                                                  background: statusPillBg(status),
                                                  color: statusPillFg(status),
                                                }}
                                              >
                                                {label}
                                              </span>
                                            );
                                          })}
                                          {soonestLabel && (
                                            <span
                                              className="text-xs whitespace-nowrap px-1.5 py-0.5 rounded"
                                              style={{
                                                color: "var(--muted-foreground)",
                                                background: "var(--secondary)",
                                                border: "1px solid var(--border)",
                                              }}
                                            >
                                              📅 {soonestLabel}
                                            </span>
                                          )}
                                        </>
                                      );
                                    })()}
                                  </div>
                                </td>

                                <td className="px-4 py-2.5" style={{ color: "var(--muted-foreground)" }}>
                                  {(() => {
                                    const e = perRetailerClockMap.get(`${brand.id}:${row.retailerId}`) ?? null;
                                    return relativeTime(e != null ? new Date(e).toISOString() : null);
                                  })()}
                                </td>

                                <td className="px-4 py-2.5 max-w-xs" style={{ color: row.latestClientNote ? "var(--foreground)" : "var(--muted-foreground)" }}>
                                  {row.latestClientNote ? (
                                    <span className="line-clamp-1">
                                      {(() => { const t = noteText(row.latestClientNote, row.latestClientNoteId) ?? ""; return t.length > 80 ? t.slice(0, 80) + "…" : t; })()}
                                    </span>
                                  ) : (
                                    <span className="italic text-xs">No notes yet</span>
                                  )}
                                </td>

                                <td className="px-2 py-2.5 text-right" style={{ color: "var(--muted-foreground)", fontSize: "0.7rem" }}>
                                  {isNoteOpen ? "▲" : "▼"}
                                </td>
                              </tr>

                            </>
                          );
                        })}
                      </tbody>
                    </table>
                      )}
                    </>
                  )
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* ── Retailer editor: slide-in panel from the right ── */}
      {expandedKey && (() => {
        const [pBrandId, pRetailerId] = expandedKey.split("__");
        const brand = brandSummaries.find((b) => b.id === pBrandId);
        const row = (brandRows[pBrandId] ?? []).find((r) => r.retailerId === pRetailerId);
        if (!brand || !row) return null;
        const key = expandedKey;
        return (
          <div className="fixed inset-0 z-50 flex justify-end bg-black/30" onClick={() => toggleNoteEditor(brand.id, row.retailerId)}>
            <div
              role="dialog"
              aria-label={`Edit ${row.banner}`}
              className="h-full w-full max-w-2xl overflow-y-auto shadow-2xl"
              style={{ background: "var(--background)", animation: "boardPanelIn 180ms ease-out" }}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="sticky top-0 z-10 flex items-center justify-between gap-3 px-5 py-3" style={{ background: "#123b52", borderBottom: "3px solid #78f5cd" }}>
                <div className="min-w-0">
                  <div className="truncate text-base font-semibold text-white">{row.banner}</div>
                  <div className="truncate text-xs" style={{ color: "#cfe9e1" }}>{brand.name}</div>
                </div>
                <div className="flex shrink-0 items-center gap-3">
                  <Link href={`/brands/${brand.id}/retailers#retailer-${row.retailerId}`} className="text-xs font-semibold underline" style={{ color: "#78f5cd" }}>
                    Open retailer card →
                  </Link>
                  <button type="button" aria-label="Close" onClick={() => toggleNoteEditor(brand.id, row.retailerId)} className="text-lg leading-none text-white/80 hover:text-white">✕</button>
                </div>
              </div>
              <div className="p-5">
                                    <div className="space-y-3">
                                      {/* Per-category status selects */}
                                      <div className="flex flex-wrap gap-2" onClick={(e) => e.stopPropagation()}>
                                        {row.categories.map((cat) => {
                                          const status = statusOverrides[cat.timingId] ?? cat.accountStatus;
                                          return (
                                            <div key={cat.timingId} className="flex flex-col gap-0.5">
                                              {cat.universal_category && (
                                                <span className="text-xs font-medium" style={{ color: "var(--muted-foreground)" }}>
                                                  {cat.universal_category}
                                                </span>
                                              )}
                                              <select
                                                value={status}
                                                onChange={(e) => { e.stopPropagation(); updateStatus(cat.timingId, status, e.target.value); }}
                                                disabled={statusSaving[cat.timingId]}
                                                className="text-xs rounded px-2 py-1 focus:outline-none focus:ring-1"
                                                style={{
                                                  border: "1px solid var(--border)",
                                                  background: "var(--card)",
                                                  color: "var(--foreground)",
                                                  opacity: statusSaving[cat.timingId] ? 0.6 : 1,
                                                }}
                                              >
                                                {STATUS_OPTIONS.map((opt) => (
                                                  <option key={opt.value} value={opt.value}>{opt.label}</option>
                                                ))}
                                              </select>
                                            </div>
                                          );
                                        })}
                                      </div>

                                      {/* Category review dates */}
                                      {row.catDateEntries.length > 0 && (
                                        <div onClick={(e) => e.stopPropagation()}>
                                          <p className="text-xs font-medium mb-1.5" style={{ color: "var(--muted-foreground)" }}>
                                            Category Review Dates
                                          </p>
                                          <div className="space-y-2">
                                            {row.catDateEntries.map((entry) => {
                                              if (role === "client") {
                                                // Read-only display for clients
                                                const reviewDate = entry.manualReviewDate ?? entry.calendarReviewDate;
                                                const resetDate = entry.manualResetDate ?? entry.calendarResetDate;
                                                return (
                                                  <div key={entry.key} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                                                    <span className="text-xs font-medium shrink-0" style={{ color: "var(--muted-foreground)", minWidth: "6rem" }}>
                                                      {entry.category}
                                                    </span>
                                                    <span className="text-xs" style={{ color: "var(--muted-foreground)" }}>
                                                      {formatReviewDate(reviewDate) ?? "—"}
                                                      {resetDate && ` → Reset ${formatReviewDate(resetDate)}`}
                                                    </span>
                                                  </div>
                                                );
                                              }

                                              // Editable for reps/admins
                                              const isOverrideActive =
                                                catTimingOverrideActive[entry.key] ||
                                                !!entry.manualReviewDate ||
                                                !!entry.manualResetDate;
                                              const edits = catTimingDateEdits[entry.key];
                                              const reviewVal = edits !== undefined ? edits.reviewDate : (entry.manualReviewDate ?? "");
                                              const resetVal = edits !== undefined ? edits.resetDate : (entry.manualResetDate ?? "");
                                              const saving = catTimingSaving[entry.key];
                                              const canSave = !saving && (edits !== undefined || !!entry.manualReviewDate || !!entry.manualResetDate);

                                              return (
                                                <div key={entry.key} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                                                  <span className="text-xs font-medium shrink-0" style={{ color: "var(--muted-foreground)", minWidth: "6rem" }}>
                                                    {entry.category}
                                                  </span>

                                                  {!isOverrideActive && entry.calendarReviewDate ? (
                                                    // Universe date — read-only with Override link
                                                    <span className="text-xs" style={{ color: "var(--muted-foreground)" }}>
                                                      {formatReviewDate(entry.calendarReviewDate)}
                                                      {entry.calendarResetDate && ` → Reset ${formatReviewDate(entry.calendarResetDate)}`}
                                                      <button
                                                        className="ml-2 underline text-xs"
                                                        style={{ color: "var(--muted-foreground)" }}
                                                        onClick={() => {
                                                          setCatTimingOverrideActive((s) => ({ ...s, [entry.key]: true }));
                                                          setCatTimingDateEdits((s) => ({
                                                            ...s,
                                                            [entry.key]: {
                                                              reviewDate: entry.manualReviewDate ?? "",
                                                              resetDate: entry.manualResetDate ?? "",
                                                            },
                                                          }));
                                                        }}
                                                      >
                                                        Override
                                                      </button>
                                                    </span>
                                                  ) : (
                                                    // Editable inputs (no universe date, or override active, or manual date exists)
                                                    <>
                                                      <div className="flex items-center gap-1">
                                                        <span className="text-xs" style={{ color: "var(--muted-foreground)" }}>Review</span>
                                                        <input
                                                          type="date"
                                                          value={reviewVal}
                                                          disabled={saving}
                                                          className="text-xs rounded px-1 py-0.5 focus:outline-none focus:ring-1"
                                                          style={{ border: "1px solid var(--border)", background: "var(--card)", color: "var(--foreground)", opacity: saving ? 0.5 : 1 }}
                                                          onChange={(e) => setCatTimingDateEdits((s) => ({
                                                            ...s,
                                                            [entry.key]: { reviewDate: e.target.value, resetDate: s[entry.key]?.resetDate ?? entry.manualResetDate ?? "" },
                                                          }))}
                                                        />
                                                      </div>
                                                      <div className="flex items-center gap-1">
                                                        <span className="text-xs" style={{ color: "var(--muted-foreground)" }}>Reset</span>
                                                        <input
                                                          type="date"
                                                          value={resetVal}
                                                          disabled={saving}
                                                          className="text-xs rounded px-1 py-0.5 focus:outline-none focus:ring-1"
                                                          style={{ border: "1px solid var(--border)", background: "var(--card)", color: "var(--foreground)", opacity: saving ? 0.5 : 1 }}
                                                          onChange={(e) => setCatTimingDateEdits((s) => ({
                                                            ...s,
                                                            [entry.key]: { reviewDate: s[entry.key]?.reviewDate ?? entry.manualReviewDate ?? "", resetDate: e.target.value },
                                                          }))}
                                                        />
                                                      </div>
                                                      <button
                                                        disabled={!canSave}
                                                        onClick={() => saveCatTiming(entry.key, brand.id, row.retailerId, entry.category, reviewVal, resetVal)}
                                                        className="text-xs px-2 py-0.5 rounded"
                                                        style={{ background: "var(--foreground)", color: "var(--background)", opacity: canSave ? 1 : 0.4, cursor: canSave ? "pointer" : "not-allowed" }}
                                                      >
                                                        {saving ? "Saving…" : "Save"}
                                                      </button>
                                                      {entry.calendarReviewDate && (
                                                        <span className="text-xs" style={{ color: "var(--muted-foreground)", opacity: 0.6 }}>
                                                          Universe: {formatReviewDate(entry.calendarReviewDate)}
                                                        </span>
                                                      )}
                                                    </>
                                                  )}
                                                </div>
                                              );
                                            })}
                                          </div>
                                        </div>
                                      )}

                                      {/* Submissions — list + inline add. Hidden for client/owner. */}
                                      {role !== "client" && (role as string) !== "owner" && (() => {
                                        const subKey = `${brand.id}__${row.retailerId}`;
                                        const subs = submissionsByKey[subKey];
                                        const rowCats = [...new Set(
                                          row.categories
                                            .map((c) => c.universal_category)
                                            .filter((c): c is string => !!c)
                                        )];
                                        const defaultCat = rowCats[0] ?? "General";
                                        const today = new Date().toISOString().split("T")[0];
                                        return (
                                          <div onClick={(e) => e.stopPropagation()}>
                                            <p className="text-xs font-medium mb-1.5" style={{ color: "var(--muted-foreground)" }}>
                                              Submissions
                                            </p>
                                            {subs === undefined ? (
                                              <p className="text-xs italic" style={{ color: "var(--muted-foreground)" }}>Loading…</p>
                                            ) : subs.length === 0 ? (
                                              <p className="text-xs italic" style={{ color: "var(--muted-foreground)" }}>No submissions yet.</p>
                                            ) : (
                                              <ul className="space-y-0.5">
                                                {subs.slice(0, 3).map((s) => (
                                                  <li key={s.id} className="text-xs" style={{ color: "var(--muted-foreground)" }}>
                                                    {formatReviewDate(s.submitted_at) ?? "—"}
                                                    {s.category && <> · {s.category}</>}
                                                    {s.notes && <> · {s.notes}</>}
                                                  </li>
                                                ))}
                                                {subs.length > 3 && (
                                                  <li className="text-xs italic" style={{ color: "var(--muted-foreground)", opacity: 0.7 }}>
                                                    + {subs.length - 3} more
                                                  </li>
                                                )}
                                              </ul>
                                            )}
                                            {!submissionFormOpen ? (
                                              <button
                                                type="button"
                                                className="mt-1 text-xs underline"
                                                style={{ color: "var(--muted-foreground)" }}
                                                onClick={() => {
                                                  setSubmissionFormOpen(true);
                                                  setSubmissionForm({ submitted_at: today, category: defaultCat, notes: "" });
                                                }}
                                              >
                                                + Log Submission
                                              </button>
                                            ) : (
                                              <div className="mt-2 flex flex-wrap items-center gap-2">
                                                <input
                                                  type="date"
                                                  value={submissionForm.submitted_at}
                                                  disabled={submissionSaving}
                                                  onChange={(e) => setSubmissionForm((f) => ({ ...f, submitted_at: e.target.value }))}
                                                  className="text-xs rounded px-1.5 py-0.5 focus:outline-none focus:ring-1"
                                                  style={{ border: "1px solid var(--border)", background: "var(--card)", color: "var(--foreground)" }}
                                                />
                                                {rowCats.length > 1 ? (
                                                  <select
                                                    value={submissionForm.category}
                                                    disabled={submissionSaving}
                                                    onChange={(e) => setSubmissionForm((f) => ({ ...f, category: e.target.value }))}
                                                    className="text-xs rounded px-1.5 py-0.5 focus:outline-none focus:ring-1"
                                                    style={{ border: "1px solid var(--border)", background: "var(--card)", color: "var(--foreground)" }}
                                                  >
                                                    {rowCats.map((c) => (
                                                      <option key={c} value={c}>{c}</option>
                                                    ))}
                                                  </select>
                                                ) : (
                                                  <span className="text-xs px-1.5 py-0.5 rounded" style={{ color: "var(--muted-foreground)", background: "var(--secondary)", border: "1px solid var(--border)" }}>
                                                    {submissionForm.category || defaultCat}
                                                  </span>
                                                )}
                                                <input
                                                  type="text"
                                                  placeholder="Notes (optional)"
                                                  value={submissionForm.notes}
                                                  disabled={submissionSaving}
                                                  onChange={(e) => setSubmissionForm((f) => ({ ...f, notes: e.target.value }))}
                                                  className="flex-1 min-w-[10rem] text-xs rounded px-1.5 py-0.5 focus:outline-none focus:ring-1"
                                                  style={{ border: "1px solid var(--border)", background: "var(--card)", color: "var(--foreground)" }}
                                                />
                                                <button
                                                  type="button"
                                                  disabled={submissionSaving}
                                                  onClick={() => saveSubmission(brand.id, row.retailerId)}
                                                  className="text-xs px-2 py-0.5 rounded"
                                                  style={{ background: "var(--foreground)", color: "var(--background)", opacity: submissionSaving ? 0.6 : 1 }}
                                                >
                                                  {submissionSaving ? "Saving…" : "Save"}
                                                </button>
                                                <button
                                                  type="button"
                                                  disabled={submissionSaving}
                                                  onClick={() => {
                                                    setSubmissionFormOpen(false);
                                                    setSubmissionForm({ submitted_at: "", category: "", notes: "" });
                                                  }}
                                                  className="text-xs underline"
                                                  style={{ color: "var(--muted-foreground)" }}
                                                >
                                                  Cancel
                                                </button>
                                              </div>
                                            )}
                                          </div>
                                        );
                                      })()}

                                      {/* Note editor — 2-col for reps/admins, 1-col for clients */}
                                      {(() => {
                                        const isClientUser = role === "client" || (role as string) === "owner";
                                        return (
                                      <div className={`grid ${!isClientUser ? "grid-cols-2" : "grid-cols-1"} gap-4`}>
                                        {/* Client-facing note */}
                                        <div className="space-y-2">
                                          <p className="text-xs font-semibold" style={{ color: "var(--foreground)" }}>
                                            {isClientUser ? "Message" : "Client-facing note"}
                                          </p>
                                          {row.latestClientNote && (
                                            <div className="text-xs rounded px-2 py-1.5" style={{ background: "var(--card)", color: "var(--muted-foreground)", border: "1px solid var(--border)" }}>
                                              {!hideAttachmentPlaceholder(row.latestClientNote, row.latestClientNoteId ? noteAttachments[row.latestClientNoteId] : undefined) && <p className="line-clamp-2">{row.latestClientNote}</p>}
                                              {row.latestClientNoteId && <AttachmentList items={noteAttachments[row.latestClientNoteId]} />}
                                              <p className="mt-0.5 text-[11px] opacity-70">{relativeTime(row.latestClientNoteDate)} · {row.latestClientNoteBy ?? "Unknown sender"}</p>
                                            </div>
                                          )}
                                          <FileDropZone onFile={(f) => setNoteFile((p) => ({ ...p, client: f }))} className="rounded-lg">
                                          <textarea
                                            className="w-full rounded-lg px-3 py-2 text-sm resize-none focus:outline-none focus:ring-2"
                                            style={{
                                              border: "1px solid var(--border)",
                                              background: "var(--card)",
                                              color: "var(--foreground)",
                                              minHeight: "72px",
                                            }}
                                            placeholder={isClientUser ? "Write a message…" : "Write a client-facing note…"}
                                            value={clientNoteText}
                                            onChange={(e) => setClientNoteText(e.target.value)}
                                            onPaste={(e) => { const img = imageFromPaste(e); if (img) setNoteFile((p) => ({ ...p, client: img })); }}
                                            onClick={(e) => e.stopPropagation()}
                                          />
                                          </FileDropZone>
                                          <div className="flex flex-wrap items-center gap-2">
                                          <button
                                            className="px-3 py-1.5 rounded-lg text-sm font-medium"
                                            style={{
                                              background: "var(--foreground)",
                                              color: "var(--background)",
                                              opacity: saving === "client" || (!clientNoteText.trim() && !noteFile.client) ? 0.5 : 1,
                                              cursor: saving === "client" || (!clientNoteText.trim() && !noteFile.client) ? "not-allowed" : "pointer",
                                            }}
                                            disabled={saving === "client" || (!clientNoteText.trim() && !noteFile.client)}
                                            onClick={(e) => { e.stopPropagation(); saveNote(brand.id, row.retailerId, "client"); }}
                                          >
                                            {saving === "client" ? "Saving…" : isClientUser ? "Send Message" : "Save Client Note"}
                                          </button>
                                          {noteAttach("client")}
                                          </div>
                                        </div>

                                        {/* Internal note — hidden for client/owner users */}
                                        {!isClientUser && (
                                        <div className="space-y-2">
                                          <p className="text-xs font-semibold" style={{ color: "var(--foreground)" }}>
                                            Internal only
                                          </p>
                                          {row.latestInternalNote && (
                                            <div className="text-xs rounded px-2 py-1.5" style={{ background: "#f1f5f9", color: "#475569", border: "1px solid #cbd5e1" }}>
                                              {!hideAttachmentPlaceholder(row.latestInternalNote, row.latestInternalNoteId ? noteAttachments[row.latestInternalNoteId] : undefined) && <p className="line-clamp-2">{row.latestInternalNote}</p>}
                                              {row.latestInternalNoteId && <AttachmentList items={noteAttachments[row.latestInternalNoteId]} />}
                                              <p className="mt-0.5 text-[11px] opacity-70">{relativeTime(row.latestInternalNoteDate)} · {row.latestInternalNoteBy ?? "Unknown sender"}</p>
                                            </div>
                                          )}
                                          <FileDropZone onFile={(f) => setNoteFile((p) => ({ ...p, internal: f }))} className="rounded-lg">
                                          <textarea
                                            className="w-full rounded-lg px-3 py-2 text-sm resize-none focus:outline-none focus:ring-2"
                                            style={{
                                              border: "1px solid #94a3b8",
                                              background: "#f8fafc",
                                              color: "var(--foreground)",
                                              minHeight: "72px",
                                            }}
                                            placeholder="Write an internal-only note…"
                                            value={internalNoteText}
                                            onChange={(e) => setInternalNoteText(e.target.value)}
                                            onPaste={(e) => { const img = imageFromPaste(e); if (img) setNoteFile((p) => ({ ...p, internal: img })); }}
                                            onClick={(e) => e.stopPropagation()}
                                          />
                                          </FileDropZone>
                                          <div className="flex flex-wrap items-center gap-2">
                                          <button
                                            className="px-3 py-1.5 rounded-lg text-sm font-medium"
                                            style={{
                                              background: "#334155",
                                              color: "#f8fafc",
                                              opacity: saving === "internal" || (!internalNoteText.trim() && !noteFile.internal) ? 0.5 : 1,
                                              cursor: saving === "internal" || (!internalNoteText.trim() && !noteFile.internal) ? "not-allowed" : "pointer",
                                            }}
                                            disabled={saving === "internal" || (!internalNoteText.trim() && !noteFile.internal)}
                                            onClick={(e) => { e.stopPropagation(); saveNote(brand.id, row.retailerId, "internal"); }}
                                          >
                                            {saving === "internal" ? "Saving…" : "Save Internal Note"}
                                          </button>
                                          {noteAttach("internal")}
                                          </div>
                                        </div>
                                        )}
                                      </div>
                                        );
                                      })()}

                                      <div className="flex items-center gap-3 flex-wrap pt-1">
                                        <button
                                          className="text-xs px-2 py-1 rounded font-medium transition-opacity"
                                          style={{
                                            background: "#1e293b",
                                            color: "#94a3b8",
                                            opacity: snoozeSaving[`${brand.id}__${row.retailerId}`] ? 0.6 : 1,
                                          }}
                                          disabled={!!snoozeSaving[`${brand.id}__${row.retailerId}`]}
                                          onClick={(e) => { e.stopPropagation(); snoozeRetailer(brand.id, row.retailerId); }}
                                        >
                                          {snoozeSaving[`${brand.id}__${row.retailerId}`] ? "…" : "💤 Snooze"}
                                        </button>
                                        <button
                                          className="text-sm underline"
                                          style={{ color: "var(--muted-foreground)" }}
                                          onClick={(e) => { e.stopPropagation(); toggleNoteEditor(brand.id, row.retailerId); }}
                                        >
                                          Cancel
                                        </button>
                                        <button
                                          className="text-sm"
                                          style={{ color: "var(--muted-foreground)" }}
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            const tKey = `${brand.id}__${row.retailerId}`;
                                            setTaskFormKey((prev) => prev === tKey ? null : tKey);
                                            setTaskForm({ title: "", notes: "", due_date: "", assigned_to: userId ?? "" });
                                          }}
                                        >
                                          + Task
                                        </button>
                                        {saveStatus[key] && (
                                          <span className="text-sm" style={{ color: "var(--muted-foreground)" }}>
                                            {saveStatus[key]}
                                          </span>
                                        )}
                                      </div>
                                      {taskFormKey === key && (
                                        <div
                                          className="mt-3 space-y-2 rounded-lg p-3"
                                          style={{ border: "1px solid var(--border)", background: "var(--card)" }}
                                          onClick={(e) => e.stopPropagation()}
                                        >
                                          <p className="text-xs font-medium" style={{ color: "var(--muted-foreground)" }}>New Task</p>
                                          <input
                                            type="text"
                                            placeholder="Task title"
                                            value={taskForm.title}
                                            onChange={(e) => setTaskForm((prev) => ({ ...prev, title: e.target.value }))}
                                            className="w-full rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-1"
                                            style={{ border: "1px solid var(--border)", background: "var(--secondary)", color: "var(--foreground)" }}
                                          />
                                          <textarea
                                            placeholder="Notes (optional)"
                                            value={taskForm.notes}
                                            onChange={(e) => setTaskForm((prev) => ({ ...prev, notes: e.target.value }))}
                                            rows={2}
                                            className="w-full rounded-lg px-3 py-2 text-sm resize-none focus:outline-none"
                                            style={{ border: "1px solid var(--border)", background: "var(--secondary)", color: "var(--foreground)" }}
                                          />
                                          <div className="flex gap-2">
                                            <input
                                              type="date"
                                              value={taskForm.due_date}
                                              onChange={(e) => setTaskForm((prev) => ({ ...prev, due_date: e.target.value }))}
                                              className="flex-1 rounded-lg px-3 py-2 text-sm focus:outline-none"
                                              style={{ border: "1px solid var(--border)", background: "var(--secondary)", color: "var(--foreground)" }}
                                            />
                                            <select
                                              value={taskForm.assigned_to}
                                              onChange={(e) => setTaskForm((prev) => ({ ...prev, assigned_to: e.target.value }))}
                                              className="flex-1 rounded-lg px-3 py-2 text-sm focus:outline-none"
                                              style={{ border: "1px solid var(--border)", background: "var(--secondary)", color: "var(--foreground)" }}
                                            >
                                              <option value={userId ?? ""}>Me</option>
                                              {reps.filter((r) => r.id !== userId).map((r) => (
                                                <option key={r.id} value={r.id}>{r.full_name}</option>
                                              ))}
                                            </select>
                                          </div>
                                          <div className="flex gap-2">
                                            <button
                                              disabled={!taskForm.title.trim() || taskSaving}
                                              onClick={(e) => { e.stopPropagation(); saveBoardTask(brand.id, row.retailerId); }}
                                              className="px-3 py-1.5 rounded-lg text-sm font-medium disabled:opacity-50"
                                              style={{ background: "var(--foreground)", color: "var(--background)" }}
                                            >
                                              {taskSaving ? "Saving…" : "Save Task"}
                                            </button>
                                            <button
                                              onClick={(e) => { e.stopPropagation(); setTaskFormKey(null); }}
                                              className="text-sm"
                                              style={{ color: "var(--muted-foreground)" }}
                                            >
                                              Cancel
                                            </button>
                                          </div>
                                        </div>
                                      )}
                                    </div>
              </div>
            </div>
            <style>{`@keyframes boardPanelIn { from { transform: translateX(100%); } to { transform: translateX(0); } }`}</style>
          </div>
        );
      })()}
    </div>
  );
}
