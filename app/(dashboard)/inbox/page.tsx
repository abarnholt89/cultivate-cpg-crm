"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabaseClient";
import { imageFromPaste } from "@/lib/pasteImage";
import FileThumb from "@/components/messages/FileThumb";
import FileDropZone from "@/components/messages/FileDropZone";
import { AttachmentList, hideAttachmentPlaceholder, useMessageAttachments } from "@/components/messages/MessageAttachments";
import { getBlockedBrandIds, withoutBlocked } from "@/lib/brandTeamAccess";
import BoardView from "@/components/board/BoardView";
import StatusBadge from "@/components/StatusBadge";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { logActivity } from "@/lib/logActivity";
import { fetchInactiveBrandIds, notInBrandIdsFilter } from "@/lib/activeBrands";
import AccessRequests, { countPendingAccessRequests } from "@/components/inbox/AccessRequests";
import { isAccessApprover } from "@/lib/accessApprovers";

type Role = "admin" | "rep" | "client" | null;

type Task = {
  id: string;
  title: string;
  notes: string | null;
  due_date: string | null;
  assigned_to: string | null;
  brand_id: string | null;
  retailer_id: string | null;
  status: string;
  created_at: string;
  assigned_profile: { full_name: string | null } | null;
  created_profile: { full_name: string | null } | null;
  brand: { name: string } | null;
  retailer: { name: string; banner: string | null } | null;
};

type AgingRow = {
  brand_retailer_timing_id: string;
  brand_id: string;
  retailer_id: string;
  retailer_name: string;
  account_status: string;
  last_activity_at: string | null;
  last_status_change_at: string | null;
  aging_bucket: "30+ days" | "60+ days";
};

type Brand = {
  id: string;
  name: string;
};

type TimingRow = {
  id: string;
  brand_id: string;
  retailer_id: string;
  account_status:
    | "active_account"
    | "cultivate_does_not_rep"
    | "not_a_target_account"
    | "retailer_declined"
    | "waiting_for_retailer_to_publish_review"
    | "under_review"
    | "open_review"
    | "working_to_secure_anchor_account"
    | "upcoming_review";
  category_review_date: string | null;
  reset_date: string | null;
  next_follow_up_at: string | null;
};

type Retailer = {
  id: string;
  name: string;
  banner: string | null;
  rep_owner_user_id: string | null;
};

type UpcomingItem = {
  id: string;
  brand_id: string;
  brand_name: string;
  retailer_id: string;
  retailer_name: string;
  retailer_headline: string;
  milestone_type: "Category Review" | "Reset Date" | "Follow Up";
  milestone_date: string;
  account_status: TimingRow["account_status"];
  // present only for Category Review items — used for dismissal
  universal_category?: string;
  retailer_category_review_name?: string | null;
  // present only for calendar-backed Category Review items — null for
  // brand_retailer_timing/brand_retailer_category_timing-sourced items, which
  // have no category_review_calendar row and so can't be dismissed.
  category_review_id?: string | null;
};

type CalendarViewRow = {
  brand_id: string;
  retailer_id: string | null;
  retailer_name: string;
  retailer_category_review_name: string | null;
  universal_category: string;
  review_date: string | null;
  category_review_id: string;
};

type SentReply = { id: string; body: string; created_at: string; sender_name: string; file_name?: string };

type ClientMessageInboxRow = {
  id: string;
  brand_id: string;
  retailer_id: string;
  sender_id: string | null;
  sender_name: string | null;
  body: string;
  created_at: string;
};

type SubmissionRow = {
  id: string;
  brand_id: string;
  retailer_id: string;
  submitted_at: string;
  category: string | null;
  notes: string | null;
  brand: { name: string } | null;
  retailer: { name: string; banner: string | null; rep_owner_user_id: string | null } | null;
};

type ActivityRow = {
  user_id: string;
  brand_id: string | null;
  retailer_id: string | null;
  created_at: string;
};

type LeaderboardRow = {
  user_id: string;
  full_name: string;
  accountsTouched: number;
  activityCount: number;
};

