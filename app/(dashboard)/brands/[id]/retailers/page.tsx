"use client";

import { useEffect, useMemo, useRef, useState, Suspense } from "react";
import { useParams, useSearchParams } from "next/navigation";
import Link from "next/link";
import { supabase } from "@/lib/supabaseClient";
import { imageFromPaste } from "@/lib/pasteImage";
import FileThumb from "@/components/messages/FileThumb";
import FileDropZone from "@/components/messages/FileDropZone";
import { logActivity } from "@/lib/logActivity";
import { Combobox } from "@/components/ui/combobox";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { loadCategoryOptions } from "@/components/brands/CategoryPicker";
import { useBrandHeaderSlot } from "@/components/brands/BrandHeaderContext";
import { useViewAsClient } from "@/lib/viewAsClient";
import { CostOfBusinessBox, CostOfBusinessPanel, costOfBusinessFilled, type CostOfBusiness } from "@/components/brands/CostOfBusiness";

type Brand = { id: string; name: string; message_notifications_enabled: boolean };

type Retailer = {
  id: string;
  name: string;
  banner: string | null;
  channel: string | null;
  hq_region: string | null;
  store_count: number | null;
  team_owner: string | null;
  rep_owner_user_id: string | null;
  distributor?: string | null; // e.g. "UNFI-ROCKLIN"
};

type Role = "admin" | "rep" | "client" | null;

type AccountStatus =
  | ""
  | "active_maintain_and_grow"
  | "awaiting_submission_opportunity"
  | "in_process"
  | "not_a_target_account"
  | "retailer_declined"
  | "working_to_secure_anchor_account"
  // legacy values (kept for rows not yet migrated)
  | "active_account"
  | "cultivate_does_not_rep"
  | "waiting_for_retailer_to_publish_review"
  | "under_review"
  | "open_review"
  | "upcoming_review";

