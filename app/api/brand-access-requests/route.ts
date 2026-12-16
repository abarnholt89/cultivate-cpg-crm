import { NextResponse } from "next/server";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { addBrandUsers, TEMP_PASSWORD, type NewBrandUser } from "@/lib/brandUsersServer";
import { APP_URL, escapeHtml, peopleTableHtml, sendHubEmail } from "@/lib/hubEmailServer";
import { ACCESS_APPROVERS, isAccessApprover } from "@/lib/accessApprovers";

// Request Access.
//   POST  — anyone on the brand (its clients, or the team) asks for logins for new people.
//           Emails the approvers (lib/accessApprovers); the request waits in their Inbox.
//   PATCH — an approver approves (creates the logins, same as Add User/s) or declines.
//           Emails the person who asked with the outcome.

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Welcome email for each new login: credentials plus how to change the password.
function welcomeHtml(name: string, brandName: string): string {
  const p = 'style="margin:0 0 14px;"';
  return `<p ${p}>Hi, <strong>${escapeHtml(name)}!</strong></p>
<p ${p}>Welcome to The HUB! You now have access to <strong>${escapeHtml(brandName)}</strong>. Below are your login credentials:</p>
<p ${p}><strong>Link:</strong> <a href="${APP_URL}/login" style="color:#2563eb;">The HUB</a><br>
<strong>Username:</strong> Your Email Address<br>
<strong>Password:</strong> ${escapeHtml(TEMP_PASSWORD)}</p>
<p style="margin:20px 0 14px;"><strong>TWO WAYS TO CHANGE YOUR PASSWORD:</strong></p>
<p ${p}>1. If you forgot your password, click "Forgot password?" on the login page. A password reset link will be sent to you by email.</p>
<p ${p}>2. If you'd like to change your password while logged in, click <strong>Change Password</strong> in the upper right corner of The HUB.</p>
<img src="${APP_URL}/email/change-password.png" width="536" alt="Change Password is in the upper right corner of The HUB" style="display:block;width:100%;max-width:536px;height:auto;border:1px solid #e2e8f0;border-radius:8px;margin:4px 0 8px;">`;
}

type Caller = { id: string; email: string; name: string; role: string };

async function getCaller(req: Request): Promise<{ admin: SupabaseClient; caller: Caller } | NextResponse> {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !anonKey || !serviceKey) {
    return NextResponse.json({ error: "Server is missing Supabase env vars." }, { status: 500 });
  }
  const jwt = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (!jwt) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const userClient = createClient(supabaseUrl, anonKey, { global: { headers: { Authorization: `Bearer ${jwt}` } } });
  const { data: { user } } = await userClient.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const admin = createClient(supabaseUrl, serviceKey);
  const { data: prof } = await admin.from("profiles").select("full_name, role").eq("id", user.id).maybeSingle();
  const p = prof as { full_name?: string | null; role?: string | null } | null;
  return {
    admin,
    caller: { id: user.id, email: user.email ?? "", name: p?.full_name?.trim() || user.email || "Someone", role: p?.role ?? "client" },
  };
}

