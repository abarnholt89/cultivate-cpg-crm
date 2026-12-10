"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { useParams, useRouter } from "next/navigation";
import { supabase } from "@/lib/supabaseClient";
import { imageFromPaste, messageAttachmentPath } from "@/lib/pasteImage";
import FileThumb from "@/components/messages/FileThumb";
import FileDropZone from "@/components/messages/FileDropZone";
import { AttachmentList, hideAttachmentPlaceholder, useMessageAttachments } from "@/components/messages/MessageAttachments";
import { useBrandHeaderSlot } from "@/components/brands/BrandHeaderContext";
import { useViewAsClient, effectiveRole } from "@/lib/viewAsClient";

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

function nDaysAgoISO(n: number) {
  return new Date(Date.now() - n * 86400000).toISOString();
}

// ─── page ──────────────────────────────────────────────────────────────────

export default function BrandDashboardPage() {
  const params = useParams();
  const idParam = params?.id;
  const brandId = Array.isArray(idParam) ? idParam[0] : idParam;

  const happeningRef = useRef<HTMLDivElement>(null);
  const router = useRouter();
  // Activity tab: sections stacked as rows; clicking one opens it in the side panel.
  type ActivityPanel = "happening" | "reviews" | "submitted" | "authorized" | "promos";
  const [activityPanel, setActivityPanel] = useState<ActivityPanel | null>(null);
  // Each section's full content fills the side panel and scrolls on its own.
  const overviewCardClass = (key: string) => (key ? "flex flex-col min-h-0 h-full" : "");

  const [realRole, setRole] = useState<Role>(null);
  // Admins can flip the brand pages to the client view (toggle next to the brand name).
  const [viewAsClient] = useViewAsClient();
  const role: Role = effectiveRole(realRole, viewAsClient);
  const [brand, setBrand] = useState<Brand | null>(null);
  const [pipelineRows, setPipelineRows] = useState<PipelineRow[]>([]);
  const [calendarRows, setCalendarRows] = useState<CategoryReviewRow[]>([]);
  const [manualTimingRows, setManualTimingRows] = useState<ManualTimingRow[]>([]);
  const [authorizedRows, setAuthorizedRows] = useState<AuthorizedRow[]>([]);
  const [retailersById, setRetailersById] = useState<Record<string, Retailer>>({});
  const [error, setError] = useState("");

  // new state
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
  const [replyFile, setReplyFile] = useState<Record<string, File | null>>({}); // attached or pasted file, per retailer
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
            .eq("brand_id", brandId)
            .is("dismissed_at", null),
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
    const typed = (replyCompose[retailerId] ?? "").trim();
    const file = replyFile[retailerId] ?? null;
    if ((!typed && !file) || !brandId) return;
    const text = typed || "[Attachment]";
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

    // Attach the file to the message, the same way the retailer card does.
    if (file) {
      const filePath = messageAttachmentPath(brandId, retailerId, file.name);
      const { error: storageError } = await supabase.storage.from("brand-message-attachments").upload(filePath, file);
      if (!storageError) {
        await supabase.from("brand_retailer_attachments").insert({
          brand_id: brandId,
          retailer_id: retailerId,
          message_id: insertedMsg.id,
          visibility: "client",
          bucket_name: "brand-message-attachments",
          storage_path: filePath,
          file_name: file.name,
          mime_type: file.type || null,
          file_size: file.size,
          uploaded_by_user_id: userId,
        });
      } else {
        console.error("Upload failed:", storageError.message);
      }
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
    setReplyFile((prev) => ({ ...prev, [retailerId]: null }));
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

  // Attachments on each retailer's latest message (picture previews + file links).
  const latestMessageIds = useMemo(
    () => Object.values(messagesByRetailer).map((m) => m.latest_id).filter((id): id is string => !!id),
    [messagesByRetailer]
  );
  const { byMessage: attachmentsByMessage } = useMessageAttachments(latestMessageIds);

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

  // Shared brand header (in the brand layout): Recent Updates opens What's Happening Now here.
  useBrandHeaderSlot({
    onRecentUpdatesClick: () => { setRecentOnlyFilter(true); setActivityPanel("happening"); },
    onRenamed: (name) => setBrand((b) => (b ? { ...b, name } : b)),
  });

  if (!brandId) return <div className="p-6">No brand ID in URL.</div>;

  return (
    <div className="space-y-6">
      {error ? <div className="text-sm text-red-600">{error}</div> : null}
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
              setActivityPanel("happening");
            }}
            className="text-xs font-medium whitespace-nowrap hover:underline"
            style={{ color: "#0F6E56" }}
          >
            Review updates →
          </button>
        </div>
      )}

      {/* ── Activity: stacked sections; click one to open it in the side panel ── */}
      {(() => {
        const headlineOf = (id: string) => {
          const r = retailersById[id];
          return r?.banner?.trim() ? r.banner : r?.name ?? "Retailer";
        };
        const w0 = displayWorkflow[0];
        const u0 = upcomingList[0];
        const s0 = recentSubmissions[0];
        const a0 = topAuthorized[0];
        const p0 = upcomingPromos[0];
        const rows: { key: ActivityPanel; title: string; count: number; preview: string; empty: string }[] = [
          { key: "happening", title: "What's Happening Now", count: displayWorkflow.length,
            preview: w0 ? `${headlineOf(w0.retailer_id)}${messagesByRetailer[w0.retailer_id]?.latest_at ? ` · last message ${prettyDate(messagesByRetailer[w0.retailer_id]!.latest_at!)}` : ""}` : "",
            empty: recentOnlyFilter ? "No retailer activity in the last 7 days." : "Nothing in progress right now." },
          { key: "reviews", title: "Upcoming Reviews", count: upcomingList.length,
            preview: u0 ? `${u0.retailer_headline} · ${u0.category_label} · ${prettyDate(u0.date)}` : "", empty: "No upcoming reviews in the next 90 days." },
          { key: "submitted", title: "Submitted Accounts", count: recentSubmissions.length,
            preview: s0 ? `${s0.retailers?.banner?.trim() ? s0.retailers.banner : s0.retailers?.name ?? "Retailer"} · submitted ${prettyDate(s0.submitted_at)}` : "", empty: "No submissions yet." },
          { key: "authorized", title: "Authorized Accounts", count: topAuthorized.length,
            preview: a0 ? `${a0.retailer_name ?? "Retailer"} · ${a0.authorized_item_count} items` : "", empty: "No authorized accounts loaded yet." },
          { key: "promos", title: "Upcoming Promotions", count: upcomingPromos.length,
            preview: p0 ? `${p0.retailer_name || "Retailer"}${p0.promo_name ? ` · ${p0.promo_name}` : ""} · starts ${prettyDate(p0.start_date)}` : "", empty: "No promotions in the next 60 days." },
        ];
        return (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2" data-tour="brand-activity">
            {rows.map((row) => (
              <button
                key={row.key}
                type="button"
                onClick={() => setActivityPanel(row.key)}
                className="flex w-full items-center gap-3 rounded-xl px-4 py-3 text-left transition hover:shadow-sm"
                style={{ background: "#f3f6f8", border: "1px solid #c9d4dc", borderLeft: "4px solid #123b52" }}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold" style={{ color: "#123b52" }}>{row.title}</span>
                    <span className="rounded-full px-1.5 text-[11px] font-bold" style={{ background: row.count ? "#123b52" : "#e2e8f0", color: row.count ? "#78f5cd" : "#64748b" }}>{row.count}</span>
                    {row.key === "happening" && recentOnlyFilter && (
                      <span className="text-[10px] font-semibold rounded-full px-2 py-0.5" style={{ background: "#E1F5EE", color: "#085041" }}>Recent only</span>
                    )}
                  </div>
                  <div className="mt-0.5 truncate text-xs" style={{ color: "var(--muted-foreground)" }}>{row.preview || row.empty}</div>
                </div>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#123b52" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="m9 6 6 6-6 6" />
                </svg>
              </button>
            ))}
          </div>
        );
      })()}

      <Sheet open={activityPanel !== null} onOpenChange={(open) => { if (!open) setActivityPanel(null); }}>
        <SheetContent side="right" className="w-full sm:max-w-2xl p-0 gap-0 flex flex-col [&>button:last-child]:text-white">
          <SheetHeader className="px-6 py-4" style={{ background: "#123b52" }}>
            <SheetTitle className="text-white">
              {{ happening: "What's Happening Now", reviews: "Upcoming Reviews", submitted: "Submitted Accounts", authorized: "Authorized Accounts", promos: "Upcoming Promotions" }[activityPanel ?? "happening"]}
            </SheetTitle>
            <SheetDescription style={{ color: "#78f5cd" }}>{brand?.name ?? ""}</SheetDescription>
          </SheetHeader>
          {/* The section's own title is in the panel header, so it's hidden here. */}
          <div className="flex-1 min-h-0 p-5 [&_h2]:hidden">
            {activityPanel === "happening" && (
          <div className={overviewCardClass("happening")} ref={happeningRef}>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <h2 className="text-lg font-semibold">What&apos;s Happening Now</h2>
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
                        {msgInfo?.latest_body && !hideAttachmentPlaceholder(msgInfo.latest_body, msgInfo.latest_id ? attachmentsByMessage[msgInfo.latest_id] : undefined) ? (
                          <div className="text-xs text-gray-500 mt-2 whitespace-pre-wrap">{msgInfo.latest_body}</div>
                        ) : null}
                        {msgInfo?.latest_id && <AttachmentList items={attachmentsByMessage[msgInfo.latest_id]} />}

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
                          <FileDropZone onFile={(f) => setReplyFile((prev) => ({ ...prev, [row.retailer_id]: f }))} className="mt-2 space-y-1.5 rounded-lg">
                            <textarea
                              rows={2}
                              placeholder="Write a client-visible reply…"
                              value={replyCompose[row.retailer_id] ?? ""}
                              onChange={(e) => setReplyCompose((prev) => ({ ...prev, [row.retailer_id]: e.target.value }))}
                              onPaste={(e) => { const img = imageFromPaste(e); if (img) setReplyFile((prev) => ({ ...prev, [row.retailer_id]: img })); }}
                              onKeyDown={(e) => {
                                if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) sendReply(row.retailer_id);
                              }}
                              className="w-full text-xs rounded-lg px-2 py-1.5 resize-none focus:outline-none focus:ring-1"
                              style={{ border: "1px solid #d1d5db", color: "#374151" }}
                            />
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                disabled={(!replyCompose[row.retailer_id]?.trim() && !replyFile[row.retailer_id]) || !!replySending[row.retailer_id]}
                                onClick={() => sendReply(row.retailer_id)}
                                className="text-xs px-3 py-1 rounded-lg font-medium disabled:opacity-50"
                                style={{ background: "#0F6E56", color: "#fff" }}
                              >
                                {replySending[row.retailer_id] ? "Sending…" : "Send reply"}
                              </button>
                              <label title="Attach a file — or drag it onto the box, or paste an image (⌘V)" className="flex min-w-0 cursor-pointer items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
                                <input type="file" className="hidden"
                                  onChange={(e) => { const f = e.target.files?.[0] ?? null; setReplyFile((prev) => ({ ...prev, [row.retailer_id]: f })); e.target.value = ""; }} />
                                📎 <span className="max-w-[160px] truncate">{replyFile[row.retailer_id]?.name ?? "Attach file"}</span>
                              </label>
                              <FileThumb file={replyFile[row.retailer_id]} size={28} />
                              {replyFile[row.retailer_id] && (
                                <button type="button" className="text-xs text-muted-foreground hover:text-foreground"
                                  onClick={() => setReplyFile((prev) => ({ ...prev, [row.retailer_id]: null }))}>✕</button>
                              )}
                            </div>
                          </FileDropZone>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

            )}
            {activityPanel === "reviews" && (
          <div className={overviewCardClass("reviews")}>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
              <h2 className="text-lg font-semibold">Upcoming Reviews</h2>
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

            )}
            {activityPanel === "submitted" && (
          <div className={overviewCardClass("submitted")}>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
              <h2 className="text-lg font-semibold">Submitted Accounts</h2>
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

            )}
            {activityPanel === "authorized" && (
          <div className={overviewCardClass("authorized")}>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
              <h2 className="text-lg font-semibold">Authorized Accounts</h2>
              </div>
              <Link href={`/brands/${brandId}/retailers?filter=authorized`} className="text-sm underline">View all</Link>
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto pr-1 mt-1">
              {topAuthorized.length === 0 ? (
                <p className="text-sm text-gray-600 mt-4">No authorized accounts loaded yet.</p>
              ) : (
                <div className="mt-4 overflow-clip rounded-lg" style={{ border: "1px solid #c9d4dc" }}>
                  <table className="w-full text-sm">
                    <thead className="sticky top-0 z-10">
                      <tr style={{ background: "#123b52", color: "#fff" }}>
                        <th className="px-3 py-2 text-left text-xs font-semibold">Retailer</th>
                        <th className="px-3 py-2 text-right text-xs font-semibold w-24">Items</th>
                        <th className="px-3 py-2 text-right text-xs font-semibold w-24">UPCs</th>
                      </tr>
                    </thead>
                    <tbody>
                      {topAuthorized.map((row, index) => (
                        <tr
                          key={`${row.retailer_id ?? "no-retailer"}-${index}`}
                          className="cursor-pointer transition hover:bg-[#e6edf1]"
                          style={{ background: index % 2 ? "#f3f6f8" : "var(--card)", borderTop: "1px solid #e2e8f0" }}
                          onClick={() => router.push(`/brands/${brandId}/retailers?filter=authorized`)}
                        >
                          <td className="px-3 py-2 font-medium" style={{ color: "#123b52" }}>{row.retailer_name ?? "Unknown"}</td>
                          <td className="px-3 py-2 text-right font-semibold tabular-nums" style={{ color: "#0D9488" }}>{row.authorized_item_count}</td>
                          <td className="px-3 py-2 text-right font-semibold tabular-nums" style={{ color: "#0D9488" }}>{row.authorized_upc_count}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
            )}
            {activityPanel === "promos" && (
        <div className="flex flex-col min-h-0 h-full overflow-y-auto">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-semibold">Upcoming Promotions</h2>
            <Link href={`/promotions?brand=${brandId}`} className="text-sm underline">View all</Link>
          </div>
          <div className="space-y-1.5 mt-4">
            {upcomingPromos.map((promo) => {
              const detail = [promo.promo_name, promo.promo_type].filter(Boolean).join(" · ");
              return (
                <div key={promo.id} className="flex items-center gap-3 rounded-lg px-3 py-2"
                  style={{ background: "#f3f6f8", border: "1px solid #c9d4dc", borderLeft: "3px solid #D97706" }}>
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-semibold truncate" style={{ color: "#123b52" }}>{promo.retailer_name || "Retailer"}</div>
                    {detail && <div className="text-xs truncate" style={{ color: "var(--muted-foreground)" }} title={detail}>{detail}</div>}
                  </div>
                  <div className="shrink-0 text-xs font-semibold whitespace-nowrap" style={{ color: "#D97706" }}>
                    {prettyDate(promo.start_date)}{promo.end_date ? ` – ${prettyDate(promo.end_date)}` : ""}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
            )}
          </div>
        </SheetContent>
      </Sheet>

    </div>
  );
}