type PipelineRow = {
  id?: string;
  brand_id: string;
  retailer_id: string;
  account_status: AccountStatus;
  schedule_mode: "scheduled" | "open";
  submitted_date: string | null;
  submitted_notes: string | null;
  notes: string | null;
  authorized_items_note: string | null;
  universal_category: string | null;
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

type AuthorizedRow = {
  retailer_id: string;
  authorized_item_count: number;
  authorized_upc_count: number;
};

type MessageRow = {
  id: string;
  retailer_id: string;
  brand_id: string;
  sender_id?: string | null;
  sender_name: string | null;
  body: string;
  created_at: string;
  visibility: "client" | "internal";
};

type AttachmentRow = {
  id: string;
  retailer_id: string;
  message_id: string | null;
  bucket_name: string;
  storage_path: string;
  file_name: string;
  mime_type: string | null;
  file_size: number | null;
};

type ManualReviewDraft = {
  localId: string;
  category: string;
  category_review_date: string;
  reset_date: string;
  notes: string;
};

type ManualReviewRow = {
  id: string;
  brand_id: string;
  retailer_id: string;
  category: string;
  category_review_date: string | null;
  reset_date: string | null;
  notes: string | null;
  dismissed_at?: string | null;
};

type ActivityFilter = "all" | "timing" | "messages" | "tasks" | "submissions";

type SubmissionDraft = { submitted_at: string; category: string; notes: string };
const emptySubmissionDraft = (): SubmissionDraft => ({ submitted_at: todayISO(), category: "", notes: "" });

type TaskDraft = { title: string; notes: string; due_date: string; assigned_to: string };

type RetailerTask = {
  id: string;
  title: string;
  due_date: string | null;
  assigned_to?: string | null;
  assigned_profile: { full_name: string | null } | null;
};

type SubmissionRow = {
  id: string;
  brand_id: string;
  retailer_id: string;
  category: string | null;
  submitted_at: string;
  notes: string | null;
  created_by: string | null;
};

function rowKey(
  retailerName: string,
  universalCategory: string,
  reviewName: string | null
) {
  return `${retailerName}||${universalCategory}||${reviewName ?? ""}`;
}

function todayISO(): string {
  const d = new Date();
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

function addDaysISO(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00`);
  d.setDate(d.getDate() + days);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

function isBetweenInclusive(dateISO: string, startISO: string, endISO: string) {
  return dateISO >= startISO && dateISO <= endISO;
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

function accountStatusLabel(status: AccountStatus | undefined) {
  switch (status) {
    case "active_maintain_and_grow":       return "Active - Maintain & Grow";
    case "awaiting_submission_opportunity": return "Awaiting Submission Opportunity";
    case "in_process":                     return "In Process";
    case "retailer_declined":              return "Retailer Said No";
    case "not_a_target_account":           return "Not Our Target";
    case "working_to_secure_anchor_account": return "Distributor Required";
    // legacy
    case "active_account":                 return "Active Account";
    case "open_review":                    return "In Progress";
    case "under_review":                   return "Under Review";
    case "upcoming_review":                return "Upcoming Review";
    case "waiting_for_retailer_to_publish_review": return "Awaiting Retailer Decision";
    case "cultivate_does_not_rep":         return "Not Managed by Cultivate";
    default:                               return "";
  }
}

function reviewTypeLabel(mode: "scheduled" | "open") {
  return mode === "open" ? "Open Review" : "Scheduled Category Review";
}

function isImageMime(mime: string | null): boolean {
  return !!mime && mime.toLowerCase().startsWith("image/");
}

function formatFileSize(bytes: number): string {
  if (bytes >= 1_048_576) return `${(bytes / 1_048_576).toFixed(1)} MB`;
  return `${Math.round(bytes / 1024)} KB`;
}

function daysAgo(iso: string): number {
  return Math.floor((Date.now() - new Date(iso + "T00:00:00").getTime()) / 86400000);
}

function workedBadgeStyle(workedAt: string | null): { bg: string; fg: string } {
  if (!workedAt) return { bg: "#ef4444", fg: "#fff" };
  const d = daysAgo(workedAt);
  if (d <= 14) return { bg: "#15803d", fg: "#fff" };
  if (d <= 30) return { bg: "#86efac", fg: "#14532d" };
  if (d <= 45) return { bg: "#fde047", fg: "#713f12" };
  if (d <= 60) return { bg: "#fb923c", fg: "#431407" };
  return { bg: "#ef4444", fg: "#fff" };
}

// Account status colours: strong (card left edge, tile edge, dot and text) and light (tile background).
function statusColors(status: string | undefined): { strong: string; light: string } {
  switch (status) {
    case "active_maintain_and_grow":
      return { strong: "#0D9488", light: "#CCFBF1" }; // teal
    case "awaiting_submission_opportunity":
    // legacy
    case "active_account":
    case "upcoming_review":
    case "waiting_for_retailer_to_publish_review":
      return { strong: "#D97706", light: "#FEF3C7" }; // amber
    case "in_process":
    case "working_to_secure_anchor_account":
    // legacy
    case "open_review":
    case "under_review":
      return { strong: "#1E40AF", light: "#DBEAFE" }; // navy blue
    case "retailer_declined":
      return { strong: "#E5484D", light: "#FFE4E6" }; // coral
    case "not_a_target_account":
    // legacy
    case "cultivate_does_not_rep":
      return { strong: "#64748B", light: "#F1F5F9" }; // slate gray
    default:
      return { strong: "#CBD5E1", light: "#F8FAFC" }; // no status yet
  }
}

function statusLeftBorderColor(status: string | undefined): string {
  return statusColors(status).strong;
}

function Badge({
  label,
  tone,
}: {
  label: string;
  tone: "neutral" | "good" | "warn" | "bad";
}) {
  const cls =
    tone === "good"
      ? "bg-green-100 text-green-800"
      : tone === "warn"
      ? "bg-yellow-100 text-yellow-800"
      : tone === "bad"
      ? "bg-red-100 text-red-800"
      : "bg-gray-100 text-gray-800";

  return <span className={`inline-block text-xs px-2 py-1 rounded ${cls}`}>{label}</span>;
}

const STATUS_FILTERS: Array<{ value: string; label: string }> = [
  { value: "all", label: "All Accounts" },
  { value: "active_maintain_and_grow", label: "Active - Maintain & Grow" },
  { value: "awaiting_submission_opportunity", label: "Awaiting Submission Opportunity" },
  { value: "in_process", label: "In Process" },
  { value: "retailer_declined", label: "Retailer Said No" },
  { value: "not_a_target_account", label: "Not Our Target" },
  { value: "working_to_secure_anchor_account", label: "Distributor Required" },
  { value: "upcoming", label: "Upcoming Reviews (30d)" },
  { value: "submitted_any", label: "Submitted Accounts" },
  { value: "submitted_recent", label: "Recently Submitted (30d)" },
  { value: "authorized", label: "Authorized" },
  { value: "open_tasks", label: "My Open Tasks" },
  { value: "overdue_tasks", label: "My Overdue Tasks" },
];

function BrandRetailersInner() {
  const params = useParams();
  const searchParams = useSearchParams();

  const brandId = (Array.isArray(params?.id) ? params?.id[0] : params?.id) as string;
  const filterFromUrl = (searchParams?.get("filter") ?? "all") as string;

  const [brand, setBrand] = useState<Brand | null>(null);
  const [retailers, setRetailers] = useState<Retailer[]>([]);
  // Cost of Business per retailer (this brand), and the retailer whose panel is open.
  const [cobMap, setCobMap] = useState<Record<string, CostOfBusiness>>({});
  const [cobMissing, setCobMissing] = useState(false);
  const [cobFor, setCobFor] = useState<string | null>(null);
  const [pipelineMap, setPipelineMap] = useState<Record<string, PipelineRow[]>>({});
  // "Save all changes": what each Account Status box looked like when last loaded/saved,
  // so the card knows which boxes have unsaved edits. Key: `${retailerId}|${category}`.
  const [savedRowSig, setSavedRowSig] = useState<Record<string, string>>({});
  const [savingAll, setSavingAll] = useState<string | null>(null); // retailer id being saved
  // retailer_id → count of pending retailer-reply reviews for this brand.
  // Populated once on load. Drives the orange badge on each card that deep-
  // links to the single-retailer detail page where the rep can approve.
  const [pendingReviewsByRetailer, setPendingReviewsByRetailer] = useState<Record<string, number>>({});
  const [calendarMap, setCalendarMap] = useState<Record<string, CategoryReviewRow[]>>({});
  const [authorizedMap, setAuthorizedMap] = useState<Record<string, AuthorizedRow>>({});
  const [inlineMessages, setInlineMessages] = useState<Record<string, { client: MessageRow[]; internal: MessageRow[] }>>({});
  const [role, setRole] = useState<Role>(null);
  const [userId, setUserId] = useState<string | null>(null);
  const [userFullName, setUserFullName] = useState<string>("");
  const [dateOverrides, setDateOverrides] = useState<Record<string, { review_date: string | null; reset_date: string | null }>>({});
  const [pendingDateEdits, setPendingDateEdits] = useState<Record<string, { review_date?: string | null; reset_date?: string | null }>>({});
  const [status, setStatus] = useState("");
  const [query, setQuery] = useState("");
  const [selectedFilter, setSelectedFilter] = useState(filterFromUrl);
  const [selectedRep, setSelectedRep] = useState("all");
  // Retailer picked in the "My Retailers" top card (reps and admins).
  const [myRetailerId, setMyRetailerId] = useState("");

  // Per-retailer card state
  const [cardTab, setCardTab] = useState<Record<string, "client" | "internal">>({});
  const [cardCompose, setCardCompose] = useState<Record<string, string>>({});
  const [cardFile, setCardFile] = useState<Record<string, File | null>>({});
  const [cardSending, setCardSending] = useState<Record<string, boolean>>({});
  const [editingMessages, setEditingMessages] = useState<Record<string, string>>({});
  const [deletingMessageId, setDeletingMessageId] = useState<string | null>(null);
  // Attachments: retailer_id → message_id → AttachmentRow[]
  const [cardAttachments, setCardAttachments] = useState<Record<string, Record<string, AttachmentRow[]>>>({});
  const [signedImageUrls, setSignedImageUrls] = useState<Record<string, string>>({});
  // Category review dismissals
  const [dismissedReviewIds, setDismissedReviewIds] = useState<Set<string>>(new Set());
  const [cardDismissedOpen, setCardDismissedOpen] = useState<Record<string, boolean>>({});
  // Brand-only reviews that were dismissed, per retailer (shown in the Dismissed list, restorable).
  const [dismissedManualReviews, setDismissedManualReviews] = useState<Record<string, ManualReviewRow[]>>({});
  // Retailer whose Category Review Timing popup is open (null = closed).
  const [timingPopupFor, setTimingPopupFor] = useState<string | null>(null);
  // Staged edits to saved manual reviews in the timing popup (saved with the popup's Save).
  const [pendingManualEdits, setPendingManualEdits] = useState<Record<string, Partial<Pick<ManualReviewRow, "category" | "category_review_date" | "reset_date" | "notes">>>>({});
  // Universal categories for the Category dropdown when adding a review.
  const [universalCategories, setUniversalCategories] = useState<string[]>([]);
  useEffect(() => { loadCategoryOptions().then(setUniversalCategories); }, []);
  const categoryOptionsWith = (current: string) => {
    const opts = universalCategories.map((c) => ({ value: c, label: c }));
    const cur = current.trim();
    return cur && !universalCategories.some((c) => c.toLowerCase() === cur.toLowerCase()) ? [{ value: cur, label: cur }, ...opts] : opts;
  };
  // Retailer whose Messages popup is open (null = closed).
  const [messagesPopupFor, setMessagesPopupFor] = useState<string | null>(null);
  // Retailers whose card shows all messages inline ("See more").
  // Activity feed filter per retailer card ("All Activity" dropdown).
  const [activityFilter, setActivityFilter] = useState<Record<string, ActivityFilter>>({});
  // Branded "Saved" popup after Save all changes (retailer id, auto-closes after two seconds).
  const [savedPopupFor, setSavedPopupFor] = useState<string | null>(null);
  const savedPopupTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  function showSavedPopup(retailerId: string) {
    setSavedPopupFor(retailerId);
    if (savedPopupTimer.current) clearTimeout(savedPopupTimer.current);
    savedPopupTimer.current = setTimeout(() => setSavedPopupFor(null), 2000);
  }
  // Per Account Status box: "saving" | "saved" | error message (shown next to its Save button).
  const [rowSaveState, setRowSaveState] = useState<Record<string, string>>({});
  // Retailer whose Tasks popup is open (null = closed).
  const [tasksPopupFor, setTasksPopupFor] = useState<string | null>(null);
  // Manual category review entries
  const [pendingManualReviews, setPendingManualReviews] = useState<Record<string, ManualReviewDraft[]>>({});
  const [savedManualReviews, setSavedManualReviews] = useState<Record<string, ManualReviewRow[]>>({});
  // Per-row "More" toggle (submitted date/notes)
  const [rowMoreOpen, setRowMoreOpen] = useState<Record<string, boolean>>({});

  // Date Worked — per-retailer, for the logged-in rep
  const [dateWorkedByRetailer, setDateWorkedByRetailer] = useState<Record<string, string>>({});
  const [dateWorkedSaving, setDateWorkedSaving] = useState<Record<string, boolean>>({});
  const [snoozeSaving, setSnoozeSaving] = useState<Record<string, boolean>>({});

  // Submissions per retailer
  const [submissionsMap, setSubmissionsMap] = useState<Record<string, SubmissionRow[]>>({});
  // Category Timing line being edited in place in the activity list (one at a time).
  type TimingEdit = { key: string; review: string; reset: string };
  const [editingTiming, setEditingTiming] = useState<TimingEdit | null>(null);
  const [timingEditSaving, setTimingEditSaving] = useState(false);
  const [timingEditError, setTimingEditError] = useState("");
  // Retailer whose Submissions popup is open (null = closed), and its last save error.
  const [submissionsPopupFor, setSubmissionsPopupFor] = useState<string | null>(null);
  const [submissionError, setSubmissionError] = useState<Record<string, string>>({});
  // New Submission rows in the Submissions popup, per retailer (one or more).
  const [submissionForms, setSubmissionForms] = useState<Record<string, SubmissionDraft[]>>({});
  const [submissionSaving, setSubmissionSaving] = useState<Record<string, boolean>>({});
  // brand categories (for submission category dropdown)
  const [brandCategories, setBrandCategories] = useState<string[]>([]);

  const [reactions, setReactions] = useState<Record<string, string[]>>({});

  // SKU modal state
  const [skuModal, setSkuModal] = useState<{ retailerId: string; retailerName: string } | null>(null);
  const [skuModalItems, setSkuModalItems] = useState<{ sku_description: string; upc: string }[]>([]);
  const [skuModalLoading, setSkuModalLoading] = useState(false);
  const [skuEditMode, setSkuEditMode] = useState(false);
  const [allBrandProducts, setAllBrandProducts] = useState<{ id: string; description: string; retail_upc: string | null }[]>([]);
  const [skuEditSelected, setSkuEditSelected] = useState<Set<string>>(new Set()); // set of upc strings
  const [skuEditSaving, setSkuEditSaving] = useState(false);

  // Task form state
  const [repProfilesList, setRepProfilesList] = useState<{ id: string; full_name: string }[]>([]);
  // user_id → full_name for every rep that owns any visible retailer. Resolved
  // from profiles via rep_owner_user_id — the source of truth — so the page no
  // longer relies on the denormalized retailers.team_owner text column.
  const [repNameById, setRepNameById] = useState<Record<string, string>>({});
  // New Task rows in the Tasks popup, per retailer (one or more).
  const [taskForms, setTaskForms] = useState<Record<string, TaskDraft[]>>({});
  const [taskSaving, setTaskSaving] = useState<Record<string, boolean>>({});
  const [retailerTasksMap, setRetailerTasksMap] = useState<Record<string, RetailerTask[]>>({});

  // Admins can preview the page as the brand's client sees it. isStaff is the real
  // role (used when saving); isRepOrAdmin drives what is shown, so it is off in the preview.
  // "" = admin view; "__client__" = a client with no one picked; otherwise a client's user id.
  // Every client of a brand sees the same page, so the pick only names whose view it is.
  const [viewAsClient] = useViewAsClient();
  const [brandClients, setBrandClients] = useState<{ id: string; name: string }[]>([]);
  const clientPreview = role === "admin" && viewAsClient;
  const isStaff = role === "admin" || role === "rep";
  const isRepOrAdmin = isStaff && !(role === "admin" && clientPreview);

  // Admins: this brand's client accounts, for the View as picker.
  useEffect(() => {
    if (role !== "admin" || !brandId) return;
    let cancelled = false;
    (async () => {
      // Read on the server: in the browser, brand_users rows are only visible to their own user.
      const { data: sess } = await supabase.auth.getSession();
      try {
        const res = await fetch(`/api/brand-users/clients?brandId=${encodeURIComponent(brandId)}`, {
          headers: { Authorization: `Bearer ${sess.session?.access_token ?? ""}` },
        });
        const json = (await res.json().catch(() => ({}))) as { clients?: { id: string; name: string }[] };
        if (!cancelled) setBrandClients(res.ok ? json.clients ?? [] : []);
      } catch {
        if (!cancelled) setBrandClients([]);
      }
    })();
    return () => { cancelled = true; };
  }, [role, brandId]);

  // Message sender → role, for the client chat box (team on the right, client on the left).
  const [senderRoles, setSenderRoles] = useState<Record<string, string>>({});

  const didHashScrollRef = useRef(false);
  const didHashFilterRef = useRef(false);

  useEffect(() => {
    setSelectedFilter(filterFromUrl);
  }, [filterFromUrl]);

  // When arriving via a #retailer-<id> hash (e.g. from inbox links), pre-fill
  // the search so only that card is visible. The user can clear to see all.
  useEffect(() => {
    if (didHashFilterRef.current || retailers.length === 0) return;
    if (typeof window === "undefined") return;
    const hash = window.location.hash;
    if (!hash) return;
    const targetId = hash.slice(1);
    if (!targetId.startsWith("retailer-")) return;
    const retailerId = targetId.slice("retailer-".length);
    const retailer = retailers.find((r) => r.id === retailerId);
    if (!retailer) return;
    didHashFilterRef.current = true;
    setQuery(retailer.banner?.trim() || retailer.name);
  }, [retailers]);

  useEffect(() => {
    if (!brandId) return;

    async function load() {
      setStatus("");

      const { data: authData, error: authError } = await supabase.auth.getUser();
      if (authError) {
        setStatus(authError.message);
        return;
      }

      const userId = authData?.user?.id;
      setUserId(userId ?? null);
      let resolvedRole: Role = "client";
      if (userId) {
        const { data: profileData, error: profileError } = await supabase
          .from("profiles")
          .select("role,full_name")
          .eq("id", userId)
          .maybeSingle();

        if (profileError) {
          setStatus(profileError.message);
          return;
        }

        resolvedRole = (profileData?.role as Role) ?? "client";
        setRole(resolvedRole);
        setUserFullName(profileData?.full_name ?? "");
      }

      const { data: brandData, error: brandError } = await supabase
        .from("brands")
        .select("id,name,message_notifications_enabled")
        .eq("id", brandId)
        .single();

      if (brandError) {
        setStatus(brandError.message);
        return;
      }
      setBrand(brandData);

      // Fetch pipeline first so we can scope the retailer query to only
      // retailers that have a real brand_retailer_timing row for this brand.
      const { data: pipelineData, error: pipelineError } = await supabase
        .from("brand_retailer_timing")
        .select("id,brand_id,retailer_id,account_status,schedule_mode,submitted_date,submitted_notes,notes,authorized_items_note,universal_category")
        .eq("brand_id", brandId);

      if (pipelineError) {
        setStatus(pipelineError.message);
        return;
      }

      const pipelineRetailerIds = [...new Set(
        (pipelineData ?? []).map((r: any) => r.retailer_id as string)
      )];

      let retailerList: Retailer[] = [];
      if (pipelineRetailerIds.length > 0) {
        const { data: retailerData, error: retailerError } = await supabase
          .from("retailers")
          .select("id,name,banner,channel,hq_region,store_count,team_owner,rep_owner_user_id,distributor")
          .in("id", pipelineRetailerIds)
          .order("banner", { ascending: true });
        if (retailerError) {
          setStatus(retailerError.message);
          return;
        }
        retailerList = (retailerData as Retailer[]) ?? [];
      }
      setRetailers(retailerList);

      // Resolve rep_owner_user_id → profiles.full_name for every owner we'll
      // render. Runs for every role (clients included) so the Rep Owner cell
      // shows a real name even when team_owner is null on the row.
      const ownerIds = [...new Set(
        retailerList.map((r) => r.rep_owner_user_id).filter((v): v is string => !!v)
      )];
      if (ownerIds.length > 0) {
        const { data: ownerProfiles } = await supabase
          .from("profiles")
          .select("id, full_name")
          .in("id", ownerIds);
        const map: Record<string, string> = {};
        ((ownerProfiles ?? []) as { id: string; full_name: string | null }[]).forEach((p) => {
          if (p.full_name) map[p.id] = p.full_name;
        });
        setRepNameById(map);
      }

      const nextPipelineMap: Record<string, PipelineRow[]> = {};
      (pipelineData ?? []).forEach((row: any) => {
        if (!nextPipelineMap[row.retailer_id]) nextPipelineMap[row.retailer_id] = [];
        nextPipelineMap[row.retailer_id].push({
          id: row.id,
          brand_id: row.brand_id,
          retailer_id: row.retailer_id,
          account_status: (row.account_status ?? "") as AccountStatus,
          schedule_mode: (row.schedule_mode ?? "open") as "scheduled" | "open",
          submitted_date: row.submitted_date ?? null,
          submitted_notes: row.submitted_notes ?? null,
          notes: row.notes ?? null,
          authorized_items_note: row.authorized_items_note ?? null,
          universal_category: row.universal_category ?? null,
        });
      });
      // Deduplicate by normalized category (trim + lowercase + strip punctuation),
      // keeping the row whose category string contains commas (correct punctuation).
      Object.keys(nextPipelineMap).forEach((rid) => {
        const rows = nextPipelineMap[rid];
        const seen = new Map<string, PipelineRow>(); // normalizedKey → row
        for (const row of rows) {
          const normalized = (row.universal_category ?? "").trim().toLowerCase().replace(/[^a-z0-9 ]/g, "").replace(/\s+/g, " ");
          if (!seen.has(normalized)) {
            seen.set(normalized, row);
          } else {
            // Prefer the row whose category contains a comma
            const existing = seen.get(normalized)!;
            const existingHasComma = (existing.universal_category ?? "").includes(",");
            const rowHasComma = (row.universal_category ?? "").includes(",");
            if (rowHasComma && !existingHasComma) {
              seen.set(normalized, row);
            }
          }
        }
        nextPipelineMap[rid] = [...seen.values()].sort((a, b) => {
          if (!a.universal_category && b.universal_category) return -1;
          if (a.universal_category && !b.universal_category) return 1;
          return (a.universal_category ?? "").localeCompare(b.universal_category ?? "");
        });
      });
      setPipelineMap(nextPipelineMap);

      // Cost of Business: the team edits it; clients read it (database allows read only).
      {
        const { data: cobData, error: cobErr } = await supabase
          .from("brand_retailer_cost_of_business")
          .select("retailer_id,stores,store_type,states_in,review,distribution,cost,competitors,data_driven,adoption,halo_effect")
          .eq("brand_id", brandId);
        setCobMissing(!!cobErr);
        const m: Record<string, CostOfBusiness> = {};
        ((cobData ?? []) as (CostOfBusiness & { retailer_id: string })[]).forEach(({ retailer_id, ...rest }) => { m[retailer_id] = rest; });
        setCobMap(m);
      }
      {
        const sigs: Record<string, string> = {};
        Object.entries(nextPipelineMap).forEach(([rid, rows]) => rows.forEach((pr) => { sigs[rowSigKey(rid, pr)] = rowSig(pr); }));
        setSavedRowSig(sigs);
      }

      const { data: calendarData, error: calendarError } = await supabase
        .from("brand_category_review_view")
        .select(
          "brand_id,retailer_id,retailer_name,retailer_category_review_name,universal_department,universal_category,review_date,reset_date,category_review_id"
        )
        .eq("brand_id", brandId);

      if (calendarError) {
        setStatus(calendarError.message);
        return;
      }

      const nextCalendarMap: Record<string, CategoryReviewRow[]> = {};
      ((calendarData as CategoryReviewRow[]) ?? []).forEach((row) => {
        if (!row.retailer_id) return;
        if (!nextCalendarMap[row.retailer_id]) nextCalendarMap[row.retailer_id] = [];
        nextCalendarMap[row.retailer_id].push(row);
      });

      Object.keys(nextCalendarMap).forEach((retailerId) => {
        nextCalendarMap[retailerId].sort((a, b) => {
          const aDate = a.review_date || a.reset_date || "";
          const bDate = b.review_date || b.reset_date || "";
          return aDate.localeCompare(bDate);
        });
      });

      setCalendarMap(nextCalendarMap);

      const { data: overrideData } = await supabase
        .from("brand_category_review_date_overrides")
        .select(
          "retailer_name,universal_category,retailer_category_review_name,review_date,reset_date"
        )
        .eq("brand_id", brandId);

      const overrideMap: Record<string, { review_date: string | null; reset_date: string | null }> = {};
      ((overrideData ?? []) as any[]).forEach((o) => {
        overrideMap[rowKey(o.retailer_name, o.universal_category, o.retailer_category_review_name)] = {
          review_date: o.review_date ?? null,
          reset_date: o.reset_date ?? null,
        };
      });
      setDateOverrides(overrideMap);
      setPendingDateEdits({});

      const { data: dismissalData, error: dismissalError } = await supabase
        .from("brand_category_review_dismissals")
        .select("category_review_id")
        .eq("brand_id", brandId);

      if (dismissalError) {
        setStatus((prev) => prev || dismissalError.message);
      }

      setDismissedReviewIds(
        new Set(
          ((dismissalData ?? []) as { category_review_id: string }[])
            .map((d) => d.category_review_id)
            .filter(Boolean)
        )
      );

      const { data: manualData } = await supabase
        .from("brand_retailer_category_timing")
        .select("id,brand_id,retailer_id,category,category_review_date,reset_date,notes,dismissed_at")
        .eq("brand_id", brandId);

      // Dismissed brand-only reviews go to the card's Dismissed list (restorable).
      const nextSavedManual: Record<string, ManualReviewRow[]> = {};
      const nextDismissedManual: Record<string, ManualReviewRow[]> = {};
      ((manualData ?? []) as ManualReviewRow[]).forEach((row) => {
        const bucket = row.dismissed_at ? nextDismissedManual : nextSavedManual;
        if (!bucket[row.retailer_id]) bucket[row.retailer_id] = [];
        bucket[row.retailer_id].push(row);
      });
      setSavedManualReviews(nextSavedManual);
      setDismissedManualReviews(nextDismissedManual);
      setPendingManualReviews({});

      const { data: authorizedData } = await supabase
        .from("authorized_accounts_with_brand_id")
        .select("retailer_id,authorized_item_count,authorized_upc_count")
        .eq("brand_id", brandId);

      const nextAuthorizedMap: Record<string, AuthorizedRow> = {};
      ((authorizedData ?? []) as AuthorizedRow[]).forEach((row) => {
        nextAuthorizedMap[row.retailer_id] = row;
      });
      setAuthorizedMap(nextAuthorizedMap);

      // Load all messages per retailer for inline display
      const isAdminOrRep = resolvedRole === "admin" || resolvedRole === "rep";
      let msgsQuery = supabase
        .from("brand_retailer_messages")
        .select("id,brand_id,retailer_id,sender_id,sender_name,body,created_at,visibility")
        .eq("brand_id", brandId)
        .order("created_at", { ascending: false });

      if (!isAdminOrRep) {
        msgsQuery = msgsQuery.eq("visibility", "client");
      } else {
        msgsQuery = msgsQuery.in("visibility", ["client", "internal"]);
      }

      const { data: messagesData } = await msgsQuery;

      const nextInlineMessages: Record<string, { client: MessageRow[]; internal: MessageRow[] }> = {};
      ((messagesData ?? []) as MessageRow[]).forEach((m) => {
        if (!nextInlineMessages[m.retailer_id]) {
          nextInlineMessages[m.retailer_id] = { client: [], internal: [] };
        }
        const stream = m.visibility === "internal" ? "internal" : "client";
        nextInlineMessages[m.retailer_id][stream].push(m);
      });
      setInlineMessages(nextInlineMessages);

      // Load all attachments for this brand in a single query
      const { data: attachmentsData } = await supabase
        .from("brand_retailer_attachments")
        .select("id,retailer_id,message_id,bucket_name,storage_path,file_name,mime_type,file_size")
        .eq("brand_id", brandId);

      const nextCardAttachments: Record<string, Record<string, AttachmentRow[]>> = {};
      ((attachmentsData ?? []) as AttachmentRow[]).forEach((a) => {
        if (!a.message_id) return;
        if (!nextCardAttachments[a.retailer_id]) nextCardAttachments[a.retailer_id] = {};
        if (!nextCardAttachments[a.retailer_id][a.message_id]) nextCardAttachments[a.retailer_id][a.message_id] = [];
        nextCardAttachments[a.retailer_id][a.message_id].push(a);
      });
      setCardAttachments(nextCardAttachments);

      // Fetch pending retailer-reply reviews for this brand so the per-card
      // orange badge can light up. Empty for clients (RLS would hide most
      // rows anyway, and clients can't approve).
      if (resolvedRole === "admin" || resolvedRole === "rep") {
        const { data: pendingData } = await supabase
          .from("crm_activities")
          .select("retailer_id")
          .eq("brand_id", brandId)
          .eq("activity_kind", "retailer_reply")
          .eq("approval_status", "pending_review");
        const counts: Record<string, number> = {};
        ((pendingData ?? []) as { retailer_id: string | null }[]).forEach((r) => {
          if (!r.retailer_id) return;
          counts[r.retailer_id] = (counts[r.retailer_id] ?? 0) + 1;
        });
        setPendingReviewsByRetailer(counts);
      }

      // Fetch open tasks for this brand to display on retailer cards
      if (resolvedRole === "admin" || resolvedRole === "rep") {
        const { data: tasksData } = await supabase
          .from("tasks")
          .select("id,title,due_date,retailer_id,assigned_to,assigned_profile:profiles!assigned_to(full_name)")
          .eq("brand_id", brandId)
          .eq("status", "open")
          .order("due_date", { ascending: true, nullsFirst: false });

        const nextTasksMap: Record<string, RetailerTask[]> = {};
        ((tasksData ?? []) as unknown as (RetailerTask & { retailer_id: string | null })[]).forEach((t) => {
          if (!t.retailer_id) return;
          if (!nextTasksMap[t.retailer_id]) nextTasksMap[t.retailer_id] = [];
          nextTasksMap[t.retailer_id].push(t);
        });
        setRetailerTasksMap(nextTasksMap);
      }

      // Fetch most recent date worked for this brand + logged-in rep
      if ((resolvedRole === "admin" || resolvedRole === "rep") && userId) {
        const { data: workedRows } = await supabase
          .from("brand_date_worked")
          .select("retailer_id,worked_at")
          .eq("brand_id", brandId)
          .eq("rep_id", userId)
          .not("retailer_id", "is", null)
          .order("worked_at", { ascending: false });
        const byRetailer: Record<string, string> = {};
        for (const row of (workedRows ?? []) as { retailer_id: string; worked_at: string }[]) {
          if (!byRetailer[row.retailer_id]) byRetailer[row.retailer_id] = row.worked_at;
        }
        setDateWorkedByRetailer(byRetailer);
      }

      // Fetch submissions for this brand
      const { data: submissionsData } = await supabase
        .from("submissions")
        .select("id,brand_id,retailer_id,category,submitted_at,notes,created_by")
        .eq("brand_id", brandId)
        .order("submitted_at", { ascending: false });

      const nextSubmissionsMap: Record<string, SubmissionRow[]> = {};
      ((submissionsData ?? []) as SubmissionRow[]).forEach((s) => {
        if (!nextSubmissionsMap[s.retailer_id]) nextSubmissionsMap[s.retailer_id] = [];
        nextSubmissionsMap[s.retailer_id].push(s);
      });
      setSubmissionsMap(nextSubmissionsMap);

      // Fetch brand categories for submission dropdown
      const { data: catData, error: catError } = await supabase
        .from("brand_category_access")
        .select("universal_category")
        .eq("brand_id", brandId)
        .order("universal_category");
      const accessCats = ((catData ?? []) as { universal_category: string }[])
        .map((c) => c.universal_category)
        .filter(Boolean);
      if (accessCats.length > 0) {
        setBrandCategories(accessCats);
      } else {
        // Fallback: extract unique non-null categories from the already-loaded pipeline data
        const fallbackCats = [
          ...new Set(
            (pipelineData ?? [])
              .map((r: any) => r.universal_category)
              .filter((c: string | null): c is string => !!c)
          ),
        ].sort();
        setBrandCategories(fallbackCats);
      }

      // Hash scroll is handled in a dedicated effect below — it watches the
      // rendered list so it fires after the target card is actually in the DOM.
    }

    load();
  }, [brandId]);

  // Fetch rep profiles for task assignment (admin/rep only)
  useEffect(() => {
    if (!isStaff) return;
    supabase
      .from("profiles")
      .select("id,full_name")
      .in("role", ["rep", "admin"])
      .order("full_name")
      .then(({ data }) => {
        setRepProfilesList((data as { id: string; full_name: string }[]) ?? []);
      });
  }, [isStaff]);

  // Generate signed URLs for all image attachments whenever cardAttachments loads
  useEffect(() => {
    const allAttachments = Object.values(cardAttachments).flatMap((byMsg) =>
      Object.values(byMsg).flat()
    );
    const imageAttachments = allAttachments.filter((a) => isImageMime(a.mime_type));
    if (!imageAttachments.length) return;

    Promise.all(
      imageAttachments.map(async (a) => {
        const { data } = await supabase.storage
          .from(a.bucket_name)
          .createSignedUrl(a.storage_path, 3600);
        return { id: a.id, url: data?.signedUrl ?? null };
      })
    ).then((results) => {
      const next: Record<string, string> = {};
      results.forEach(({ id, url }) => { if (url) next[id] = url; });
      setSignedImageUrls((prev) => ({ ...prev, ...next }));
    });
  }, [cardAttachments]);

  useEffect(() => {
    const allMsgs = Object.values(inlineMessages).flatMap((t) => [...t.client, ...t.internal]);
    if (allMsgs.length === 0) { setReactions({}); return; }
    const ids = allMsgs.map((m) => m.id);
    supabase
      .from("message_reactions")
      .select("message_id, user_id")
      .in("message_id", ids)
      .eq("reaction", "thumbs_up")
      .then(({ data }) => {
        const map: Record<string, string[]> = {};
        (data ?? []).forEach((r: { message_id: string; user_id: string }) => {
          if (!map[r.message_id]) map[r.message_id] = [];
          map[r.message_id].push(r.user_id);
        });
        setReactions(map);
      });
  }, [inlineMessages]);

  useEffect(() => {
    const ids = [...new Set(Object.values(inlineMessages).flatMap((t) => t.client.map((m) => m.sender_id)).filter((v): v is string => !!v))]
      .filter((id) => !(id in senderRoles));
    if (!ids.length) return;
    let cancelled = false;
    (async () => {
      const { data } = await supabase.from("profiles").select("id,role").in("id", ids);
      if (cancelled || !data) return;
      setSenderRoles((prev) => {
        const next = { ...prev };
        for (const p of data as { id: string; role: string | null }[]) next[p.id] = (p.role ?? "").toLowerCase();
        return next;
      });
    })();
    return () => { cancelled = true; };
  }, [inlineMessages, senderRoles]);

  // Dropdown options: derived from rep_owner_user_id values that appear on the
  // loaded retailers, resolved to profile full_name via repNameById. Values are
  // user_ids; labels are names. Reps with no profile resolved (rare) are skipped.
  const repOptions = useMemo(() => {
    const ownerIds = [...new Set(
      retailers.map((r) => r.rep_owner_user_id).filter((v): v is string => !!v)
    )];
    return ownerIds
      .map((id) => ({ id, name: repNameById[id] ?? "" }))
      .filter((o) => o.name !== "")
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [retailers, repNameById]);

  function defaultPipelineRow(retailerId: string): PipelineRow {
    return {
      brand_id: brandId,
      retailer_id: retailerId,
      account_status: "",
      schedule_mode: "open",
      submitted_date: null,
      submitted_notes: null,
      notes: null,
      authorized_items_note: null,
      universal_category: null,
    };
  }

  // Update a specific row by id
  function updateLocalRow(retailerId: string, rowId: string | undefined, patch: Partial<PipelineRow>) {
    setPipelineMap((prev) => {
      const rows = prev[retailerId] ?? [defaultPipelineRow(retailerId)];
      return {
        ...prev,
        [retailerId]: rows.map((r) => r.id === rowId ? { ...r, ...patch } : r),
      };
    });
  }

  function updateDateEdit(key: string, field: "review_date" | "reset_date", value: string | null) {
    setPendingDateEdits((prev) => ({
      ...prev,
      [key]: { ...prev[key], [field]: value },
    }));
  }

  // Save a single brand_retailer_timing row (account_status, submitted_date, etc.)
  const rowSigKey = (retailerId: string, pRow: PipelineRow) => `${retailerId}|${pRow.universal_category ?? ""}`;
  const rowSig = (pRow: PipelineRow) =>
    JSON.stringify([pRow.account_status, pRow.schedule_mode, pRow.submitted_date ?? null, pRow.submitted_notes ?? null, pRow.notes ?? null]);
  const markRowsSaved = (retailerId: string, rows: PipelineRow[]) =>
    setSavedRowSig((prev) => {
      const next = { ...prev };
      rows.forEach((pr) => { next[rowSigKey(retailerId, pr)] = rowSig(pr); });
      return next;
    });
  // Boxes on this card with edits that haven't been saved yet.
  const unsavedRows = (retailerId: string) =>
    (pipelineMap[retailerId] ?? []).filter((pr) => savedRowSig[rowSigKey(retailerId, pr)] !== undefined && savedRowSig[rowSigKey(retailerId, pr)] !== rowSig(pr));

  // Save every unsaved box on the card (plus anything staged for the calendar), then show "Saved".
  async function saveAllChanges(retailerId: string) {
    setSavingAll(retailerId);
    try {
      for (const pr of unsavedRows(retailerId)) {
        if (!(await saveRow(retailerId, pr))) return;
      }
      const hasCalendarEdits =
        (calendarMap[retailerId] ?? []).some((rv) => pendingDateEdits[rowKey(rv.retailer_name, rv.universal_category, rv.retailer_category_review_name)]) ||
        (pendingManualReviews[retailerId]?.length ?? 0) > 0;
      if (hasCalendarEdits && !(await save(retailerId))) return;
      setStatus("");
      showSavedPopup(retailerId);
    } finally {
      setSavingAll(null);
    }
  }

  async function saveCostOfBusiness(retailerId: string, next: CostOfBusiness): Promise<string | null> {
    const clean = (v: string | null) => (v ?? "").trim() || null;
    const row = {
      brand_id: brandId,
      retailer_id: retailerId,
      stores: clean(next.stores),
      store_type: clean(next.store_type),
      states_in: clean(next.states_in),
      review: clean(next.review),
      distribution: clean(next.distribution),
      cost: clean(next.cost),
      competitors: clean(next.competitors),
      data_driven: next.data_driven,
      adoption: clean(next.adoption),
      halo_effect: next.halo_effect,
      updated_by: userId,
      updated_at: new Date().toISOString(),
    };
    const { error } = await supabase.from("brand_retailer_cost_of_business").upsert(row, { onConflict: "brand_id,retailer_id" });
    if (error) return error.message;
    const { brand_id: _b, retailer_id: _r, updated_by: _u, updated_at: _t, ...saved } = row;
    void _b; void _r; void _u; void _t;
    setCobMap((prev) => ({ ...prev, [retailerId]: saved }));
    setCobMissing(false);
    return null;
  }

  async function saveRow(retailerId: string, pRow: PipelineRow): Promise<boolean> {
    const saveKey = pRow.id ?? `default-${retailerId}-${pRow.universal_category ?? "none"}`;
    const fail = (msg: string) => { setRowSaveState((prev) => ({ ...prev, [saveKey]: msg })); setStatus(msg); return false; };
    setRowSaveState((prev) => ({ ...prev, [saveKey]: "saving" }));
    setStatus("");

    // Also save authorized_items_note from the primary row whenever any row is saved
    const primaryRow = (pipelineMap[retailerId] ?? [defaultPipelineRow(retailerId)])[0];

    if (pRow.id) {
      const { data: updated, error } = await supabase
        .from("brand_retailer_timing")
        .update({
          account_status: pRow.account_status,
          schedule_mode: pRow.schedule_mode,
          submitted_date: pRow.submitted_date,
          submitted_notes: pRow.submitted_notes,
          notes: pRow.notes,
          authorized_items_note: pRow.id === primaryRow.id ? primaryRow.authorized_items_note : undefined,
          last_activity_at: new Date().toISOString(),
        })
        .eq("id", pRow.id)
        .select("id");
      if (error) return fail(error.message);
      // An update blocked by database permissions returns no error, just no rows.
      if (!updated || updated.length === 0) return fail("Not saved: you don't have permission to change this status.");
    } else {
      const { data: inserted, error } = await supabase
        .from("brand_retailer_timing")
        .upsert({
          brand_id: brandId,
          retailer_id: retailerId,
          account_status: pRow.account_status,
          schedule_mode: pRow.schedule_mode,
          submitted_date: pRow.submitted_date,
          submitted_notes: pRow.submitted_notes,
          notes: pRow.notes,
          authorized_items_note: pRow.authorized_items_note,
          universal_category: pRow.universal_category,
          last_activity_at: new Date().toISOString(),
        }, { onConflict: "brand_id,retailer_id,universal_category" })
        .select("id")
        .single();
      if (error) return fail(error.message);
      if (inserted?.id) {
        setPipelineMap((prev) => {
          const rows = prev[retailerId] ?? [];
          return {
            ...prev,
            [retailerId]: rows.map((r) =>
              r.id === undefined && r.universal_category === pRow.universal_category
                ? { ...r, id: inserted.id }
                : r
            ),
          };
        });
      }
    }

    setRowSaveState((prev) => ({ ...prev, [saveKey]: "saved" }));
    setTimeout(() => setRowSaveState((prev) => (prev[saveKey] === "saved" ? { ...prev, [saveKey]: "" } : prev)), 2500);
    markRowsSaved(retailerId, [pRow]);
    return true;
  }

  // Save authorized_items_note + date overrides + manual reviews (non-pipeline fields)
  async function save(retailerId: string): Promise<boolean> {
    setStatus("Saving…");

    // Save ALL pipeline rows for this retailer (account_status, submitted_date, etc.)
    // This ensures submitted_date/submitted_notes are persisted even when the rep
    // clicks this button instead of the per-row "Save".
    const pRows = pipelineMap[retailerId] ?? [];
    for (const pRow of pRows) {
      if (pRow.id) {
        const { error } = await supabase
          .from("brand_retailer_timing")
          .update({
            account_status: pRow.account_status,
            schedule_mode: pRow.schedule_mode,
            submitted_date: pRow.submitted_date,
            submitted_notes: pRow.submitted_notes,
            notes: pRow.notes,
            authorized_items_note: pRow.id === pRows[0]?.id ? pRow.authorized_items_note : undefined,
            last_activity_at: new Date().toISOString(),
          })
          .eq("id", pRow.id);
        if (error) { setStatus(error.message); return false; }
      }
    }
    markRowsSaved(retailerId, pRows.filter((pr) => pr.id));

    // Save any pending date overrides for this retailer's category review rows
    const reviewRows = calendarMap[retailerId] ?? [];
    const savedKeys: string[] = [];

    for (const review of reviewRows) {
      const key = rowKey(review.retailer_name, review.universal_category, review.retailer_category_review_name);
      const pending = pendingDateEdits[key];
      if (!pending) continue;

      const existing = dateOverrides[key];
      const patch = {
        brand_id: brandId,
        retailer_name: review.retailer_name,
        retailer_id: review.retailer_id ?? null,
        universal_category: review.universal_category,
        retailer_category_review_name: review.retailer_category_review_name ?? "",
        updated_by_user_id: userId,
        updated_at: new Date().toISOString(),
        review_date: "review_date" in pending
          ? pending.review_date ?? null
          : (existing?.review_date ?? review.review_date ?? null),
        reset_date: "reset_date" in pending
          ? pending.reset_date ?? null
          : (existing?.reset_date ?? review.reset_date ?? null),
      };

      const { error: overrideError } = await supabase
        .from("brand_category_review_date_overrides")
        .upsert(patch, {
          onConflict: "brand_id,retailer_name,universal_category,retailer_category_review_name",
        });

      if (overrideError) {
        setStatus(overrideError.message);
        return false;
      }

      savedKeys.push(key);
      setDateOverrides((prev) => ({
        ...prev,
        [key]: { review_date: patch.review_date, reset_date: patch.reset_date },
      }));
    }

    if (savedKeys.length > 0) {
      setPendingDateEdits((prev) => {
        const next = { ...prev };
        savedKeys.forEach((k) => delete next[k]);
        return next;
      });
    }

    // Insert pending manual review rows (non-empty category only)
    const drafts = (pendingManualReviews[retailerId] ?? []).filter((d) => d.category.trim());
    for (const draft of drafts) {
      // Upsert: adding a category that was dismissed earlier brings that row back.
      const { data: inserted, error: manualError } = await supabase
        .from("brand_retailer_category_timing")
        .upsert({
          brand_id: brandId,
          retailer_id: retailerId,
          category: draft.category.trim(),
          category_review_date: draft.category_review_date || null,
          reset_date: draft.reset_date || null,
          notes: draft.notes || null,
          dismissed_at: null,
        }, { onConflict: "brand_id,retailer_id,category" })
        .select("id,brand_id,retailer_id,category,category_review_date,reset_date,notes")
        .single();

      if (manualError) {
        setStatus(manualError.message);
        return false;
      }

      if (inserted) {
        const ins = inserted as ManualReviewRow;
        setSavedManualReviews((prev) => ({
          ...prev,
          [retailerId]: [...(prev[retailerId] ?? []).filter((x) => x.id !== ins.id), ins],
        }));
        setDismissedManualReviews((prev) => ({ ...prev, [retailerId]: (prev[retailerId] ?? []).filter((x) => x.id !== ins.id) }));
      }
    }
    setPendingManualReviews((prev) => ({ ...prev, [retailerId]: [] }));

    // Save staged edits to manually added reviews
    for (const mr of savedManualReviews[retailerId] ?? []) {
      const edit = pendingManualEdits[mr.id];
      if (!edit) continue;
      const merged = { ...mr, ...edit };
      if (!merged.category.trim()) { setStatus("A review needs a category."); return false; }
      const { error: editError } = await supabase
        .from("brand_retailer_category_timing")
        .update({
          category: merged.category.trim(),
          category_review_date: merged.category_review_date || null,
          reset_date: merged.reset_date || null,
          notes: merged.notes || null,
        })
        .eq("id", mr.id);
      if (editError) { setStatus(editError.message); return false; }
      setSavedManualReviews((prev) => ({
        ...prev,
        [retailerId]: (prev[retailerId] ?? []).map((x) => (x.id === mr.id ? merged : x)),
      }));
      setPendingManualEdits((prev) => { const next = { ...prev }; delete next[mr.id]; return next; });
    }

    setStatus("Saved ✅");
    return true;
  }

  const emptyTaskDraft = (): TaskDraft => ({ title: "", notes: "", due_date: "", assigned_to: userId ?? "" });
  const filledTaskCount = (retailerId: string) => (taskForms[retailerId] ?? []).filter((t) => t.title.trim()).length;

  function setTaskDraft(retailerId: string, idx: number, patch: Partial<TaskDraft>) {
    setTaskForms((prev) => ({
      ...prev,
      [retailerId]: (prev[retailerId] ?? [emptyTaskDraft()]).map((t, i) => (i === idx ? { ...t, ...patch } : t)),
    }));
  }

  // Saves every row with a title; rows that fail stay in the popup.
  async function saveTask(retailerId: string) {
    const rows = (taskForms[retailerId] ?? []).filter((t) => t.title.trim());
    if (rows.length === 0) return;
    setTaskSaving((prev) => ({ ...prev, [retailerId]: true }));
    const failed: TaskDraft[] = [];
    const added: RetailerTask[] = [];
    try {
      for (const [i, form] of rows.entries()) {
        const res = await fetch("/api/tasks", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title: form.title.trim(),
            notes: form.notes || null,
            due_date: form.due_date || null,
            assigned_to: form.assigned_to || userId || null,
            created_by: userId || null,
            brand_id: brandId,
            retailer_id: retailerId,
          }),
        }).catch(() => null);
        if (!res || !res.ok) { failed.push(form); continue; }
        const assigneeName = repProfilesList.find((p) => p.id === (form.assigned_to || userId))?.full_name ?? null;
        added.push({
          id: `optimistic-${Date.now()}-${i}`,
          title: form.title.trim(),
          due_date: form.due_date || null,
          assigned_profile: { full_name: assigneeName },
        });
      }
      if (added.length) {
        // Optimistically prepend to the retailer task list
        setRetailerTasksMap((prev) => ({ ...prev, [retailerId]: [...added, ...(prev[retailerId] ?? [])] }));
      }
      if (failed.length) {
        setTaskForms((prev) => ({ ...prev, [retailerId]: failed }));
        setStatus(`${failed.length} task${failed.length === 1 ? "" : "s"} could not be saved. Try again.`);
      } else {
        setTasksPopupFor(null);
        setTaskForms((prev) => ({ ...prev, [retailerId]: [emptyTaskDraft()] }));
      }
    } finally {
      setTaskSaving((prev) => ({ ...prev, [retailerId]: false }));
    }
  }

  // Saves every row that has a date; rows that fail stay in the popup.
  async function saveSubmission(retailerId: string) {
    const rows = (submissionForms[retailerId] ?? []).filter((d) => d.submitted_at);
    if (rows.length === 0) return;
    setSubmissionSaving((prev) => ({ ...prev, [retailerId]: true }));
    const { data: inserted, error } = await supabase
      .from("submissions")
      .insert(rows.map((form) => ({
        brand_id: brandId,
        retailer_id: retailerId,
        category: form.category || null,
        submitted_at: form.submitted_at,
        notes: form.notes || null,
        created_by: userId || null,
      })))
      .select("id,brand_id,retailer_id,category,submitted_at,notes,created_by");
    setSubmissionSaving((prev) => ({ ...prev, [retailerId]: false }));
    // One insert for all rows: if it fails, nothing is saved and the rows stay.
    if (error) { setSubmissionError((prev) => ({ ...prev, [retailerId]: `${error.message} Nothing was saved.` })); return; }
    setSubmissionError((prev) => ({ ...prev, [retailerId]: "" }));
    if (inserted?.length) {
      setSubmissionsMap((prev) => ({
        ...prev,
        [retailerId]: [...(inserted as SubmissionRow[]), ...(prev[retailerId] ?? [])]
          .sort((x, y) => (y.submitted_at ?? "").localeCompare(x.submitted_at ?? "")),
      }));
    }
    setSubmissionsPopupFor(null);
    setSubmissionForms((prev) => ({ ...prev, [retailerId]: [emptySubmissionDraft()] }));
  }

  // Save new review/reset dates for one Category Timing line. Calendar lines are
  // saved as a date override (same as the calendar editor); manually added
  // reviews are updated in place.
  async function saveTimingEdit(
    retailerId: string,
    target: { kind: "calendar"; review: CategoryReviewRow } | { kind: "manual"; row: ManualReviewRow }
  ) {
    if (!editingTiming) return;
    const review_date = editingTiming.review || null;
    const reset_date = editingTiming.reset || null;
    setTimingEditSaving(true);
    setTimingEditError("");
    if (target.kind === "calendar") {
      const rv = target.review;
      const key = rowKey(rv.retailer_name, rv.universal_category, rv.retailer_category_review_name);
      const { data: saved, error } = await supabase
        .from("brand_category_review_date_overrides")
        .upsert({
          brand_id: brandId,
          retailer_name: rv.retailer_name,
          retailer_id: rv.retailer_id ?? null,
          universal_category: rv.universal_category,
          retailer_category_review_name: rv.retailer_category_review_name ?? "",
          updated_by_user_id: userId,
          updated_at: new Date().toISOString(),
          review_date,
          reset_date,
        }, { onConflict: "brand_id,retailer_name,universal_category,retailer_category_review_name" })
        .select("brand_id");
      setTimingEditSaving(false);
      if (error) { setTimingEditError(error.message); return; }
      if (!saved || saved.length === 0) { setTimingEditError("Not saved: you don't have permission to change these dates."); return; }
      setDateOverrides((prev) => ({ ...prev, [key]: { review_date, reset_date } }));
      // Drop any unsaved calendar-editor edit for this line so it doesn't overwrite this one later.
      setPendingDateEdits((prev) => { const next = { ...prev }; delete next[key]; return next; });
    } else {
      const mr = target.row;
      const { data: saved, error } = await supabase
        .from("brand_retailer_category_timing")
        .update({ category_review_date: review_date, reset_date })
        .eq("id", mr.id)
        .select("id");
      setTimingEditSaving(false);
      if (error) { setTimingEditError(error.message); return; }
      if (!saved || saved.length === 0) { setTimingEditError("Not saved: you don't have permission to change these dates."); return; }
      setSavedManualReviews((prev) => ({
        ...prev,
        [retailerId]: (prev[retailerId] ?? []).map((x) => (x.id === mr.id ? { ...x, category_review_date: review_date, reset_date } : x)),
      }));
      setPendingManualEdits((prev) => {
        if (!prev[mr.id]) return prev;
        const rest = { ...prev[mr.id] };
        delete rest.category_review_date;
        delete rest.reset_date;
        return { ...prev, [mr.id]: rest };
      });
    }
    setEditingTiming(null);
  }

  async function deleteSubmission(retailerId: string, submissionId: string) {
    const { error } = await supabase.from("submissions").delete().eq("id", submissionId);
    if (error) { setStatus(error.message); return; }
    setSubmissionsMap((prev) => ({
      ...prev,
      [retailerId]: (prev[retailerId] ?? []).filter((s) => s.id !== submissionId),
    }));
  }

  async function markWorkedRetailer(retailerId: string) {
    if (!userId || !brandId) return;
    setDateWorkedSaving((prev) => ({ ...prev, [retailerId]: true }));
    const today = new Date().toISOString().split("T")[0];
    const { error } = await supabase.from("brand_date_worked").insert({
      brand_id: brandId,
      rep_id: userId,
      retailer_id: retailerId,
      worked_at: today,
    });
    if (!error) setDateWorkedByRetailer((prev) => ({ ...prev, [retailerId]: today }));
    setDateWorkedSaving((prev) => ({ ...prev, [retailerId]: false }));
  }

  async function snoozeRetailer(retailerId: string) {
    if (!userId || !brandId) return;
    setSnoozeSaving((prev) => ({ ...prev, [retailerId]: true }));
    const today = new Date().toISOString().split("T")[0];
    const { error: snoozeErr } = await supabase.from("brand_date_worked").insert({
      brand_id: brandId,
      rep_id: userId,
      retailer_id: retailerId,
      worked_at: today,
    });
    if (!snoozeErr) setDateWorkedByRetailer((prev) => ({ ...prev, [retailerId]: today }));
    setSnoozeSaving((prev) => ({ ...prev, [retailerId]: false }));
  }

  async function openSkuModal(retailerId: string, retailerName: string) {
    setSkuModal({ retailerId, retailerName });
    setSkuEditMode(false);
    setSkuModalLoading(true);
    setSkuModalItems([]);

    const brandName = brand?.name ?? "";

    // Two separate queries to avoid PostgREST .or() issues with ilike percent signs:
    // Query 1: rows with brand_id set; Query 2: legacy rows with brand_id null matched by client_name
    const [byIdRes, byNameRes, bpRes] = await Promise.all([
      supabase.from("authorized_products").select("upc").eq("brand_id", brandId).eq("retailer_id", retailerId),
      supabase.from("authorized_products").select("upc").is("brand_id", null).ilike("client_name", `%${brandName}%`).eq("retailer_id", retailerId),
      supabase.from("brand_products").select("id,description,retail_upc").eq("brand_id", brandId).order("description"),
    ]);

    // Merge and deduplicate by UPC
    const seenUpcs = new Set<string>();
    const mergedUpcs: { upc: string }[] = [];
    for (const r of [...(byIdRes.data ?? []), ...(byNameRes.data ?? [])] as { upc: string }[]) {
      if (r.upc && !seenUpcs.has(r.upc)) { seenUpcs.add(r.upc); mergedUpcs.push(r); }
    }
    mergedUpcs.sort((a, b) => a.upc.localeCompare(b.upc));

    const bpData = (bpRes.data ?? []) as { id: string; description: string; retail_upc: string | null }[];

    // Join descriptions from brand_products by UPC
    const bpByUpc: Record<string, string> = {};
    bpData.forEach((p) => { if (p.retail_upc) bpByUpc[p.retail_upc] = p.description; });

    setAllBrandProducts(bpData);
    setSkuModalItems(
      mergedUpcs.map((r) => ({ sku_description: bpByUpc[r.upc] ?? r.upc, upc: r.upc }))
    );
    setSkuModalLoading(false);
  }

  function enterSkuEditMode() {
    const currentUpcs = new Set(skuModalItems.map((i) => i.upc).filter(Boolean));
    setSkuEditSelected(currentUpcs);
    setSkuEditMode(true);
  }

  async function saveSkuEdit() {
    if (!skuModal || !brand) return;
    setSkuEditSaving(true);

    const brandName = brand.name;
    const retailerId = skuModal.retailerId;
    const retailerName = skuModal.retailerName;

    // Determine additions and removals by comparing with current authorized set
    const currentUpcs = new Set(skuModalItems.map((i) => i.upc).filter(Boolean));
    const toAdd = [...skuEditSelected].filter((upc) => !currentUpcs.has(upc));
    const toRemove = [...currentUpcs].filter((upc) => !skuEditSelected.has(upc));

    // Remove deauthorized rows (scoped to this brand+retailer+upc)
    for (const upc of toRemove) {
      await supabase
        .from("authorized_products")
        .delete()
        .eq("brand_id", brandId)
        .eq("retailer_id", retailerId)
        .eq("upc", String(upc));
    }

    // Add newly authorized rows
    if (toAdd.length > 0) {
      const insertRows = toAdd.map((upc) => {
        const product = allBrandProducts.find((p) => p.retail_upc === upc);
        return {
          brand_id: brandId,
          client_name: brandName,
          brand_source: brandName,
          sku_description: product?.description ?? upc,
          upc: String(upc),
          raw_retailer_name: retailerName,
          retailer_name: retailerName,
          retailer_id: retailerId,
          authorized: true,
          authorization_source: "manual",
        };
      });
      await supabase.from("authorized_products").insert(insertRows);
    }

    // Refresh modal items using brand_id + retailer_id
    const { data } = await supabase
      .from("authorized_products")
      .select("sku_description,upc")
      .eq("brand_id", brandId)
      .eq("retailer_id", retailerId)
      .order("sku_description");

    setSkuModalItems((data ?? []) as { sku_description: string; upc: string }[]);
    setSkuEditMode(false);
    setSkuEditSaving(false);
  }

  async function openAttachment(storagePath: string) {
    const { data, error } = await supabase.storage
      .from("brand-message-attachments")
      .createSignedUrl(storagePath, 60);
    if (error || !data?.signedUrl) {
      setStatus(error?.message || "Unable to open attachment.");
      return;
    }
    window.open(data.signedUrl, "_blank");
  }

  async function dismissReview(review: CategoryReviewRow) {
    if (!userId) return;
    const calId = review.category_review_id;

    // Optimistic
    setDismissedReviewIds((prev) => new Set([...prev, calId]));

    const { error } = await supabase
      .from("brand_category_review_dismissals")
      .upsert(
        { brand_id: brandId, category_review_id: calId, dismissed_by_user_id: userId },
        { onConflict: "brand_id,category_review_id" }
      );

    if (error) {
      setDismissedReviewIds((prev) => {
        const next = new Set(prev);
        next.delete(calId);
        return next;
      });
      setStatus(error.message);
    }
  }

  async function restoreReview(review: CategoryReviewRow) {
    const calId = review.category_review_id;

    // Optimistic
    setDismissedReviewIds((prev) => {
      const next = new Set(prev);
      next.delete(calId);
      return next;
    });

    const { error } = await supabase
      .from("brand_category_review_dismissals")
      .delete()
      .eq("brand_id", brandId)
      .eq("category_review_id", calId);

    if (error) {
      setDismissedReviewIds((prev) => new Set([...prev, calId]));
      setStatus(error.message);
    }
  }

  // Brand-only reviews are dismissed (hidden for this brand), not deleted; Restore brings them back.
  async function deleteManualReview(retailerId: string, rowId: string) {
    const row = (savedManualReviews[retailerId] ?? []).find((r) => r.id === rowId);
    const now = new Date().toISOString();
    const { data, error } = await supabase
      .from("brand_retailer_category_timing")
      .update({ dismissed_at: now })
      .eq("id", rowId)
      .select("id");
    if (error) { setStatus(error.message); return; }
    if (!data?.length) { setStatus("Not dismissed: you don't have permission to change this review."); return; }
    setSavedManualReviews((prev) => ({
      ...prev,
      [retailerId]: (prev[retailerId] ?? []).filter((r) => r.id !== rowId),
    }));
    if (row) setDismissedManualReviews((prev) => ({ ...prev, [retailerId]: [...(prev[retailerId] ?? []), { ...row, dismissed_at: now }] }));
  }

  async function restoreManualReview(retailerId: string, rowId: string) {
    const row = (dismissedManualReviews[retailerId] ?? []).find((r) => r.id === rowId);
    const { data, error } = await supabase
      .from("brand_retailer_category_timing")
      .update({ dismissed_at: null })
      .eq("id", rowId)
      .select("id");
    if (error) { setStatus(error.message); return; }
    if (!data?.length) { setStatus("Not restored: you don't have permission to change this review."); return; }
    setDismissedManualReviews((prev) => ({ ...prev, [retailerId]: (prev[retailerId] ?? []).filter((r) => r.id !== rowId) }));
    if (row) setSavedManualReviews((prev) => ({ ...prev, [retailerId]: [...(prev[retailerId] ?? []), { ...row, dismissed_at: null }] }));
  }

  async function getClientEmails(): Promise<string[]> {
    if (!brandId) return [];
    const { data, error } = await supabase.rpc("get_brand_client_emails", { p_brand_id: brandId });
    if (error) return [];
    return ((data as Array<{ email: string }>) ?? []).map((r) => r.email).filter(Boolean);
  }

  async function uploadCardFile(retailerId: string, visibility: "client" | "internal", messageId: string, file: File) {
    const fileExt = file.name.split(".").pop() || "file";
    const filePath = `${brandId}/${retailerId}/${Date.now()}-${Math.random().toString(36).slice(2)}.${fileExt}`;
    const { error: storageError } = await supabase.storage
      .from("brand-message-attachments")
      .upload(filePath, file);
    if (storageError) { console.error("Upload failed:", storageError.message); return; }
    await supabase.from("brand_retailer_attachments").insert({
      brand_id: brandId,
      retailer_id: retailerId,
      message_id: messageId,
      visibility,
      bucket_name: "brand-message-attachments",
      storage_path: filePath,
      file_name: file.name,
      mime_type: file.type || null,
      file_size: file.size,
      uploaded_by_user_id: userId,
    });
  }

  async function editMessage(messageId: string, retailerId: string, visibility: "client" | "internal", newBody: string) {
    const { error } = await supabase
      .from("brand_retailer_messages")
      .update({ body: newBody })
      .eq("id", messageId);
    if (error) { setStatus(error.message); return; }
    setInlineMessages((prev) => {
      const stream = visibility === "internal" ? "internal" : "client";
      const msgs = prev[retailerId]?.[stream] ?? [];
      return {
        ...prev,
        [retailerId]: {
          ...prev[retailerId],
          [stream]: msgs.map((m) => m.id === messageId ? { ...m, body: newBody } : m),
        },
      };
    });
    setEditingMessages((prev) => {
      const next = { ...prev };
      delete next[messageId];
      return next;
    });
  }

  async function deleteMessage(messageId: string, retailerId: string, visibility: "client" | "internal") {
    // message_reads has no confirmed FK cascade in live DB — clean up manually
    await supabase.from("message_reads").delete().eq("message_id", messageId);
    const { error } = await supabase
      .from("brand_retailer_messages")
      .delete()
      .eq("id", messageId);
    if (error) { setStatus(error.message); return; }
    setInlineMessages((prev) => {
      const stream = visibility === "internal" ? "internal" : "client";
      const msgs = prev[retailerId]?.[stream] ?? [];
      return {
        ...prev,
        [retailerId]: {
          ...prev[retailerId],
          [stream]: msgs.filter((m) => m.id !== messageId),
        },
      };
    });
    setDeletingMessageId(null);
  }

  async function sendMessage(retailerId: string) {
    const activeTab: "client" | "internal" = isRepOrAdmin ? cardTab[retailerId] ?? "client" : "client";
    const text = (cardCompose[retailerId] ?? "").trim();
    const file = cardFile[retailerId] ?? null;
    if (!text && !file) return;

    setCardSending((prev) => ({ ...prev, [retailerId]: true }));

    const senderName = userFullName || "Cultivate";
    const { data: insertedMsg, error: msgError } = await supabase
      .from("brand_retailer_messages")
      .insert({
        brand_id: brandId,
        retailer_id: retailerId,
        visibility: activeTab,
        sender_id: userId,
        sender_name: senderName,
        body: text || "[Attachment]",
      })
      .select("id,brand_id,retailer_id,sender_id,sender_name,body,created_at,visibility")
      .single();

    if (msgError || !insertedMsg) {
      setStatus(msgError?.message || "Unable to send message.");
      setCardSending((prev) => ({ ...prev, [retailerId]: false }));
      return;
    }

    // Optimistic update
    const newMsg: MessageRow = insertedMsg as MessageRow;
    setInlineMessages((prev) => {
      const current = prev[retailerId] ?? { client: [], internal: [] };
      return {
        ...prev,
        [retailerId]: {
          ...current,
          [activeTab]: [newMsg, ...current[activeTab]],
        },
      };
    });

    setCardCompose((prev) => ({ ...prev, [retailerId]: "" }));
    setCardFile((prev) => ({ ...prev, [retailerId]: null }));

    if (file) {
      await uploadCardFile(retailerId, activeTab, insertedMsg.id, file);
    }

    try {
      await logActivity({ userId, brandId, retailerId, type: "note", description: activeTab === "client" ? "Client message" : "Internal note" });
    } catch { /* non-fatal */ }

    // Auto-stamp date worked (silent — no extra UI feedback)
    if (isStaff) {
      const today = new Date().toISOString().split("T")[0];
      supabase.from("brand_date_worked").insert({
        brand_id: brandId,
        rep_id: userId,
        retailer_id: retailerId,
        worked_at: today,
      }); // fire and forget
    }

    if (isStaff && activeTab === "client" && brand?.message_notifications_enabled) {
      try {
        const r = retailers.find((ret) => ret.id === retailerId);
        const retailerName = r?.banner?.trim() ? r.banner : r?.name ?? "Retailer";
        const recipients = await getClientEmails();
        if (recipients.length > 0) {
          await fetch("/api/send-client-email", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              brand_name: brand!.name,
              retailer_name: retailerName,
              message_body: text || "New attachment added.",
              recipients,
              actor_name: senderName,
              event_type: "message",
              brand_id: brandId,
              retailer_id: retailerId,
            }),
          });
        }
      } catch (emailErr) {
        console.error("Email notification failed", emailErr);
      }
    }

    // Inverse direction: when a client/owner posts a client-visible message,
    // notify the rep assigned to this retailer. Rep email + opt-out are
    // resolved server-side by /api/send-client-email (auth.users is not
    // readable client-side).
    if (!isStaff && activeTab === "client" && brand?.message_notifications_enabled) {
      try {
        const r = retailers.find((ret) => ret.id === retailerId);
        const retailerName = r?.banner?.trim() ? r.banner : r?.name ?? "Retailer";
        await fetch("/api/send-client-email", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            brand_name: brand!.name,
            retailer_name: retailerName,
            message_body: text || "New attachment added.",
            subject: `New message from ${brand!.name} on ${retailerName}`,
            actor_name: senderName,
            event_type: "message",
            brand_id: brandId,
            retailer_id: retailerId,
            notify_rep_for_retailer_id: retailerId,
            message_id: insertedMsg.id,
          }),
        });
      } catch (emailErr) {
        console.error("Rep email notification failed", emailErr);
      }
    }

    setCardSending((prev) => ({ ...prev, [retailerId]: false }));
  }

  async function toggleReaction(messageId: string) {
    if (!userId) return;
    const alreadyLiked = reactions[messageId]?.includes(userId) ?? false;
    setReactions((prev) => ({
      ...prev,
      [messageId]: alreadyLiked
        ? (prev[messageId] ?? []).filter((uid) => uid !== userId)
        : [...(prev[messageId] ?? []), userId],
    }));
    if (alreadyLiked) {
      await supabase
        .from("message_reactions")
        .delete()
        .eq("message_id", messageId)
        .eq("user_id", userId)
        .eq("reaction", "thumbs_up");
    } else {
      await supabase
        .from("message_reactions")
        .insert({ message_id: messageId, user_id: userId, reaction: "thumbs_up" });
    }
  }

  const brandName = useMemo(() => brand?.name ?? "Brand", [brand]);
  // Shared brand header (in the brand layout): keep this page's brand name in step after a rename.
  useBrandHeaderSlot({ onRenamed: (name) => setBrand((b) => (b ? { ...b, name } : b)) });

  const filteredRetailers = useMemo(() => {
    const t = todayISO();
    const next30 = addDaysISO(t, 30);
    const prev30 = addDaysISO(t, -30);
    const q = query.trim().toLowerCase();

    function matchesFilter(r: Retailer): boolean {
      const rows = pipelineMap[r.id];
      if (!rows) return false;
      const primaryRow = rows[0];
      const calendarRows = calendarMap[r.id] ?? [];
      const nextReview = calendarRows.find((entry) => !!entry.review_date);

      if (selectedFilter === "all") return true;

      if (selectedFilter === "in_motion") {
        return rows.some(
          (row) =>
            row.account_status === "in_process" ||
            // legacy
            row.account_status === "open_review" ||
            row.account_status === "under_review" ||
            row.account_status === "waiting_for_retailer_to_publish_review"
        );
      }

      if (selectedFilter === "upcoming") {
        return (
          primaryRow.schedule_mode === "scheduled" &&
          !primaryRow.submitted_date &&
          !!nextReview?.review_date &&
          isBetweenInclusive(nextReview.review_date, t, next30)
        );
      }

      if (selectedFilter === "submitted_any") {
        return (submissionsMap[r.id]?.length ?? 0) > 0;
      }

      if (selectedFilter === "submitted_recent") {
        const subs = submissionsMap[r.id] ?? [];
        return subs.some((s) => isBetweenInclusive(s.submitted_at.slice(0, 10), prev30, t));
      }

      if (selectedFilter === "authorized") {
        return !!authorizedMap[r.id];
      }

      // Task filters (from the All Brands chips) only look at the signed-in person's own tasks.
      if (selectedFilter === "open_tasks") {
        return (retailerTasksMap[r.id] ?? []).some((task) => task.assigned_to === userId);
      }

      if (selectedFilter === "overdue_tasks") {
        return (retailerTasksMap[r.id] ?? []).some((task) => task.assigned_to === userId && !!task.due_date && task.due_date.slice(0, 10) < t);
      }

      // Direct status match (new + legacy values)
      return rows.some((row) => row.account_status === selectedFilter);
    }

    function matchesSearch(r: Retailer): boolean {
      if (!q) return true;

      const banner = (r.banner ?? "").toLowerCase();
      const parent = (r.name ?? "").toLowerCase();
      const channel = (r.channel ?? "").toLowerCase();
      const region = (r.hq_region ?? "").toLowerCase();
      // Resolved owner name (full_name) — fall back to team_owner for any row
      // whose owner profile didn't resolve, so search degrades gracefully.
      const repOwner = (
        repNameById[r.rep_owner_user_id ?? ""] ?? r.team_owner ?? ""
      ).toLowerCase();

      return (
        banner.includes(q) ||
        parent.includes(q) ||
        channel.includes(q) ||
        region.includes(q) ||
        repOwner.includes(q)
      );
    }

    function matchesRep(r: Retailer): boolean {
      if (selectedRep === "all") return true;
      // selectedRep is now a rep_owner_user_id (from the dropdown values below)
      return (r.rep_owner_user_id ?? "") === selectedRep;
    }

    return retailers.filter((r) => matchesFilter(r) && matchesSearch(r) && matchesRep(r));
  }, [retailers, pipelineMap, calendarMap, authorizedMap, submissionsMap, retailerTasksMap, userId, selectedFilter, query, selectedRep, repNameById]);

  // Scroll to the #retailer-<id> hash once the target card is actually
  // in the DOM. Notification emails deep-link to this hash; the original
  // 100ms timeout inside load() raced with React's render and lazy children,
  // so it often missed. Polling with rAF and a hard cap keeps this cheap.
  useEffect(() => {
    if (didHashScrollRef.current) return;
    if (typeof window === "undefined") return;
    const hash = window.location.hash;
    if (!hash) return;
    if (filteredRetailers.length === 0) return;
    const targetId = hash.slice(1);
    if (!targetId.startsWith("retailer-")) return;

    let attempts = 0;
    let stopped = false;
    const tryScroll = () => {
      if (stopped) return;
      const el = document.getElementById(targetId);
      if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "start" });
        didHashScrollRef.current = true;
        return;
      }
      attempts++;
      if (attempts > 20) {
        console.warn(`[hash-scroll] #${targetId} never appeared — may be filtered out`);
        return;
      }
      requestAnimationFrame(() => setTimeout(tryScroll, 50));
    };
    tryScroll();
    return () => { stopped = true; };
  }, [filteredRetailers]);

  // One retailer card. Used by the "My Retailers" top card and the list below it.
  // inTop: shown in the "My Retailers" top card, where the Rep Owner is already on the left.
  const renderRetailerCard = (r: Retailer, inTop = false) => {
            const pipelineRows = pipelineMap[r.id] ?? [defaultPipelineRow(r.id)];
            const row = pipelineRows[0]; // primary row — used for header badge, border, legacy fields
            const isMultiCategory = pipelineRows.length > 1;
            const headline = r.banner?.trim() ? r.banner : r.name;
            const allReviewRows = calendarMap[r.id] ?? [];
            const reviewRows = allReviewRows.filter(
              (rev) => !dismissedReviewIds.has(rev.category_review_id)
            );
            const dismissedCardRows = isRepOrAdmin
              ? allReviewRows.filter((rev) => dismissedReviewIds.has(rev.category_review_id))
              : [];
            const authorized = authorizedMap[r.id];
            const hasLegacyNotes = !!row.notes?.trim();
            const activeTab: "client" | "internal" = isRepOrAdmin ? cardTab[r.id] ?? "client" : "client";
            const clientMsgs = inlineMessages[r.id]?.client ?? [];
            const internalMsgs = inlineMessages[r.id]?.internal ?? [];
            // Chat box for the card's messages. Clients: the client-visible thread only.
            // Team: Client-visible / Internal tabs. Team on the right (light), client on the left (dark).
            const renderChat = (inPanel = false) => {
                    const stream: "client" | "internal" = isRepOrAdmin ? cardTab[r.id] ?? "client" : "client";
                    const isInternal = stream === "internal";
                    const msgTools = (m: MessageRow, align: "start" | "end") => {
                      if (!inPanel || !isRepOrAdmin) return null;
                      const isEditing = editingMessages[m.id] !== undefined;
                      const isDeleting = deletingMessageId === m.id;
                      const myReaction = reactions[m.id]?.includes(userId ?? "");
                      const count = reactions[m.id]?.length ?? 0;
                      if (isEditing) {
                        return (
                          <div className="w-full space-y-1.5 pt-1">
                            <textarea
                              className="border rounded-lg px-3 py-2 w-full text-sm"
                              style={{ borderColor: "#c9d4dc", background: "var(--card)", color: "var(--foreground)" }}
                              rows={3}
                              value={editingMessages[m.id]}
                              onChange={(e) => setEditingMessages((prev) => ({ ...prev, [m.id]: e.target.value }))}
                            />
                            <div className={`flex gap-2 ${align === "end" ? "justify-end" : ""}`}>
                              <button type="button" className="text-xs px-2 py-1 rounded font-medium" style={{ background: "#123b52", color: "#fff" }}
                                onClick={() => editMessage(m.id, r.id, m.visibility, editingMessages[m.id])}>Save</button>
                              <button type="button" className="text-xs px-2 py-1 rounded" style={{ border: "1px solid #c9d4dc", color: "var(--muted-foreground)" }}
                                onClick={() => setEditingMessages((prev) => { const next = { ...prev }; delete next[m.id]; return next; })}>Cancel</button>
                            </div>
                          </div>
                        );
                      }
                      if (isDeleting) {
                        return (
                          <div className={`flex items-center gap-2 pt-1 ${align === "end" ? "justify-end" : ""}`}>
                            <span className="text-xs" style={{ color: "var(--muted-foreground)" }}>Delete this message?</span>
                            <button type="button" className="text-xs px-2 py-0.5 rounded font-medium" style={{ background: "#dc2626", color: "#fff" }}
                              onClick={() => deleteMessage(m.id, r.id, m.visibility)}>Delete</button>
                            <button type="button" className="text-xs px-2 py-0.5 rounded" style={{ border: "1px solid #c9d4dc", color: "var(--muted-foreground)" }}
                              onClick={() => setDeletingMessageId(null)}>Cancel</button>
                          </div>
                        );
                      }
                      return (
                        <div className={`flex items-center gap-2.5 pt-0.5 px-1 ${align === "end" ? "justify-end" : ""}`}>
                          <button
                            type="button"
                            onClick={() => toggleReaction(m.id)}
                            className="inline-flex items-center gap-1 text-xs font-semibold rounded-full px-2.5 py-0.5 transition-all hover:scale-105"
                            style={myReaction
                              ? { background: "#fde68a", border: "1px solid #f59e0b", color: "#92400e" }
                              : { background: "#fff", border: "1px solid #c9d4dc", color: "#123b52" }}
                            title={myReaction ? "Remove reaction" : "React with 👍"}
                          >
                            👍{count > 0 ? ` ${count}` : ""}
                          </button>
                          <button type="button" className="text-[11px] opacity-60 hover:opacity-100" style={{ color: "var(--muted-foreground)" }}
                            onClick={() => setEditingMessages((prev) => ({ ...prev, [m.id]: m.body }))}>Edit</button>
                          <button type="button" className="text-[11px] opacity-60 hover:opacity-100" style={{ color: "var(--muted-foreground)" }}
                            onClick={() => setDeletingMessageId(m.id)}>Delete</button>
                        </div>
                      );
                    };
                    // In the admin's client view nobody is "me": messages sit by sender role.
                    const me = clientPreview ? "" : userId;
                    const thread = [...(isInternal ? internalMsgs : clientMsgs)].sort((a, b) => (a.created_at ?? "").localeCompare(b.created_at ?? ""));
                    const fmtWhen = (v: string) => {
                      const d = new Date(v);
                      return Number.isNaN(d.getTime()) ? "" : d.toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
                    };
                    return (
                      <div className="flex flex-col rounded-xl overflow-hidden" style={{ border: "1px solid #c9d4dc", background: isInternal ? "#e9edf0" : "#f3f6f8" }}>
                        {isRepOrAdmin && !inPanel && (
                          <div className="flex items-center gap-1 px-2 pt-2" style={{ background: "#123b52" }}>
                            {([["client", "Client-visible", clientMsgs.length], ["internal", "Internal", internalMsgs.length]] as const).map(([tab, label, count]) => (
                              <button
                                key={tab}
                                type="button"
                                className="flex items-center gap-1.5 rounded-t-[6px] px-3 py-1.5 text-xs font-medium transition-colors"
                                style={stream === tab
                                  ? { background: isInternal ? "#e9edf0" : "#f3f6f8", color: "#123b52", borderTop: "2px solid #78f5cd" }
                                  : { background: "#2f5f78", color: "#fff", borderTop: "2px solid transparent" }}
                                onClick={() => setCardTab((prev) => ({ ...prev, [r.id]: tab }))}
                              >
                                {label}
                                <span className="rounded-full px-1.5 text-[10px] font-semibold" style={{ background: "#78f5cd", color: "#123b52" }}>{count}</span>
                              </button>
                            ))}
                            <button
                              type="button"
                              className="ml-auto mb-1 px-2 py-1 text-xs underline"
                              style={{ color: "#78f5cd" }}
                              title="Edit or delete messages"
                              onClick={() => setMessagesPopupFor(r.id)}
                            >
                              Edit messages
                            </button>
                          </div>
                        )}
                        {isInternal && (
                          <div className="px-3 pt-2 text-xs font-medium" style={{ color: "var(--muted-foreground)" }}>Internal: not visible to the client</div>
                        )}
                        <div
                          className={`flex flex-col p-3 overflow-y-auto ${isInternal ? "gap-0" : "gap-2"}`}
                          style={inPanel ? { maxHeight: "calc(100vh - 300px)", minHeight: 240 } : { maxHeight: 320, minHeight: 140 }}
                          ref={(el) => { const k = `${stream}:${thread.length}`; if (el && el.dataset.n !== k) { el.dataset.n = k; el.scrollTop = el.scrollHeight; } }}
                        >
                          {thread.length === 0 ? (
                            <div className="m-auto text-sm text-center" style={{ color: "var(--muted-foreground)" }}>
                              {isRepOrAdmin ? (isInternal ? "No internal notes yet." : "No client-visible messages yet.") : "No messages yet. Send the Cultivate team a message below."}
                            </div>
                          ) : (
                            thread.map((m) => {
                              // Same as the Rep Inbox: your own messages on the right in a dark bubble; the
                              // client and everyone else on the left in a light one. In the admin's client
                              // preview nobody is "me", so the client's messages take the right/dark side.
                              const mine = !!me && m.sender_id === me;
                              const senderRole = m.sender_id ? senderRoles[m.sender_id] : undefined;
                              const fromClient = (!isRepOrAdmin && mine)
                                || (!!m.sender_id && brandClients.some((c) => c.id === m.sender_id))
                                || (senderRole !== undefined && senderRole !== "" && senderRole !== "admin" && senderRole !== "rep");
                              const right = clientPreview ? fromClient : mine;
                              const attachments = cardAttachments[r.id]?.[m.id] ?? [];
                              const hideBody = m.body === "[Attachment]" && attachments.length > 0;
                              if (isInternal) {
                                // Internal notes read as a comment thread: avatar, name, time, note. Full width, no bubbles.
                                const who = mine ? "You" : m.sender_name ?? "Cultivate";
                                const initials = (m.sender_name ?? "C").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("");
                                return (
                                  <div key={m.id} className="flex items-start gap-2.5 py-2 first:pt-0" style={{ borderBottom: "1px solid #d5dde3" }}>
                                    <div className="w-7 h-7 rounded-full shrink-0 flex items-center justify-center text-[11px] font-semibold"
                                      style={mine ? { background: "#123b52", color: "#78f5cd" } : { background: "#c9d4dc", color: "#123b52" }}>
                                      {initials}
                                    </div>
                                    <div className="min-w-0 flex-1">
                                      <div className="flex items-baseline gap-2">
                                        <span className="text-sm font-semibold" style={{ color: "#123b52" }}>{who}</span>
                                        <span className="text-[11px]" style={{ color: "var(--muted-foreground)" }}>{fmtWhen(m.created_at)}</span>
                                      </div>
                                      {!hideBody && <div className="text-sm whitespace-pre-wrap break-words" style={{ color: "var(--foreground)" }}>{m.body}</div>}
                                      {attachments.map((a) => (
                                        <div key={a.id}>
                                          {isImageMime(a.mime_type) && signedImageUrls[a.id] && (
                                            // eslint-disable-next-line @next/next/no-img-element
                                            <img src={signedImageUrls[a.id]} alt={a.file_name} className="rounded-md mb-1 cursor-pointer" style={{ maxWidth: 260, display: "block" }}
                                              onClick={() => openAttachment(a.storage_path)} />
                                          )}
                                        <button
                                          key={a.id}
                                          type="button"
                                          onClick={() => openAttachment(a.storage_path)}
                                          className="flex items-center gap-1 text-xs underline text-left mt-0.5"
                                          style={{ color: "#123b52" }}
                                        >
                                          📎 {a.file_name}{a.file_size ? ` (${formatFileSize(a.file_size)})` : ""}
                                        </button>
                                        </div>
                                      ))}
                                      {msgTools(m, "start")}
                                    </div>
                                  </div>
                                );
                              }
                              return (
                                <div key={m.id} className={`flex flex-col max-w-[80%] ${right ? "self-end items-end" : "self-start items-start"}`}>
                                  <div className="text-[11px] mb-0.5 px-1" style={{ color: "var(--muted-foreground)" }}>
                                    {mine ? "You" : m.sender_name ?? "Cultivate"} · {fmtWhen(m.created_at)}
                                  </div>
                                  <div
                                    className={`px-3 py-2 text-sm whitespace-pre-wrap break-words space-y-1.5 ${right ? "rounded-2xl rounded-br-md" : "rounded-2xl rounded-bl-md"}`}
                                    style={right
                                      ? { background: "#123b52", color: "#fff" }
                                      : { background: "#e3f8f0", color: "#123b52", border: "1px solid #b8ead8" }}
                                  >
                                    {!hideBody && <div>{m.body}</div>}
                                    {attachments.map((a) => (
                                      <div key={a.id}>
                                        {isImageMime(a.mime_type) && signedImageUrls[a.id] && (
                                          // eslint-disable-next-line @next/next/no-img-element
                                          <img src={signedImageUrls[a.id]} alt={a.file_name} className="rounded-md mb-1 cursor-pointer" style={{ maxWidth: 260, display: "block" }}
                                            onClick={() => openAttachment(a.storage_path)} />
                                        )}
                                      <button
                                        key={a.id}
                                        type="button"
                                        onClick={() => openAttachment(a.storage_path)}
                                        className="flex items-center gap-1 text-xs underline text-left"
                                        style={{ color: right ? "#78f5cd" : "#123b52" }}
                                      >
                                        📎 {a.file_name}{a.file_size ? ` (${formatFileSize(a.file_size)})` : ""}
                                      </button>
                                      </div>
                                    ))}
                                  </div>
                                  {msgTools(m, right ? "end" : "start")}
                                </div>
                              );
                            })
                          )}
                        </div>
                        <FileDropZone onFile={(f) => setCardFile((prev) => ({ ...prev, [r.id]: f }))}
                          className="flex items-end gap-2 p-2" style={{ borderTop: "1px solid #c9d4dc", background: "#fff" }}>
                          <label className="shrink-0 cursor-pointer px-1.5 py-2 text-sm" title={cardFile[r.id] ? cardFile[r.id]!.name : "Attach a file — or drag it onto the box, or paste an image (⌘V)"} style={{ color: cardFile[r.id] ? "#123b52" : "var(--muted-foreground)" }}>
                            <input
                              type="file"
                              className="hidden"
                              onChange={(e) => setCardFile((prev) => ({ ...prev, [r.id]: e.target.files?.[0] ?? null }))}
                            />
                            📎
                          </label>
                          <div className="flex-1 min-w-0">
                            {cardFile[r.id] && (
                              <div className="flex items-center gap-1.5 text-xs mb-1" style={{ color: "var(--muted-foreground)" }}>
                                <FileThumb file={cardFile[r.id]} size={32} />
                                <span className="truncate">{cardFile[r.id]!.name}</span>
                                <button type="button" onClick={() => setCardFile((prev) => ({ ...prev, [r.id]: null }))}>✕</button>
                              </div>
                            )}
                            <textarea
                              rows={1}
                              className="w-full resize-none rounded-lg px-3 py-2 text-sm focus:outline-none"
                              style={{ border: "1px solid #c9d4dc", background: "var(--card)", color: "var(--foreground)", maxHeight: 120 }}
                              placeholder={!isRepOrAdmin ? "Message the Cultivate team…" : isInternal ? "Add an internal comment (not visible to the client)…" : "Message the client…"}
                              value={cardCompose[r.id] ?? ""}
                              onChange={(e) => setCardCompose((prev) => ({ ...prev, [r.id]: e.target.value }))}
                              onPaste={(e) => { const img = imageFromPaste(e); if (img) setCardFile((prev) => ({ ...prev, [r.id]: img })); }}
                              onKeyDown={(e) => {
                                if (e.key === "Enter" && !e.shiftKey) {
                                  e.preventDefault();
                                  if (!cardSending[r.id]) { sendMessage(r.id); }
                                }
                              }}
                            />
                          </div>
                          <button
                            type="button"
                            className="shrink-0 rounded-lg px-4 py-2 text-sm font-semibold disabled:opacity-50"
                            style={{ background: "#123b52", color: "#78f5cd" }}
                            disabled={!!cardSending[r.id] || (!(cardCompose[r.id] ?? "").trim() && !cardFile[r.id])}
                            onClick={() => { sendMessage(r.id); }}
                          >
                            {cardSending[r.id] ? "Sending…" : isInternal ? "Comment" : "Send"}
                          </button>
                        </FileDropZone>
                      </div>
                    );
            };

            return (
              <div
                key={r.id}
                id={`retailer-${r.id}`}
                data-tour="rc-card"
                className="rounded-2xl p-5 lg:p-6 space-y-5"
                style={{
                  border: "1px solid var(--border)",
                  background: "var(--card)",
                  borderLeft: `6px solid ${statusLeftBorderColor(row.account_status)}`,
                  boxShadow: "0 1px 3px rgba(0,0,0,0.06)",
                }}
              >
                <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-5 lg:gap-6">
                  {/* ── Left: account details ─────────────────────────── */}
                  <div className="min-w-0 flex flex-col gap-3.5">
                    <div data-tour="rc-header">
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex flex-wrap items-end gap-x-5 gap-y-1 min-w-0">
                          <div className="flex items-start gap-1.5">
                            <h2 className="text-xl font-bold leading-tight tracking-tight" style={{ color: "var(--foreground)" }}>{headline}</h2>
                            {/* Distributor (retailers.distributor), small and floating beside the name */}
                            {r.distributor?.trim() && (
                              <span title="Distributor" className="-mt-0.5 inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold uppercase tracking-wide"
                                style={{ background: "#CCFBF1", color: "#123b52", border: "1px solid #99e6d3" }}>
                                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                  <circle cx="12" cy="5" r="2.5" /><path d="M12 7.5V21M8 11h8M5 14a7 7 0 0 0 14 0" />
                                </svg>
                                {r.distributor.trim()}
                              </span>
                            )}
                          </div>
                          {/* The rep owner right next to the retailer name (the My Retailers card already shows it on its left). */}
                          {!inTop && (
                            <div className="min-w-0 pb-0.5 pl-4" style={{ borderLeft: "2px solid #c9d4dc" }}>
                              <div className="text-[10px] font-semibold uppercase tracking-wider leading-none" style={{ color: "var(--muted-foreground)" }}>Rep Owner</div>
                              <div className="text-base font-semibold leading-tight mt-0.5" style={{ color: "#123b52" }}>
                                {repNameById[r.rep_owner_user_id ?? ""] || r.team_owner || "Unassigned"}
                              </div>
                            </div>
                          )}
                        </div>
                        <div className="flex flex-col items-end gap-1.5 shrink-0 pt-1.5">
                          {pendingReviewsByRetailer[r.id] > 0 ? (
                            <Link
                              href={`/brands/${brandId}/retailers/${r.id}`}
                              className="inline-block"
                              title="Open this retailer to review pending email replies"
                            >
                              <span
                                className="text-xs px-2 py-1 rounded font-medium"
                                style={{ background: "#fed7aa", color: "#9a3412" }}
                              >
                                {pendingReviewsByRetailer[r.id]} pending review{pendingReviewsByRetailer[r.id] === 1 ? "" : "s"}
                              </span>
                            </Link>
                          ) : null}
                          {authorized ? (
                            <button
                              onClick={() => openSkuModal(r.id, r.banner?.trim() ? r.banner : r.name)}
                              className="cursor-pointer"
                              title="View authorized SKUs"
                            >
                              <Badge
                                label={`${authorized.authorized_item_count} SKUs authorized`}
                                tone="good"
                              />
                            </button>
                          ) : null}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 flex-wrap mt-1">
                        <span className="text-sm" style={{ color: "var(--muted-foreground)" }}>{r.name}</span>
                        {isRepOrAdmin && (() => {
                          const workedAt = dateWorkedByRetailer[r.id] ?? null;
                          const badge = workedBadgeStyle(workedAt);
                          const daysWorked = workedAt ? daysAgo(workedAt) : null;
                          const lastWorkedLabel = daysWorked === null ? "Never worked" : daysWorked === 0 ? "Last worked: today" : `Last worked: ${daysWorked}d ago`;
                          return (
                            <div className="flex items-center gap-1.5 flex-wrap" data-tour="rc-worked">
                          <span className="text-[11px] font-medium rounded-md px-2 py-1 whitespace-nowrap" style={{ background: badge.bg, color: badge.fg }}>
                            {lastWorkedLabel}
                          </span>
                          <button
                            onClick={() => markWorkedRetailer(r.id)}
                            disabled={!!dateWorkedSaving[r.id]}
                            className="text-[11px] px-2.5 py-1 rounded-md font-medium whitespace-nowrap disabled:opacity-60"
                            style={{ background: "#123b52", color: "#78f5cd" }}
                          >
                            {dateWorkedSaving[r.id] ? "Saving…" : "Mark Worked Today"}
                          </button>
                          <button
                            onClick={() => snoozeRetailer(r.id)}
                            disabled={!!snoozeSaving[r.id]}
                            className="text-[11px] px-2.5 py-1 rounded-md font-medium whitespace-nowrap disabled:opacity-60"
                            style={{ background: "#1e293b", color: "#94a3b8" }}
                          >
                            {snoozeSaving[r.id] ? "…" : "💤 Snooze"}
                          </button>
                          </div>
                          );
                        })()}
                      </div>
                    </div>


                    <div className="text-xs" style={{ color: "var(--muted-foreground)" }}>
                      {[
                        reviewTypeLabel(row.schedule_mode),
                        r.channel,
                        [r.hq_region, typeof r.store_count === "number" ? `${r.store_count} stores` : null].filter(Boolean).join(" · "),
                      ].filter(Boolean).join("  |  ")}
                    </div>

                    {/* Account Status (one stacked column) with Cost of Business beside it.
                        Team: always, editable. Clients: read only, and only once something is filled in. */}
                    <div className={`grid grid-cols-1 gap-3${isRepOrAdmin || costOfBusinessFilled(cobMap[r.id]) ? " xl:grid-cols-2" : ""}`}>
                      <div data-tour="rc-status" className="rounded-xl p-3 space-y-2 min-w-0 h-full" style={{ border: "1px solid var(--border)" }}>
                        <div className="text-sm font-semibold" style={{ color: "var(--foreground)" }}>Account Status</div>
                        {!isRepOrAdmin && pipelineRows.length > 0 && (
                          <div className="grid gap-2 grid-cols-1">
                            {pipelineRows.map((pRow) => {
                              const pRowKey = pRow.id ?? `default-${r.id}-${pRow.universal_category ?? "none"}`;
                              return (
                                <div
                                  key={pRowKey}
                                  className="rounded-lg p-2.5 space-y-1"
                                  style={{
                                    border: `1px solid ${statusColors(pRow.account_status).strong}55`,
                                    borderLeft: `4px solid ${statusColors(pRow.account_status).strong}`,
                                    background: statusColors(pRow.account_status).light,
                                    color: statusColors(pRow.account_status).strong,
                                  }}
                                >
                                  {isMultiCategory && (
                                    <div className="text-xs font-semibold truncate">
                                      {pRow.universal_category ?? "Primary"}
                                    </div>
                                  )}
                                  {/* Colour-coded status: same colours as the card's left edge. */}
                                  <div className="flex items-center gap-1.5 text-xs font-semibold">
                                    <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: statusColors(pRow.account_status).strong }} />
                                    {accountStatusLabel(pRow.account_status) || "No status yet"}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}
                        {isRepOrAdmin && (
                          <div className="grid gap-2 grid-cols-1">
                            {pipelineRows.map((pRow) => {
                              const pRowKey = pRow.id ?? `default-${r.id}-${pRow.universal_category ?? "none"}`;
                              const moreOpen = rowMoreOpen[pRowKey] ?? false;
                              return (
                                <div
                                  key={pRowKey}
                                  className="rounded-lg p-2.5 space-y-2"
                                  style={{ border: "1px solid var(--border)", background: "var(--muted)" }}
                                >
                                  {isMultiCategory ? (
                                    <div className="text-xs font-semibold truncate" style={{ color: "var(--foreground)" }}>
                                      {pRow.universal_category ?? "Primary"}
                                    </div>
                                  ) : (
                                    null
                                  )}
                                  <select
                                    className="border rounded px-2 py-1 w-full text-xs"
                                    style={{ borderColor: "var(--border)", background: "var(--card)", color: "var(--foreground)" }}
                                    value={pRow.account_status}
                                    onChange={(e) => updateLocalRow(r.id, pRow.id, { account_status: e.target.value as AccountStatus })}
                                  >
                                    <option value="">— No Status —</option>
                                    <option value="active_maintain_and_grow">Active - Maintain &amp; Grow</option>
                                    <option value="awaiting_submission_opportunity">Awaiting Submission Opportunity</option>
                                    <option value="in_process">In Process</option>
                                    <option value="working_to_secure_anchor_account">Distributor Required</option>
                                    <option disabled>────────────</option>
                                    <option value="retailer_declined">Retailer Said No</option>
                                    <option value="not_a_target_account">Not Our Target</option>
                                  </select>

                                  {moreOpen && (
                                    <div className="space-y-1.5 pt-0.5">
                                      <div>
                                        <div className="text-xs mb-0.5" style={{ color: "var(--muted-foreground)" }}>Submitted Date</div>
                                        <input
                                          type="date"
                                          className="border rounded px-2 py-1 w-full text-xs"
                                          style={{ borderColor: "var(--border)", background: "var(--card)", color: "var(--foreground)" }}
                                          value={pRow.submitted_date ?? ""}
                                          onChange={(e) => updateLocalRow(r.id, pRow.id, { submitted_date: e.target.value || null })}
                                        />
                                      </div>
                                      <div>
                                        <div className="text-xs mb-0.5" style={{ color: "var(--muted-foreground)" }}>Submitted Notes</div>
                                        <input
                                          className="border rounded px-2 py-1 w-full text-xs"
                                          style={{ borderColor: "var(--border)", background: "var(--card)", color: "var(--foreground)" }}
                                          value={pRow.submitted_notes ?? ""}
                                          onChange={(e) => updateLocalRow(r.id, pRow.id, { submitted_notes: e.target.value || null })}
                                          placeholder="Optional"
                                        />
                                      </div>
                                    </div>
                                  )}

                                  <div className="flex items-center justify-between gap-1 pt-0.5">
                                    <button
                                      className="text-xs"
                                      style={{ color: "var(--muted-foreground)" }}
                                      onClick={() => setRowMoreOpen((prev) => ({ ...prev, [pRowKey]: !moreOpen }))}
                                    >
                                      {moreOpen ? "▴ Less" : "▾ More"}
                                    </button>
                                    <div className="flex items-center gap-2">
                                      {rowSaveState[pRowKey] === "saving" && <span className="text-xs" style={{ color: "var(--muted-foreground)" }}>Saving…</span>}
                                      {rowSaveState[pRowKey] === "saved" && (
                                        <span className="inline-flex items-center gap-1 text-xs" style={{ color: "var(--muted-foreground)" }}>
                                          Saved
                                          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="var(--sidebar)" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                            <path d="M5 12.5 10 17.5 19 7" />
                                          </svg>
                                        </span>
                                      )}
                                      {rowSaveState[pRowKey] && rowSaveState[pRowKey] !== "saved" && rowSaveState[pRowKey] !== "saving" && (
                                        <span className="text-xs text-red-600" title={rowSaveState[pRowKey]}>Not saved</span>
                                      )}
                                      <button
                                        className="px-2.5 py-1 rounded text-xs font-medium disabled:opacity-50"
                                        style={{ background: "var(--foreground)", color: "var(--background)" }}
                                        disabled={rowSaveState[pRowKey] === "saving"}
                                        onClick={() => saveRow(r.id, pRow)}
                                      >
                                        Save
                                      </button>
                                    </div>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                      {isRepOrAdmin
                        ? <CostOfBusinessBox value={cobMap[r.id]} onEdit={() => setCobFor(r.id)} />
                        : costOfBusinessFilled(cobMap[r.id]) && <CostOfBusinessBox value={cobMap[r.id]} />}
                    </div>

                    {hasLegacyNotes ? (
                      <div>
                        <div className="text-xs mb-1" style={{ color: "var(--muted-foreground)" }}>Legacy Notes</div>
                        <textarea
                          className="border rounded-lg px-3 py-2 w-full text-sm"
                          style={{ borderColor: "var(--border)", background: "var(--card)", color: "var(--foreground)" }}
                          rows={3}
                          value={row.notes ?? ""}
                          onChange={(e) => updateLocalRow(r.id, row.id, { notes: e.target.value || null })}
                        />
                      </div>
                    ) : null}
                    {/* Save (rep/admin) */}
                    {isRepOrAdmin && (
                      <div className="pt-1" data-tour="rc-save">
                        {(() => {
                          // Smart save: grey "All changes saved" until a box on this card has unsaved edits.
                          const n = unsavedRows(r.id).length;
                          const busy = savingAll === r.id;
                          return n === 0 && !busy ? (
                            <span className="inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold whitespace-nowrap"
                              style={{ background: "var(--muted)", color: "var(--muted-foreground)", border: "1px solid var(--border)" }}>
                              ✓ All changes saved
                            </span>
                          ) : (
                            <button type="button" disabled={busy} onClick={() => saveAllChanges(r.id)}
                              title="Save every box on this card that has unsaved edits"
                              className="rounded-lg px-3.5 py-2 text-xs font-semibold whitespace-nowrap shadow-sm transition hover:opacity-90 disabled:opacity-60"
                              style={{ background: "#78f5cd", color: "#123b52" }}>
                              {busy ? "Saving…" : `Save all changes (${n})`}
                            </button>
                          );
                        })()}
                      </div>
                    )}
                  </div>

                  {/* ── Right: activity ───────────────────────────────── */}
                  <div className="min-w-0 flex flex-col gap-4" data-tour="rc-right">
                    {(() => {
                      // One row: "All Activity" with a chevron to filter, then small add buttons (team only).
                      const filterLabels: Record<ActivityFilter, string> = {
                        all: "All Activity", timing: "Category Timing", messages: "Messages", tasks: "Tasks", submissions: "Submissions",
                      };
                      const filter = activityFilter[r.id] ?? (selectedFilter === "open_tasks" || selectedFilter === "overdue_tasks" ? "tasks" : "all");
                      const actionBtn = (label: string, icon: React.ReactNode, onClick: () => void, count?: number) => (
                        <button
                          type="button"
                          onClick={onClick}
                          className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-[11px] font-semibold whitespace-nowrap transition hover:opacity-90"
                          style={{ background: "#123b52", color: "#fff" }}
                        >
                          {icon}
                          {label}
                          {count ? <span className="rounded-full px-1 text-[10px] font-semibold" style={{ background: "#78f5cd", color: "#123b52" }}>{count}</span> : null}
                        </button>
                      );
                      const svg = (children: React.ReactNode) => (
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
                      );
                      return (
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-2" data-tour="rc-actions">
                          {isRepOrAdmin ? (
                            <label className="relative inline-flex items-center gap-1 cursor-pointer text-sm font-semibold" style={{ color: "#123b52" }} title="Filter activity">
                              {filterLabels[filter]}
                              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                <path d="m6 9 6 6 6-6" />
                              </svg>
                              {/* Native select laid over the label: the chevron opens the filter list. */}
                              <select
                                aria-label="Filter activity"
                                className="absolute inset-0 opacity-0 cursor-pointer"
                                value={filter}
                                onChange={(e) => setActivityFilter((prev) => ({ ...prev, [r.id]: e.target.value as ActivityFilter }))}
                              >
                                <option value="all">All Activity</option>
                                <option value="timing">Category Timing</option>
                                <option value="messages">Messages</option>
                                <option value="tasks">Tasks</option>
                                <option value="submissions">Submissions</option>
                              </select>
                            </label>
                          ) : (
                            <div className="text-sm font-semibold" style={{ color: "#123b52" }}>All Activity</div>
                          )}
                          {isRepOrAdmin && (
                            <div className="flex flex-wrap items-center gap-1.5">
                              {actionBtn("Message", svg(<><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m3 7 9 6 9-6" /></>), () => setMessagesPopupFor(r.id))}
                              {actionBtn("Task", svg(<path d="M5 12.5 10 17.5 19 7" />), () => {
                                if (!taskForms[r.id]?.length) setTaskForms((prev) => ({ ...prev, [r.id]: [emptyTaskDraft()] }));
                                setTasksPopupFor(r.id);
                              })}
                              {actionBtn("Category Timing", svg(<><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M16 3v4M8 3v4M3 10h18" /></>), () => setTimingPopupFor(r.id))}
                              {actionBtn("Submission", svg(<><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" /><path d="M14 3v5h5M9 13h6M9 17h6" /></>), () => {
                                setSubmissionForms((prev) => ({ ...prev, [r.id]: prev[r.id]?.length ? prev[r.id] : [emptySubmissionDraft()] }));
                                setSubmissionError((prev) => ({ ...prev, [r.id]: "" }));
                                setSubmissionsPopupFor(r.id);
                              }, (submissionsMap[r.id] ?? []).length)}
                            </div>
                          )}
                        </div>
                      );
                    })()}

                    {!isRepOrAdmin ? (
                      renderChat()
                    ) : (
                      (() => {
                        const filter = activityFilter[r.id] ?? (selectedFilter === "open_tasks" || selectedFilter === "overdue_tasks" ? "tasks" : "all");
                        const show = (t: ActivityFilter) => filter === "all" || filter === t;
                        // Date-only strings ("2026-12-09") are shown as that calendar day, not shifted by timezone.
                        const fmtDay = (v: string | null | undefined) => {
                          if (!v) return "—";
                          const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
                          const d = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date(v);
                          return Number.isNaN(d.getTime()) ? v : d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
                        };
                        const rowCls = "flex items-center gap-3 rounded-lg px-3 py-2";
                        // Activity rows sit on a slightly darker teal-grey than the card so they stand apart.
                        const rowStyle = { border: "1px solid #cfe0dc", background: "#e8f1ef" } as const;
                        const iconBox = (bg: string, fg: string, svg: React.ReactNode) => (
                          <div className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0" style={{ background: bg, color: fg }}>{svg}</div>
                        );
                        const calIcon = (
                          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <rect x="3" y="5" width="18" height="16" rx="2" /><path d="M16 3v4M8 3v4M3 10h18" />
                          </svg>
                        );
                        const checkIcon = (
                          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <path d="M5 12.5 10 17.5 19 7" />
                          </svg>
                        );
                        const docIcon = (
                          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" /><path d="M14 3v5h5M9 13h6M9 17h6" />
                          </svg>
                        );

                        const timingLines = [
                          ...reviewRows.map((review, idx) => {
                            const rk = rowKey(review.retailer_name, review.universal_category, review.retailer_category_review_name);
                            return {
                              key: `cal-${rk}-${idx}`,
                              name: review.retailer_category_review_name || review.universal_category,
                              sub: review.retailer_category_review_name ? review.universal_category : null,
                              review: dateOverrides[rk]?.review_date ?? review.review_date ?? null,
                              reset: dateOverrides[rk]?.reset_date ?? review.reset_date ?? null,
                              target: { kind: "calendar" as const, review },
                            };
                          }),
                          ...(savedManualReviews[r.id] ?? []).map((mr) => ({
                            key: `manual-${mr.id}`,
                            name: mr.category,
                            sub: null as string | null,
                            review: mr.category_review_date,
                            reset: mr.reset_date,
                            target: { kind: "manual" as const, row: mr },
                          })),
                        ];
                        const msgPool = [...clientMsgs, ...internalMsgs].sort((a, b) => (b.created_at ?? "").localeCompare(a.created_at ?? ""));
                        const tasks = isRepOrAdmin ? (retailerTasksMap[r.id] ?? []) : [];
                        const subs = isRepOrAdmin ? (submissionsMap[r.id] ?? []) : [];

                        const items: React.ReactNode[] = [];
                        if (show("timing")) {
                          for (const l of timingLines) {
                            if (editingTiming?.key === l.key) {
                              const field = "h-8 rounded-md px-2 text-sm outline-none focus:ring-2 focus:ring-teal-500";
                              const fieldStyle = { border: "1px solid var(--border)", background: "var(--card)", color: "var(--foreground)" } as const;
                              const keys = (e: React.KeyboardEvent) => {
                                if (e.key === "Enter") saveTimingEdit(r.id, l.target);
                                if (e.key === "Escape") setEditingTiming(null);
                              };
                              items.push(
                                <div key={l.key} className={`${rowCls} items-start`} style={rowStyle}>
                                  {iconBox("#e8f0fe", "#2563eb", calIcon)}
                                  <div className="min-w-0 flex-1 space-y-2">
                                    <div>
                                      <div className="text-sm font-semibold truncate" style={{ color: "var(--foreground)" }}>{l.name}</div>
                                      {l.sub && <div className="text-xs" style={{ color: "var(--muted-foreground)" }}>{l.sub}</div>}
                                    </div>
                                    <div className="flex flex-wrap items-center gap-3 text-xs" style={{ color: "var(--muted-foreground)" }}>
                                      <label className="flex items-center gap-1.5">Review
                                        <input type="date" className={field} style={fieldStyle} value={editingTiming.review} onKeyDown={keys}
                                          onChange={(e) => setEditingTiming((prev) => (prev ? { ...prev, review: e.target.value } : prev))} />
                                      </label>
                                      <label className="flex items-center gap-1.5">Reset
                                        <input type="date" className={field} style={fieldStyle} value={editingTiming.reset} onKeyDown={keys}
                                          onChange={(e) => setEditingTiming((prev) => (prev ? { ...prev, reset: e.target.value } : prev))} />
                                      </label>
                                    </div>
                                    {timingEditError && <div className="text-xs text-red-600">{timingEditError}</div>}
                                    <div className="flex justify-end gap-2">
                                      <button type="button" className="px-3 py-1 rounded-md text-xs" style={{ color: "var(--muted-foreground)" }}
                                        onClick={() => { setEditingTiming(null); setTimingEditError(""); }}>
                                        Cancel
                                      </button>
                                      <button type="button" disabled={timingEditSaving}
                                        className="px-3 py-1 rounded-md text-xs font-medium disabled:opacity-50"
                                        style={{ background: "#123b52", color: "#fff" }}
                                        onClick={() => saveTimingEdit(r.id, l.target)}>
                                        {timingEditSaving ? "Saving…" : "Save"}
                                      </button>
                                    </div>
                                  </div>
                                </div>
                              );
                              continue;
                            }
                            items.push(
                              <div key={l.key} className={rowCls} style={rowStyle}>
                                {iconBox("#e8f0fe", "#2563eb", calIcon)}
                                <div className="min-w-0 flex-1">
                                  <div className="text-sm font-semibold truncate" style={{ color: "var(--foreground)" }}>{l.name}</div>
                                  <div className="flex items-center gap-2 min-w-0">
                                    {l.sub && <div className="text-xs truncate" style={{ color: "var(--muted-foreground)" }}>{l.sub}</div>}
                                    {isRepOrAdmin && (
                                      <button
                                        type="button"
                                        title="Edit review and reset dates"
                                        className="shrink-0 rounded-md px-2 py-0.5 text-xs font-medium transition hover:opacity-80"
                                        style={{ border: "1px solid var(--border)", color: "var(--foreground)" }}
                                        onClick={() => {
                                          setTimingEditError("");
                                          setEditingTiming({ key: l.key, review: l.review?.slice(0, 10) ?? "", reset: l.reset?.slice(0, 10) ?? "" });
                                        }}
                                      >
                                        Edit
                                      </button>
                                    )}
                                    {isRepOrAdmin && (
                                      <button
                                        type="button"
                                        title="Dismiss for this brand. Restore it from Category Timing → Dismissed."
                                        aria-label={`Dismiss ${l.name}`}
                                        className="shrink-0 rounded-md px-2 py-0.5 text-xs font-medium transition hover:bg-red-50 hover:text-red-700"
                                        style={{ border: "1px solid var(--border)", color: "var(--foreground)" }}
                                        onClick={() => {
                                          // Both kinds are dismissed for this brand only, and can be restored from Dismissed.
                                          if (!window.confirm(`Dismiss "${l.name}" for this brand? Other brands keep it. Restore it any time from Category Timing → Dismissed.`)) return;
                                          if (l.target.kind === "calendar") dismissReview(l.target.review);
                                          else deleteManualReview(r.id, l.target.row.id);
                                        }}
                                      >
                                        Dismiss
                                      </button>
                                    )}
                                  </div>
                                </div>
                                <div className="text-xs text-right whitespace-nowrap" style={{ color: "var(--muted-foreground)" }}>
                                  Review: <span className="font-semibold" style={{ color: "var(--foreground)" }}>{fmtDay(l.review)}</span>
                                  {" · "}Reset: <span className="font-semibold" style={{ color: "var(--foreground)" }}>{fmtDay(l.reset)}</span>
                                </div>
                              </div>
                            );
                          }
                        }
                        if (show("messages") && msgPool.length > 0) {
                          // The card shows only the most recent message; the full Client-visible
                          // and Internal threads open as a chat in the slide panel.
                          const latest = msgPool[0];
                          const panelBtn = (tab: "client" | "internal", label: string, count: number) => (
                            <button
                              type="button"
                              onClick={() => { setCardTab((prev) => ({ ...prev, [r.id]: tab })); setMessagesPopupFor(r.id); }}
                              className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium transition hover:opacity-90"
                              style={{ background: "#123b52", color: "#fff", borderTop: "2px solid #78f5cd" }}
                            >
                              {label}
                              <span className="rounded-full px-1.5 text-[10px] font-semibold" style={{ background: "#78f5cd", color: "#123b52" }}>{count}</span>
                            </button>
                          );
                          items.push(
                            <div key="messages" className={`${rowCls} items-start`} style={rowStyle}>
                              {iconBox("var(--muted)", "var(--foreground)", (
                                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                  <rect x="3" y="5" width="18" height="14" rx="2" /><path d="m3 7 9 6 9-6" />
                                </svg>
                              ))}
                              <div className="min-w-0 flex-1 space-y-1.5">
                                <div className="flex items-start justify-between gap-4">
                                  <div className="min-w-0">
                                    <div className="text-sm font-semibold" style={{ color: "var(--foreground)" }}>
                                      {latest.sender_name ?? "Cultivate"}
                                      {latest.visibility === "internal" && (
                                        <span className="ml-1.5 text-xs font-normal" style={{ color: "var(--muted-foreground)" }}>(internal)</span>
                                      )}
                                    </div>
                                    <div className="text-xs whitespace-pre-wrap line-clamp-2" style={{ color: "var(--foreground)" }}>{latest.body}</div>
                                  </div>
                                  <div className="text-xs whitespace-nowrap shrink-0" style={{ color: "var(--muted-foreground)" }}>{fmtDay(latest.created_at)}</div>
                                </div>
                                <div className="flex flex-wrap gap-2">
                                  {panelBtn("client", "Client-visible", clientMsgs.length)}
                                  {panelBtn("internal", "Internal", internalMsgs.length)}
                                </div>
                              </div>
                            </div>
                          );
                        }
                        if (show("tasks")) {
                          for (const t of tasks) {
                            const overdue = !!t.due_date && t.due_date < todayISO();
                            items.push(
                              <div key={`task-${t.id}`} className={rowCls} style={rowStyle}>
                                {iconBox("#e7f6ec", "#15803d", checkIcon)}
                                <div className="min-w-0 flex-1">
                                  <div className="text-sm font-semibold truncate" style={{ color: "var(--foreground)" }}>{t.title}</div>
                                  {t.assigned_profile?.full_name && (
                                    <div className="text-xs" style={{ color: "var(--muted-foreground)" }}>{t.assigned_profile.full_name}</div>
                                  )}
                                </div>
                                {t.due_date && (
                                  <div className={`text-xs whitespace-nowrap ${overdue ? "text-red-600 font-semibold" : ""}`} style={overdue ? undefined : { color: "var(--muted-foreground)" }}>
                                    {fmtDay(t.due_date)}
                                  </div>
                                )}
                              </div>
                            );
                          }
                        }
                        if (show("submissions")) {
                          for (const sub of subs) {
                            items.push(
                              <div key={`sub-${sub.id}`} className={rowCls} style={rowStyle}>
                                {iconBox("#f1e8fd", "#7c3aed", docIcon)}
                                <div className="min-w-0 flex-1">
                                  <div className="text-sm font-semibold truncate" style={{ color: "var(--foreground)" }}>{sub.category || "Submission"}</div>
                                  {sub.notes && <div className="text-xs truncate" style={{ color: "var(--muted-foreground)" }}>{sub.notes}</div>}
                                </div>
                                <div className="text-xs whitespace-nowrap" style={{ color: "var(--muted-foreground)" }}>
                                  Submitted: <span className="font-semibold" style={{ color: "var(--foreground)" }}>{fmtDay(sub.submitted_at)}</span>
                                </div>
                              </div>
                            );
                          }
                        }
                        return (
                          <div className="space-y-2 max-h-[50vh] overflow-y-auto pr-1">
                            {items.length > 0 ? items : (
                              <div className="rounded-xl px-4 py-6 text-sm text-center" style={{ border: "1px dashed var(--border)", color: "var(--muted-foreground)" }}>
                                No activity yet.
                              </div>
                            )}
                          </div>
                        );
                      })()
                    )}
                  </div>
                </div>

                {/* Popups (opened from the buttons above) */}
                {isRepOrAdmin && timingPopupFor === r.id && (() => {
                  // Cancel drops this retailer's unsaved date edits and draft reviews.
                  const closeTiming = () => {
                    const keys = new Set(reviewRows.map((rv) => rowKey(rv.retailer_name, rv.universal_category, rv.retailer_category_review_name)));
                    setPendingDateEdits((prev) => Object.fromEntries(Object.entries(prev).filter(([k]) => !keys.has(k))));
                    setPendingManualReviews((prev) => ({ ...prev, [r.id]: [] }));
                    const manualIds = new Set((savedManualReviews[r.id] ?? []).map((mr) => mr.id));
                    setPendingManualEdits((prev) => Object.fromEntries(Object.entries(prev).filter(([k]) => !manualIds.has(k))));
                    setTimingPopupFor(null);
                  };
                  return (
                    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40" onClick={closeTiming}>
                      <div
                        className="relative w-full max-w-4xl mx-4 rounded-xl shadow-xl p-6 space-y-3 max-h-[90vh] overflow-y-auto"
                        style={{ background: "var(--card)", border: "1px solid var(--border)" }}
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="flex items-center justify-between">
                          <h2 className="text-lg font-semibold" style={{ color: "var(--foreground)" }}>Category Review Timing — {headline}</h2>
                          <button type="button" onClick={closeTiming} style={{ color: "var(--muted-foreground)" }}>✕</button>
                        </div>
                        <p className="text-xs" style={{ color: "var(--muted-foreground)" }}>
                          Type straight into the cells, then Save. Review names from the shared calendar can&apos;t be renamed here.
                        </p>
                        {(() => {
                          const cellInput = "w-full h-9 px-2 text-sm bg-transparent outline-none focus:ring-2 focus:ring-inset focus:ring-teal-500";
                          const td = { border: "1px solid var(--border)" } as const;
                          const comboCls = "h-9 w-full rounded-none border-0 bg-transparent px-2 text-sm shadow-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-teal-500";
                          const setDraft = (localId: string, patch: Partial<ManualReviewDraft>) =>
                            setPendingManualReviews((prev) => ({
                              ...prev,
                              [r.id]: (prev[r.id] ?? []).map((d) => (d.localId === localId ? { ...d, ...patch } : d)),
                            }));
                          const setManual = (id: string, patch: Partial<Pick<ManualReviewRow, "category" | "category_review_date" | "reset_date" | "notes">>) =>
                            setPendingManualEdits((prev) => ({ ...prev, [id]: { ...(prev[id] ?? {}), ...patch } }));
                          const addRow = () =>
                            setPendingManualReviews((prev) => ({
                              ...prev,
                              [r.id]: [...(prev[r.id] ?? []), { localId: `${Date.now()}-${Math.random()}`, category: "", category_review_date: "", reset_date: "", notes: "" }],
                            }));
                          return (
                            <div className="overflow-x-auto" style={{ border: "1px solid var(--border)" }}>
                              <table className="w-full border-collapse text-sm" style={{ minWidth: 760 }}>
                                <thead>
                                  <tr style={{ background: "var(--muted)" }}>
                                    {[
                                      { label: "Retailer Review Name", width: "22%" },
                                      { label: "Universal Category", width: "22%" },
                                      { label: "Review Date", width: "16%" },
                                      { label: "Reset Date", width: "16%" },
                                      { label: "Notes", width: "20%" },
                                    ].map((h) => (
                                      <th key={h.label} className="px-2 h-8 text-left text-xs font-semibold" style={{ ...td, width: h.width, color: "var(--foreground)" }}>{h.label}</th>
                                    ))}
                                    <th className="w-8" style={td} />
                                  </tr>
                                </thead>
                                <tbody>
                                  {/* Reviews from the shared calendar: dates editable for this brand */}
                                  {reviewRows.map((review, idx) => {
                                    const rk = rowKey(review.retailer_name, review.universal_category, review.retailer_category_review_name);
                                    const pending = pendingDateEdits[rk];
                                    const rd = pending && "review_date" in pending ? (pending.review_date ?? "") : (dateOverrides[rk]?.review_date ?? review.review_date ?? "");
                                    const sd = pending && "reset_date" in pending ? (pending.reset_date ?? "") : (dateOverrides[rk]?.reset_date ?? review.reset_date ?? "");
                                    return (
                                      <tr key={`cal-${rk}-${idx}`}>
                                        <td className="px-2 h-9" style={{ ...td, color: "var(--foreground)", background: "var(--muted)" }}>{review.retailer_category_review_name || "—"}</td>
                                        <td className="px-2 h-9" style={{ ...td, color: "var(--foreground)", background: "var(--muted)" }}>{review.universal_category}</td>
                                        <td className="p-0" style={td}>
                                          <input type="date" className={cellInput} style={{ color: "var(--foreground)" }} value={rd}
                                            onChange={(e) => updateDateEdit(rk, "review_date", e.target.value || null)} />
                                        </td>
                                        <td className="p-0" style={td}>
                                          <input type="date" className={cellInput} style={{ color: "var(--foreground)" }} value={sd}
                                            onChange={(e) => updateDateEdit(rk, "reset_date", e.target.value || null)} />
                                        </td>
                                        <td className="px-2 h-9 text-xs" style={{ ...td, color: "var(--muted-foreground)", background: "var(--muted)" }}>Shared calendar</td>
                                        <td className="text-center" style={td}>
                                          <button type="button" title="Dismiss from this brand's view" className="hover:text-red-600" style={{ color: "var(--muted-foreground)" }}
                                            onClick={() => dismissReview(review)}>×</button>
                                        </td>
                                      </tr>
                                    );
                                  })}

                                  {/* Manually added reviews: every cell editable */}
                                  {(savedManualReviews[r.id] ?? []).map((mr) => {
                                    const v = { ...mr, ...(pendingManualEdits[mr.id] ?? {}) };
                                    return (
                                      <tr key={`manual-${mr.id}`}>
                                        <td className="px-2 h-9 text-xs" style={{ ...td, color: "var(--muted-foreground)", background: "var(--muted)" }}>Added for this brand</td>
                                        <td className="p-0" style={td}>
                                          <Combobox options={categoryOptionsWith(v.category)} value={v.category} onSelect={(val) => setManual(mr.id, { category: val })}
                                            placeholder="Search categories…" emptyText="No matching category." inputClassName={comboCls} />
                                        </td>
                                        <td className="p-0" style={td}>
                                          <input type="date" className={cellInput} style={{ color: "var(--foreground)" }} value={v.category_review_date ?? ""}
                                            onChange={(e) => setManual(mr.id, { category_review_date: e.target.value || null })} />
                                        </td>
                                        <td className="p-0" style={td}>
                                          <input type="date" className={cellInput} style={{ color: "var(--foreground)" }} value={v.reset_date ?? ""}
                                            onChange={(e) => setManual(mr.id, { reset_date: e.target.value || null })} />
                                        </td>
                                        <td className="p-0" style={td}>
                                          <input className={cellInput} style={{ color: "var(--foreground)" }} placeholder="Optional" value={v.notes ?? ""}
                                            onChange={(e) => setManual(mr.id, { notes: e.target.value || null })} />
                                        </td>
                                        <td className="text-center" style={td}>
                                          <button type="button" title="Dismiss from this brand's view" className="hover:text-red-600" style={{ color: "var(--muted-foreground)" }}
                                            onClick={() => deleteManualReview(r.id, mr.id)}>×</button>
                                        </td>
                                      </tr>
                                    );
                                  })}

                                  {/* New rows (saved with Save) */}
                                  {(pendingManualReviews[r.id] ?? []).map((draft) => (
                                    <tr key={draft.localId} style={{ background: "rgba(13,148,136,0.05)" }}>
                                      <td className="px-2 h-9 text-xs" style={{ ...td, color: "var(--muted-foreground)" }}>New</td>
                                      <td className="p-0" style={td}>
                                        <Combobox options={categoryOptionsWith(draft.category)} value={draft.category} onSelect={(val) => setDraft(draft.localId, { category: val })}
                                          placeholder="Search categories…" emptyText="No matching category." inputClassName={comboCls} />
                                      </td>
                                      <td className="p-0" style={td}>
                                        <input type="date" className={cellInput} style={{ color: "var(--foreground)" }} value={draft.category_review_date}
                                          onChange={(e) => setDraft(draft.localId, { category_review_date: e.target.value })} />
                                      </td>
                                      <td className="p-0" style={td}>
                                        <input type="date" className={cellInput} style={{ color: "var(--foreground)" }} value={draft.reset_date}
                                          onChange={(e) => setDraft(draft.localId, { reset_date: e.target.value })} />
                                      </td>
                                      <td className="p-0" style={td}>
                                        <input className={cellInput} style={{ color: "var(--foreground)" }} placeholder="Optional" value={draft.notes}
                                          onChange={(e) => setDraft(draft.localId, { notes: e.target.value })} />
                                      </td>
                                      <td className="text-center" style={td}>
                                        <button type="button" title="Remove row" className="hover:text-red-600" style={{ color: "var(--muted-foreground)" }}
                                          onClick={() => setPendingManualReviews((prev) => ({ ...prev, [r.id]: (prev[r.id] ?? []).filter((d) => d.localId !== draft.localId) }))}>×</button>
                                      </td>
                                    </tr>
                                  ))}

                                  <tr>
                                    <td colSpan={6} className="p-0" style={td}>
                                      <button type="button" title="Add a review" onClick={addRow}
                                        className="m-1.5 w-6 h-6 rounded flex items-center justify-center text-base font-semibold leading-none"
                                        style={{ background: "var(--sidebar)", color: "var(--sidebar-foreground)" }}>
                                        +
                                      </button>
                                    </td>
                                  </tr>
                                </tbody>
                              </table>
                            </div>
                          );
                        })()}

                        {/* Dismissed category reviews — collapsible, reps/admins only */}
                        {isRepOrAdmin && dismissedCardRows.length + (dismissedManualReviews[r.id]?.length ?? 0) > 0 && (
                          <div>
                            <button
                              className="text-xs"
                              style={{ color: "var(--muted-foreground)" }}
                              onClick={() =>
                                setCardDismissedOpen((prev) => ({ ...prev, [r.id]: !prev[r.id] }))
                              }
                            >
                              {cardDismissedOpen[r.id] ? "▾" : "▸"} Dismissed ({dismissedCardRows.length + (dismissedManualReviews[r.id]?.length ?? 0)})
                            </button>
                            {cardDismissedOpen[r.id] && (
                              <div className="mt-2 space-y-2">
                                {dismissedCardRows.map((review, idx) => (
                                  <div
                                    key={`dismissed-${review.retailer_name}-${review.universal_category}-${idx}`}
                                    className="rounded-lg px-3 py-2 text-sm flex items-center justify-between gap-3"
                                    style={{ border: "1px solid var(--border)", background: "var(--muted)", opacity: 0.6 }}
                                  >
                                    <div className="min-w-0">
                                      <span className="font-medium" style={{ color: "var(--foreground)" }}>
                                        {review.retailer_category_review_name || review.universal_category}
                                      </span>
                                      {review.review_date && (
                                        <span className="ml-2 text-xs" style={{ color: "var(--muted-foreground)" }}>
                                          {prettyDate(review.review_date)}
                                        </span>
                                      )}
                                    </div>
                                    <button
                                      className="text-xs underline shrink-0"
                                      style={{ color: "var(--muted-foreground)" }}
                                      onClick={() => restoreReview(review)}
                                    >
                                      Restore
                                    </button>
                                  </div>
                                ))}
                                {(dismissedManualReviews[r.id] ?? []).map((mr) => (
                                  <div key={`dismissed-manual-${mr.id}`}
                                    className="rounded-lg px-3 py-2 text-sm flex items-center justify-between gap-3"
                                    style={{ border: "1px solid var(--border)", background: "var(--muted)", opacity: 0.6 }}>
                                    <div className="min-w-0">
                                      <span className="font-medium" style={{ color: "var(--foreground)" }}>{mr.category}</span>
                                      {mr.category_review_date && (
                                        <span className="ml-2 text-xs" style={{ color: "var(--muted-foreground)" }}>{prettyDate(mr.category_review_date)}</span>
                                      )}
                                    </div>
                                    <button className="text-xs underline shrink-0" style={{ color: "var(--muted-foreground)" }}
                                      onClick={() => restoreManualReview(r.id, mr.id)}>
                                      Restore
                                    </button>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        )}

                        <div className="flex justify-end gap-2 pt-2" style={{ borderTop: "1px solid var(--border)" }}>
                          <button
                            className="text-sm px-4 py-2 rounded-lg"
                            style={{ border: "1px solid var(--border)", color: "var(--muted-foreground)" }}
                            onClick={closeTiming}
                          >
                            Cancel
                          </button>
                          <button
                            className="text-sm px-4 py-2 rounded-lg font-medium"
                            style={{ background: "var(--foreground)", color: "var(--background)" }}
                            onClick={async () => { if (await save(r.id)) setTimingPopupFor(null); }}
                          >
                            Save
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })()}

                <Sheet open={messagesPopupFor === r.id} onOpenChange={(open) => { if (!open) setMessagesPopupFor(null); }}>
                  <SheetContent side="right" className="w-full sm:max-w-xl p-0 gap-0 overflow-y-auto [&>button:last-child]:text-white">
                    <SheetHeader className="px-6 pt-5 pb-0" style={{ background: "#123b52" }}>
                      <SheetTitle className="text-white">Messages</SheetTitle>
                      <SheetDescription style={{ color: "#78f5cd" }}>{headline}</SheetDescription>
                      {/* File tabs — team only; clients see the client-visible stream with no tabs */}
                      {isRepOrAdmin ? (
                        <div role="tablist" className="flex gap-1 pt-3">
                          {([["client", "Client-visible", clientMsgs.length], ["internal", "Internal", internalMsgs.length]] as const).map(([tab, label, count]) => (
                            <button
                              key={tab}
                              type="button"
                              role="tab"
                              aria-selected={activeTab === tab}
                              className="flex items-center gap-1.5 rounded-t-[6px] px-3 py-1.5 text-xs font-medium transition-colors"
                              style={
                                activeTab === tab
                                  ? { background: "var(--background)", color: "#123b52", borderTop: "2px solid #78f5cd" }
                                  : { background: "#2f5f78", color: "#fff", borderTop: "2px solid transparent" }
                              }
                              onClick={() => setCardTab((prev) => ({ ...prev, [r.id]: tab }))}
                            >
                              {label}
                              <span className="rounded-full px-1.5 text-[10px] font-semibold" style={{ background: "#78f5cd", color: "#123b52" }}>{count}</span>
                            </button>
                          ))}
                        </div>
                      ) : (
                        <div className="pt-2" />
                      )}
                    </SheetHeader>
                    <div className="p-4">
                      {renderChat(true)}
                    </div>
                  </SheetContent>
                </Sheet>

                {isRepOrAdmin && tasksPopupFor === r.id && (
                  <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40" onClick={() => setTasksPopupFor(null)}>
                    <div
                      className="relative w-full max-w-4xl mx-4 rounded-xl shadow-xl p-6 space-y-4 max-h-[90vh] overflow-y-auto"
                      style={{ background: "var(--card)", border: "1px solid var(--border)" }}
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="flex items-center justify-between">
                        <h2 className="text-lg font-semibold" style={{ color: "var(--foreground)" }}>Tasks — {headline}</h2>
                        <button type="button" onClick={() => setTasksPopupFor(null)} style={{ color: "var(--muted-foreground)" }}>✕</button>
                      </div>
                        {(retailerTasksMap[r.id] ?? []).length > 0 && (
                          <div className="space-y-1.5">
                            <div className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Open Tasks</div>
                            {(retailerTasksMap[r.id] ?? []).map((t) => {
                              const today = todayISO();
                              const urgency = !t.due_date ? "normal" : t.due_date < today ? "overdue" : t.due_date <= (() => { const d = new Date(today + "T00:00:00"); d.setDate(d.getDate() + 7); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`; })() ? "soon" : "normal";
                              return (
                                <div
                                  key={t.id}
                                  className={`flex items-center justify-between gap-2 rounded px-2 py-1.5 text-sm ${urgency === "overdue" ? "bg-red-50 border border-red-200" : urgency === "soon" ? "bg-amber-50 border border-amber-200" : "bg-secondary border border-border"}`}
                                >
                                  <span className="font-medium truncate text-foreground">{t.title}</span>
                                  <div className="flex items-center gap-2 flex-shrink-0 text-xs text-muted-foreground whitespace-nowrap">
                                    {t.assigned_profile?.full_name && <span>{t.assigned_profile.full_name}</span>}
                                    {t.due_date && (
                                      <span className={urgency === "overdue" ? "text-red-600 font-medium" : urgency === "soon" ? "text-amber-600 font-medium" : ""}>
                                        {prettyDate(t.due_date)}
                                      </span>
                                    )}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}
                        <div className="space-y-3">
                          <div className="text-sm font-medium text-foreground">New Tasks</div>
                          {/* Sheet-style: one header row + one row of editable cells */}
                          <div className="overflow-x-auto" style={{ border: "1px solid var(--border)" }}>
                            <table className="w-full border-collapse text-sm" style={{ minWidth: 560 }}>
                              <thead>
                                <tr style={{ background: "var(--muted)" }}>
                                  {[
                                    { label: "Task", width: "32%", required: true },
                                    { label: "Notes", width: "30%" },
                                    { label: "Due Date", width: "18%" },
                                    { label: "Assign To", width: "20%" },
                                  ].map((h) => (
                                    <th key={h.label} className="px-2 h-8 text-left text-xs font-semibold" style={{ border: "1px solid var(--border)", width: h.width, color: "var(--foreground)" }}>
                                      {h.label}{h.required && <span className="text-red-600"> *</span>}
                                    </th>
                                  ))}
                                  <th className="w-8" style={{ border: "1px solid var(--border)" }} />
                                </tr>
                              </thead>
                              <tbody>
                                {(taskForms[r.id]?.length ? taskForms[r.id] : [emptyTaskDraft()]).map((t, ti, all) => {
                                  const cell = "w-full h-9 px-2 text-sm bg-transparent outline-none focus:ring-2 focus:ring-inset focus:ring-teal-500";
                                  return (
                                    <tr key={ti}>
                                      <td className="p-0" style={{ border: "1px solid var(--border)" }}>
                                        <input
                                          type="text"
                                          autoFocus={ti === all.length - 1}
                                          placeholder="Task title"
                                          value={t.title}
                                          onChange={(e) => setTaskDraft(r.id, ti, { title: e.target.value })}
                                          onKeyDown={(e) => {
                                            // Enter on the last row adds a new row
                                            if (e.key === "Enter" && ti === all.length - 1 && t.title.trim()) {
                                              e.preventDefault();
                                              setTaskForms((prev) => ({ ...prev, [r.id]: [...(prev[r.id]?.length ? prev[r.id] : [t]), emptyTaskDraft()] }));
                                            }
                                          }}
                                          className={cell}
                                          style={{ color: "var(--foreground)" }}
                                        />
                                      </td>
                                      <td className="p-0" style={{ border: "1px solid var(--border)" }}>
                                        <input
                                          type="text"
                                          placeholder="Optional"
                                          value={t.notes}
                                          onChange={(e) => setTaskDraft(r.id, ti, { notes: e.target.value })}
                                          className={cell}
                                          style={{ color: "var(--foreground)" }}
                                        />
                                      </td>
                                      <td className="p-0" style={{ border: "1px solid var(--border)" }}>
                                        <input
                                          type="date"
                                          value={t.due_date}
                                          onChange={(e) => setTaskDraft(r.id, ti, { due_date: e.target.value })}
                                          className={cell}
                                          style={{ color: "var(--foreground)" }}
                                        />
                                      </td>
                                      <td className="p-0" style={{ border: "1px solid var(--border)" }}>
                                        <select
                                          value={t.assigned_to}
                                          onChange={(e) => setTaskDraft(r.id, ti, { assigned_to: e.target.value })}
                                          className={cell}
                                          style={{ color: "var(--foreground)" }}
                                        >
                                          <option value={userId ?? ""}>Me</option>
                                          {repProfilesList.filter((p) => p.id !== userId).map((p) => (
                                            <option key={p.id} value={p.id}>{p.full_name}</option>
                                          ))}
                                        </select>
                                      </td>
                                      <td className="text-center" style={{ border: "1px solid var(--border)" }}>
                                        {all.length > 1 && (
                                          <button
                                            type="button"
                                            title="Remove row"
                                            className="hover:text-red-600"
                                            style={{ color: "var(--muted-foreground)" }}
                                            onClick={() => setTaskForms((prev) => ({ ...prev, [r.id]: (prev[r.id] ?? []).filter((_, i) => i !== ti) }))}
                                          >
                                            ×
                                          </button>
                                        )}
                                      </td>
                                    </tr>
                                  );
                                })}
                                <tr>
                                  <td colSpan={5} className="p-0" style={{ border: "1px solid var(--border)" }}>
                                    <button
                                      type="button"
                                      title="Add another task"
                                      className="m-1.5 w-6 h-6 rounded flex items-center justify-center text-base font-semibold leading-none"
                                      style={{ background: "var(--sidebar)", color: "var(--sidebar-foreground)" }}
                                      onClick={() => setTaskForms((prev) => ({ ...prev, [r.id]: [...(prev[r.id]?.length ? prev[r.id] : [emptyTaskDraft()]), emptyTaskDraft()] }))}
                                    >
                                      +
                                    </button>
                                  </td>
                                </tr>
                              </tbody>
                            </table>
                          </div>
                          <div className="flex justify-end gap-2">
                            <button
                              onClick={() => setTasksPopupFor(null)}
                              className="px-3 py-1.5 rounded-lg text-sm text-muted-foreground hover:text-foreground transition-colors"
                            >
                              Cancel
                            </button>
                            <button
                              onClick={() => saveTask(r.id)}
                              disabled={filledTaskCount(r.id) === 0 || taskSaving[r.id]}
                              className="px-3 py-1.5 rounded-lg text-sm font-medium disabled:opacity-50"
                              style={{ background: "var(--foreground)", color: "var(--background)" }}
                            >
                              {taskSaving[r.id] ? "Saving…" : filledTaskCount(r.id) > 1 ? `Save ${filledTaskCount(r.id)} Tasks` : "Save Task"}
                            </button>
                          </div>
                        </div>
                    </div>
                  </div>
                )}

                {savedPopupFor === r.id && (
                  <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/20" onClick={() => setSavedPopupFor(null)} role="status" aria-live="polite">
                    <div
                      className="w-72 rounded-2xl shadow-2xl overflow-hidden text-center"
                      style={{ background: "var(--card)", border: "1px solid var(--border)" }}
                    >
                      <div className="flex items-center justify-center gap-2 py-3" style={{ background: "var(--sidebar)", color: "var(--sidebar-foreground)" }}>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src="/cultivate-square-logo.png" alt="Cultivate CPG" width={28} height={28} className="rounded-md" />
                        <span className="font-bold text-sm tracking-wide">The Hub</span>
                      </div>
                      <div className="px-6 py-6 space-y-2">
                        <div className="mx-auto w-12 h-12 rounded-full flex items-center justify-center" style={{ background: "var(--sidebar)" }}>
                          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <path d="M5 12.5 10 17.5 19 7" />
                          </svg>
                        </div>
                        <div className="text-lg font-semibold" style={{ color: "var(--foreground)" }}>Saved</div>
                        <div className="text-xs" style={{ color: "var(--muted-foreground)" }}>{headline} calendar changes are saved.</div>
                      </div>
                    </div>
                  </div>
                )}

                {isRepOrAdmin && submissionsPopupFor === r.id && (() => {
                  const retailerSubmissions = submissionsMap[r.id] ?? [];
                  const rows = submissionForms[r.id]?.length ? submissionForms[r.id] : [emptySubmissionDraft()];
                  const setRow = (idx: number, patch: Partial<SubmissionDraft>) =>
                    setSubmissionForms((prev) => {
                      const cur = prev[r.id]?.length ? prev[r.id] : [emptySubmissionDraft()];
                      return { ...prev, [r.id]: cur.map((d, i) => (i === idx ? { ...d, ...patch } : d)) };
                    });
                  const filled = rows.filter((d) => d.submitted_at).length;
                  const td = { border: "1px solid var(--border)" } as const;
                  const cell = "w-full h-9 px-2 text-sm bg-transparent outline-none focus:ring-2 focus:ring-inset focus:ring-teal-500";
                  return (
                    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40" onClick={() => setSubmissionsPopupFor(null)}>
                      <div
                        className="relative w-full max-w-3xl mx-4 rounded-xl shadow-xl p-6 space-y-4 max-h-[90vh] overflow-y-auto"
                        style={{ background: "var(--card)", border: "1px solid var(--border)" }}
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="flex items-center justify-between">
                          <h2 className="text-lg font-semibold" style={{ color: "var(--foreground)" }}>Submissions — {headline}</h2>
                          <button type="button" onClick={() => setSubmissionsPopupFor(null)} style={{ color: "var(--muted-foreground)" }}>✕</button>
                        </div>

                        <div className="space-y-2">
                          <div className="text-sm font-medium" style={{ color: "var(--foreground)" }}>New Submissions</div>
                          <div className="overflow-x-auto" style={td}>
                            <table className="w-full border-collapse text-sm" style={{ minWidth: 520 }}>
                              <thead>
                                <tr style={{ background: "var(--muted)" }}>
                                  {[
                                    { label: "Date Submitted", width: "22%", required: true },
                                    { label: "Category", width: "33%" },
                                    { label: "Notes", width: "45%" },
                                  ].map((h) => (
                                    <th key={h.label} className="px-2 h-8 text-left text-xs font-semibold" style={{ ...td, width: h.width, color: "var(--foreground)" }}>
                                      {h.label}{h.required && <span className="text-red-600"> *</span>}
                                    </th>
                                  ))}
                                  <th className="w-8" style={td} />
                                </tr>
                              </thead>
                              <tbody>
                                {rows.map((d, di) => (
                                  <tr key={di}>
                                    <td className="p-0" style={td}>
                                      <input type="date" className={cell} style={{ color: "var(--foreground)" }} value={d.submitted_at}
                                        onChange={(e) => setRow(di, { submitted_at: e.target.value })} />
                                    </td>
                                    <td className="p-0" style={td}>
                                      <select className={cell} style={{ color: "var(--foreground)" }} value={d.category}
                                        onChange={(e) => setRow(di, { category: e.target.value })}>
                                        <option value="">— Select Category —</option>
                                        {brandCategories.map((cat) => <option key={cat} value={cat}>{cat}</option>)}
                                      </select>
                                    </td>
                                    <td className="p-0" style={td}>
                                      <input className={cell} style={{ color: "var(--foreground)" }} placeholder="Optional" value={d.notes}
                                        onChange={(e) => setRow(di, { notes: e.target.value })} />
                                    </td>
                                    <td className="text-center" style={td}>
                                      {rows.length > 1 && (
                                        <button type="button" title="Remove row" className="hover:text-red-600" style={{ color: "var(--muted-foreground)" }}
                                          onClick={() => setSubmissionForms((prev) => ({ ...prev, [r.id]: rows.filter((_, i) => i !== di) }))}>
                                          ×
                                        </button>
                                      )}
                                    </td>
                                  </tr>
                                ))}
                                <tr>
                                  <td colSpan={4} className="p-0" style={td}>
                                    <button type="button" title="Add another submission"
                                      className="m-1.5 w-6 h-6 rounded flex items-center justify-center text-base font-semibold leading-none"
                                      style={{ background: "var(--sidebar)", color: "var(--sidebar-foreground)" }}
                                      onClick={() => setSubmissionForms((prev) => ({ ...prev, [r.id]: [...rows, emptySubmissionDraft()] }))}>
                                      +
                                    </button>
                                  </td>
                                </tr>
                              </tbody>
                            </table>
                          </div>
                          {submissionError[r.id] && <p className="text-sm text-red-600">{submissionError[r.id]}</p>}
                          <div className="flex justify-end gap-2">
                            <button
                              onClick={() => setSubmissionsPopupFor(null)}
                              className="px-3 py-1.5 rounded-lg text-sm text-muted-foreground hover:text-foreground transition-colors"
                            >
                              Cancel
                            </button>
                            <button
                              onClick={() => saveSubmission(r.id)}
                              disabled={filled === 0 || submissionSaving[r.id]}
                              className="px-3 py-1.5 rounded-lg text-sm font-medium disabled:opacity-50"
                              style={{ background: "var(--foreground)", color: "var(--background)" }}
                            >
                              {submissionSaving[r.id] ? "Saving…" : filled > 1 ? `Save ${filled} Submissions` : "Save Submission"}
                            </button>
                          </div>
                        </div>

                        <div className="space-y-2 pt-2" style={{ borderTop: "1px solid var(--border)" }}>
                          <div className="text-xs font-medium uppercase tracking-wide pt-1" style={{ color: "var(--muted-foreground)" }}>
                            History ({retailerSubmissions.length})
                          </div>
                          {retailerSubmissions.length === 0 ? (
                            <div className="text-sm" style={{ color: "var(--muted-foreground)" }}>No submissions yet.</div>
                          ) : (
                            <div className="space-y-1.5">
                              {retailerSubmissions.map((sub) => (
                                <div key={sub.id} className="flex items-start justify-between gap-2 rounded-lg px-3 py-2" style={{ background: "var(--muted)" }}>
                                  <div className="min-w-0">
                                    <div className="text-sm font-medium" style={{ color: "var(--foreground)" }}>
                                      {prettyDate(sub.submitted_at)}{sub.category ? ` · ${sub.category}` : ""}
                                    </div>
                                    {sub.notes && <div className="text-xs mt-0.5 whitespace-pre-wrap" style={{ color: "var(--muted-foreground)" }}>{sub.notes}</div>}
                                  </div>
                                  <button
                                    title="Delete submission"
                                    onClick={() => { if (window.confirm("Delete this submission?")) deleteSubmission(r.id, sub.id); }}
                                    className="text-sm shrink-0 hover:text-red-600"
                                    style={{ color: "var(--muted-foreground)" }}
                                  >
                                    ×
                                  </button>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })()}
              </div>
            );
  };

  // Reps and admins: the signed-in person's own retailers for this brand (rep owner = them),
  // shown one at a time in the top card. The one shown there is left out of the list below.
  const myRetailers = isRepOrAdmin && userId
    ? retailers
        .filter((r) => r.rep_owner_user_id === userId)
        .sort((a, b) => (a.banner?.trim() || a.name).localeCompare(b.banner?.trim() || b.name))
    : [];
  // Shows the first of their retailers (A–Z) until they choose another, so there's always one to view.
  const myRetailer = myRetailers.find((r) => r.id === myRetailerId) ?? myRetailers[0] ?? null;
  const listRetailers = myRetailer ? filteredRetailers.filter((r) => r.id !== myRetailer.id) : filteredRetailers;

  return (
    <div className="space-y-6">
      {isRepOrAdmin && (
        <div className="rounded-2xl p-4 lg:p-5 grid grid-cols-1 md:grid-cols-[220px_minmax(0,1fr)] gap-5 items-start"
          style={{ border: "1px solid var(--border)", background: "var(--muted)" }}>
          {/* Left: signed-in person + their retailers */}
          <div data-tour="rc-choose" className="space-y-4 min-w-0 rounded-xl p-4" style={{ background: "#123b52", color: "#fff", borderLeft: "4px solid #78f5cd" }}>
            <div className="flex items-center gap-3">
              <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full" style={{ background: "#78f5cd", color: "#123b52" }}>
                <svg width="30" height="30" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <circle cx="12" cy="8" r="4" />
                  <path d="M4 20c0-4 3.6-6.5 8-6.5s8 2.5 8 6.5z" />
                </svg>
              </div>
              <div className="min-w-0">
                <div className="text-xl font-bold leading-tight truncate" style={{ color: "#fff" }}>{userFullName || "Me"}</div>
                <div className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: "#78f5cd" }}>
                  {myRetailers.length} retailer{myRetailers.length === 1 ? "" : "s"} assigned to you
                </div>
              </div>
            </div>
            <div className="space-y-1">
              <div className="text-xs font-semibold" style={{ color: "#78f5cd" }}>Choose retailer</div>
              <div className="relative">
                <Combobox
                  options={myRetailers.map((r) => ({ value: r.id, label: r.banner?.trim() ? `${r.banner} (${r.name})` : r.name }))}
                  value={myRetailer?.id ?? ""}
                  onSelect={setMyRetailerId}
                  placeholder={myRetailers.length ? "Choose a retailer to view" : "No retailers assigned to you"}
                  emptyText="No matching retailer."
                  inputClassName="pr-8 cursor-pointer"
                />
                <svg className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2" width="16" height="16" viewBox="0 0 24 24"
                  fill="none" stroke="#123b52" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="m6 9 6 6 6-6" />
                </svg>
              </div>
            </div>
          </div>
          {/* Right: the chosen retailer's card */}
          <div className="min-w-0">
            {myRetailer ? renderRetailerCard(myRetailer, true) : (
              <div className="rounded-2xl px-4 py-10 text-sm text-center h-full flex items-center justify-center"
                style={{ border: "1px dashed var(--border)", color: "var(--muted-foreground)", background: "var(--card)" }}>
                {myRetailers.length
                  ? "Choose a retailer to view it here."
                  : <>You don&apos;t have any retailers assigned to you for {brandName}. All retailers are listed below.</>}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Team: the count above the filter bar. Clients get it inside their compact filter row. */}
      {isRepOrAdmin && (
        <div className="text-sm" style={{ color: "var(--muted-foreground)" }}>
          Showing <span className="font-semibold">{filteredRetailers.length}</span> of{" "}
          <span className="font-semibold">{retailers.length}</span> retailers
        </div>
      )}
      {status && <p className="-mt-4 text-sm text-red-600">{status}</p>}

      <div
        style={{
          position: "sticky",
          top: 0,
          zIndex: 20,
          // Reps/admins: dark teal so the filters stand out under the My Retailers card.
          background: isRepOrAdmin ? "#123b52" : "var(--card)",
          // Full width of the tab panel (it has 16px padding).
          marginLeft: "-16px",
          marginRight: "-16px",
          padding: isRepOrAdmin ? "12px 16px" : "6px 16px",
          borderBottom: isRepOrAdmin ? "3px solid #78f5cd" : "1px solid var(--border)",
          // Clients: a slim filter row, so the retailer cards start higher.
          ...(isRepOrAdmin ? {} : { marginTop: "-12px", marginBottom: "-8px" }),
        }}
      >
        {isRepOrAdmin && (
          <div className="mb-2 text-xs font-semibold uppercase tracking-wider" style={{ color: "#78f5cd" }}>
            All retailers · filter
          </div>
        )}
        <div className={isRepOrAdmin ? "grid grid-cols-1 md:grid-cols-3 gap-3" : "flex flex-wrap items-center gap-2 [&_select]:!w-44 [&_select]:!py-1 [&_select]:!text-xs [&_select]:!rounded-md"}>
          {!isRepOrAdmin && (
            <span className="mr-1 text-xs whitespace-nowrap" style={{ color: "var(--muted-foreground)" }}>
              <span className="font-semibold" style={{ color: "#123b52" }}>{filteredRetailers.length}</span> of {retailers.length} retailers
            </span>
          )}
          <div className={isRepOrAdmin ? "relative" : "relative w-56"}>
            <input
              className={isRepOrAdmin ? "rounded-lg px-3 py-2 pr-8 w-full text-sm focus:outline-none focus:ring-2" : "rounded-md px-2.5 py-1 pr-7 w-full text-xs focus:outline-none focus:ring-2"}
              style={{ border: "1px solid var(--border)", background: "var(--card)", color: "var(--foreground)" }}
              placeholder="Search retailers…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery("")}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground text-base leading-none"
                aria-label="Clear search"
              >
                ×
              </button>
            )}
          </div>

          <select
            className="rounded-lg px-3 py-2 w-full text-sm"
            style={{ border: "1px solid var(--border)", background: "var(--card)", color: "var(--foreground)" }}
            value={selectedFilter}
            onChange={(e) => setSelectedFilter(e.target.value)}
          >
            {STATUS_FILTERS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>

          <select
            className="rounded-lg px-3 py-2 w-full text-sm"
            style={{ border: "1px solid var(--border)", background: "var(--card)", color: "var(--foreground)" }}
            value={selectedRep}
            onChange={(e) => setSelectedRep(e.target.value)}
          >
            <option value="all">All Reps</option>
            {repOptions.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {listRetailers.length === 0 ? (
        <p className="text-sm" style={{ color: "var(--muted-foreground)" }}>No retailers match your search or filter.</p>
      ) : (
        <div className="space-y-4">
          {listRetailers.map((r) => renderRetailerCard(r))}
        </div>
      )}

      {/* SKU Modal */}
      {skuModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40"
          onClick={() => { setSkuModal(null); setSkuEditMode(false); }}
        >
          <div
            className="relative w-full max-w-lg mx-4 rounded-xl border border-border bg-card shadow-xl p-6 space-y-4 max-h-[80vh] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold text-foreground">Authorized SKUs</h2>
                <p className="text-sm text-muted-foreground mt-0.5">{skuModal.retailerName}</p>
              </div>
              <button
                onClick={() => { setSkuModal(null); setSkuEditMode(false); }}
                className="text-muted-foreground hover:text-foreground transition-colors text-xl leading-none"
              >
                ×
              </button>
            </div>

            <div className="overflow-y-auto flex-1 min-h-0">
              {skuModalLoading ? (
                <p className="text-sm text-muted-foreground">Loading…</p>
              ) : !skuEditMode ? (
                <>
                  {skuModalItems.length === 0 ? (
                    <p className="text-sm text-muted-foreground">No authorized SKUs on record.</p>
                  ) : (
                    <div className="space-y-1">
                      {skuModalItems.map((item, i) => (
                        <div key={i} className="flex items-center justify-between gap-3 rounded-lg border border-border bg-secondary px-3 py-2 text-sm">
                          <span className="text-foreground">{item.sku_description}</span>
                          <span className="text-muted-foreground font-mono text-xs shrink-0">{item.upc}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              ) : (
                // Edit mode: checklist of all brand products
                <div className="space-y-1.5">
                  <p className="text-xs text-muted-foreground mb-2">Check SKUs to authorize for this retailer:</p>
                  {allBrandProducts.length === 0 ? (
                    <p className="text-sm text-muted-foreground">No products in catalog yet. Add products from the Products tab first.</p>
                  ) : (
                    allBrandProducts.map((p) => {
                      const upc = p.retail_upc ?? "";
                      const checked = skuEditSelected.has(upc);
                      return (
                        <label key={p.id} className="flex items-center gap-3 rounded-lg border border-border px-3 py-2 cursor-pointer hover:bg-accent transition-colors">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => {
                              setSkuEditSelected((prev) => {
                                const next = new Set(prev);
                                if (checked) next.delete(upc); else next.add(upc);
                                return next;
                              });
                            }}
                          />
                          <span className="flex-1 text-sm text-foreground">{p.description}</span>
                          <span className="text-xs text-muted-foreground font-mono shrink-0">{p.retail_upc ?? "—"}</span>
                        </label>
                      );
                    })
                  )}
                </div>
              )}
            </div>

            <div className="flex gap-2 pt-2 border-t border-border">
              {!skuEditMode ? (
                <>
                  {isRepOrAdmin && (
                    <button
                      onClick={enterSkuEditMode}
                      className="px-4 py-2 rounded-lg text-sm font-medium"
                      style={{ background: "var(--foreground)", color: "var(--background)" }}
                    >
                      Edit
                    </button>
                  )}
                  <button
                    onClick={() => setSkuModal(null)}
                    className="px-4 py-2 rounded-lg text-sm text-muted-foreground hover:text-foreground transition-colors"
                  >
                    Close
                  </button>
                </>
              ) : (
                <>
                  <button
                    onClick={saveSkuEdit}
                    disabled={skuEditSaving}
                    className="px-4 py-2 rounded-lg text-sm font-medium disabled:opacity-50"
                    style={{ background: "var(--foreground)", color: "var(--background)" }}
                  >
                    {skuEditSaving ? "Saving…" : "Save"}
                  </button>
                  <button
                    onClick={() => setSkuEditMode(false)}
                    className="px-4 py-2 rounded-lg text-sm text-muted-foreground hover:text-foreground transition-colors"
                  >
                    Cancel
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Cost of Business side panel (view + edit) */}
      {cobFor && (() => {
        const ret = retailers.find((x) => x.id === cobFor);
        return (
          <CostOfBusinessPanel
            open
            brandName={brand?.name ?? ""}
            retailerName={ret ? (ret.banner?.trim() || ret.name) : ""}
            value={cobMap[cobFor]}
            tableMissing={cobMissing}
            onClose={() => setCobFor(null)}
            onSave={(next) => saveCostOfBusiness(cobFor, next)}
          />
        );
      })()}
    </div>
  );
}

export default function BrandRetailersPage() {
  return (
    <Suspense>
      <BrandRetailersInner />
    </Suspense>
  );
}