export async function POST(req: Request) {
  try {
    const got = await getCaller(req);
    if (got instanceof NextResponse) return got;
    const { admin, caller } = got;

    const body = (await req.json().catch(() => ({}))) as { brandId?: string; users?: NewBrandUser[] };
    const brandId = body.brandId ?? "";
    const users = (Array.isArray(body.users) ? body.users : [])
      .map((u) => ({
        contact_name: String(u.contact_name ?? "").trim().slice(0, 200),
        email: String(u.email ?? "").trim().toLowerCase().slice(0, 200),
        role: String(u.role ?? "").trim().slice(0, 200),
        phone: String(u.phone ?? "").trim().slice(0, 100),
        website: String(u.website ?? "").trim().slice(0, 300),
        notes: String(u.notes ?? "").trim().slice(0, 1000),
        is_day_to_day: !!u.is_day_to_day,
      }))
      .slice(0, 50);
    if (!brandId || users.length === 0) return NextResponse.json({ error: "Add at least one person." }, { status: 400 });
    if (users.some((u) => !u.contact_name || !EMAIL_RE.test(u.email))) {
      return NextResponse.json({ error: "Each person needs a name and a valid email." }, { status: 400 });
    }

    const { data: brand } = await admin.from("brands").select("id, name").eq("id", brandId).maybeSingle();
    if (!brand) return NextResponse.json({ error: "Brand not found." }, { status: 404 });
    const isTeam = caller.role === "admin" || caller.role === "rep";
    if (!isTeam) {
      const { data: link } = await admin.from("brand_users").select("user_id").eq("brand_id", brandId).eq("user_id", caller.id).maybeSingle();
      if (!link) return NextResponse.json({ error: "You don't have access to this brand." }, { status: 403 });
    }
    const brandName = (brand as { name: string }).name;

    const { data: row, error } = await admin
      .from("brand_access_requests")
      .insert({
        brand_id: brandId,
        brand_name: brandName,
        requested_by: caller.id,
        requester_name: caller.name,
        requester_email: caller.email,
        users,
      })
      .select("id")
      .single();
    if (error || !row) return NextResponse.json({ error: error?.message ?? "Couldn't save the request." }, { status: 500 });

    // Tell the admins (they approve in the Inbox), and confirm to the person who asked.
    const list = peopleTableHtml(users);
    const who = `${escapeHtml(caller.name)}${caller.email ? ` (${escapeHtml(caller.email)})` : ""}`;
    await Promise.all([
      sendHubEmail({
        to: ACCESS_APPROVERS,
        subject: `Access request for ${brandName} from ${caller.name}`,
        heading: "New access request",
        innerHtml: `<p style="margin:0 0 4px;"><strong>Brand:</strong> ${escapeHtml(brandName)}</p><p style="margin:0 0 12px;"><strong>Requested by:</strong> ${who}</p><p style="margin:0;">They'd like ${users.length === 1 ? "this person" : `these ${users.length} people`} to get access to The HUB:</p>${list}`,
        plainText: `${caller.name} requested access to ${brandName} for: ${users.map((u) => `${u.contact_name} <${u.email}>`).join(", ")}`,
        ctaUrl: `${APP_URL}/inbox?tab=access`,
        ctaLabel: "Review in the Inbox",
        brandName,
        actorName: caller.name,
        brandId,
      }),
      caller.email
        ? sendHubEmail({
            to: [caller.email],
            subject: `We got your access request for ${brandName}`,
            heading: "Access request received",
            innerHtml: `<p style="margin:0 0 12px;">Hi ${escapeHtml(caller.name.split(" ")[0])},</p><p style="margin:0;">Thanks! We received your request to give ${users.length === 1 ? "this person" : "these people"} access to <strong>${escapeHtml(brandName)}</strong> in The HUB:</p>${list}<p style="margin:12px 0 0;">We'll email you as soon as it's reviewed.</p>`,
            plainText: `We received your access request for ${brandName}. We'll email you once it's reviewed.`,
            brandName,
            actorName: "The HUB",
            brandId,
          })
        : Promise.resolve(),
    ]);

    return NextResponse.json({ success: true, id: (row as { id: string }).id });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Unknown error" }, { status: 500 });
  }
}

