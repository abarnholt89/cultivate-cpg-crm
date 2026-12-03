"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { supabase } from "@/lib/supabaseClient";
import CategoryPicker from "@/components/brands/CategoryPicker";

type Role = "admin" | "rep" | "client" | null;

type Brand = {
  id: string;
  name: string;
  monthly_sales_folder_url: string | null;
  cultivate_lead: string | null;
  tier: string | null;
  brand_status: string | null;
  message_notifications_enabled: boolean | null;
};

type PipelineStatus =
  | ""
  | "awaiting_submission_opportunity"
  | "in_process"
  | "not_a_target_account"
  | "retailer_declined"
  | "working_to_secure_anchor_account"
  // legacy
  | "active_account"
  | "cultivate_does_not_rep"
  | "waiting_for_retailer_to_publish_review"
  | "under_review"
  | "open_review"
  | "upcoming_review";

type PipelineRow = {
  id: string;
  retailer_id: string;
  account_status: PipelineStatus;
  schedule_mode: "scheduled" | "open";
  submitted_date: string | null;
  notes: string | null;
  last_activity_at: string | null;
  last_status_change_at: string | null;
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

type Retailer = { id: string; name: string; banner: string | null };

type AuthorizedRow = {
  retailer_id: string;
  retailer_name: string | null;
  authorized_item_count: number;
  authorized_upc_count: number;
};

type PromotionRow = {
  id: string;
  retailer_name: string | null;
  promo_name: string | null;
  promo_type: string | null;
  start_date: string | null;
  end_date: string | null;
};

type ManualTimingRow = {
  id: string;
  retailer_id: string;
  category: string | null;
  category_review_date: string | null;
  reset_date: string | null;
};

type MsgSummary = {
  count: number;
  latest_id: string | null;
  latest_at: string | null;
  latest_sender: string | null;
  latest_body: string | null;
};

type SubmissionRow = {
  id: string;
  retailer_id: string;
  submitted_at: string;
  category: string | null;
  notes: string | null;
  created_by: string | null;
  retailers: { id: string; name: string | null; banner: string | null } | null;
  profiles: { full_name: string | null } | null;
};

// ─── helpers ───────────────────────────────────────────────────────────────

function todayISO() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function addDaysISO(iso: string, days: number) {
  const d = new Date(`${iso}T00:00:00`);
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function isBetweenInclusive(dateISO: string, startISO: string, endISO: string) {
  return dateISO >= startISO && dateISO <= endISO;
}

function prettyDate(value: string | null) {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

function relativeTime(ts: string) {
  const mins = Math.floor((Date.now() - new Date(ts).getTime()) / 60000);
  if (mins < 2) return "just now";
  if (mins < 60) return `${mins}m ago`;
  if (mins < 1440) return `${Math.floor(mins / 60)}h ago`;
  const days = Math.floor(mins / 1440);
  if (days < 7) return `${days}d ago`;
  if (days < 30) return `${Math.floor(days / 7)}w ago`;
  return `${Math.floor(days / 30)}mo ago`;
}

function statusLabel(status: PipelineStatus) {
  switch (status) {
    case "awaiting_submission_opportunity": return "Awaiting Submission Opportunity";
    case "in_process": return "In Process";
    case "retailer_declined": return "Retailer Declined";
    case "not_a_target_account": return "Not a Target Account";
    case "working_to_secure_anchor_account": return "Distributor Required";
    // legacy
    case "active_account": return "Active Account";
    case "open_review": return "In Progress";
    case "under_review": return "Under Review";
    case "waiting_for_retailer_to_publish_review": return "Awaiting Retailer Decision";
    case "upcoming_review": return "Upcoming Review";
    case "cultivate_does_not_rep": return "Not Managed by Cultivate";
    default: return status;
  }
}

function isAwaitingSubmission(status: PipelineStatus) {
  return (
    status === "awaiting_submission_opportunity" ||
    // legacy
    status === "active_account" ||
    status === "upcoming_review" ||
    status === "waiting_for_retailer_to_publish_review"
  );
}

function isInProcess(status: PipelineStatus) {
  return (
    status === "in_process" ||
    // legacy
    status === "open_review" ||
    status === "under_review"
  );
}

function nDaysAgoISO(n: number) {
  return new Date(Date.now() - n * 86400000).toISOString();
}

// ─── page ──────────────────────────────────────────────────────────────────

export default function BrandDashboardPage() {
  const params = useParams();
  const idParam = params?.id;
  const brandId = Array.isArray(idParam) ? idParam[0] : idParam;

  const happeningRef = useRef<HTMLDivElement>(null);
  // Overview cards: compact so all four fit; one can be expanded to full width.
  const [expandedCard, setExpandedCard] = useState<string | null>(null);
  const toggleOverviewCard = (key: string) => setExpandedCard((cur) => (cur === key ? null : key));
  const overviewCardClass = (key: string) =>
    `border rounded-xl p-4 flex flex-col min-h-0 ${expandedCard === key ? "h-[75vh]" : "h-[clamp(16rem,calc(50vh-6rem),30rem)]"}`;

  const [role, setRole] = useState<Role>(null);
  const [brand, setBrand] = useState<Brand | null>(null);
  const [pipelineRows, setPipelineRows] = useState<PipelineRow[]>([]);
  const [calendarRows, setCalendarRows] = useState<CategoryReviewRow[]>([]);
  const [manualTimingRows, setManualTimingRows] = useState<ManualTimingRow[]>([]);
  const [authorizedRows, setAuthorizedRows] = useState<AuthorizedRow[]>([]);
  const [retailersById, setRetailersById] = useState<Record<string, Retailer>>({});
  const [error, setError] = useState("");

  // new state
  const [repName, setRepName] = useState<string | null>(null);
  const [brandCategories, setBrandCategories] = useState<string[]>([]);
  const [catAddOpen, setCatAddOpen] = useState(false);
  const [catAddSelected, setCatAddSelected] = useState<Set<string>>(new Set());
  const [catAddSaving, setCatAddSaving] = useState(false);
  const [catAddError, setCatAddError] = useState("");
  const [catRemoveOpen, setCatRemoveOpen] = useState(false);
  const [catRemoveSelected, setCatRemoveSelected] = useState<Set<string>>(new Set());
  const [catRemoveConfirm, setCatRemoveConfirm] = useState(false);
  const [catRemoveSaving, setCatRemoveSaving] = useState(false);
  const [catRemoveError, setCatRemoveError] = useState("");
  // Counts from remove_brand_categories(dry run), shown in the confirm popup.
  const [catRemovePreview, setCatRemovePreview] = useState<{ rep_tasks: number; retailer_timing: number; category_timing: number; categories: number } | null>(null);
  const [activityBannerCount, setActivityBannerCount] = useState(0);
  const [bannerSubtext, setBannerSubtext] = useState("");
  const [messagesByRetailer, setMessagesByRetailer] = useState<Record<string, MsgSummary>>({});
  const [recentOnlyFilter, setRecentOnlyFilter] = useState(false);
  const [promotionRows, setPromotionRows] = useState<PromotionRow[]>([]);
  const [userId, setUserId] = useState<string | null>(null);
  const [userFullName, setUserFullName] = useState<string | null>(null);
  const [dismissedReviewIds, setDismissedReviewIds] = useState<Set<string>>(new Set());
  const [submissionRows, setSubmissionRows] = useState<SubmissionRow[]>([]);
  const [reactions, setReactions] = useState<Record<string, string[]>>({});
  const [replyCompose, setReplyCompose] = useState<Record<string, string>>({});
  const [replySending, setReplySending] = useState<Record<string, boolean>>({});
  const [replyOpen, setReplyOpen] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (!brandId) return;

    async function load() {
      setError("");

      const { data: authData } = await supabase.auth.getUser();
      const userId = authData?.user?.id ?? null;
      setUserId(userId);
      if (userId) {
        const { data: profileData } = await supabase
          .from("profiles")
          .select("role,full_name")
          .eq("id", userId)
          .maybeSingle();
        setRole((profileData?.role as Role) ?? "client");
        setUserFullName((profileData as { role: string; full_name: string | null } | null)?.full_name ?? null);
      }

      const { data: brandData, error: brandError } = await supabase
        .from("brands")
        .select("id,name,monthly_sales_folder_url,cultivate_lead,tier,brand_status,message_notifications_enabled")
        .eq("id", brandId)
        .maybeSingle();

      if (brandError) { setError(brandError.message); return; }
      if (!brandData) { setError("Brand not found."); return; }
      setBrand(brandData);

      // ── categories shown as tags under the brand name (best-effort) ──────
      const { data: catData } = await supabase
        .from("brand_category_access")
        .select("universal_category")
        .eq("brand_id", brandId);
      const seenCats = new Set<string>();
      const cats: string[] = [];
      for (const row of (catData ?? []) as { universal_category: string | null }[]) {
        const raw = row.universal_category;
        const c = raw?.trim();
        if (!raw || !c) continue;
        if (seenCats.has(c.toLowerCase())) continue;
        seenCats.add(c.toLowerCase());
        cats.push(c);
      }
      cats.sort((a, b) => a.localeCompare(b));
      setBrandCategories(cats);


      const [pipelineResponse, calendarResponse, authorizedResponse, msgsResponse, manualTimingResponse, promotionsResponse, dismissalsResponse, submissionsResponse] =
        await Promise.all([
          supabase
            .from("brand_retailer_timing")
            .select("id,retailer_id,account_status,schedule_mode,submitted_date,notes,last_activity_at,last_status_change_at")
            .eq("brand_id", brandId),
          supabase
            .from("brand_category_review_view")
            .select(
              "brand_id,retailer_id,retailer_name,retailer_category_review_name,universal_department,universal_category,review_date,reset_date,category_review_id"
            )
            .eq("brand_id", brandId),
          supabase
            .from("authorized_accounts_with_brand_id")
            .select("retailer_id,retailer_name,authorized_item_count,authorized_upc_count")
            .eq("brand_id", brandId),
          supabase
            .from("brand_retailer_messages")
            .select("id,retailer_id,created_at,sender_name,visibility,body")
            .eq("brand_id", brandId)
            .eq("visibility", "client")
            .order("created_at", { ascending: false }),
          supabase
            .from("brand_retailer_category_timing")
            .select("id,retailer_id,category,category_review_date,reset_date")
            .eq("brand_id", brandId),
          supabase
            .from("promotions_stage")
            .select("id,retailer_name,promo_name,promo_type,start_date,end_date")
            .eq("brand_id", brandId)
            .order("start_date", { ascending: true }),
          supabase
            .from("brand_category_review_dismissals")
            .select("category_review_id")
            .eq("brand_id", brandId),
          supabase
            .from("submissions")
            .select("id,retailer_id,submitted_at,category,notes,created_by,retailers(id,name,banner),profiles(full_name)")
            .eq("brand_id", brandId)
            .order("submitted_at", { ascending: false }),
        ]);

      if (pipelineResponse.error) { setError(pipelineResponse.error.message); return; }
      if (calendarResponse.error) { setError(calendarResponse.error.message); return; }
      if (authorizedResponse.error) { setError(authorizedResponse.error.message); return; }

      const nextPipelineRows = (pipelineResponse.data as PipelineRow[]) ?? [];
      const nextCalendarRows = (calendarResponse.data as CategoryReviewRow[]) ?? [];
      const nextAuthorizedRows = (authorizedResponse.data as AuthorizedRow[]) ?? [];
      const nextManualTimingRows = (manualTimingResponse.data as ManualTimingRow[]) ?? [];
      const allMsgs = (msgsResponse.data ?? []) as {
        id: string;
        retailer_id: string;
        created_at: string;
        sender_name: string | null;
        visibility: string;
        body: string | null;
      }[];

      setPipelineRows(nextPipelineRows);
      setCalendarRows(nextCalendarRows);
      setManualTimingRows(nextManualTimingRows);
      setAuthorizedRows(nextAuthorizedRows);
      setPromotionRows((promotionsResponse.data as PromotionRow[]) ?? []);
      setSubmissionRows(((submissionsResponse.data ?? []) as unknown as SubmissionRow[]));

      if (dismissalsResponse.error) {
        setError((prev) => prev || dismissalsResponse.error.message);
      }

      setDismissedReviewIds(
        new Set(
          ((dismissalsResponse.data ?? []) as { category_review_id: string }[])
            .map((d) => d.category_review_id)
            .filter(Boolean)
        )
      );

      // ── activity banner ──────────────────────────────────────────────────
      const sevenDaysAgo = nDaysAgoISO(7);
      const thirtyDaysAgo = nDaysAgoISO(30);
      const recentMsgs = allMsgs.filter((m) => m.created_at >= sevenDaysAgo);

      // Count unique retailers with any recent activity: recent messages OR
      // recent last_activity_at (within 30 days) so the banner is consistent
      // with what "What's Happening Now" will show.
      const recentRetailerSet = new Set<string>();
      recentMsgs.forEach((m) => recentRetailerSet.add(m.retailer_id));
      nextPipelineRows.forEach((r) => {
        if (r.last_activity_at && r.last_activity_at >= thirtyDaysAgo) {
          recentRetailerSet.add(r.retailer_id);
        }
        if (r.last_status_change_at && r.last_status_change_at >= thirtyDaysAgo) {
          recentRetailerSet.add(r.retailer_id);
        }
      });
      setActivityBannerCount(recentRetailerSet.size);

      if (recentRetailerSet.size > 0) {
        const uniqueSenders = [
          ...new Set(recentMsgs.map((m) => m.sender_name).filter(Boolean)),
        ] as string[];
        const msgRetailers = new Set(recentMsgs.map((m) => m.retailer_id)).size;
        if (uniqueSenders.length > 0) {
          const senderStr =
            uniqueSenders.length === 1 ? uniqueSenders[0] :
            uniqueSenders.length === 2 ? `${uniqueSenders[0]} and ${uniqueSenders[1]}` :
            `${uniqueSenders[0]}, ${uniqueSenders[1]} and ${uniqueSenders.length - 2} more`;
          setBannerSubtext(
            `${senderStr} updated ${msgRetailers} retailer${msgRetailers !== 1 ? "s" : ""}`
          );
        } else {
          setBannerSubtext(`${recentRetailerSet.size} retailer${recentRetailerSet.size !== 1 ? "s" : ""} with recent activity`);
        }
      }

      // ── per-retailer message summary ─────────────────────────────────────
      const byRetailer: Record<string, MsgSummary> = {};
      allMsgs.forEach((m) => {
        if (!byRetailer[m.retailer_id]) {
          byRetailer[m.retailer_id] = { count: 0, latest_id: null, latest_at: null, latest_sender: null, latest_body: null };
        }
        byRetailer[m.retailer_id].count += 1;
        // messages are already ordered newest-first, so first one encountered is latest
        if (!byRetailer[m.retailer_id].latest_at) {
          byRetailer[m.retailer_id].latest_id = m.id;
          byRetailer[m.retailer_id].latest_at = m.created_at;
          byRetailer[m.retailer_id].latest_sender = m.sender_name;
          byRetailer[m.retailer_id].latest_body = m.body ?? null;
        }
      });
      setMessagesByRetailer(byRetailer);

      // Load 👍 reactions for the latest message per retailer
      const latestIds = Object.values(byRetailer).map((s) => s.latest_id).filter(Boolean) as string[];
      if (latestIds.length > 0) {
        const { data: rxData } = await supabase
          .from("message_reactions")
          .select("message_id,user_id")
          .in("message_id", latestIds)
          .eq("reaction", "thumbs_up");
        const rxMap: Record<string, string[]> = {};
        ((rxData ?? []) as { message_id: string; user_id: string }[]).forEach((r) => {
          if (!rxMap[r.message_id]) rxMap[r.message_id] = [];
          rxMap[r.message_id].push(r.user_id);
        });
        setReactions(rxMap);
      }

      // ── retailer name map ─────────────────────────────────────────────────
      const retailerIds = [
        ...new Set([
          ...nextPipelineRows.map((r) => r.retailer_id).filter(Boolean),
          ...((nextCalendarRows.map((r) => r.retailer_id).filter(Boolean) as string[]) ?? []),
          ...nextAuthorizedRows.map((r) => r.retailer_id).filter(Boolean),
          ...nextManualTimingRows.map((r) => r.retailer_id).filter(Boolean),
        ]),
      ];

      if (retailerIds.length > 0) {
        const { data: retailerData, error: retailerError } = await supabase
          .from("retailers")
          .select("id,name,banner")
          .in("id", retailerIds);
        if (!retailerError) {
          const map: Record<string, Retailer> = {};
          (retailerData as Retailer[]).forEach((r) => { map[r.id] = r; });
          setRetailersById(map);
        }
      }

      // ── account lead (best-effort; falls back gracefully if column absent) ─
      const repRow = (nextPipelineRows as (PipelineRow & { assigned_rep?: string })[])
        .filter((r) => (r as any).assigned_rep)
        .sort((a, b) => (b.submitted_date || "").localeCompare(a.submitted_date || ""))[0];
      if (repRow?.assigned_rep) {
        const { data: repProfile } = await supabase
          .from("profiles")
          .select("full_name")
          .eq("id", repRow.assigned_rep)
          .single();
        setRepName(repProfile?.full_name ?? null);
      }
    }

    load();
  }, [brandId]);

  // ── reply + reaction actions ──────────────────────────────────────────────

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

  async function sendReply(retailerId: string) {
    const text = (replyCompose[retailerId] ?? "").trim();
    if (!text || !brandId) return;
    setReplySending((prev) => ({ ...prev, [retailerId]: true }));
    const senderName = userFullName || "Cultivate";

    const { data: insertedMsg, error: msgErr } = await supabase
      .from("brand_retailer_messages")
      .insert({
        brand_id: brandId,
        retailer_id: retailerId,
        visibility: "client",
        sender_id: userId,
        sender_name: senderName,
        body: text,
      })
      .select("id,created_at")
      .single();

    if (msgErr || !insertedMsg) {
      setReplySending((prev) => ({ ...prev, [retailerId]: false }));
      return;
    }

    // Optimistically update the What's New summary
    setMessagesByRetailer((prev) => {
      const existing = prev[retailerId] ?? { count: 0, latest_id: null, latest_at: null, latest_sender: null, latest_body: null };
      return {
        ...prev,
        [retailerId]: {
          ...existing,
          count: existing.count + 1,
          latest_id: insertedMsg.id,
          latest_at: insertedMsg.created_at,
          latest_sender: senderName,
          latest_body: text,
        },
      };
    });

    setReplyCompose((prev) => ({ ...prev, [retailerId]: "" }));
    setReplyOpen((prev) => ({ ...prev, [retailerId]: false }));
    setReplySending((prev) => ({ ...prev, [retailerId]: false }));

    // Fire client notification email (same path as retailers page)
    if (brand?.message_notifications_enabled) {
      try {
        const retailer = retailersById[retailerId];
        const retailerName = retailer?.banner?.trim() ? retailer.banner : retailer?.name ?? "Retailer";
        const { data: emailRows } = await supabase.rpc("get_brand_client_emails", { p_brand_id: brandId });
        const recipients = ((emailRows ?? []) as { email: string }[]).map((r) => r.email).filter(Boolean);
        if (recipients.length > 0) {
          await fetch("/api/send-client-email", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              brand_name: brand!.name,
              retailer_name: retailerName,
              message_body: text,
              recipients,
              actor_name: senderName,
              event_type: "message",
              brand_id: brandId,
              retailer_id: retailerId,
            }),
          });
        }
      } catch { /* non-fatal */ }
    }
  }

  // ── derived data ──────────────────────────────────────────────────────────

  const summary = useMemo(() => {
    const today = todayISO();
    const next90 = addDaysISO(today, 90);
    const ninetyDaysAgo = addDaysISO(today, -90);
    let upcomingReviews = 0;
    let awaitingSubmission = 0;
    let inProcess = 0;
    calendarRows.forEach((r) => {
      if (r.review_date && isBetweenInclusive(r.review_date, today, next90)) upcomingReviews++;
    });
    manualTimingRows.forEach((r) => {
      if (r.category_review_date && isBetweenInclusive(r.category_review_date, today, next90)) upcomingReviews++;
    });
    pipelineRows.forEach((r) => {
      if (isAwaitingSubmission(r.account_status)) awaitingSubmission++;
      if (isInProcess(r.account_status)) inProcess++;
    });
    const submittedAccounts = new Set(
      submissionRows.map((r) => r.retailer_id)
    ).size;
    return { upcomingReviews, awaitingSubmission, inProcess, submittedAccounts };
  }, [pipelineRows, calendarRows, manualTimingRows, submissionRows]);

  // Distinct retailers with at least one client-visible message in the last 7 days
  const recentRetailerCount = useMemo(() => {
    const sevenDaysAgo = nDaysAgoISO(7);
    return Object.values(messagesByRetailer).filter(
      (v) => v.latest_at && v.latest_at >= sevenDaysAgo
    ).length;
  }, [messagesByRetailer]);

  type ReviewActivityItem = {
    key: string;
    retailer_name: string;
    retailer_headline: string;
    isPast: boolean;
    universal_category: string;
    retailer_category_review_name: string | null;
    category_label: string;
    date: string;
    retailer_id: string | null;
    category_review_id: string | null;
  };

  const upcomingList = useMemo(() => {
    const today = todayISO();
    const prev30 = addDaysISO(today, -30);
    const next90 = addDaysISO(today, 90);

    const calendarItems: ReviewActivityItem[] = calendarRows
      .filter((r) => !!r.review_date && isBetweenInclusive(r.review_date, prev30, next90))
      .filter((r) => !dismissedReviewIds.has(r.category_review_id))
      .map((r) => {
        const ret = r.retailer_id ? retailersById[r.retailer_id] : null;
        const headline = ret?.banner?.trim() ? ret.banner : ret?.name ?? r.retailer_name;
        return {
          key: `cal-${r.retailer_name}-${r.universal_category}-${r.review_date}`,
          retailer_name: r.retailer_name,
          retailer_headline: headline,
          universal_category: r.universal_category,
          retailer_category_review_name: r.retailer_category_review_name ?? null,
          category_label: r.retailer_category_review_name || r.universal_category,
          date: r.review_date!,
          retailer_id: r.retailer_id,
          category_review_id: r.category_review_id,
          isPast: r.review_date! < today,
        };
      });

    const manualItems: ReviewActivityItem[] = manualTimingRows
      .filter((r) => !!r.category_review_date && isBetweenInclusive(r.category_review_date, prev30, next90))
      .map((r) => {
        const ret = retailersById[r.retailer_id];
        const headline = ret?.banner?.trim() ? ret.banner : ret?.name ?? "Retailer";
        return {
          key: `manual-${r.id}`,
          retailer_name: retailersById[r.retailer_id]?.name ?? "Retailer",
          retailer_headline: headline,
          universal_category: r.category || "",
          retailer_category_review_name: null,
          category_label: r.category || "Category Review",
          date: r.category_review_date!,
          retailer_id: r.retailer_id,
          category_review_id: null,
          isPast: r.category_review_date! < today,
        };
      });

    return [...calendarItems, ...manualItems]
      .sort((a, b) => a.date.localeCompare(b.date));
  }, [calendarRows, manualTimingRows, retailersById, dismissedReviewIds]);

  const recentWorkflow = useMemo(() => {
    const sevenDaysAgo = nDaysAgoISO(7);
    const twentyOneDaysAgo = nDaysAgoISO(21);
    const thirtyDaysAgo = nDaysAgoISO(30);

    function getLatest(row: PipelineRow) {
      const candidates = [
        messagesByRetailer[row.retailer_id]?.latest_at,
        row.last_activity_at,
        row.last_status_change_at,
      ].filter((v): v is string => !!v);
      return candidates.length ? candidates.sort().reverse()[0] : "";
    }

    function sortPriority(row: PipelineRow) {
      const latest = getLatest(row);
      if (!latest || latest < twentyOneDaysAgo) return 3; // stale
      if (latest >= sevenDaysAgo) return 1;               // recent
      return 2;                                            // moderate
    }

    // Deduplicate by retailer_id — brand_retailer_timing has one row per
    // (brand, retailer, category), so retailers with multiple categories appear
    // more than once. Keep the row with the latest activity signal per retailer.
    const byRetailer = new Map<string, PipelineRow>();
    for (const row of pipelineRows) {
      const existing = byRetailer.get(row.retailer_id);
      if (!existing || getLatest(row) > getLatest(existing)) {
        byRetailer.set(row.retailer_id, row);
      }
    }

    return [...byRetailer.values()]
      .filter((r) => {
        if (r.submitted_date || r.notes || messagesByRetailer[r.retailer_id]) return true;
        if (r.last_activity_at && r.last_activity_at >= thirtyDaysAgo) return true;
        if (r.last_status_change_at && r.last_status_change_at >= thirtyDaysAgo) return true;
        return false;
      })
      .sort((a, b) => {
        const pa = sortPriority(a);
        const pb = sortPriority(b);
        if (pa !== pb) return pa - pb;
        return getLatest(b).localeCompare(getLatest(a));
      });
  }, [pipelineRows, messagesByRetailer]);

  const displayWorkflow = useMemo(() => {
    if (!recentOnlyFilter) return recentWorkflow;
    const sevenDaysAgo = nDaysAgoISO(7);
    // Filter by message date only — must match what recentRetailerCount counts
    return recentWorkflow.filter((row) => {
      const msgLatest = messagesByRetailer[row.retailer_id]?.latest_at ?? "";
      return msgLatest >= sevenDaysAgo;
    });
  }, [recentWorkflow, recentOnlyFilter, messagesByRetailer]);

  const topAuthorized = useMemo(() => {
    return [...authorizedRows]
      .sort((a, b) => (b.authorized_item_count || 0) - (a.authorized_item_count || 0));
  }, [authorizedRows]);

  const upcomingPromos = useMemo(() => {
    const today = todayISO();
    const in60 = addDaysISO(today, 60);
    return promotionRows
      .filter((p) => p.start_date && p.start_date >= today && p.start_date <= in60)
      .slice(0, 8);
  }, [promotionRows]);

  const recentSubmissions = useMemo(() => {
    // Deduplicate by retailer_id, keeping the most recent submitted_at per retailer
    const byRetailer = new Map<string, SubmissionRow>();
    submissionRows.forEach((r) => {
      const existing = byRetailer.get(r.retailer_id);
      if (!existing || r.submitted_at > existing.submitted_at) {
        byRetailer.set(r.retailer_id, r);
      }
    });
    return [...byRetailer.values()].sort(
      (a, b) => b.submitted_at.localeCompare(a.submitted_at)
    );
  }, [submissionRows]);

  async function dismissReview(item: ReviewActivityItem) {
    if (!userId || !brandId) return;
    const calId = item.category_review_id;
    if (!calId) {
      setError("This review has no linked calendar entry and can't be dismissed.");
      return;
    }

    setDismissedReviewIds((prev) => new Set([...prev, calId]));

    const { error: upsertError } = await supabase.from("brand_category_review_dismissals").upsert(
      { brand_id: brandId, category_review_id: calId, dismissed_by_user_id: userId },
      { onConflict: "brand_id,category_review_id" }
    );

    if (upsertError) {
      setDismissedReviewIds((prev) => {
        const next = new Set(prev);
        next.delete(calId);
        return next;
      });
      setError(upsertError.message);
    }
  }

  if (!brandId) return <div className="p-6">No brand ID in URL.</div>;

  return (
    <div className="p-6 space-y-6">
      <Link href="/brands" className="underline text-sm">← Back to Brands</Link>

      {/* ── header ─────────────────────────────────────────────────────── */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold mt-2">{brand?.name ?? "Brand"}</h1>
          {(brandCategories.length > 0 || role === "admin" || role === "rep") && (
            <div className="relative flex flex-wrap items-center gap-1.5 mt-2">
              {brandCategories.map((cat) => (
                <span
                  key={cat}
                  className="text-xs px-2 py-0.5 rounded-md font-medium"
                  style={{ background: "var(--sidebar)", color: "var(--sidebar-foreground)" }}
                >
                  {cat}
                </span>
              ))}
              {(role === "admin" || role === "rep") && (
                <button
                  type="button"
                  onClick={() => { setCatRemoveOpen(false); setCatAddOpen((o) => !o); setCatAddSelected(new Set()); setCatAddError(""); }}
                  title="Add category"
                  aria-label="Add category"
                  className="text-xs w-6 h-[22px] rounded-md font-bold leading-none border hover:bg-secondary"
                  style={{ borderColor: "var(--sidebar)", color: "var(--sidebar)" }}
                >
                  +
                </button>
              )}
              {(role === "admin" || role === "rep") && brandCategories.length > 0 && (
                <button
                  type="button"
                  onClick={() => { setCatAddOpen(false); setCatRemoveOpen((o) => !o); setCatRemoveSelected(new Set()); setCatRemoveError(""); }}
                  title="Remove categories"
                  aria-label="Remove categories"
                  className="text-xs w-6 h-[22px] rounded-md border hover:bg-red-50 flex items-center justify-center"
                  style={{ borderColor: "var(--sidebar)" }}
                >
                  🗑
                </button>
              )}
              {catRemoveOpen && (
                <div className="absolute left-0 top-full mt-2 z-30 w-80 rounded-lg border bg-background p-3 shadow-lg space-y-3">
                  <div className="flex items-baseline justify-between">
                    <span className="text-sm font-medium">Remove categories</span>
                    <span className="text-xs text-muted-foreground">{catRemoveSelected.size} selected</span>
                  </div>
                  <div className="max-h-64 overflow-y-auto border rounded divide-y">
                    {brandCategories.map((cat) => (
                      <label key={cat} className="flex items-center gap-3 px-3 py-2 text-sm cursor-pointer hover:bg-secondary">
                        <input
                          type="checkbox"
                          checked={catRemoveSelected.has(cat)}
                          onChange={() => setCatRemoveSelected((prev) => {
                            const next = new Set(prev);
                            if (next.has(cat)) next.delete(cat); else next.add(cat);
                            return next;
                          })}
                        />
                        {cat}
                      </label>
                    ))}
                  </div>
                  {catRemoveError && <p className="text-xs text-red-600">{catRemoveError}</p>}
                  <div className="flex justify-end gap-2">
                    <button type="button" onClick={() => setCatRemoveOpen(false)}
                      className="px-3 py-1.5 rounded-lg text-sm text-muted-foreground hover:text-foreground">
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={catRemoveSelected.size === 0}
                      onClick={async () => {
                        setCatRemoveError("");
                        setCatRemovePreview(null);
                        setCatRemoveConfirm(true);
                        const { data, error: err } = await supabase.rpc("remove_brand_categories", {
                          p_brand_id: brandId, p_categories: [...catRemoveSelected], p_dry_run: true,
                        });
                        if (err) setCatRemoveError(err.message);
                        else setCatRemovePreview((data as typeof catRemovePreview[])?.[0] ?? null);
                      }}
                      className="px-3 py-1.5 rounded-lg text-sm font-medium text-white bg-red-600 hover:bg-red-700 disabled:opacity-50"
                    >
                      Remove{catRemoveSelected.size ? ` ${catRemoveSelected.size}` : ""}
                    </button>
                  </div>
                </div>
              )}
              {catRemoveConfirm && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
                  <div className="w-full max-w-sm rounded-xl border bg-background p-5 shadow-xl space-y-3">
                    <h2 className="text-base font-semibold text-foreground">
                      Delete {catRemoveSelected.size} categor{catRemoveSelected.size === 1 ? "y" : "ies"}?
                    </h2>
                    <p className="text-sm text-muted-foreground">
                      Are you sure you want to delete {catRemoveSelected.size === 1 ? "this category" : "these categories"} from {brand?.name ?? "this brand"}? This also permanently deletes:
                    </p>
                    {catRemovePreview ? (
                      <ul className="text-sm list-disc pl-5 space-y-0.5 text-foreground">
                        <li>{catRemovePreview.retailer_timing} retailer status &amp; timing row{catRemovePreview.retailer_timing === 1 ? "" : "s"}</li>
                        <li>{catRemovePreview.category_timing} per-retailer review date{catRemovePreview.category_timing === 1 ? "" : "s"}</li>
                        <li>{catRemovePreview.rep_tasks} rep task{catRemovePreview.rep_tasks === 1 ? "" : "s"}</li>
                      </ul>
                    ) : !catRemoveError ? (
                      <p className="text-xs text-muted-foreground">Counting what will be deleted…</p>
                    ) : null}
                    <p className="text-xs font-medium text-red-600">This can&apos;t be undone.</p>
                    <div className="flex flex-wrap gap-1.5">
                      {[...catRemoveSelected].sort((a, b) => a.localeCompare(b)).map((c) => (
                        <span key={c} className="text-xs px-2 py-0.5 rounded-md bg-red-50 text-red-700 font-medium">{c}</span>
                      ))}
                    </div>
                    {catRemoveError && <p className="text-xs text-red-600">{catRemoveError}</p>}
                    <div className="flex justify-end gap-2 pt-1">
                      <button type="button" onClick={() => setCatRemoveConfirm(false)} disabled={catRemoveSaving}
                        className="px-3 py-1.5 rounded-lg text-sm border disabled:opacity-50"
                        style={{ borderColor: "var(--border)", color: "var(--muted-foreground)" }}>
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={catRemoveSaving || !catRemovePreview}
                        onClick={async () => {
                          setCatRemoveSaving(true);
                          setCatRemoveError("");
                          // One database call deletes the category and everything tied to it (all or nothing).
                          const { error: err } = await supabase.rpc("remove_brand_categories", {
                            p_brand_id: brandId, p_categories: [...catRemoveSelected], p_dry_run: false,
                          });
                          setCatRemoveSaving(false);
                          if (err) { setCatRemoveError(err.message); return; }
                          const gone = new Set([...catRemoveSelected].map((c) => c.toLowerCase()));
                          setBrandCategories((prev) => prev.filter((c) => !gone.has(c.toLowerCase())));
                          setCatRemoveConfirm(false);
                          setCatRemoveOpen(false);
                          setCatRemoveSelected(new Set());
                        }}
                        className="px-3 py-1.5 rounded-lg text-sm font-medium text-white bg-red-600 hover:bg-red-700 disabled:opacity-50"
                      >
                        {catRemoveSaving ? "Deleting…" : "Delete"}
                      </button>
                    </div>
                  </div>
                </div>
              )}
              {catAddOpen && (
                <div className="absolute left-0 top-full mt-2 z-30 w-80 rounded-lg border bg-background p-3 shadow-lg space-y-3">
                  <CategoryPicker selected={catAddSelected} onChange={setCatAddSelected} exclude={brandCategories} />
                  {catAddError && <p className="text-xs text-red-600">{catAddError}</p>}
                  <div className="flex justify-end gap-2">
                    <button type="button" onClick={() => setCatAddOpen(false)} disabled={catAddSaving}
                      className="px-3 py-1.5 rounded-lg text-sm text-muted-foreground hover:text-foreground disabled:opacity-50">
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={catAddSaving || catAddSelected.size === 0}
                      onClick={async () => {
                        setCatAddSaving(true);
                        setCatAddError("");
                        // Granting categories also seeds the brand's retailer timing rows (DB trigger).
                        const { error: err } = await supabase
                          .from("brand_category_access")
                          .insert([...catAddSelected].map((universal_category) => ({ brand_id: brandId, universal_category })));
                        setCatAddSaving(false);
                        if (err) { setCatAddError(err.message); return; }
                        setBrandCategories((prev) => [...prev, ...catAddSelected].sort((a, b) => a.localeCompare(b)));
                        setCatAddOpen(false);
                      }}
                      className="px-3 py-1.5 rounded-lg text-sm font-medium disabled:opacity-50"
                      style={{ background: "var(--sidebar)", color: "var(--sidebar-foreground)" }}
                    >
                      {catAddSaving ? "Adding…" : `Add${catAddSelected.size ? ` ${catAddSelected.size}` : ""}`}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
          {repName ? (
            <p className="text-gray-500 mt-1 text-sm">
              <span className="font-medium text-gray-700">{repName}</span>
              {" is your account lead"}
            </p>
          ) : null}
          {error ? <div className="text-red-600 text-sm mt-2">{error}</div> : null}
          {/* Internal-only status badge — never visible to client role */}
          {role !== null && role !== "client" && (brand?.brand_status || brand?.cultivate_lead || brand?.tier) && (
            <div className="flex items-center gap-2 mt-2 flex-wrap">
              <span className="text-xs text-muted-foreground font-medium">Cultivate:</span>
              {brand?.cultivate_lead && (
                <span className="text-xs text-muted-foreground">{brand.cultivate_lead}</span>
              )}
              {brand?.tier && (
                <span className="text-xs px-1.5 py-0.5 rounded font-medium"
                  style={{ background: "var(--muted)", color: "var(--muted-foreground)" }}>
                  Tier {brand.tier}
                </span>
              )}
              {brand?.brand_status === "Inactive" ? (
                <span className="text-xs px-2 py-0.5 rounded font-bold uppercase"
                  style={{ background: "#fecaca", color: "#991b1b" }}>
                  Inactive
                </span>
              ) : brand?.brand_status === "Active" ? (
                <span className="text-xs px-1.5 py-0.5 rounded"
                  style={{ background: "#dcfce7", color: "#15803d" }}>
                  Active
                </span>
              ) : null}
            </div>
          )}
        </div>

        <div className="flex gap-2 text-sm flex-wrap">
          <span className="px-3 py-1.5 rounded border text-white" style={{ background: "var(--foreground)" }}>
            Overview
          </span>
          <Link href={`/brands/${brandId}/retailers`} className="px-3 py-1.5 rounded border hover:bg-gray-50">
            Retailers
          </Link>
          <Link href={`/brands/${brandId}/products`} className="px-3 py-1.5 rounded border hover:bg-gray-50">
            Products
          </Link>
          <Link href={`/brands/${brandId}/category-review`} className="px-3 py-1.5 rounded border hover:bg-gray-50">
            Category Review
          </Link>
          <Link href={`/promotions?brand=${brandId}`} className="px-3 py-1.5 rounded border hover:bg-gray-50">
            Promotions
          </Link>
        </div>
      </div>

      {/* ── activity banner ─────────────────────────────────────────────── */}
      {activityBannerCount > 0 && (
        <div
          className="flex items-center justify-between gap-4 rounded-r-xl"
          style={{
            background: "#E1F5EE",
            borderLeft: "3px solid #0F6E56",
            padding: "14px 18px",
          }}
        >
          <div>
            <div className="text-sm font-semibold" style={{ color: "#085041" }}>
              {activityBannerCount} update{activityBannerCount !== 1 ? "s" : ""} since you last visited
            </div>
            {bannerSubtext && (
              <div className="text-xs mt-0.5" style={{ color: "#0F6E56" }}>
                {bannerSubtext}
              </div>
            )}
          </div>
          <button
            onClick={() => {
              setRecentOnlyFilter(true);
              happeningRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
            }}
            className="text-xs font-medium whitespace-nowrap hover:underline"
            style={{ color: "#0F6E56" }}
          >
            Review updates →
          </button>
        </div>
      )}

      {/* ── KPI tiles ───────────────────────────────────────────────────── */}
      <div className={`grid grid-cols-2 gap-4 ${brand?.monthly_sales_folder_url ? "md:grid-cols-3 lg:grid-cols-6" : "md:grid-cols-3 lg:grid-cols-5"}`}>
        <SummaryCard
          label="Upcoming Reviews"
          value={summary.upcomingReviews}
          href={`/brands/${brandId}/category-review`}
        />
        <SummaryCard
          label="Awaiting Submission Opportunity"
          value={summary.awaitingSubmission}
          href={`/brands/${brandId}/retailers?filter=awaiting_submission_opportunity`}
          accentColor="#fde047"
          accentFg="#713f12"
        />
        <SummaryCard
          label="In Process"
          value={summary.inProcess}
          href={`/brands/${brandId}/retailers?filter=in_process`}
          accentColor="#86efac"
          accentFg="#14532d"
        />
        <SummaryCard
          label="Submitted Accounts"
          value={summary.submittedAccounts}
          href={`/brands/${brandId}/retailers?filter=submitted_any`}
          accentColor="#dbeafe"
          accentFg="#1e40af"
        />
        <SummaryCard
          label="Recent Updates"
          value={recentRetailerCount}
          href={`/brands/${brandId}/retailers`}
          highlight={recentRetailerCount > 0}
          onHighlightClick={() => {
            setRecentOnlyFilter(true);
            happeningRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
          }}
        />
        {brand?.monthly_sales_folder_url && (
          <a
            href={brand.monthly_sales_folder_url}
            target="_blank"
            rel="noopener noreferrer"
            className="rounded-lg px-3 py-2.5 transition flex items-center gap-2.5 hover:opacity-90"
            style={{ background: "#78f5cd", border: "1px solid #4de8b8" }}
          >
            <span className="text-3xl leading-none" style={{ color: "#123b52" }}>↗</span>
            <span className="flex flex-col min-w-0">
              <span className="text-sm font-semibold leading-tight" style={{ color: "#123b52" }}>Monthly Reports</span>
              <span className="text-xs leading-tight" style={{ color: "#0d2e40", opacity: 0.7 }}>View Folder</span>
            </span>
          </a>
        )}
      </div>

      {/* ── Overview cards: 2 × 2, equal size, each scrolls on its own ──────── */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
        {/* What's Happening Now */}
          <div className={overviewCardClass("happening")} ref={happeningRef}>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <h2 className="text-lg font-semibold">What's Happening Now</h2>
                <button type="button" onClick={() => toggleOverviewCard("happening")} title={expandedCard === "happening" ? "Collapse" : "Expand down"} aria-label={expandedCard === "happening" ? "Collapse" : "Expand down"}
                  className="w-7 h-7 rounded-md flex items-center justify-center hover:opacity-80" style={{ background: "var(--muted)", color: "var(--foreground)" }}>
                  {expandedCard === "happening" ? <CollapseIcon /> : <ExpandIcon />}
                </button>
                {recentOnlyFilter && (
                  <span className="flex items-center gap-1 text-xs px-2.5 py-1 rounded-full font-medium" style={{ background: "#E1F5EE", color: "#085041" }}>
                    Recent only
                    <button
                      onClick={() => setRecentOnlyFilter(false)}
                      className="ml-1.5 underline hover:opacity-70 font-normal"
                      aria-label="Show all"
                    >
                      Show all
                    </button>
                  </span>
                )}
              </div>
              <Link href={`/brands/${brandId}/retailers`} className="text-sm underline">
                Open retailer list
              </Link>
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto pr-1 mt-1">
              {displayWorkflow.length === 0 ? (
                <div className="mt-4">
                  {recentOnlyFilter ? (
                    <div className="rounded-lg p-4 text-sm" style={{ background: "#F8FFFE", border: "1px solid #C6EDE0" }}>
                      <div className="font-medium" style={{ color: "#085041" }}>No retailer activity in the last 7 days.</div>
                      <div className="text-gray-500 mt-0.5">Check back soon or view all retailers below.</div>
                      <button
                        onClick={() => setRecentOnlyFilter(false)}
                        className="mt-3 text-xs font-medium underline"
                        style={{ color: "#0F6E56" }}
                      >
                        Show all retailers →
                      </button>
                    </div>
                  ) : (
                    <p className="text-sm text-gray-600">No recent workflow notes yet.</p>
                  )}
                </div>
              ) : (
                <div className="space-y-3 mt-4">
                  {displayWorkflow.map((row, index) => {
                    const retailer = retailersById[row.retailer_id];
                    const headline = retailer?.banner?.trim() ? retailer.banner : retailer?.name ?? "Retailer";
                    const msgInfo = messagesByRetailer[row.retailer_id];
                    const latestAt = msgInfo?.latest_at || row.submitted_date;
                    const latestSender = msgInfo?.latest_sender;
                    const msgCount = msgInfo?.count ?? 0;
                    const latestId = msgInfo?.latest_id ?? null;
                    const isRepOrAdmin = role === "admin" || role === "rep";

                    const sevenDaysAgo = nDaysAgoISO(7);
                    const twentyOneDaysAgo = nDaysAgoISO(21);
                    const isRecent = !!latestAt && latestAt >= sevenDaysAgo;
                    const isStale = !latestAt || latestAt < twentyOneDaysAgo;

                    const likeCount = latestId ? (reactions[latestId]?.length ?? 0) : 0;
                    const iLiked = !!(latestId && userId && reactions[latestId]?.includes(userId));
                    const isReplyOpen = replyOpen[row.retailer_id] ?? false;

                    return (
                      <div
                        key={row.id ?? `${row.retailer_id ?? "no-retailer"}-${index}`}
                        className="rounded-lg p-3"
                        style={{
                          border: "1px solid #e5e7eb",
                          borderLeft: isRecent ? "3px solid #0F6E56" : "1px solid #e5e7eb",
                          opacity: isStale ? 0.65 : 1,
                        }}
                      >
                        <div className="font-medium text-sm">{headline}</div>
                        <div className="text-xs text-gray-500 mt-0.5">{statusLabel(row.account_status)}</div>
                        <div className="text-xs font-medium mt-1" style={{ color: isRecent ? "#0F6E56" : "#9ca3af" }}>
                          {latestSender && latestAt
                            ? `Updated by ${latestSender} · ${relativeTime(latestAt)}`
                            : row.submitted_date
                            ? `Updated ${prettyDate(row.submitted_date)}`
                            : "No recent activity"}
                        </div>
                        {row.notes ? (
                          <div className="text-sm text-gray-700 mt-2">{row.notes}</div>
                        ) : null}
                        {msgInfo?.latest_body ? (
                          <div className="text-xs text-gray-500 mt-2 whitespace-pre-wrap">{msgInfo.latest_body}</div>
                        ) : null}

                        {/* Action row: message count · 👍 · Reply · Open */}
                        <div className="flex items-center gap-3 mt-2 flex-wrap">
                          <span className="text-xs text-gray-400">
                            {msgCount > 0
                              ? `${msgCount} message${msgCount !== 1 ? "s" : ""}`
                              : "No messages yet"}
                          </span>

                          {isRepOrAdmin && latestId && (
                            <button
                              type="button"
                              onClick={() => toggleReaction(latestId)}
                              className="text-xs flex items-center gap-1 px-1.5 py-0.5 rounded transition-colors"
                              style={{
                                background: iLiked ? "#dcfce7" : "transparent",
                                color: iLiked ? "#15803d" : "#9ca3af",
                                border: "1px solid",
                                borderColor: iLiked ? "#86efac" : "#e5e7eb",
                              }}
                            >
                              👍{likeCount > 0 ? ` ${likeCount}` : ""}
                            </button>
                          )}

                          {isRepOrAdmin && (
                            <button
                              type="button"
                              onClick={() => setReplyOpen((prev) => ({ ...prev, [row.retailer_id]: !isReplyOpen }))}
                              className="text-xs text-gray-400 hover:text-gray-700 transition-colors"
                            >
                              {isReplyOpen ? "Cancel" : "Reply"}
                            </button>
                          )}

                          <Link
                            href={`/brands/${brandId}/retailers#retailer-${row.retailer_id}`}
                            className="text-xs underline text-gray-500 ml-auto"
                          >
                            Open →
                          </Link>
                        </div>

                        {/* Inline reply compose */}
                        {isRepOrAdmin && isReplyOpen && (
                          <div className="mt-2 space-y-1.5">
                            <textarea
                              rows={2}
                              placeholder="Write a client-visible reply…"
                              value={replyCompose[row.retailer_id] ?? ""}
                              onChange={(e) => setReplyCompose((prev) => ({ ...prev, [row.retailer_id]: e.target.value }))}
                              onKeyDown={(e) => {
                                if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) sendReply(row.retailer_id);
                              }}
                              className="w-full text-xs rounded-lg px-2 py-1.5 resize-none focus:outline-none focus:ring-1"
                              style={{ border: "1px solid #d1d5db", color: "#374151" }}
                            />
                            <button
                              type="button"
                              disabled={!replyCompose[row.retailer_id]?.trim() || !!replySending[row.retailer_id]}
                              onClick={() => sendReply(row.retailer_id)}
                              className="text-xs px-3 py-1 rounded-lg font-medium disabled:opacity-50"
                              style={{ background: "#0F6E56", color: "#fff" }}
                            >
                              {replySending[row.retailer_id] ? "Sending…" : "Send reply"}
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

        {/* Upcoming Reviews */}
          <div className={overviewCardClass("reviews")}>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
              <h2 className="text-lg font-semibold">Upcoming Reviews</h2>
                <button type="button" onClick={() => toggleOverviewCard("reviews")} title={expandedCard === "reviews" ? "Collapse" : "Expand down"} aria-label={expandedCard === "reviews" ? "Collapse" : "Expand down"}
                  className="w-7 h-7 rounded-md flex items-center justify-center hover:opacity-80" style={{ background: "var(--muted)", color: "var(--foreground)" }}>
                  {expandedCard === "reviews" ? <CollapseIcon /> : <ExpandIcon />}
                </button>
              </div>
              <Link href={`/brands/${brandId}/category-review`} className="text-sm underline">View all</Link>
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto pr-1 mt-1">
              {upcomingList.length === 0 ? (
                <p className="text-sm text-gray-600 mt-4">No upcoming reviews in the next 90 days.</p>
              ) : (
                <div className="space-y-3 mt-4">
                  {upcomingList.map((item) => (
                    <div key={item.key} className="block border rounded-lg p-3">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2 flex-wrap">
                          <div className="font-medium">{item.retailer_headline}</div>
                          {item.isPast && (
                            <span className="text-xs px-1.5 py-0.5 rounded font-medium" style={{ background: "var(--muted)", color: "var(--muted-foreground)" }}>
                              Past
                            </span>
                          )}
                        </div>
                        {(role === "admin" || role === "rep") && (
                          <button
                            onClick={() => dismissReview(item)}
                            className="text-xs shrink-0"
                            style={{ color: "var(--muted-foreground)" }}
                            title="Dismiss this review"
                          >
                            Dismiss
                          </button>
                        )}
                      </div>
                      {item.universal_category && (
                        <div className="text-xs font-medium mt-0.5" style={{ color: "#0F6E56" }}>
                          {item.universal_category}
                        </div>
                      )}
                      {item.retailer_category_review_name && item.retailer_category_review_name !== item.universal_category && (
                        <div className="text-sm text-gray-500">{item.retailer_category_review_name}</div>
                      )}
                      <div className="text-sm text-gray-600 mt-1">{prettyDate(item.date)}</div>
                      {item.retailer_id ? (
                        <div className="mt-2">
                          <Link href={`/brands/${brandId}/retailers#retailer-${item.retailer_id}`} className="text-sm underline">
                            Open retailer →
                          </Link>
                        </div>
                      ) : null}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

        {/* Submitted Accounts */}
          <div className={overviewCardClass("submitted")}>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
              <h2 className="text-lg font-semibold">Submitted Accounts</h2>
                <button type="button" onClick={() => toggleOverviewCard("submitted")} title={expandedCard === "submitted" ? "Collapse" : "Expand down"} aria-label={expandedCard === "submitted" ? "Collapse" : "Expand down"}
                  className="w-7 h-7 rounded-md flex items-center justify-center hover:opacity-80" style={{ background: "var(--muted)", color: "var(--foreground)" }}>
                  {expandedCard === "submitted" ? <CollapseIcon /> : <ExpandIcon />}
                </button>
              </div>
              {recentSubmissions.length > 5 && (
                <Link href={`/brands/${brandId}/retailers?filter=submitted_any`} className="text-sm underline">
                  View all ({recentSubmissions.length})
                </Link>
              )}
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto pr-1 mt-1">
              {recentSubmissions.length === 0 ? (
                <p className="text-sm text-gray-600 mt-4">No submissions yet.</p>
              ) : (
                          <div className="space-y-3 mt-4">
                            {recentSubmissions.map((row, index) => {
                              const headline = row.retailers?.banner?.trim() ? row.retailers.banner : row.retailers?.name ?? "Retailer";
                              return (
                                <Link
                                  key={`${row.retailer_id}-${index}`}
                                  href={`/brands/${brandId}/retailers#retailer-${row.retailer_id}`}
                                  className="flex flex-col gap-0.5 rounded-lg p-3 hover:bg-gray-50 transition"
                                  style={{ border: "1px solid #e5e7eb", borderLeft: "3px solid #3b82f6" }}
                                >
                                  <div className="font-medium text-sm">{headline}</div>
                                  <div className="text-xs" style={{ color: "#6b7280" }}>
                                    Submitted {prettyDate(row.submitted_at)}
                                  </div>
                                  {row.notes && (
                                    <div className="text-xs mt-0.5" style={{ color: "#9ca3af" }}>
                                      {row.notes}
                                    </div>
                                  )}
                                </Link>
                              );
                            })}
                          </div>
              )}
            </div>
          </div>

        {/* Authorized Accounts */}
          <div className={overviewCardClass("authorized")}>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
              <h2 className="text-lg font-semibold">Authorized Accounts</h2>
                <button type="button" onClick={() => toggleOverviewCard("authorized")} title={expandedCard === "authorized" ? "Collapse" : "Expand down"} aria-label={expandedCard === "authorized" ? "Collapse" : "Expand down"}
                  className="w-7 h-7 rounded-md flex items-center justify-center hover:opacity-80" style={{ background: "var(--muted)", color: "var(--foreground)" }}>
                  {expandedCard === "authorized" ? <CollapseIcon /> : <ExpandIcon />}
                </button>
              </div>
              <Link href={`/brands/${brandId}/retailers?filter=authorized`} className="text-sm underline">View all</Link>
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto pr-1 mt-1">
              {topAuthorized.length === 0 ? (
                <p className="text-sm text-gray-600 mt-4">No authorized accounts loaded yet.</p>
              ) : (
                <div className="space-y-3 mt-4">
                  {topAuthorized.map((row, index) => {
                    const headline = row.retailer_name ?? "Unknown";
                    return (
                      <Link
                        key={`${row.retailer_id ?? "no-retailer"}-${index}`}
                        href={`/brands/${brandId}/retailers?filter=authorized`}
                        className="block border rounded-lg p-3 hover:bg-gray-50"
                      >
                        <div className="font-medium">{headline}</div>
                        <div className="text-sm text-gray-600 mt-1">
                          {row.authorized_item_count} items · {row.authorized_upc_count} UPCs
                        </div>
                      </Link>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
      </div>


      {/* ── Upcoming Promotions ───────────────────────────────────────────── */}
      {upcomingPromos.length > 0 && (
        <div className="border rounded-xl p-4">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-semibold">Upcoming Promotions</h2>
            <Link href={`/promotions?brand=${brandId}`} className="text-sm underline">View all</Link>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 mt-4">
            {upcomingPromos.map((promo) => (
              <div key={promo.id} className="border rounded-lg p-3" style={{ borderLeft: "3px solid #f59e0b" }}>
                <div className="font-medium text-sm">{promo.retailer_name || "Retailer"}</div>
                {promo.promo_name && <div className="text-xs text-gray-700 mt-0.5">{promo.promo_name}</div>}
                {promo.promo_type && <div className="text-xs text-gray-500">{promo.promo_type}</div>}
                <div className="text-xs text-gray-600 mt-1">
                  {prettyDate(promo.start_date)}{promo.end_date ? ` – ${prettyDate(promo.end_date)}` : ""}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}


    </div>
  );
}

// ─── SummaryCard ───────────────────────────────────────────────────────────

function SummaryCard({
  label,
  value,
  href,
  highlight,
  onHighlightClick,
  accentColor,
  accentFg,
}: {
  label: string;
  value: number;
  href: string;
  highlight?: boolean;
  onHighlightClick?: () => void;
  accentColor?: string;
  accentFg?: string;
}) {
  if (highlight && value > 0) {
    return (
      <button
        onClick={onHighlightClick}
        className="rounded-lg px-3 py-2.5 w-full text-left transition flex items-center gap-2.5"
        style={{ background: "#E1F5EE", border: "1px solid #5DCAA5" }}
      >
        <span className="text-3xl font-bold leading-none" style={{ color: "#085041" }}>{value}</span>
        <span className="flex flex-col items-start gap-0.5 min-w-0">
          <span className="text-sm leading-tight" style={{ color: "#0F6E56" }}>{label}</span>
          <span
            className="text-[10px] font-semibold px-2 py-0.5 rounded-full"
            style={{ background: "#9FE1CB", color: "#085041" }}
          >
            NEW
          </span>
        </span>
      </button>
    );
  }

  if (accentColor && value > 0) {
    return (
      <Link
        href={href}
        className="rounded-lg px-3 py-2.5 transition flex items-center gap-2.5"
        style={{ background: accentColor, border: `1px solid ${accentColor}` }}
      >
        <span className="text-3xl font-bold leading-none" style={{ color: accentFg }}>{value}</span>
        <span className="text-sm leading-tight" style={{ color: accentFg, opacity: 0.85 }}>{label}</span>
      </Link>
    );
  }

  return (
    <Link href={href} className="border rounded-lg px-3 py-2.5 hover:bg-gray-50 transition flex items-center gap-2.5">
      <span className="text-3xl font-bold leading-none">{value}</span>
      <span className="text-sm leading-tight text-gray-600">{label}</span>
    </Link>
  );
}

function ExpandIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M7 7l5 5 5-5M7 13l5 5 5-5" />
    </svg>
  );
}

function CollapseIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M17 11l-5-5-5 5M17 17l-5-5-5 5" />
    </svg>
  );
}