function todayISO() {
  const d = new Date();
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

function addDaysISO(iso: string, days: number) {
  const d = new Date(iso + "T00:00:00");
  d.setDate(d.getDate() + days);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

function taskUrgency(due_date: string | null): "overdue" | "soon" | "normal" {
  if (!due_date) return "normal";
  const today = todayISO();
  if (due_date < today) return "overdue";
  if (due_date <= addDaysISO(today, 7)) return "soon";
  return "normal";
}

function isBetweenInclusive(dateISO: string, startISO: string, endISO: string) {
  return dateISO >= startISO && dateISO <= endISO;
}

function statusLabel(status: TimingRow["account_status"] | string) {
  switch (status) {
    case "active_account":
      return "Active Account";
    case "open_review":
      return "In Progress";
    case "under_review":
      return "Under Review";
    case "working_to_secure_anchor_account":
      return "Distributor Required";
    case "waiting_for_retailer_to_publish_review":
      return "Waiting for Retailer to Publish Review";
    case "upcoming_review":
      return "Upcoming Review";
    case "not_a_target_account":
      return "Not a Target";
    case "cultivate_does_not_rep":
      return "Not Managed by Cultivate";
    case "retailer_declined":
      return "Retailer Declined";
    default:
      return status;
  }
}

function prettyDate(value: string | null) {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleDateString();
}

function prettyDateTime(value: string | null) {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString();
}

function prettyDateLong(value: string | null) {
  if (!value) return "—";
  const d = new Date(value + "T00:00:00");
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

const DARK_TEAL = "#123b52";
const MINT = "#78f5cd";
type InboxTab = "messages" | "tasks" | "review" | "submissions" | "aging" | "board" | "access";
const INBOX_TABS: { key: InboxTab; label: string }[] = [
  { key: "messages", label: "Client Messages" },
  { key: "tasks", label: "Tasks" },
  { key: "review", label: "Review Activity" },
  { key: "submissions", label: "Submissions" },
  { key: "aging", label: "Aging Accounts" },
  { key: "board", label: "Brand Board" },
  { key: "access", label: "Access Requests" }, // approvers only (lib/accessApprovers)
];
// Dark teal header bar on each Rep Inbox section.
const SECTION_HEAD: React.CSSProperties = { background: DARK_TEAL, borderBottom: `3px solid ${MINT}` };

export default function RepInboxPage() {
  const router = useRouter();

  const [role, setRole] = useState<Role>(null);
  const [authorized, setAuthorized] = useState(false);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [taskRepFilter, setTaskRepFilter] = useState("");
  const [newTaskOpen, setNewTaskOpen] = useState(false);
  const [newTaskForm, setNewTaskForm] = useState({ title: "", notes: "", due_date: "", assigned_to: "" });
  const [newTaskSaving, setNewTaskSaving] = useState(false);
  const [showCompleted, setShowCompleted] = useState(false);
  const [completedTasks, setCompletedTasks] = useState<Task[]>([]);
  const [loadingCompleted, setLoadingCompleted] = useState(false);
  const [agingAccounts, setAgingAccounts] = useState<AgingRow[]>([]);
  const [upcoming, setUpcoming] = useState<UpcomingItem[]>([]);
  const [dismissedInboxIds, setDismissedInboxIds] = useState<Set<string>>(new Set());
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [userFullName, setUserFullName] = useState("");
  const [inboxTab, setInboxTab] = useState<InboxTab>("messages");
  // Brand Board loads only once its tab is first opened, then stays mounted (no reload on tab switches).
  const [boardOpened, setBoardOpened] = useState(false);
  // Access Requests (admins): pending count for the tab badge.
  const [accessPending, setAccessPending] = useState(0);
  const [isApprover, setIsApprover] = useState(false);
  // Review Activity: collapsed shows the 3 latest (nearest) reviews; expanded shows them all.
  const [reviewCollapsed, setReviewCollapsed] = useState(true);
  const [messagesExpanded, setMessagesExpanded] = useState(false);
  // Replying to a client message from the inbox (no need to open the retailer card).
  const [replyOpenFor, setReplyOpenFor] = useState<string | null>(null);
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [replySending, setReplySending] = useState<string | null>(null);
  const [replyFiles, setReplyFiles] = useState<Record<string, File | null>>({});
  // Replies sent from here this session, keyed by brand|retailer, newest last.
  const [sentReplies, setSentReplies] = useState<Record<string, SentReply[]>>({});
  const [openMessageId, setOpenMessageId] = useState<string | null>(null); // Client Message shown in the side panel
  // Admins only: see the inbox as a rep sees it. null = your own view (reps always get their own).
  const [viewAs, setViewAs] = useState<string | null>(null);
  // "Open as rep": one-time login link to paste into a private window.
  const [repLink, setRepLink] = useState<{ url: string; name: string } | null>(null);
  const [repLinkBusy, setRepLinkBusy] = useState(false);
  const [repLinkCopied, setRepLinkCopied] = useState(false);
  const [clientMessages, setClientMessages] = useState<ClientMessageInboxRow[]>([]);
  const [doneMessageIds, setDoneMessageIds] = useState<Set<string>>(new Set());
  const [showDoneMessages, setShowDoneMessages] = useState(false);
  // Gmail-style Client Messages: search/brand filter + tick boxes for bulk read/unread.
  const [msgSearch, setMsgSearch] = useState("");
  const [msgBrand, setMsgBrand] = useState("");
  const [msgRetailer, setMsgRetailer] = useState("");
  const [msgFilterPos, setMsgFilterPos] = useState<{ top: number; right: number } | null>(null);
  const msgFilterOpen = msgFilterPos !== null;
  const [selectedMsgIds, setSelectedMsgIds] = useState<Set<string>>(new Set());
  const [msgSelectMode, setMsgSelectMode] = useState(false);
  const [showOlderMessages, setShowOlderMessages] = useState(false);
  const [showOlderCompletedTasks, setShowOlderCompletedTasks] = useState(false);
  const [brandsById, setBrandsById] = useState<Record<string, Brand>>({});
  const [retailersById, setRetailersById] = useState<Record<string, Retailer>>({});
  const [status, setStatus] = useState("");
  const [loading, setLoading] = useState(true);
  const [leaderboard, setLeaderboard] = useState<LeaderboardRow[]>([]);
  const [repProfiles, setRepProfiles] = useState<{ id: string; full_name: string }[]>([]);
  const [agingRepFilter, setAgingRepFilter] = useState("");
  const [pulse, setPulse] = useState({
    followUps: 0,
    stalled: 0,
    upcoming: 0,
    reminders: 0,
    submissionsThisMonth: 0,
  });

  // Submissions section
  const ownedRetailerIdsRef = useRef<string[]>([]);
  const [submissionRows, setSubmissionRows] = useState<SubmissionRow[]>([]);
  // Submissions default to the logged-in person's retailers; "All Reps" or another rep is a choice.
  const [submissionsRepFilter, setSubmissionsRepFilter] = useState("");
  const submissionsFilterInit = useRef(false);
  // Submissions filter (funnel icon): by brand and retailer.
  const [subFilterOpen, setSubFilterOpen] = useState(false);
  const [subBrandFilter, setSubBrandFilter] = useState("");
  const [subRetailerFilter, setSubRetailerFilter] = useState("");
  const [submissionsDateRange, setSubmissionsDateRange] = useState<"this_month" | "last_30" | "last_90">("last_30");
  const [submissionsVisible, setSubmissionsVisible] = useState(25);
  const [submissionsLoading, setSubmissionsLoading] = useState(false);

  useEffect(() => {
    async function load() {
      setLoading(true);
      setStatus("");

      const { data: authData } = await supabase.auth.getUser();
      const userId = authData?.user?.id;

      if (!userId) {
        router.replace("/login");
        return;
      }

      setCurrentUserId(userId);
      if (!submissionsFilterInit.current) {
        submissionsFilterInit.current = true;
        setSubmissionsRepFilter(userId);
        // Tasks and Aging Accounts also open on the signed-in person's own (admins can switch to All or another rep).
        setTaskRepFilter(userId);
        setAgingRepFilter(userId);
      }

      const { data: profile, error: profileError } = await supabase
        .from("profiles")
        .select("role,full_name")
        .eq("id", userId)
        .single();

      if (profileError) {
        setStatus(profileError.message);
        setLoading(false);
        return;
      }

      const nextRole = (profile?.role as Role) ?? null;
      setRole(nextRole);
      const { data: authUser } = await supabase.auth.getUser();
      const approver = isAccessApprover(authUser.user?.email);
      setIsApprover(approver);
      if (approver) {
        countPendingAccessRequests().then(setAccessPending, () => {});
        // Links in access-request emails open this tab directly.
        if (new URLSearchParams(window.location.search).get("tab") === "access") setInboxTab("access");
      }
      setUserFullName((profile as { full_name?: string | null } | null)?.full_name ?? "");
      // Whose inbox to load: an admin viewing as a rep gets that rep's scoping; everyone else their own.
      const scopeId = nextRole === "admin" && viewAs ? viewAs : userId;
      const scopeRole: Role = nextRole === "admin" && viewAs ? "rep" : nextRole;

      if (nextRole === "client") {
        router.replace("/brands");
        return;
      }

      setAuthorized(true);

      const today = todayISO();
      const next30 = addDaysISO(today, 30);
      const prev30 = addDaysISO(today, -30);
      const monthStart = new Date();
      monthStart.setDate(1);
      monthStart.setHours(0, 0, 0, 0);
      const monthStartISO = `${monthStart.getFullYear()}-${String(monthStart.getMonth() + 1).padStart(2, "0")}-01`;

      let ownedRetailerIds: string[] = [];

// Fetch owned retailer IDs for both reps and admins.
// Admins with no assigned retailers intentionally see empty results in
// Client Messages and Review Activity (same scoping as reps).
{
  const { data: ownedRetailers, error: ownedRetailersError } = await supabase
    .from("retailers")
    .select("id")
    .eq("rep_owner_user_id", scopeId);

  if (ownedRetailersError) {
    setStatus(ownedRetailersError.message);
    setLoading(false);
    return;
  }

  ownedRetailerIds = (ownedRetailers ?? []).map((r) => r.id);
  ownedRetailerIdsRef.current = ownedRetailerIds;
}

// Rep-facing signals must exclude archived/inactive brands — fetched once per
// load and applied as a NOT IN filter so each query stays DB-side (preserves
// the exact head:true counts below rather than fetching rows to filter in JS).
const inactiveBrandIds = await fetchInactiveBrandIds(supabase);
const inactiveBrandFilter = notInBrandIdsFilter(inactiveBrandIds);

const followUpCountPromise =
  scopeRole === "rep"
    ? ownedRetailerIds.length === 0
      ? Promise.resolve({ count: 0, error: null })
      : (() => {
          let q = supabase
            .from("brand_retailer_timing")
            .select("*", { count: "exact", head: true })
            .in("retailer_id", ownedRetailerIds)
            .lt("next_follow_up_at", new Date().toISOString());
          if (inactiveBrandFilter) q = q.not("brand_id", "in", inactiveBrandFilter);
          return q;
        })()
    : (() => {
        let q = supabase
          .from("brand_retailer_timing")
          .select("*", { count: "exact", head: true })
          .lt("next_follow_up_at", new Date().toISOString());
        if (inactiveBrandFilter) q = q.not("brand_id", "in", inactiveBrandFilter);
        return q;
      })();

const timingPromise =
  ownedRetailerIds.length === 0
    ? Promise.resolve({ data: [], error: null })
    : (() => {
        let q = supabase
          .from("brand_retailer_timing")
          .select(
            "id,brand_id,retailer_id,account_status,category_review_date,reset_date,next_follow_up_at"
          )
          .in("retailer_id", ownedRetailerIds);
        if (inactiveBrandFilter) q = q.not("brand_id", "in", inactiveBrandFilter);
        return q;
      })();

const clientMessagesPromise =
  ownedRetailerIds.length === 0
    ? Promise.resolve({ data: [], error: null })
    : supabase
        .from("brand_retailer_messages")
        .select("id,brand_id,retailer_id,sender_id,sender_name,body,created_at")
        .eq("visibility", "client")
        .in("retailer_id", ownedRetailerIds)
        .or(`sender_id.is.null,sender_id.neq.${scopeId}`)
        .or("source.is.null,source.neq.gmail_addon")
        .order("created_at", { ascending: false })
        .limit(150);

const calendarPromise =
  ownedRetailerIds.length === 0
    ? Promise.resolve({ data: [], error: null })
    : (() => {
        let q = supabase
          .from("brand_category_review_view")
          .select("brand_id,retailer_id,retailer_name,retailer_category_review_name,universal_category,review_date,category_review_id")
          .in("retailer_id", ownedRetailerIds)
          .not("review_date", "is", null)
          .gte("review_date", prev30)
          .lte("review_date", next30);
        if (inactiveBrandFilter) q = q.not("brand_id", "in", inactiveBrandFilter);
        return q;
      })();

const catTimingPromise =
  ownedRetailerIds.length === 0
    ? Promise.resolve({ data: [], error: null })
    : (() => {
        let q = supabase
          .from("brand_retailer_category_timing")
          .select("id,brand_id,retailer_id,category,category_review_date,reset_date")
          .in("retailer_id", ownedRetailerIds)
          .is("dismissed_at", null)
          .not("category_review_date", "is", null)
          .gte("category_review_date", prev30)
          .lte("category_review_date", next30);
        if (inactiveBrandFilter) q = q.not("brand_id", "in", inactiveBrandFilter);
        return q;
      })();

      const tasksBaseQuery = supabase
        .from("tasks")
        .select("id,title,notes,due_date,assigned_to,brand_id,retailer_id,status,created_at,assigned_profile:profiles!assigned_to(full_name),created_profile:profiles!created_by(full_name),brand:brands(name),retailer:retailers(name,banner)")
        .eq("status", "open")
        .order("due_date", { ascending: true, nullsFirst: false });

      // Admins load every open task (the Tasks tab can switch to All or another rep); the old
      // 50-row cap could leave out the admin's own tasks and made the Pulse count stop at 50.
      const tasksQuery = scopeRole === "admin"
        ? tasksBaseQuery.limit(2000)
        : tasksBaseQuery.eq("assigned_to", scopeId).limit(500);

      const [
        followUpCountResult,
        tasksResult,
        timingResult,
        clientMessagesResult,
        agingResult,
        activitiesResult,
        calendarResult,
        catTimingResult,
      ] = await Promise.all([
        followUpCountPromise,
        tasksQuery,
        timingPromise,
        clientMessagesPromise,
        // NOTE: get_rep_aging_accounts is a DB-side RPC (not defined in this repo) and does
        // not yet exclude archived/inactive brands — pending a direct fix to the function.
        supabase.rpc("get_rep_aging_accounts", {
          p_limit: 50,
          p_offset: 0,
        }),
        supabase
          .from("activities")
          .select("user_id,brand_id,retailer_id,created_at")
          .gte("created_at", monthStart.toISOString()),
        calendarPromise,
        catTimingPromise,
      ]);

      // Brand Access: drop brands this rep isn't on the team for.
      const blockedBrands = await getBlockedBrandIds();
      const taskRows = withoutBlocked((tasksResult.data as unknown as Task[]) ?? [], blockedBrands);
      const clientMessageRows =
        withoutBlocked((clientMessagesResult.data as ClientMessageInboxRow[]) ?? [], blockedBrands);
      const agingRows = withoutBlocked((agingResult.data as AgingRow[]) ?? [], blockedBrands);
      const followUps = followUpCountResult.count ?? 0;
      const activityRows = withoutBlocked((activitiesResult.data as ActivityRow[]) ?? [], blockedBrands);

      if (tasksResult.error) {
        setStatus(tasksResult.error.message);
      } else {
        setTasks(taskRows);
      }

if (clientMessagesResult.error) {
  setStatus((prev) => prev || clientMessagesResult.error.message);
} else {
  setClientMessages(clientMessageRows);

  if (clientMessageRows.length > 0) {
    const messageIds = clientMessageRows.map((m) => m.id);

    const { data: readRows, error: readError } = await supabase
      .from("message_reads")
      .select("message_id")
      .eq("user_id", userId)
      .in("message_id", messageIds);

    if (!readError) {
      setDoneMessageIds(new Set((readRows ?? []).map((r: { message_id: string }) => r.message_id)));
    }
  }
}

      if (agingResult.error) {
        setStatus((prev) => prev || agingResult.error.message);
      } else {
        setAgingAccounts(agingRows);
      }

      if (timingResult.error) {
        setStatus((prev) => prev || timingResult.error.message);
        setUpcoming([]);
        setLoading(false);
        return;
      }

      const allTimingRows = withoutBlocked((timingResult.data as TimingRow[]) ?? [], blockedBrands);

      const timingRows = allTimingRows.filter((row) => {
        return (
          (row.category_review_date &&
            isBetweenInclusive(row.category_review_date, prev30, next30)) ||
          (row.reset_date &&
            isBetweenInclusive(row.reset_date, prev30, next30)) ||
          (row.next_follow_up_at &&
            isBetweenInclusive(row.next_follow_up_at.slice(0, 10), today, next30))
        );
      });

      const calendarRows = withoutBlocked((calendarResult.data as CalendarViewRow[]) ?? [], blockedBrands);

      type CatTimingInboxRow = {
        id: string; brand_id: string; retailer_id: string;
        category: string | null; category_review_date: string;
      };
      const catTimingRows = withoutBlocked((catTimingResult.data ?? []) as CatTimingInboxRow[], blockedBrands);

      const brandIds = [
        ...new Set([
          ...timingRows.map((r) => r.brand_id),
          ...clientMessageRows.map((m) => m.brand_id),
          ...taskRows.map((t) => t.brand_id),
          ...agingRows.map((a) => a.brand_id),
          ...calendarRows.map((r) => r.brand_id),
          ...catTimingRows.map((r) => r.brand_id),
        ].filter((id): id is string => !!id)),
      ];

      const retailerIds = [
        ...new Set([
          ...timingRows.map((r) => r.retailer_id),
          ...clientMessageRows.map((m) => m.retailer_id),
          ...taskRows.map((t) => t.retailer_id),
          ...agingRows.map((a) => a.retailer_id),
          ...(calendarRows.map((r) => r.retailer_id).filter(Boolean) as string[]),
          ...catTimingRows.map((r) => r.retailer_id),
        ].filter((id): id is string => !!id)),
      ];

      const calendarBrandIds = [...new Set(calendarRows.map((r) => r.brand_id))];

      const subMonthQueryPromise = (() => {
        if (scopeRole === "rep" && ownedRetailerIds.length === 0) {
          return Promise.resolve({ data: [] as { brand_id: string; retailer_id: string }[], error: null });
        }
        const q = supabase
          .from("submissions")
          .select("brand_id,retailer_id")
          .gte("submitted_at", monthStartISO)
          .lte("submitted_at", today);
        return scopeRole === "rep" ? q.in("retailer_id", ownedRetailerIds) : q;
      })();

      const submittedPairsQueryPromise = (() => {
        if (scopeRole === "rep" && ownedRetailerIds.length === 0) {
          return Promise.resolve({ data: [] as { brand_id: string; retailer_id: string }[], error: null });
        }
        const q = supabase
          .from("submissions")
          .select("brand_id,retailer_id");
        return scopeRole === "rep" ? q.in("retailer_id", ownedRetailerIds) : q;
      })();

      const [brandsResult, retailersResult, repProfilesResult, dismissalsResult, subMonthResult, submittedPairsResult] = await Promise.all([
        brandIds.length
          ? supabase.from("brands").select("id,name").in("id", brandIds)
          : Promise.resolve({ data: [], error: null }),
        retailerIds.length
          ? supabase.from("retailers").select("id,name,banner,rep_owner_user_id").in("id", retailerIds)
          : Promise.resolve({ data: [], error: null }),
        nextRole === "admin"
          ? supabase.from("profiles").select("id,full_name").in("role", ["rep", "admin"]).order("full_name")
          : Promise.resolve({ data: [], error: null }),
        calendarBrandIds.length
          ? supabase
              .from("brand_category_review_dismissals")
              .select("category_review_id")
              .in("brand_id", calendarBrandIds)
          : Promise.resolve({ data: [], error: null }),
        subMonthQueryPromise,
        submittedPairsQueryPromise,
      ]);

      if (brandsResult.error) {
        setStatus((prev) => prev || brandsResult.error.message);
      }

      if (retailersResult.error) {
        setStatus((prev) => prev || retailersResult.error.message);
      }

      if (dismissalsResult.error) {
        setStatus((prev) => prev || dismissalsResult.error.message);
      }

      const nextBrandsById: Record<string, Brand> = {};
      ((brandsResult.data as Brand[]) ?? []).forEach((b) => {
        nextBrandsById[b.id] = b;
      });
      setBrandsById(nextBrandsById);

      const nextRetailersById: Record<string, Retailer> = {};
      ((retailersResult.data as Retailer[]) ?? []).forEach((r) => {
        nextRetailersById[r.id] = r;
      });
      setRetailersById(nextRetailersById);

      setRepProfiles(
        ((repProfilesResult.data as { id: string; full_name: string }[]) ?? [])
      );

      // Build a set of brand+retailer pairs that have been submitted — these
      // should not appear in Review Activity regardless of review dates.
      const submittedPairs = new Set<string>(
        ((submittedPairsResult?.data ?? []) as { brand_id: string; retailer_id: string }[])
          .map((r) => `${r.brand_id}:${r.retailer_id}`)
      );

      const activityUserIds = [
        ...new Set(activityRows.map((row) => row.user_id).filter(Boolean)),
      ];

      let nextLeaderboard: LeaderboardRow[] = [];

      if (activityUserIds.length > 0) {
        const { data: activityProfiles, error: activityProfilesError } = await supabase
          .from("profiles")
          .select("id,full_name,role")
          .in("id", activityUserIds);

        if (activityProfilesError) {
          setStatus((prev) => prev || activityProfilesError.message);
        } else {
          const profilesById: Record<string, { full_name: string; role: string }> = {};

          ((activityProfiles as { id: string; full_name: string; role: string }[]) ?? []).forEach(
            (profile) => {
              profilesById[profile.id] = {
                full_name: profile.full_name,
                role: profile.role,
              };
            }
          );

          const grouped: Record<
            string,
            { full_name: string; activityCount: number; touched: Set<string> }
          > = {};

          activityRows.forEach((row) => {
            const profile = profilesById[row.user_id];
            if (!profile) return;
            if (profile.role !== "rep" && profile.role !== "admin") return;

            if (!grouped[row.user_id]) {
              grouped[row.user_id] = {
                full_name: profile.full_name || "Unknown",
                activityCount: 0,
                touched: new Set<string>(),
              };
            }

            grouped[row.user_id].activityCount += 1;

            if (row.brand_id && row.retailer_id) {
              grouped[row.user_id].touched.add(`${row.brand_id}:${row.retailer_id}`);
            }
          });

          nextLeaderboard = Object.entries(grouped)
            .map(([user_id, value]) => ({
              user_id,
              full_name: value.full_name,
              accountsTouched: value.touched.size,
              activityCount: value.activityCount,
            }))
            .sort((a, b) => {
              if (b.accountsTouched !== a.accountsTouched) {
                return b.accountsTouched - a.accountsTouched;
              }
              return b.activityCount - a.activityCount;
            });
        }
      }

      setLeaderboard(nextLeaderboard);

      const upcomingItems: UpcomingItem[] = [];

      timingRows.forEach((row) => {
        const brand = nextBrandsById[row.brand_id];
        const retailer = nextRetailersById[row.retailer_id];
        const retailerHeadline =
          retailer?.banner?.trim() ? retailer.banner : retailer?.name ?? "Retailer";
        const isSubmitted = submittedPairs.has(`${row.brand_id}:${row.retailer_id}`);

        if (
          !isSubmitted &&
          row.category_review_date &&
          isBetweenInclusive(row.category_review_date, prev30, next30)
        ) {
          upcomingItems.push({
            id: `${row.id}-category_review_date`,
            brand_id: row.brand_id,
            brand_name: brand?.name ?? "Brand",
            retailer_id: row.retailer_id,
            retailer_name: retailer?.name ?? "Retailer",
            retailer_headline: retailerHeadline,
            milestone_type: "Category Review",
            milestone_date: row.category_review_date,
            account_status: row.account_status,
          });
        }

        if (!isSubmitted && row.reset_date && isBetweenInclusive(row.reset_date, prev30, next30)) {
          upcomingItems.push({
            id: `${row.id}-reset_date`,
            brand_id: row.brand_id,
            brand_name: brand?.name ?? "Brand",
            retailer_id: row.retailer_id,
            retailer_name: retailer?.name ?? "Retailer",
            retailer_headline: retailerHeadline,
            milestone_type: "Reset Date",
            milestone_date: row.reset_date,
            account_status: row.account_status,
          });
        }

        if (
          row.next_follow_up_at &&
          isBetweenInclusive(row.next_follow_up_at.slice(0, 10), today, next30)
        ) {
          upcomingItems.push({
            id: `${row.id}-next_follow_up_at`,
            brand_id: row.brand_id,
            brand_name: brand?.name ?? "Brand",
            retailer_id: row.retailer_id,
            retailer_name: retailer?.name ?? "Retailer",
            retailer_headline: retailerHeadline,
            milestone_type: "Follow Up",
            milestone_date: row.next_follow_up_at.slice(0, 10),
            account_status: row.account_status,
          });
        }
      });

      const inboxDismissedIds = new Set(
        ((dismissalsResult.data ?? []) as { category_review_id: string }[])
          .map((d) => d.category_review_id)
          .filter(Boolean)
      );
      setDismissedInboxIds(inboxDismissedIds);

      calendarRows.forEach((row, idx) => {
        if (!row.review_date) return;
        if (inboxDismissedIds.has(row.category_review_id)) return;
        if (row.retailer_id && submittedPairs.has(`${row.brand_id}:${row.retailer_id}`)) return;
        const brand = nextBrandsById[row.brand_id];
        const retailer = row.retailer_id ? nextRetailersById[row.retailer_id] : null;
        const retailerHeadline =
          retailer?.banner?.trim() ? retailer.banner : retailer?.name ?? row.retailer_name;
        upcomingItems.push({
          id: `cal-${row.brand_id}-${row.retailer_name}-${row.universal_category}-${idx}`,
          brand_id: row.brand_id,
          brand_name: brand?.name ?? "Brand",
          retailer_id: row.retailer_id ?? "",
          retailer_name: retailer?.name ?? row.retailer_name,
          retailer_headline: retailerHeadline,
          milestone_type: "Category Review",
          milestone_date: row.review_date,
          account_status: "upcoming_review",
          universal_category: row.universal_category,
          retailer_category_review_name: row.retailer_category_review_name ?? null,
          category_review_id: row.category_review_id,
        });
      });

      catTimingRows.forEach((row) => {
        const brand = nextBrandsById[row.brand_id];
        const retailer = nextRetailersById[row.retailer_id];
        const retailerHeadline =
          retailer?.banner?.trim() ? retailer.banner : retailer?.name ?? "Retailer";
        upcomingItems.push({
          id: `cattiming-${row.id}`,
          brand_id: row.brand_id,
          brand_name: brand?.name ?? "Brand",
          retailer_id: row.retailer_id,
          retailer_name: retailer?.name ?? "Retailer",
          retailer_headline: retailerHeadline,
          milestone_type: "Category Review",
          milestone_date: row.category_review_date,
          account_status: "upcoming_review",
          universal_category: row.category ?? undefined,
        });
      });

      upcomingItems.sort((a, b) => a.milestone_date.localeCompare(b.milestone_date));
      setUpcoming(upcomingItems);

      const subMonthData = (subMonthResult.data ?? []) as { brand_id: string; retailer_id: string }[];
      const subMonthPairs = new Set(subMonthData.map((r) => `${r.brand_id}__${r.retailer_id}`));

      setPulse({
        followUps,
        stalled: scopeId !== userId
          ? agingRows.filter((a) => nextRetailersById[a.retailer_id]?.rep_owner_user_id === scopeId).length
          : agingRows.length,
        upcoming: upcomingItems.length,
        // Open Tasks = tasks assigned to the person whose inbox this is (not the whole company).
        reminders: taskRows.filter((t) => t.assigned_to === scopeId).length,
        submissionsThisMonth: subMonthPairs.size,
      });

      setLoading(false);
    }

    load();
  }, [router, viewAs]);

  const filteredAgingAccounts = useMemo(() => {
    if (!agingRepFilter) return agingAccounts;
    return agingAccounts.filter(
      (item) => retailersById[item.retailer_id]?.rep_owner_user_id === agingRepFilter
    );
  }, [agingAccounts, agingRepFilter, retailersById]);

  // The 3 "latest" reviews: the soonest upcoming ones first, then the most recent past ones.
  const latestReviews = useMemo(() => {
    const today = todayISO();
    const next = upcoming.filter((i) => i.milestone_date >= today);
    const past = upcoming.filter((i) => i.milestone_date < today).reverse();
    return [...next, ...past].slice(0, 3);
  }, [upcoming]);

  const openMessage = clientMessages.find((m) => m.id === openMessageId) ?? null;

  // Full client-facing thread for the open message's brand + retailer, including
  // Cultivate's own replies (the inbox list itself leaves those out).
  type ThreadMsg = ClientMessageInboxRow;
  const [threads, setThreads] = useState<Record<string, ThreadMsg[]>>({});
  const openThreadKey = openMessage ? `${openMessage.brand_id}|${openMessage.retailer_id}` : null;
  useEffect(() => {
    if (!openThreadKey) return;
    const [brandId, retailerId] = openThreadKey.split("|");
    let cancelled = false;
    (async () => {
      const { data } = await supabase
        .from("brand_retailer_messages")
        .select("id,brand_id,retailer_id,sender_id,sender_name,body,created_at")
        .eq("brand_id", brandId)
        .eq("retailer_id", retailerId)
        .eq("visibility", "client")
        .order("created_at", { ascending: false })
        .limit(40);
      const rows = (data ?? []) as ClientMessageInboxRow[];
      if (!cancelled) setThreads((prev) => ({ ...prev, [openThreadKey]: rows }));
    })();
    return () => { cancelled = true; };
  }, [openThreadKey]);

  // Attachments for every message the Inbox shows (list, open thread, replies sent here).
  const attachmentMessageIds = useMemo(() => [
    ...clientMessages.map((m) => m.id),
    ...(openThreadKey ? (threads[openThreadKey] ?? []).map((m) => m.id) : []),
    ...Object.values(sentReplies).flat().map((x) => x.id),
  ], [clientMessages, threads, openThreadKey, sentReplies]);
  const { byMessage: attachmentsByMessage } = useMessageAttachments(attachmentMessageIds);
  const bodyOf = (id: string, body: string) => (hideAttachmentPlaceholder(body, attachmentsByMessage[id]) ? "" : body);

  // 👍 reactions (message_reactions, same as the retailer card), keyed by message id → user ids.
  const [reactions, setReactions] = useState<Record<string, string[]>>({});
  const reactionKey = useMemo(() => [...new Set(attachmentMessageIds)].sort().join(","), [attachmentMessageIds]);
  useEffect(() => {
    const ids = reactionKey ? reactionKey.split(",") : [];
    if (ids.length === 0) return;
    let cancelled = false;
    (async () => {
      const map: Record<string, string[]> = {};
      for (let i = 0; i < ids.length; i += 150) {
        const { data } = await supabase.from("message_reactions").select("message_id, user_id")
          .in("message_id", ids.slice(i, i + 150)).eq("reaction", "thumbs_up");
        ((data ?? []) as { message_id: string; user_id: string }[]).forEach((r) => { (map[r.message_id] ??= []).push(r.user_id); });
      }
      if (!cancelled) setReactions((prev) => ({ ...prev, ...Object.fromEntries(ids.map((id) => [id, map[id] ?? []])) }));
    })();
    return () => { cancelled = true; };
  }, [reactionKey]);

  async function toggleReaction(messageId: string) {
    if (!currentUserId) return;
    const me = currentUserId;
    const liked = reactions[messageId]?.includes(me) ?? false;
    const flip = (on: boolean) => setReactions((prev) => ({ ...prev, [messageId]: on
      ? [...(prev[messageId] ?? []).filter((u) => u !== me), me]
      : (prev[messageId] ?? []).filter((u) => u !== me) }));
    flip(!liked);
    const { error } = liked
      ? await supabase.from("message_reactions").delete().eq("message_id", messageId).eq("user_id", me).eq("reaction", "thumbs_up")
      : await supabase.from("message_reactions").insert({ message_id: messageId, user_id: me, reaction: "thumbs_up" });
    if (error) { flip(liked); setStatus(error.message); }
  }

  const thumbsUp = (messageId: string) => {
    const mine = !!currentUserId && (reactions[messageId]?.includes(currentUserId) ?? false);
    const n = reactions[messageId]?.length ?? 0;
    return (
      <button type="button" onClick={(e) => { e.stopPropagation(); toggleReaction(messageId); }}
        title={mine ? "Remove 👍" : "React with 👍"} aria-pressed={mine}
        className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold transition-all hover:scale-105"
        style={mine
          ? { background: "#fde68a", border: "1px solid #f59e0b", color: "#92400e" }
          : { background: "#fff", border: "1px solid #c9d4dc", color: "#123b52" }}>
        👍{n > 0 ? ` ${n}` : ""}
      </button>
    );
  };

  const filteredTasks = useMemo(() => {
    if (!taskRepFilter) return tasks;
    return tasks.filter((t) => t.assigned_to === taskRepFilter);
  }, [tasks, taskRepFilter]);

  async function dismissInboxReview(item: UpcomingItem) {
    if (!currentUserId || item.milestone_type !== "Category Review") return;
    const calId = item.category_review_id;
    if (!calId) {
      setStatus("This review has no linked calendar entry and can't be dismissed.");
      return;
    }

    setDismissedInboxIds((prev) => new Set([...prev, calId]));
    setUpcoming((prev) => prev.filter((u) => u.id !== item.id));

    const { error } = await supabase.from("brand_category_review_dismissals").upsert(
      { brand_id: item.brand_id, category_review_id: calId, dismissed_by_user_id: currentUserId },
      { onConflict: "brand_id,category_review_id" }
    );

    if (error) {
      setDismissedInboxIds((prev) => {
        const next = new Set(prev);
        next.delete(calId);
        return next;
      });
      setStatus(error.message);
    }
  }

  // Sends a client-visible message on the same brand + retailer thread, the same way
  // the retailer card does: saves it, logs activity, stamps date worked and emails the
  // brand's clients when the brand has message notifications on.
  async function sendReply(m: ClientMessageInboxRow) {
    const text = (replyDrafts[m.id] ?? "").trim();
    const file = replyFiles[m.id] ?? null;
    if ((!text && !file) || !currentUserId) return;
    setReplySending(m.id);
    const senderName = userFullName || "Cultivate";
    const { data: inserted, error } = await supabase
      .from("brand_retailer_messages")
      .insert({
        brand_id: m.brand_id,
        retailer_id: m.retailer_id,
        visibility: "client",
        sender_id: currentUserId,
        sender_name: senderName,
        body: text || "[Attachment]",
      })
      .select("id,created_at")
      .single();
    if (error || !inserted) {
      setStatus(error?.message || "Unable to send reply.");
      setReplySending(null);
      return;
    }
    // Attach the file to the message, the same way the retailer card does.
    if (file) {
      const fileExt = file.name.split(".").pop() || "file";
      const filePath = `${m.brand_id}/${m.retailer_id}/${Date.now()}-${Math.random().toString(36).slice(2)}.${fileExt}`;
      const { error: storageError } = await supabase.storage.from("brand-message-attachments").upload(filePath, file);
      if (storageError) {
        setStatus(`Reply sent, but the file didn't upload: ${storageError.message}`);
      } else {
        await supabase.from("brand_retailer_attachments").insert({
          brand_id: m.brand_id,
          retailer_id: m.retailer_id,
          message_id: inserted.id,
          visibility: "client",
          bucket_name: "brand-message-attachments",
          storage_path: filePath,
          file_name: file.name,
          mime_type: file.type || null,
          file_size: file.size,
          uploaded_by_user_id: currentUserId,
        });
      }
    }
    const key = `${m.brand_id}|${m.retailer_id}`;
    setSentReplies((prev) => ({
      ...prev,
      [key]: [...(prev[key] ?? []), { id: inserted.id as string, body: text, created_at: inserted.created_at as string, sender_name: senderName, file_name: file?.name }],
    }));
    setReplyDrafts((prev) => ({ ...prev, [m.id]: "" }));
    setReplyFiles((prev) => ({ ...prev, [m.id]: null }));
    setReplySending(null);

    try {
      await logActivity({ userId: currentUserId, brandId: m.brand_id, retailerId: m.retailer_id, type: "note", description: "Client message" });
    } catch { /* non-fatal */ }
    void supabase.from("brand_date_worked").insert({
      brand_id: m.brand_id,
      rep_id: currentUserId,
      retailer_id: m.retailer_id,
      worked_at: new Date().toISOString().split("T")[0],
    });
    try {
      const { data: b } = await supabase.from("brands").select("name,message_notifications_enabled").eq("id", m.brand_id).maybeSingle();
      if (b?.message_notifications_enabled) {
        const { data: emails } = await supabase.rpc("get_brand_client_emails", { p_brand_id: m.brand_id });
        const recipients = ((emails as Array<{ email: string }>) ?? []).map((r) => r.email).filter(Boolean);
        if (recipients.length > 0) {
          const retailer = retailersById[m.retailer_id];
          const retailerName = retailer?.banner?.trim() ? retailer.banner : retailer?.name ?? "Retailer";
          await fetch("/api/send-client-email", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              brand_name: b.name,
              retailer_name: retailerName,
              message_body: text || "New attachment added.",
              recipients,
              actor_name: senderName,
              event_type: "message",
              brand_id: m.brand_id,
              retailer_id: m.retailer_id,
            }),
          });
        }
      }
    } catch (emailErr) {
      console.error("Email notification failed", emailErr);
    }
  }

  // The reply box, used on the message card and in the side panel.
  function replyBox(m: ClientMessageInboxRow, autoFocus = false) {
    const sending = replySending === m.id;
    const draft = replyDrafts[m.id] ?? "";
    const file = replyFiles[m.id] ?? null;
    return (
      <FileDropZone onFile={(f) => setReplyFiles((prev) => ({ ...prev, [m.id]: f }))}
        className="rounded-xl border p-2" style={{ borderColor: "rgba(18,59,82,0.25)", background: "var(--card)" }}>
        <textarea
          autoFocus={autoFocus}
          rows={2}
          value={draft}
          placeholder={`Reply to ${m.sender_name ?? "client"}… (client can see this)`}
          onChange={(e) => setReplyDrafts((prev) => ({ ...prev, [m.id]: e.target.value }))}
          onPaste={(e) => { const img = imageFromPaste(e); if (img) setReplyFiles((prev) => ({ ...prev, [m.id]: img })); }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void sendReply(m); }
          }}
          className="w-full resize-y bg-transparent px-1.5 py-1 text-sm outline-none"
          style={{ color: "var(--foreground)" }}
        />
        <div className="flex items-center justify-end gap-2 pt-1">
          <FileThumb file={file} size={32} />
          <label title="Attach a file — or drag it onto the box, or paste an image (⌘V)" className="flex min-w-0 cursor-pointer items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
            <input
              type="file"
              className="hidden"
              onChange={(e) => { const f = e.target.files?.[0] ?? null; setReplyFiles((prev) => ({ ...prev, [m.id]: f })); e.target.value = ""; }}
            />
            📎 <span className="truncate max-w-[180px]">{file ? file.name : "Attach file"}</span>
          </label>
          {file && (
            <button type="button" className="text-xs text-muted-foreground hover:text-foreground"
              onClick={() => setReplyFiles((prev) => ({ ...prev, [m.id]: null }))}>
              ✕ Remove
            </button>
          )}
          <span className="ml-auto hidden text-[11px] text-muted-foreground sm:inline">⌘ + Enter to send</span>
          <button
            type="button"
            disabled={sending || (!draft.trim() && !file)}
            onClick={() => void sendReply(m)}
            className="rounded-md px-3 py-1 text-xs font-semibold transition hover:opacity-85 disabled:opacity-50"
            style={{ background: DARK_TEAL, color: MINT }}
          >
            {sending ? "Sending…" : "Send reply"}
          </button>
        </div>
      </FileDropZone>
    );
  }

  // A reply you sent, as a right-hand chat bubble.
  function sentBubble(x: SentReply) {
    return (
      <div key={x.id} className="flex justify-end">
        <div className="max-w-[85%] space-y-1 text-right">
          <div className="text-xs text-muted-foreground">
            <span className="font-semibold text-foreground">{x.sender_name}</span> · {prettyDateTime(x.created_at)}
          </div>
          <div className="rounded-2xl rounded-tr-sm px-3.5 py-2 text-left text-sm leading-relaxed whitespace-pre-wrap shadow-sm"
            style={{ background: DARK_TEAL, color: "#fff" }}>
            {bodyOf(x.id, x.body) && <div>{bodyOf(x.id, x.body)}</div>}
            {attachmentsByMessage[x.id]?.length
              ? <AttachmentList items={attachmentsByMessage[x.id]} dark />
              : x.file_name && <div className={`text-xs ${x.body ? "mt-1.5" : ""}`} style={{ color: MINT }}>📄 {x.file_name}</div>}
          </div>
          <div>{thumbsUp(x.id)}</div>
        </div>
      </div>
    );
  }

  async function openAsRep() {
    if (!viewAs) return;
    setRepLinkBusy(true);
    setRepLinkCopied(false);
    try {
      const { data: sess } = await supabase.auth.getSession();
      const res = await fetch("/api/admin/rep-login-link", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${sess.session?.access_token ?? ""}` },
        body: JSON.stringify({ repId: viewAs }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.url) { setStatus(json.error ?? "Couldn't create the link."); return; }
      setRepLink({ url: json.url, name: json.name ?? "Rep" });
    } finally {
      setRepLinkBusy(false);
    }
  }

  async function markMessageDone(messageId: string) {
    if (!currentUserId) return;
    setDoneMessageIds((prev) => new Set([...prev, messageId]));
    await supabase
      .from("message_reads")
      .upsert({ user_id: currentUserId, message_id: messageId }, { onConflict: "user_id,message_id" });
    window.dispatchEvent(new Event("inbox-count-changed"));
  }

  // Bulk: mark the ticked messages read (done) or unread.
  async function markSelectedMessages(read: boolean) {
    if (!currentUserId) return;
    const ids = visibleMessages.filter((m) => selectedMsgIds.has(m.id) && doneMessageIds.has(m.id) !== read).map((m) => m.id);
    setSelectedMsgIds(new Set());
    if (ids.length === 0) return;
    const before = doneMessageIds;
    setDoneMessageIds((prev) => {
      const n = new Set(prev);
      ids.forEach((id) => (read ? n.add(id) : n.delete(id)));
      return n;
    });
    const { error } = read
      ? await supabase.from("message_reads").upsert(ids.map((id) => ({ user_id: currentUserId, message_id: id })), { onConflict: "user_id,message_id" })
      : await supabase.from("message_reads").delete().eq("user_id", currentUserId).in("message_id", ids);
    if (error) { setStatus(error.message); setDoneMessageIds(before); }
    window.dispatchEvent(new Event("inbox-count-changed"));
  }

  async function unmarkMessageDone(messageId: string) {
    if (!currentUserId) return;
    setDoneMessageIds((prev) => { const n = new Set(prev); n.delete(messageId); return n; });
    await supabase
      .from("message_reads")
      .delete()
      .eq("user_id", currentUserId)
      .eq("message_id", messageId);
    window.dispatchEvent(new Event("inbox-count-changed"));
  }

  async function markTaskDone(id: string) {
    await fetch(`/api/tasks/${id}/done`, { method: "PATCH" });
    const task = tasks.find((t) => t.id === id);
    if (task && task.assigned_to === (viewAs ?? currentUserId)) setPulse((prev) => ({ ...prev, reminders: Math.max(0, prev.reminders - 1) }));
    setTasks((prev) => prev.filter((t) => t.id !== id));
  }

  async function saveNewTask() {
    if (!newTaskForm.title.trim()) return;
    setNewTaskSaving(true);
    try {
      const res = await fetch("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: newTaskForm.title.trim(),
          notes: newTaskForm.notes || null,
          due_date: newTaskForm.due_date || null,
          assigned_to: newTaskForm.assigned_to || currentUserId || null,
          created_by: currentUserId || null,
          brand_id: null,
          retailer_id: null,
        }),
      });
      if (res.ok) {
        setNewTaskOpen(false);
        setNewTaskForm({ title: "", notes: "", due_date: "", assigned_to: "" });
        // Optimistically update the Pulse count when the new task belongs to this inbox's person
        if ((newTaskForm.assigned_to || currentUserId) === (viewAs ?? currentUserId)) {
          setPulse((prev) => ({ ...prev, reminders: prev.reminders + 1 }));
        }
      }
    } finally {
      setNewTaskSaving(false);
    }
  }

  async function toggleShowCompleted() {
    const next = !showCompleted;
    setShowCompleted(next);
    if (next && completedTasks.length === 0) {
      if (!currentUserId) return;
      setLoadingCompleted(true);
      try {
        const q = supabase
          .from("tasks")
          .select("id,title,notes,due_date,assigned_to,brand_id,retailer_id,status,created_at,assigned_profile:profiles!assigned_to(full_name),created_profile:profiles!created_by(full_name),brand:brands(name),retailer:retailers(name,banner)")
          .eq("status", "done")
          .order("created_at", { ascending: false })
          .limit(30);
        const finalQ = role === "admin" ? q : q.eq("assigned_to", currentUserId);
        const { data } = await finalQ;
        setCompletedTasks((data as unknown as Task[]) ?? []);
      } finally {
        setLoadingCompleted(false);
      }
    }
  }

  async function fetchAndSetSubmissions(
    currentRole: Role,
    dateRange: "this_month" | "last_30" | "last_90"
  ) {
    const currentOwnedRetailerIds = ownedRetailerIdsRef.current;
    setSubmissionsLoading(true);
    const today = todayISO();
    const now = new Date();
    let startDate: string;
    if (dateRange === "this_month") {
      startDate = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-01`;
    } else if (dateRange === "last_30") {
      startDate = addDaysISO(today, -30);
    } else {
      startDate = addDaysISO(today, -90);
    }

    if (currentRole === "rep" && currentOwnedRetailerIds.length === 0) {
      setSubmissionRows([]);
      setSubmissionsLoading(false);
      return;
    }

    const baseQuery = supabase
      .from("submissions")
      .select("id,brand_id,retailer_id,submitted_at,category,notes,brand:brands(name),retailer:retailers(name,banner,rep_owner_user_id)")
      .gte("submitted_at", startDate)
      .lte("submitted_at", today)
      .order("submitted_at", { ascending: false })
      .limit(500);

    const { data, error } = await (
      currentRole === "rep"
        ? baseQuery.in("retailer_id", currentOwnedRetailerIds)
        : baseQuery
    );

    setSubmissionsLoading(false);
    if (error || !data) return;

    // Deduplicate by brand_id + retailer_id, keeping most recent submitted_at
    const byKey = new Map<string, SubmissionRow>();
    (data as unknown as SubmissionRow[]).forEach((row) => {
      const k = `${row.brand_id}__${row.retailer_id}`;
      if (!byKey.has(k) || row.submitted_at > byKey.get(k)!.submitted_at) {
        byKey.set(k, row);
      }
    });
    const blockedBrands = await getBlockedBrandIds();
    setSubmissionRows(
      withoutBlocked([...byKey.values()], blockedBrands).sort((a, b) => b.submitted_at.localeCompare(a.submitted_at))
    );
    setSubmissionsVisible(25);
  }

  // Re-fetch submissions when date range changes
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!authorized || role === null) return;
    fetchAndSetSubmissions(role, submissionsDateRange);
  }, [authorized, submissionsDateRange]);

  // Rows for the chosen rep; the brand and retailer choices come from these.
  const repSubmissions = useMemo(() => {
    if (!submissionsRepFilter) return submissionRows;
    return submissionRows.filter(
      (row) => row.retailer?.rep_owner_user_id === submissionsRepFilter
    );
  }, [submissionRows, submissionsRepFilter]);
  const subBrandOptions = useMemo(() => {
    const m = new Map<string, string>();
    repSubmissions.forEach((r) => m.set(r.brand_id, r.brand?.name ?? "Brand"));
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [repSubmissions]);
  const subRetailerOptions = useMemo(() => {
    const m = new Map<string, string>();
    repSubmissions
      .filter((r) => !subBrandFilter || r.brand_id === subBrandFilter)
      .forEach((r) => m.set(r.retailer_id, r.retailer?.banner?.trim() || r.retailer?.name || "Retailer"));
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [repSubmissions, subBrandFilter]);
  const filteredSubmissions = useMemo(
    () => repSubmissions.filter(
      (r) => (!subBrandFilter || r.brand_id === subBrandFilter) && (!subRetailerFilter || r.retailer_id === subRetailerFilter)
    ),
    [repSubmissions, subBrandFilter, subRetailerFilter]
  );
  const subFilterCount = (subBrandFilter ? 1 : 0) + (subRetailerFilter ? 1 : 0);


  const counts = useMemo(
    () => ({
      messages: clientMessages.filter((m) => !doneMessageIds.has(m.id)).length,
      nudges: filteredTasks.length,
      upcoming: upcoming.length,
      aging: filteredAgingAccounts.length,
    }),
    [clientMessages, doneMessageIds, filteredTasks, upcoming, filteredAgingAccounts]
  );

  const twoWeeksAgoISO = addDaysISO(todayISO(), -14);

  // Client Messages after the Unread/All switch, brand filter and search.
  const visibleMessages = (() => {
    const q = msgSearch.trim().toLowerCase();
    return clientMessages.filter((m) => {
      const isDone = doneMessageIds.has(m.id);
      if (!showDoneMessages && isDone) return false;
      if (isDone && m.created_at < twoWeeksAgoISO && !showOlderMessages) return false;
      if (msgBrand && m.brand_id !== msgBrand) return false;
      if (msgRetailer && m.retailer_id !== msgRetailer) return false;
      if (q) {
        const r = retailersById[m.retailer_id];
        const hay = [m.sender_name, m.body, brandsById[m.brand_id]?.name, r?.banner, r?.name].join(" ").toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  })();
  const messageBrandOptions = [...new Set(clientMessages.map((m) => m.brand_id))]
    .map((id) => ({ id, name: brandsById[id]?.name ?? "Brand" }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const retailerLabel = (id: string) => { const r = retailersById[id]; return r?.banner?.trim() || r?.name || "Retailer"; };
  const messageRetailerOptions = [...new Set(clientMessages.filter((m) => !msgBrand || m.brand_id === msgBrand).map((m) => m.retailer_id))]
    .map((id) => ({ id, name: retailerLabel(id) }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const msgFilterCount = (msgBrand ? 1 : 0) + (msgRetailer ? 1 : 0) + (msgSearch.trim() ? 1 : 0);
  const selectedVisible = msgSelectMode ? visibleMessages.filter((m) => selectedMsgIds.has(m.id)) : [];
  const allVisibleSelected = visibleMessages.length > 0 && selectedVisible.length === visibleMessages.length;

  if (loading) {
    return (
      <div className="p-6 text-sm text-muted-foreground">
        Loading inbox…
      </div>
    );
  }

  if (!authorized || role === "client") {
    return null;
  }

  return (
    <div className="space-y-6 p-6">
      <div>
        <h1 className="text-3xl font-bold text-foreground">Rep Inbox</h1>
        <p className="mt-1 text-muted-foreground">
          Client messages, open tasks, upcoming milestones, and aging accounts.
        </p>
        {role === "admin" && (
          <label className="mt-3 flex flex-wrap items-center gap-2 text-sm" data-tour="inbox-choose-view">
            <span className="font-semibold" style={{ color: DARK_TEAL }}>Choose view</span>
            <select
              value={viewAs ?? ""}
              onChange={(e) => {
                const id = e.target.value || null;
                setViewAs(id);
                // Narrow the per-section rep filters to the same person (or back to everyone).
                setTaskRepFilter(id ?? currentUserId ?? "");
                setAgingRepFilter(id ?? currentUserId ?? "");
                setSubmissionsRepFilter(id ?? currentUserId ?? "");
              }}
              className="rounded-md px-2 py-1.5 text-sm min-w-[220px]"
              style={{ background: "var(--card)", color: DARK_TEAL, border: `1px solid ${DARK_TEAL}` }}
            >
              <option value="">Me ({userFullName || "admin"})</option>
              {repProfiles.filter((p) => p.id !== currentUserId).map((p) => (
                <option key={p.id} value={p.id}>{p.full_name}</option>
              ))}
            </select>
            {viewAs && (
              <button
                type="button"
                disabled={repLinkBusy}
                onClick={openAsRep}
                className="rounded-md px-3 py-1.5 text-sm font-semibold disabled:opacity-50"
                style={{ background: DARK_TEAL, color: "#fff" }}
                title="Get a one-time login link to see the whole Hub exactly as this rep does"
              >
                {repLinkBusy ? "Getting link…" : `Open as ${repProfiles.find((p) => p.id === viewAs)?.full_name ?? "rep"} ↗`}
              </button>
            )}
            {loading && <span className="text-xs text-muted-foreground">Loading…</span>}
          </label>
        )}
        {status ? <p className="mt-2 text-sm text-red-600">{status}</p> : null}
      </div>

      {repLink && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => setRepLink(null)}>
          <div className="w-full max-w-lg space-y-3 rounded-xl border bg-background p-5 text-foreground shadow-xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold" style={{ color: DARK_TEAL }}>Open the Hub as {repLink.name}</h2>
              <button type="button" onClick={() => setRepLink(null)} aria-label="Close" className="text-muted-foreground hover:text-foreground">✕</button>
            </div>
            <ol className="list-decimal space-y-1 pl-5 text-sm">
              <li>Copy the link below.</li>
              <li>Open a <b>private / incognito window</b> (Chrome: ⌘⇧N, Safari: ⌘⇧N) and paste it there.</li>
            </ol>
            <div className="flex gap-2">
              <input readOnly value={repLink.url} onFocus={(e) => e.currentTarget.select()}
                className="h-9 min-w-0 flex-1 rounded-md px-2 text-xs"
                style={{ border: "1px solid var(--border)", background: "var(--card)", color: "var(--foreground)" }} />
              <button type="button"
                onClick={async () => { await navigator.clipboard.writeText(repLink.url); setRepLinkCopied(true); }}
                className="rounded-md px-3 text-sm font-semibold" style={{ background: DARK_TEAL, color: "#fff" }}>
                {repLinkCopied ? "Copied ✓" : "Copy link"}
              </button>
            </div>
            <div className="rounded-md p-3 text-xs space-y-1" style={{ background: "#fff7e6", border: "1px solid #f5d18a", color: "#6b4a00" }}>
              <p><b>Don&apos;t open it in this window.</b> It would sign you out of your admin account here.</p>
              <p><b>Look only.</b> Anything you save, send or mark done in that window is recorded as {repLink.name}.</p>
              <p>The link works once and expires after a while. Get a new one any time.</p>
            </div>
          </div>
        </div>
      )}

      {/* Top card: you + Performance Pulse on the left; Client Messages, Tasks, Review Activity
          and Aging Accounts as file tabs on the right. */}
      <div className="grid grid-cols-1 lg:grid-cols-[300px_minmax(0,1fr)] gap-5 items-start">
        <div data-tour="inbox-pulse" className="rounded-xl p-4 space-y-4" style={{ background: DARK_TEAL, color: "#fff", borderLeft: `5px solid ${MINT}` }}>
          <div className="flex items-center gap-3">
            <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full" style={{ background: MINT, color: DARK_TEAL }}>
              <svg width="30" height="30" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <circle cx="12" cy="8" r="4" />
                <path d="M4 20c0-4 3.6-6.5 8-6.5s8 2.5 8 6.5z" />
              </svg>
            </div>
            <div className="min-w-0">
              <div className="text-xl font-bold leading-tight truncate" style={{ color: "#fff" }}>
                {viewAs ? repProfiles.find((p) => p.id === viewAs)?.full_name ?? "Rep" : userFullName || "Me"}
              </div>
              <div className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: MINT }}>
                {viewAs ? "Rep view (as admin)" : role ?? ""}
              </div>
            </div>
          </div>
          <div>
            <div className="mb-2 text-xs font-semibold uppercase tracking-wider" style={{ color: MINT }}>Rep Performance Pulse</div>
            <div className="grid grid-cols-2 gap-2">
              <PulseMetric label="Needs Follow Up" value={pulse.followUps} />
              <PulseMetric label="Stalled Accounts" value={pulse.stalled} />
              <PulseMetric label="Review Activity" value={pulse.upcoming} />
              <PulseMetric label="Open Tasks" value={pulse.reminders} />
              <PulseMetric label="Submissions This Month" value={pulse.submissionsThisMonth} />
            </div>
          </div>
        </div>
        <div className="min-w-0">
          {/* File tabs */}
          <div role="tablist" aria-label="Inbox" data-tour="inbox-tabs" className="flex flex-nowrap items-end gap-1 overflow-x-auto">
            {INBOX_TABS.filter((t) => t.key !== "access" || isApprover).map((t) => {
              const on = inboxTab === t.key;
              const n = t.key === "board" ? null : t.key === "access" ? accessPending : t.key === "messages" ? counts.messages : t.key === "tasks" ? counts.nudges : t.key === "review" ? counts.upcoming
              : t.key === "submissions" ? filteredSubmissions.length : counts.aging;
              return (
                <button key={t.key} type="button" role="tab" aria-selected={on} onClick={() => { setInboxTab(t.key); if (t.key === "board") setBoardOpened(true); }}
                  className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-t-[6px] px-2.5 text-xs font-semibold transition"
                  style={on
                    ? { background: DARK_TEAL, color: "#fff", borderTop: `3px solid ${MINT}`, paddingTop: 9, paddingBottom: 10 }
                    : { background: "#2f5f78", color: "#d3ebe6", borderTop: "3px solid transparent", paddingTop: 7, paddingBottom: 7 }}>
                  {t.label}
                  {n !== null && <span className="rounded px-1 text-[10px] font-bold"
                    style={on ? { background: MINT, color: DARK_TEAL } : { background: "rgba(255,255,255,0.15)", color: "#fff" }}>{n}</span>}
                </button>
              );
            })}
          </div>
          <div className="[&>section]:rounded-tl-none [&>section]:rounded-tr-xl">
            {inboxTab === "messages" && (
                <section className="space-y-4 rounded-xl border border-border bg-card p-4 overflow-hidden">
                  <div style={SECTION_HEAD} className="-mx-4 -mt-4 px-4 py-2.5 [&_h2]:!text-white [&_button.text-muted-foreground]:!text-[#78f5cd] flex items-center justify-between gap-3">
                    <h2 className="text-lg font-semibold text-foreground">Client Messages</h2>
                    <div className="flex items-center gap-3">
                      <div role="radiogroup" aria-label="Which messages" className="inline-flex overflow-hidden rounded-md text-xs font-semibold" style={{ border: `1px solid ${MINT}` }}>
                        {([[false, "Unread"], [true, "All messages"]] as const).map(([all, label]) => (
                          <button key={label} type="button" role="radio" aria-checked={showDoneMessages === all}
                            onClick={() => { setShowDoneMessages(all); setSelectedMsgIds(new Set()); }}
                            className="px-2.5 py-1 whitespace-nowrap transition"
                            style={showDoneMessages === all ? { background: MINT, color: DARK_TEAL } : { background: "transparent", color: MINT }}>
                            {label}
                            {!all && (
                              <span className="ml-1.5 rounded px-1 text-[10px] font-bold"
                                style={showDoneMessages === all ? { background: DARK_TEAL, color: MINT } : { background: MINT, color: DARK_TEAL }}>
                                {counts.messages}
                              </span>
                            )}
                          </button>
                        ))}
                      </div>
                      {showDoneMessages && clientMessages.some((m) => doneMessageIds.has(m.id) && m.created_at < twoWeeksAgoISO) && (
                        <button
                          onClick={() => setShowOlderMessages((v) => !v)}
                          className="text-sm text-muted-foreground hover:text-foreground transition-colors whitespace-nowrap"
                        >
                          {showOlderMessages ? "Hide older items" : "Show older items"}
                        </button>
                      )}
                    </div>
                  </div>

                  {clientMessages.length > 0 && (
                    <div data-tour="inbox-messages-tools" className="flex flex-wrap items-center gap-2 rounded-lg px-2 py-1.5" style={{ background: "#f1faf7", border: "1px solid #d6efe6" }}>
                      <button type="button" aria-pressed={msgSelectMode} title={msgSelectMode ? "Stop selecting" : "Select messages"} aria-label="Select messages"
                        onClick={() => { setMsgSelectMode((v) => !v); setSelectedMsgIds(new Set()); }}
                        className="flex h-8 w-8 items-center justify-center rounded-md transition hover:opacity-85"
                        style={msgSelectMode ? { background: DARK_TEAL, color: MINT } : { border: `1px solid ${DARK_TEAL}`, color: DARK_TEAL }}>
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <rect x="3" y="3" width="18" height="18" rx="3" /><path d="m8 12 3 3 5-6" />
                        </svg>
                      </button>
                      {msgSelectMode && (
                      <>
                      <label className="flex cursor-pointer items-center gap-2 pl-1 pr-1 text-xs font-semibold" style={{ color: DARK_TEAL }}
                        title={allVisibleSelected ? "Untick all" : "Tick every message shown (including under See more)"}>
                        <input type="checkbox" className="h-4 w-4" style={{ accentColor: DARK_TEAL }}
                          checked={allVisibleSelected}
                          ref={(el) => { if (el) el.indeterminate = selectedVisible.length > 0 && !allVisibleSelected; }}
                          disabled={visibleMessages.length === 0}
                          onChange={() => {
                            if (allVisibleSelected) { setSelectedMsgIds(new Set()); return; }
                            setSelectedMsgIds(new Set(visibleMessages.map((m) => m.id)));
                            setMessagesExpanded(true);
                          }} />
                        {selectedVisible.length > 0 ? `${selectedVisible.length} selected` : "Select all"}
                      </label>
                      {selectedVisible.length > 0 && (
                        <>
                          {selectedVisible.some((m) => !doneMessageIds.has(m.id)) && (
                            <button type="button" onClick={() => markSelectedMessages(true)}
                              className="rounded-md px-2.5 py-1 text-xs font-semibold" style={{ background: DARK_TEAL, color: "#fff" }}>
                              ✓ Mark as read ({selectedVisible.filter((m) => !doneMessageIds.has(m.id)).length})
                            </button>
                          )}
                          {selectedVisible.some((m) => doneMessageIds.has(m.id)) && (
                            <button type="button" onClick={() => markSelectedMessages(false)}
                              className="rounded-md px-2.5 py-1 text-xs font-semibold" style={{ border: `1px solid ${DARK_TEAL}`, color: DARK_TEAL }}>
                              Mark as unread ({selectedVisible.filter((m) => doneMessageIds.has(m.id)).length})
                            </button>
                          )}
                          <button type="button" onClick={() => setSelectedMsgIds(new Set())} className="text-xs underline text-muted-foreground hover:text-foreground">Clear</button>
                        </>
                      )}
                      </>
                      )}
                      <div className="ml-auto flex flex-wrap items-center justify-end gap-1.5">
                        {/* What's filtered: one chip per active filter, ✕ to remove */}
                        {msgBrand && (
                          <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium" style={{ background: "#CCFBF1", color: DARK_TEAL }}>
                            Brand: {brandsById[msgBrand]?.name ?? "Brand"}
                            <button type="button" aria-label="Remove brand filter" className="font-bold hover:opacity-70" onClick={() => { setMsgBrand(""); setMsgRetailer(""); setSelectedMsgIds(new Set()); }}>✕</button>
                          </span>
                        )}
                        {msgRetailer && (
                          <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium" style={{ background: "#CCFBF1", color: DARK_TEAL }}>
                            Retailer: {retailerLabel(msgRetailer)}
                            <button type="button" aria-label="Remove retailer filter" className="font-bold hover:opacity-70" onClick={() => { setMsgRetailer(""); setSelectedMsgIds(new Set()); }}>✕</button>
                          </span>
                        )}
                        {msgSearch.trim() && (
                          <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium" style={{ background: "#CCFBF1", color: DARK_TEAL }}>
                            “{msgSearch.trim()}”
                            <button type="button" aria-label="Remove search" className="font-bold hover:opacity-70" onClick={() => { setMsgSearch(""); setSelectedMsgIds(new Set()); }}>✕</button>
                          </span>
                        )}
                        <div className="relative">
                          <button type="button" onClick={(e) => {
                              if (msgFilterOpen) { setMsgFilterPos(null); return; }
                              const r = e.currentTarget.getBoundingClientRect();
                              setMsgFilterPos({ top: r.bottom + 6, right: Math.max(8, window.innerWidth - r.right) });
                            }} aria-expanded={msgFilterOpen} aria-label="Filter messages" title="Filter messages"
                            className="relative flex h-8 w-8 items-center justify-center rounded-md transition hover:opacity-85"
                            style={msgFilterCount ? { background: DARK_TEAL, color: MINT } : { border: `1px solid ${DARK_TEAL}`, color: DARK_TEAL }}>
                            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 5h18l-7 8.5V19l-4 2v-7.5z" /></svg>
                            {msgFilterCount > 0 && (
                              <span className="absolute -right-1.5 -top-1.5 rounded-full px-1 text-[10px] font-bold leading-4" style={{ background: MINT, color: DARK_TEAL }}>{msgFilterCount}</span>
                            )}
                          </button>
                          {msgFilterOpen && (
                            <>
                              <div className="fixed inset-0 z-40" onClick={() => setMsgFilterPos(null)} />
                              <div className="fixed z-50 w-72 space-y-2.5 rounded-xl border p-3 shadow-xl"
                                style={{ top: msgFilterPos?.top, right: msgFilterPos?.right, background: "var(--card)", borderColor: "var(--border)" }}>
                                <label className="block text-xs font-semibold" style={{ color: DARK_TEAL }}>
                                  Brand
                                  <select value={msgBrand} onChange={(e) => { setMsgBrand(e.target.value); setMsgRetailer(""); setSelectedMsgIds(new Set()); }}
                                    className="mt-1 h-8 w-full rounded-md px-2 text-xs font-normal" style={{ border: "1px solid var(--border)", background: "var(--card)", color: DARK_TEAL }}>
                                    <option value="">All brands</option>
                                    {messageBrandOptions.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                                  </select>
                                </label>
                                <label className="block text-xs font-semibold" style={{ color: DARK_TEAL }}>
                                  Retailer
                                  <select value={msgRetailer} onChange={(e) => { setMsgRetailer(e.target.value); setSelectedMsgIds(new Set()); }}
                                    className="mt-1 h-8 w-full rounded-md px-2 text-xs font-normal" style={{ border: "1px solid var(--border)", background: "var(--card)", color: DARK_TEAL }}>
                                    <option value="">All retailers</option>
                                    {messageRetailerOptions.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                                  </select>
                                </label>
                                <label className="block text-xs font-semibold" style={{ color: DARK_TEAL }}>
                                  Contains
                                  <input type="search" value={msgSearch} onChange={(e) => { setMsgSearch(e.target.value); setSelectedMsgIds(new Set()); }}
                                    placeholder="Sender or message text…"
                                    className="mt-1 h-8 w-full rounded-md px-2 text-xs font-normal focus:outline-none focus:ring-2 focus:ring-[#78f5cd]"
                                    style={{ border: "1px solid var(--border)", background: "var(--card)", color: "var(--foreground)" }} />
                                </label>
                                <div className="flex items-center justify-between pt-1">
                                  <button type="button" className="text-xs underline text-muted-foreground hover:text-foreground"
                                    onClick={() => { setMsgBrand(""); setMsgRetailer(""); setMsgSearch(""); setSelectedMsgIds(new Set()); }}>
                                    Clear filters
                                  </button>
                                  <button type="button" onClick={() => setMsgFilterPos(null)} className="rounded-md px-3 py-1 text-xs font-semibold" style={{ background: DARK_TEAL, color: "#fff" }}>
                                    Done
                                  </button>
                                </div>
                              </div>
                            </>
                          )}
                        </div>
                      </div>
                    </div>
                  )}

                  {clientMessages.length === 0 ? (
                    <p className="text-sm text-muted-foreground">No recent client messages.</p>
                  ) : (
                    <div className="space-y-2">
                      {(() => {
                        // Messages after the Unread/All switch + filters (newest first), first 3, "See more" for the rest.
                        const visible = visibleMessages;
                        const shown = messagesExpanded ? visible : visible.slice(0, 3);
                        if (visible.length === 0) {
                          if (msgFilterCount > 0) return <p className="text-sm text-muted-foreground">No messages match your filter.</p>;
                          return <p className="text-sm text-muted-foreground">{showDoneMessages ? "No recent client messages." : "All caught up — no unread client messages."}{doneMessageIds.size > 0 && !showDoneMessages ? " Choose “All messages” to see the ones you've cleared." : ""}</p>;
                        }
                        return (
                          <>
                      {shown.map((message) => {
                        const isDone = doneMessageIds.has(message.id);

                        const brandName = brandsById[message.brand_id]?.name ?? "Brand";
                        const retailer = retailersById[message.retailer_id];
                        const retailerHeadline =
                          retailer?.banner?.trim()
                            ? retailer.banner
                            : retailer?.name ?? "Retailer";

                        return (
                          <div
                            key={message.id}
                            className="flex items-start gap-3 rounded-lg border px-3 py-2.5 transition-colors"
                            style={{
                              borderColor: "var(--border)",
                              background: isDone ? "var(--muted)" : "var(--card)",
                              opacity: isDone ? 0.7 : 1,
                            }}
                          >
                            {msgSelectMode && (
                              <input type="checkbox" aria-label="Select message" className="mt-2.5 h-4 w-4 shrink-0" style={{ accentColor: DARK_TEAL }}
                                checked={selectedMsgIds.has(message.id)}
                                onChange={() => setSelectedMsgIds((prev) => { const n = new Set(prev); if (n.has(message.id)) n.delete(message.id); else n.add(message.id); return n; })} />
                            )}
                            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-sm font-bold"
                              style={{ background: DARK_TEAL, color: MINT }} aria-hidden="true">
                              {(message.sender_name ?? "?").trim().charAt(0).toUpperCase() || "?"}
                            </div>
                            <div className="min-w-0 flex-1 space-y-1.5">
                              <div className="flex items-baseline justify-between gap-3">
                                <div className="min-w-0 truncate text-sm">
                                  <span className="font-semibold text-foreground" style={{ textDecoration: isDone ? "line-through" : "none" }}>
                                    {message.sender_name ?? "Unknown"}
                                  </span>
                                  <span className="text-muted-foreground"> · {brandName} · {retailerHeadline}</span>
                                </div>
                                <div className="shrink-0 text-xs text-muted-foreground">{prettyDateTime(message.created_at)}</div>
                              </div>
                              {/* The message as a chat bubble from the sender; click to open the side panel */}
                              <button
                                type="button"
                                onClick={() => setOpenMessageId(message.id)}
                                title="Open this message and other recent ones"
                                className="block max-w-[90%] text-left transition hover:opacity-85"
                              >
                                <div className="rounded-2xl rounded-tl-sm px-3.5 py-2 text-sm leading-relaxed line-clamp-2 shadow-sm"
                                  style={{ background: "#e3f8f0", color: isDone ? "var(--muted-foreground)" : "#123b52", border: "1px solid #b8ead8" }}>
                                  {bodyOf(message.id, message.body)}
                                  {(attachmentsByMessage[message.id] ?? []).map((a) => (
                                    <span key={a.id} className="mt-1 block truncate text-xs">
                                      {a.mime_type?.startsWith("image/") ? "🖼" : "📎"} {a.file_name}
                                    </span>
                                  ))}
                                </div>
                              </button>
                              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                                {thumbsUp(message.id)}
                                <button type="button" onClick={() => setReplyOpenFor((v) => (v === message.id ? null : message.id))}
                                  aria-expanded={replyOpenFor === message.id}
                                  className="rounded-md px-2.5 py-1 text-xs font-medium transition hover:opacity-85"
                                  style={{ background: MINT, color: DARK_TEAL }}>
                                  Reply
                                </button>
                                <button type="button" onClick={() => (isDone ? unmarkMessageDone(message.id) : markMessageDone(message.id))}
                                  className="rounded-md px-2.5 py-1 text-xs font-medium transition hover:opacity-85"
                                  style={isDone ? { border: "1px solid var(--border)", color: "var(--foreground)", background: "var(--card)" } : { background: "#16a34a", color: "#fff" }}>
                                  {isDone ? "Mark as unread" : "✓ Mark as done"}
                                </button>
                                <Link href={`/brands/${message.brand_id}/retailers#retailer-${message.retailer_id}`}
                                  className="rounded-md px-2.5 py-1 text-xs font-medium transition hover:opacity-85"
                                  style={{ background: DARK_TEAL, color: "#fff" }}>
                                  Open retailer card →
                                </Link>
                                {(() => {
                                  const otherCount = clientMessages.filter((x) => x.id !== message.id && x.brand_id === message.brand_id && x.retailer_id === message.retailer_id).length;
                                  return otherCount > 0 ? (
                                    <button type="button" onClick={() => setOpenMessageId(message.id)}
                                      className="inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition hover:opacity-85"
                                      style={{ borderColor: DARK_TEAL, color: DARK_TEAL, background: "var(--card)" }}>
                                      Other recent messages
                                      <span className="rounded-full px-1.5 text-[10px] font-semibold" style={{ background: MINT, color: DARK_TEAL }}>{otherCount}</span>
                                    </button>
                                  ) : null;
                                })()}
                                {(sentReplies[`${message.brand_id}|${message.retailer_id}`]?.length ?? 0) > 0 && (
                                  <span className="text-xs font-medium" style={{ color: "#15803d" }}>✓ Replied</span>
                                )}
                              </div>
                              {replyOpenFor === message.id && replyBox(message, true)}
                            </div>
                          </div>
                        );
                      })}
                      {visible.length > 3 && (
                        <button
                          type="button"
                          onClick={() => setMessagesExpanded((v) => !v)}
                          aria-expanded={messagesExpanded}
                          className="inline-flex items-center gap-1 text-sm font-medium hover:underline"
                          style={{ color: DARK_TEAL }}
                        >
                          {messagesExpanded ? "See less" : `See more (${visible.length - 3})`}
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"
                            aria-hidden="true" style={{ transform: messagesExpanded ? "rotate(180deg)" : undefined, transition: "transform .15s" }}>
                            <path d="m6 9 6 6 6-6" />
                          </svg>
                        </button>
                      )}
                          </>
                        );
                      })()}
                    </div>
                  )}
                </section>
            )}
            {inboxTab === "tasks" && (
                <section className="space-y-4 rounded-xl border border-border bg-card p-4 overflow-hidden">
                  <div style={SECTION_HEAD} className="-mx-4 -mt-4 px-4 py-2.5 [&_h2]:!text-white [&_button.text-muted-foreground]:!text-[#78f5cd] flex flex-wrap items-center gap-x-3 gap-y-2">
                    <h2 className="text-lg font-semibold text-foreground mr-auto">Tasks</h2>
                    {role === "admin" && repProfiles.length > 0 && (
                      <select
                        value={taskRepFilter}
                        onChange={(e) => setTaskRepFilter(e.target.value)}
                        className="text-sm border border-border rounded px-2 py-1 bg-card text-foreground"
                      >
                        {currentUserId && !repProfiles.some((p) => p.id === currentUserId) && (
                          <option value={currentUserId}>Me ({userFullName || "admin"})</option>
                        )}
                        <option value="">All</option>
                        {repProfiles.map((rep) => (
                          <option key={rep.id} value={rep.id}>{rep.full_name}</option>
                        ))}
                      </select>
                    )}
                    <button
                      onClick={toggleShowCompleted}
                      className="text-sm text-muted-foreground hover:text-foreground transition-colors whitespace-nowrap"
                    >
                      {showCompleted ? "Hide completed" : "Show completed"}
                    </button>
                    <button
                      onClick={() => setNewTaskOpen((prev) => !prev)}
                      className="text-sm text-muted-foreground hover:text-foreground transition-colors whitespace-nowrap"
                    >
                      + New Task
                    </button>
                  </div>

                  {newTaskOpen && (
                    <div className="rounded-lg border border-border bg-secondary p-3 space-y-3">
                      <input
                        type="text"
                        placeholder="Task title"
                        value={newTaskForm.title}
                        onChange={(e) => setNewTaskForm((prev) => ({ ...prev, title: e.target.value }))}
                        className="border rounded-lg px-3 py-2 w-full text-sm bg-card text-foreground border-border focus:outline-none focus:ring-1 focus:ring-primary"
                      />
                      <textarea
                        placeholder="Notes (optional)"
                        value={newTaskForm.notes}
                        onChange={(e) => setNewTaskForm((prev) => ({ ...prev, notes: e.target.value }))}
                        rows={2}
                        className="border rounded-lg px-3 py-2 w-full text-sm bg-card text-foreground border-border focus:outline-none resize-none"
                      />
                      <div className="flex gap-3 flex-wrap">
                        <div className="flex-1 min-w-0">
                          <label className="block text-xs text-muted-foreground mb-1">Due Date</label>
                          <input
                            type="date"
                            value={newTaskForm.due_date}
                            onChange={(e) => setNewTaskForm((prev) => ({ ...prev, due_date: e.target.value }))}
                            className="border rounded-lg px-3 py-2 w-full text-sm bg-card text-foreground border-border focus:outline-none"
                          />
                        </div>
                        <div className="flex-1 min-w-0">
                          <label className="block text-xs text-muted-foreground mb-1">Assign To</label>
                          <select
                            value={newTaskForm.assigned_to}
                            onChange={(e) => setNewTaskForm((prev) => ({ ...prev, assigned_to: e.target.value }))}
                            className="border rounded-lg px-3 py-2 w-full text-sm bg-card text-foreground border-border focus:outline-none"
                          >
                            <option value="">Me</option>
                            {repProfiles.filter((p) => p.id !== currentUserId).map((p) => (
                              <option key={p.id} value={p.id}>{p.full_name}</option>
                            ))}
                          </select>
                        </div>
                      </div>
                      <div className="flex gap-2">
                        <button
                          onClick={saveNewTask}
                          disabled={!newTaskForm.title.trim() || newTaskSaving}
                          className="px-3 py-1.5 rounded-lg text-sm font-medium disabled:opacity-50"
                          style={{ background: "var(--foreground)", color: "var(--background)" }}
                        >
                          {newTaskSaving ? "Saving…" : "Save Task"}
                        </button>
                        <button
                          onClick={() => { setNewTaskOpen(false); setNewTaskForm({ title: "", notes: "", due_date: "", assigned_to: "" }); }}
                          className="px-3 py-1.5 rounded-lg text-sm text-muted-foreground hover:text-foreground transition-colors"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}

                  {filteredTasks.length === 0 ? (
                    <p className="text-sm text-muted-foreground">No open tasks.</p>
                  ) : (
                    <div className="space-y-3">
                      {filteredTasks.map((task) => <TaskTile key={task.id} task={task} onDone={markTaskDone} />)}
                    </div>
                  )}

                  {showCompleted && (
                    <div className="mt-4 border-t border-border pt-4 space-y-2">
                      <div className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Completed</div>
                      {loadingCompleted ? (
                        <p className="text-sm text-muted-foreground">Loading…</p>
                      ) : completedTasks.length === 0 ? (
                        <p className="text-sm text-muted-foreground">No completed tasks.</p>
                      ) : (
                        <>
                          <div className="space-y-2">
                            {completedTasks
                              .filter((task) => task.created_at >= twoWeeksAgoISO)
                              .map((task) => <TaskTile key={task.id} task={task} done />)}
                          </div>
                          {completedTasks.some((task) => task.created_at < twoWeeksAgoISO) && (
                            <>
                              <button
                                onClick={() => setShowOlderCompletedTasks((v) => !v)}
                                className="text-sm text-muted-foreground hover:text-foreground transition-colors"
                              >
                                {showOlderCompletedTasks ? "Hide older items" : "Show older items"}
                              </button>
                              {showOlderCompletedTasks && (
                                <div className="space-y-2">
                                  {completedTasks
                                    .filter((task) => task.created_at < twoWeeksAgoISO)
                                    .map((task) => <TaskTile key={task.id} task={task} done />)}
                                </div>
                              )}
                            </>
                          )}
                        </>
                      )}
                    </div>
                  )}
                </section>
            )}
            {inboxTab === "review" && (
                <section className="space-y-4 rounded-xl border border-border bg-card p-4 overflow-hidden">
                  <div style={SECTION_HEAD} className="-mx-4 -mt-4 px-4 py-2.5 [&_h2]:!text-white [&_button.text-muted-foreground]:!text-[#78f5cd] flex items-center justify-between">
                    <h2 className="text-lg font-semibold text-foreground">Review Activity</h2>
                    {upcoming.length > 3 && (
                      <button type="button" onClick={() => setReviewCollapsed((c) => !c)} aria-expanded={!reviewCollapsed}
                        title={reviewCollapsed ? `Show all ${upcoming.length}` : "Show the latest 3"}
                        aria-label={reviewCollapsed ? `Show all ${upcoming.length} reviews` : "Collapse to the latest 3"}
                        className="text-muted-foreground inline-flex items-center gap-1.5 text-sm font-medium">
                        {reviewCollapsed && <span>All {upcoming.length}</span>}
                        {/* ⌄ to expand, ^ (upside-down chevron) to collapse */}
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"
                          aria-hidden="true" style={{ transform: reviewCollapsed ? undefined : "rotate(180deg)", transition: "transform .15s" }}>
                          <path d="m6 9 6 6 6-6" />
                        </svg>
                      </button>
                    )}
                  </div>

                  {upcoming.length === 0 ? (
                    <p className="text-sm text-muted-foreground">
                      No review activity in the past or next 30 days.
                    </p>
                  ) : (
                    <div className="space-y-3">
                      {(reviewCollapsed ? latestReviews : upcoming).map((item) => (
                        <div
                          key={item.id}
                          className="rounded-lg border border-border bg-card p-3"
                        >
                          <div className="flex items-center justify-between gap-3">
                            <Link
                              href={`/brands/${item.brand_id}/retailers#retailer-${item.retailer_id}`}
                              className="font-medium text-foreground hover:underline"
                            >
                              {item.retailer_headline}
                            </Link>
                            <div className="flex items-center gap-3 shrink-0">
                              <span className="text-sm font-medium text-foreground">
                                {prettyDate(item.milestone_date)}
                              </span>
                              {item.milestone_type === "Category Review" && (
                                <button
                                  onClick={() => dismissInboxReview(item)}
                                  className="text-xs"
                                  style={{ color: "var(--muted-foreground)" }}
                                  title="Dismiss this review"
                                >
                                  Dismiss
                                </button>
                              )}
                            </div>
                          </div>
                          <div className="mt-1 text-sm text-muted-foreground">{item.brand_name}</div>
                          <div className="mt-2 flex items-center gap-2 flex-wrap">
                            <span className="text-sm text-foreground/85">{item.milestone_type}</span>
                            <StatusBadge status={item.account_status} />
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
            )}
            {inboxTab === "submissions" && (
              <section className="space-y-4 rounded-xl border border-border bg-card p-4">
                {/* No overflow-hidden here, so the filter dropdown isn't cut off; the header rounds its own corners. */}
                <div style={SECTION_HEAD} className="-mx-4 -mt-4 rounded-t-xl px-4 py-2.5 [&_h2]:!text-white [&_button.text-muted-foreground]:!text-[#78f5cd] flex flex-wrap items-center gap-x-3 gap-y-2">
                  <h2 className="text-lg font-semibold text-foreground mr-auto">Submissions</h2>
                  {role === "admin" && repProfiles.length > 0 && (
                    <select
                      value={submissionsRepFilter}
                      onChange={(e) => setSubmissionsRepFilter(e.target.value)}
                      className="text-sm border border-border rounded px-2 py-1 bg-card text-foreground"
                    >
                      {currentUserId && !repProfiles.some((p) => p.id === currentUserId) && (
                        <option value={currentUserId}>Me ({userFullName || "admin"})</option>
                      )}
                      <option value="">All Reps</option>
                      {repProfiles.map((rep) => (
                        <option key={rep.id} value={rep.id}>{rep.full_name}</option>
                      ))}
                    </select>
                  )}
                  <div className="relative">
                    <button
                      type="button"
                      onClick={() => setSubFilterOpen((v) => !v)}
                      aria-expanded={subFilterOpen}
                      aria-label="Filter submissions by brand and retailer"
                      title="Filter by brand and retailer"
                      className="relative flex h-7 items-center gap-1 rounded-md px-2 transition hover:opacity-85"
                      style={{ background: subFilterCount ? MINT : "#fff", color: DARK_TEAL }}
                    >
                      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M3 5h18l-7 8.5V19l-4 2v-7.5L3 5z" />
                      </svg>
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"
                        style={{ transform: subFilterOpen ? "rotate(180deg)" : undefined, transition: "transform .15s" }}>
                        <path d="m6 9 6 6 6-6" />
                      </svg>
                      {subFilterCount > 0 && (
                        <span className="absolute -right-1.5 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-bold"
                          style={{ background: DARK_TEAL, color: MINT, border: `1px solid ${MINT}` }}>
                          {subFilterCount}
                        </span>
                      )}
                    </button>
                    {subFilterOpen && (
                      <>
                        <div className="fixed inset-0 z-30" onClick={() => setSubFilterOpen(false)} aria-hidden="true" />
                        <div className="absolute right-0 top-full z-40 mt-2 w-64 space-y-3 rounded-lg border bg-card p-3 shadow-lg"
                          style={{ borderColor: "var(--border)", borderTop: `3px solid ${MINT}` }}>
                          <label className="block space-y-1">
                            <span className="text-xs font-semibold uppercase tracking-wider" style={{ color: DARK_TEAL }}>Brand</span>
                            <select
                              value={subBrandFilter}
                              onChange={(e) => { setSubBrandFilter(e.target.value); setSubRetailerFilter(""); }}
                              className="w-full rounded border border-border bg-card px-2 py-1.5 text-sm text-foreground"
                            >
                              <option value="">All brands</option>
                              {subBrandOptions.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
                            </select>
                          </label>
                          <label className="block space-y-1">
                            <span className="text-xs font-semibold uppercase tracking-wider" style={{ color: DARK_TEAL }}>Retailer</span>
                            <select
                              value={subRetailerFilter}
                              onChange={(e) => setSubRetailerFilter(e.target.value)}
                              className="w-full rounded border border-border bg-card px-2 py-1.5 text-sm text-foreground"
                            >
                              <option value="">All retailers</option>
                              {subRetailerOptions.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
                            </select>
                          </label>
                          <div className="flex justify-between pt-1">
                            <button type="button" disabled={!subFilterCount}
                              onClick={() => { setSubBrandFilter(""); setSubRetailerFilter(""); }}
                              className="text-xs font-semibold hover:underline disabled:opacity-40"
                              style={{ color: DARK_TEAL }}>
                              Clear
                            </button>
                            <button type="button" onClick={() => setSubFilterOpen(false)}
                              className="rounded-md px-3 py-1 text-xs font-semibold" style={{ background: DARK_TEAL, color: MINT }}>
                              Done
                            </button>
                          </div>
                        </div>
                      </>
                    )}
                  </div>
                  <div className="flex gap-1">
                    {(["this_month", "last_30", "last_90"] as const).map((r) => (
                      <button
                        key={r}
                        onClick={() => setSubmissionsDateRange(r)}
                        className="text-xs px-2.5 py-1 rounded-full border transition-colors"
                        style={{
                          // On the dark teal header: selected = teal, others = white; dark text on both.
                          background: submissionsDateRange === r ? MINT : "#fff",
                          color: DARK_TEAL,
                          borderColor: submissionsDateRange === r ? MINT : "#fff",
                          fontWeight: submissionsDateRange === r ? 700 : 500,
                        }}
                      >
                        {r === "this_month" ? "This Month" : r === "last_30" ? "Last 30 Days" : "Last 90 Days"}
                      </button>
                    ))}
                  </div>
                </div>

                {submissionsLoading ? (
                  <p className="text-sm text-muted-foreground">Loading…</p>
                ) : filteredSubmissions.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No submissions in this period.</p>
                ) : (
                  <>
                    <div className="space-y-3">
                      {filteredSubmissions.slice(0, submissionsVisible).map((row) => {
                        const repName = row.retailer?.rep_owner_user_id
                          ? (repProfiles.find((p) => p.id === row.retailer?.rep_owner_user_id)?.full_name ?? null)
                          : null;
                        const headline = row.retailer?.banner?.trim()
                          ? row.retailer.banner
                          : row.retailer?.name ?? "Retailer";
                        return (
                          <Link
                            key={`${row.brand_id}__${row.retailer_id}`}
                            href={`/brands/${row.brand_id}/retailers#retailer-${row.retailer_id}`}
                            className="block rounded-lg border border-border bg-card p-3 transition-colors hover:bg-accent"
                          >
                            <div className="flex items-start justify-between gap-3">
                              <div className="min-w-0">
                                <span className="font-medium text-foreground">{row.brand?.name ?? "Brand"}</span>
                                <span className="text-muted-foreground"> · {headline}</span>
                              </div>
                              {repName && (
                                <span className="text-xs text-muted-foreground shrink-0">{repName}</span>
                              )}
                            </div>
                            <div className="mt-1 text-sm font-medium" style={{ color: "#0F6E56" }}>
                              Submitted {prettyDateLong(row.submitted_at)}
                            </div>
                            {row.notes && (
                              <div className="mt-1 text-xs text-muted-foreground">{row.notes}</div>
                            )}
                          </Link>
                        );
                      })}
                    </div>
                    {filteredSubmissions.length > submissionsVisible && (
                      <button
                        onClick={() => setSubmissionsVisible((v) => v + 25)}
                        className="text-sm text-muted-foreground hover:text-foreground transition-colors"
                      >
                        Load more ({filteredSubmissions.length - submissionsVisible} remaining)
                      </button>
                    )}
                  </>
                )}
              </section>
          )}
          {boardOpened && (
            <section className={`space-y-4 rounded-xl border border-border bg-card p-4 overflow-hidden ${inboxTab === "board" ? "" : "hidden"}`}>
              <div style={SECTION_HEAD} className="-mx-4 -mt-4 px-4 py-2.5 [&_h2]:!text-white flex items-center justify-between gap-3">
                <h2 className="text-lg font-semibold text-foreground">Brand Board</h2>
                <span className="text-xs" style={{ color: "#cfe9e1" }}>Only {viewAs ? "this rep's" : "your"} retailers · click a brand to see them, then a retailer to edit</span>
              </div>
              <BoardView key={viewAs ?? currentUserId ?? "me"} embedded lockedRepId={viewAs ?? currentUserId} />
            </section>
          )}
          {inboxTab === "access" && isApprover && <AccessRequests onCountChange={setAccessPending} />}
          {inboxTab === "aging" && (
                <section className="space-y-4 rounded-xl border border-border bg-card p-4 overflow-hidden">
                  <div style={SECTION_HEAD} className="-mx-4 -mt-4 px-4 py-2.5 [&_h2]:!text-white [&_button.text-muted-foreground]:!text-[#78f5cd] flex items-center justify-between gap-3">
                    <h2 className="text-lg font-semibold text-foreground">Aging Accounts</h2>
                    {role === "admin" && repProfiles.length > 0 && (
                      <select
                        value={agingRepFilter}
                        onChange={(e) => setAgingRepFilter(e.target.value)}
                        className="text-sm border border-border rounded px-2 py-1 bg-card text-foreground"
                      >
                        {currentUserId && !repProfiles.some((p) => p.id === currentUserId) && (
                          <option value={currentUserId}>Me ({userFullName || "admin"})</option>
                        )}
                        <option value="">All Reps</option>
                        {repProfiles.map((rep) => (
                          <option key={rep.id} value={rep.id}>{rep.full_name}</option>
                        ))}
                      </select>
                    )}
                  </div>

                  {filteredAgingAccounts.length === 0 ? (
                    <p className="text-sm text-muted-foreground">No aging accounts right now.</p>
                  ) : (
                    <div className="space-y-3">
                      {filteredAgingAccounts.map((item) => {
                        const brandName = brandsById[item.brand_id]?.name ?? "Brand";
                        const retailer = retailersById[item.retailer_id];
                        const retailerHeadline =
                          retailer?.banner?.trim()
                            ? retailer.banner
                            : retailer?.name ?? item.retailer_name ?? "Retailer";

                        return (
                          <Link
                            key={item.brand_retailer_timing_id}
                            href={`/brands/${item.brand_id}/retailers#retailer-${item.retailer_id}`}
                            className="block rounded-lg border border-border bg-card p-3 transition-colors hover:bg-accent"
                          >
                            <div className="flex items-center justify-between gap-3">
                              <div className="font-medium text-foreground">{retailerHeadline}</div>
                              <AgingBadge aging={item.aging_bucket} />
                            </div>
                            <div className="mt-1 text-sm text-muted-foreground">{brandName}</div>
                            <div className="mt-2">
                              <StatusBadge status={item.account_status} />
                            </div>
                            <div className="mt-2 text-xs text-muted-foreground">
                              Last activity: {prettyDate(item.last_activity_at)}
                            </div>
                          </Link>
                        );
                      })}
                    </div>
                  )}
                </section>
            )}
          </div>
        </div>
      </div>



      {/* Client Message side panel */}
      <Sheet open={!!openMessage} onOpenChange={(o) => { if (!o) setOpenMessageId(null); }}>
        <SheetContent side="right" className="w-full sm:max-w-lg gap-0 p-0">
          {openMessage && (() => {
            const m = openMessage;
            const retailer = retailersById[m.retailer_id];
            const headline = retailer?.banner?.trim() ? retailer.banner : retailer?.name ?? "Retailer";
            const brandName = brandsById[m.brand_id]?.name ?? "Brand";
            // The rest of the client-facing thread (client + Cultivate replies), newest first.
            // Until the full thread loads, fall back to the client messages already in the inbox.
            const tKey = `${m.brand_id}|${m.retailer_id}`;
            const justSent = new Set((sentReplies[tKey] ?? []).map((x) => x.id));
            const others: ThreadMsg[] = (threads[tKey]
              ?? clientMessages.filter((x) => x.brand_id === m.brand_id && x.retailer_id === m.retailer_id))
              .filter((x) => x.id !== m.id && !justSent.has(x.id));
            const inInbox = new Set(clientMessages.map((x) => x.id));
            return (
              <>
                <SheetHeader className="px-5 py-4 pr-12 gap-1" style={{ background: DARK_TEAL, color: "#fff", borderBottom: `3px solid ${MINT}` }}>
                  <SheetTitle className="text-lg" style={{ color: "#fff" }}>{headline}</SheetTitle>
                  <SheetDescription className="text-sm" style={{ color: MINT }}>{brandName}</SheetDescription>
                </SheetHeader>
                <div className="flex-1 overflow-y-auto p-5 space-y-5">
                  {/* The message as a chat bubble from the sender */}
                  <div className="flex items-start gap-2.5">
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-sm font-bold"
                      style={{ background: DARK_TEAL, color: MINT }} aria-hidden="true">
                      {(m.sender_name ?? "?").trim().charAt(0).toUpperCase() || "?"}
                    </div>
                    <div className="min-w-0 max-w-[85%] space-y-1">
                      <div className="text-xs text-muted-foreground">
                        <span className="font-semibold text-foreground">{m.sender_name ?? "Unknown"}</span> · {prettyDateTime(m.created_at)}
                      </div>
                      <div className="relative rounded-2xl rounded-tl-sm px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap shadow-sm"
                        style={{ background: "#e3f8f0", color: "#123b52", border: "1px solid #b8ead8" }}>
                        {bodyOf(m.id, m.body)}
                        <AttachmentList items={attachmentsByMessage[m.id]} />
                      </div>
                      <div>{thumbsUp(m.id)}</div>
                    </div>
                  </div>
                  {(sentReplies[`${m.brand_id}|${m.retailer_id}`] ?? []).map((x) => sentBubble(x))}
                  {replyBox(m)}
                  {others.length === 0 && (
                    <p className="text-sm text-muted-foreground">No other recent messages for this retailer.</p>
                  )}
                  {others.length > 0 && (
                    <div className="space-y-2">
                      <div className="text-xs font-semibold uppercase tracking-wider" style={{ color: DARK_TEAL }}>
                        Other recent messages ({others.length})
                      </div>
                      {others.map((x) => (!!currentUserId && x.sender_id === currentUserId) || !inInbox.has(x.id) ? (
                        !!currentUserId && x.sender_id === currentUserId ? sentBubble({ id: x.id, body: x.body, created_at: x.created_at, sender_name: x.sender_name ?? "Cultivate" }) : (
                          <div key={x.id} className="flex w-full items-start gap-2.5">
                            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-bold"
                              style={{ background: MINT, color: DARK_TEAL }} aria-hidden="true">
                              {(x.sender_name ?? "?").trim().charAt(0).toUpperCase() || "?"}
                            </div>
                            <div className="min-w-0 max-w-[85%] space-y-1">
                              <div className="text-xs text-muted-foreground">
                                <span className="font-semibold text-foreground">{x.sender_name ?? "Unknown"}</span> · {prettyDateTime(x.created_at)}
                              </div>
                              <div className="rounded-2xl rounded-tl-sm px-3.5 py-2.5 text-sm leading-relaxed whitespace-pre-wrap shadow-sm"
                                style={{ background: "#e3f8f0", color: "#123b52", border: "1px solid #b8ead8" }}>
                                <div className="line-clamp-4">{bodyOf(x.id, x.body)}</div>
                                <AttachmentList items={attachmentsByMessage[x.id]} />
                              </div>
                              <div>{thumbsUp(x.id)}</div>
                            </div>
                          </div>
                        )
                      ) : (
                        <div key={x.id} role="button" tabIndex={0} onClick={() => setOpenMessageId(x.id)}
                          onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setOpenMessageId(x.id); } }}
                          title="Open this message"
                          className="flex w-full cursor-pointer items-start gap-2.5 text-left transition hover:opacity-85">
                          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-bold"
                            style={{ background: MINT, color: DARK_TEAL }} aria-hidden="true">
                            {(x.sender_name ?? "?").trim().charAt(0).toUpperCase() || "?"}
                          </div>
                          <div className="min-w-0 max-w-[85%] space-y-1">
                            <div className="text-xs text-muted-foreground">
                              <span className="font-semibold text-foreground">{x.sender_name ?? "Unknown"}</span> · {prettyDateTime(x.created_at)}
                            </div>
                            <div className="rounded-2xl rounded-tl-sm px-3.5 py-2.5 text-sm leading-relaxed whitespace-pre-wrap shadow-sm"
                              style={{ background: "#e3f8f0", color: "#123b52", border: "1px solid #b8ead8" }}>
                              <div className="line-clamp-4">{bodyOf(x.id, x.body)}</div>
                              <div onClick={(e) => e.stopPropagation()}>
                                <AttachmentList items={attachmentsByMessage[x.id]} />
                              </div>
                            </div>
                            <div>{thumbsUp(x.id)}</div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </>
            );
          })()}
        </SheetContent>
      </Sheet>
    </div>
  );
}

function TaskTile({
  task,
  onDone,
  done = false,
}: {
  task: Task;
  onDone?: (id: string) => void;
  done?: boolean;
}) {
  const urgency = done ? "normal" : taskUrgency(task.due_date);

  const tileClass =
    urgency === "overdue"
      ? "flex items-start gap-3 rounded-lg border border-red-200 bg-red-50 p-3"
      : urgency === "soon"
      ? "flex items-start gap-3 rounded-lg border border-amber-200 bg-amber-50 p-3"
      : "flex items-start gap-3 rounded-lg border border-border bg-card p-3";

  const href = taskHref(task);

  const dueDateClass =
    urgency === "overdue"
      ? "mt-2 text-xs text-red-600 font-medium"
      : urgency === "soon"
      ? "mt-2 text-xs text-amber-600 font-medium"
      : "mt-2 text-xs text-muted-foreground";

  return (
    <div className={tileClass}>
      {!done && onDone && (
        <button
          type="button"
          onClick={() => onDone(task.id)}
          className="group mt-0.5 flex h-5 w-5 flex-shrink-0 items-center justify-center rounded-[5px] border-2 bg-white transition-colors hover:bg-[#d6f9ee]"
          style={{ borderColor: DARK_TEAL }}
          title="Mark as done"
          aria-label="Mark as done"
        >
          <span className="text-xs font-bold leading-none opacity-0 transition-opacity group-hover:opacity-100" style={{ color: DARK_TEAL }}>✓</span>
        </button>
      )}
      {done && (
        <div className="mt-0.5 flex h-5 w-5 flex-shrink-0 items-center justify-center rounded-[5px] border-2" style={{ borderColor: "#16a34a", background: "#16a34a" }}>
          <span className="text-xs font-bold leading-none text-white">✓</span>
        </div>
      )}
      <div className="min-w-0 flex-1">
        <div className={`font-medium ${done ? "line-through text-muted-foreground" : "text-foreground"}`}>
          {task.title}
        </div>
        {(task.brand?.name || task.retailer?.name) && (
          <div className="mt-1 text-sm text-muted-foreground">
            {[task.brand?.name, task.retailer?.name].filter(Boolean).join(" · ")}
          </div>
        )}
        {!done && task.notes ? (
          <div className="mt-2 line-clamp-2 text-sm text-foreground/85">{task.notes}</div>
        ) : null}
        {task.due_date && (
          <div className={dueDateClass}>
            Due {prettyDate(task.due_date)}
            {urgency === "overdue" ? " · Overdue" : ""}
          </div>
        )}
      </div>
      {/* Actions on the far right */}
      <div className="flex shrink-0 items-center self-center">
        {href && (
          <Link href={href}
            className="whitespace-nowrap rounded-md px-2.5 py-1 text-center text-xs font-medium transition hover:opacity-85"
            style={{ background: DARK_TEAL, color: "#fff" }}>
            {task.retailer_id ? "Open retailer card →" : "Open brand →"}
          </Link>
        )}
      </div>
    </div>
  );
}

function taskHref(task: Task) {
  return task.brand_id && task.retailer_id
    ? `/brands/${task.brand_id}/retailers#retailer-${task.retailer_id}`
    : task.brand_id
    ? `/brands/${task.brand_id}/retailers`
    : null;
}

function AgingBadge({ aging }: { aging: "30+ days" | "60+ days" | string }) {
  const isSixty = aging === "60+ days";

  return (
    <span
      className={
        isSixty
          ? "rounded-full border border-orange-200 bg-orange-100 px-2 py-1 text-xs text-orange-800"
          : "rounded-full border border-yellow-200 bg-yellow-100 px-2 py-1 text-xs text-yellow-800"
      }
    >
      {aging}
    </span>
  );
}

function PulseMetric({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-lg border border-border bg-card p-3">
      <div className="text-xl font-bold text-foreground">{value}</div>
      <div className="text-xs text-muted-foreground">{label}</div>
    </div>
  );
}