export async function PATCH(req: Request) {
  try {
    const got = await getCaller(req);
    if (got instanceof NextResponse) return got;
    const { admin, caller } = got;
    if (!isAccessApprover(caller.email)) return NextResponse.json({ error: "Only Zyrah or Siobhan can approve access requests." }, { status: 403 });

    const body = (await req.json().catch(() => ({}))) as { id?: string; action?: string; reason?: string };
    const action = body.action === "approve" ? "approve" : body.action === "decline" ? "decline" : null;
    if (!body.id || !action) return NextResponse.json({ error: "id and action are required." }, { status: 400 });

    const { data: reqRow } = await admin.from("brand_access_requests").select("*").eq("id", body.id).maybeSingle();
    const r = reqRow as {
      id: string; brand_id: string; brand_name: string; requester_name: string; requester_email: string;
      users: NewBrandUser[]; status: string;
    } | null;
    if (!r) return NextResponse.json({ error: "Request not found." }, { status: 404 });
    if (r.status !== "pending") return NextResponse.json({ error: `This request was already ${r.status}.` }, { status: 409 });

    // Claim it first so two admins can't both act on it.
    const { data: claimed } = await admin
      .from("brand_access_requests")
      .update({
        status: action === "approve" ? "approved" : "declined",
        decided_by: caller.id,
        decided_by_name: caller.name,
        decided_at: new Date().toISOString(),
        decline_reason: action === "decline" ? (body.reason ?? "").trim().slice(0, 1000) || null : null,
      })
      .eq("id", r.id)
      .eq("status", "pending")
      .select("id");
    if (!claimed || claimed.length === 0) return NextResponse.json({ error: "Someone else already handled this request." }, { status: 409 });

    const { data: brand } = await admin.from("brands").select("id, name").eq("id", r.brand_id).maybeSingle();
    const brandName = (brand as { name: string } | null)?.name ?? r.brand_name;
    let results: Awaited<ReturnType<typeof addBrandUsers>> | null = null;
    if (action === "approve") {
      if (!brand) return NextResponse.json({ error: "Brand not found." }, { status: 404 });
      results = await addBrandUsers(admin, brand as { id: string; name: string }, r.users ?? []);
      await admin.from("brand_access_requests").update({ results }).eq("id", r.id);

      // Email each person: new logins get their credentials; existing logins just hear they now see this brand.
      await Promise.all((results ?? []).filter((x) => x.status !== "error").map((x) => {
        const person = (r.users ?? []).find((u) => u.email.toLowerCase() === x.email);
        const name = person?.contact_name?.trim() || "there";
        return x.status === "created"
          ? sendHubEmail({
              to: [x.email],
              subject: "Welcome to The HUB: your login details",
              heading: "Welcome to The HUB",
              innerHtml: welcomeHtml(name, brandName),
              plainText: `Welcome to The HUB! Link: ${APP_URL}/login  Username: your email address  Password: ${TEMP_PASSWORD}`,
              ctaUrl: `${APP_URL}/login`,
              ctaLabel: "Log in to The HUB",
              brandName,
              actorName: "The HUB",
              brandId: r.brand_id,
            })
          : sendHubEmail({
              to: [x.email],
              subject: `You now have access to ${brandName} in The HUB`,
              heading: "New brand access",
              innerHtml: `<p style="margin:0 0 14px;">Hi, <strong>${escapeHtml(name)}!</strong></p><p style="margin:0;">You now have access to <strong>${escapeHtml(brandName)}</strong> in The HUB. Log in with your usual email and password.</p>`,
              plainText: `You now have access to ${brandName} in The HUB.`,
              ctaUrl: `${APP_URL}/login`,
              ctaLabel: "Log in to The HUB",
              brandName,
              actorName: "The HUB",
              brandId: r.brand_id,
            });
      }));
    }

    if (r.requester_email) {
      const first = escapeHtml((r.requester_name || "there").split(" ")[0]);
      if (action === "approve") {
        const ok = (results ?? []).filter((x) => x.status !== "error").map((x) => x.email);
        const okUsers = (r.users ?? []).filter((u) => ok.includes(u.email.toLowerCase()));
        const failed = (results ?? []).filter((x) => x.status === "error");
        await sendHubEmail({
          to: [r.requester_email],
          subject: `Access approved for ${brandName}`,
          heading: "Access request approved ✅",
          innerHtml: `<p style="margin:0 0 12px;">Hi ${first},</p><p style="margin:0;">Good news! Your access request for <strong>${escapeHtml(brandName)}</strong> was approved. ${okUsers.length === 1 ? "This person now has" : "These people now have"} access to The HUB:</p>${peopleTableHtml(okUsers)}<p style="margin:12px 0 0;">We've emailed each of them their login details.</p>${failed.length ? `<p style="margin:12px 0 0;color:#b91c1c;">We couldn't set up: ${failed.map((f) => escapeHtml(f.email)).join(", ")}. We'll follow up with you.</p>` : ""}`,
          plainText: `Your access request for ${brandName} was approved.`,
          ctaUrl: APP_URL,
          ctaLabel: "Open The HUB",
          brandName,
          actorName: caller.name,
          brandId: r.brand_id,
        });
      } else {
        const reason = (body.reason ?? "").trim();
        await sendHubEmail({
          to: [r.requester_email],
          subject: `Update on your access request for ${brandName}`,
          heading: "Access request update",
          innerHtml: `<p style="margin:0 0 12px;">Hi ${first},</p><p style="margin:0;">We weren't able to approve your access request for <strong>${escapeHtml(brandName)}</strong> this time.</p>${reason ? `<p style="margin:12px 0 0;"><strong>Note from ${escapeHtml(caller.name)}:</strong> ${escapeHtml(reason).replace(/\n/g, "<br>")}</p>` : ""}<p style="margin:12px 0 0;">Please reply to your Cultivate team if you have any questions.</p>`,
          plainText: `Your access request for ${brandName} wasn't approved.${reason ? ` Note: ${reason}` : ""}`,
          brandName,
          actorName: caller.name,
          brandId: r.brand_id,
        });
      }
    }

    return NextResponse.json({ success: true, results });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Unknown error" }, { status: 500 });
  }
}
