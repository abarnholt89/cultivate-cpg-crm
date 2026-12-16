import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

const APP_URL =
  process.env.NEXT_PUBLIC_SITE_URL ||
  process.env.NEXT_PUBLIC_APP_URL ||
  "https://cultivate-cpg-crm.vercel.app";

// Where "Request an Update" emails go. Override with PRODUCT_UPDATE_EMAIL (comma-separated).
const DEFAULT_TO = "zyrah@cultivatecpg.com";

// Extra recipients for a limited time: each is copied until its end date passes.
const TEMPORARY_TO: { email: string; until: string }[] = [
  { email: "erin@cultivatecpg.com", until: "2027-01-21T08:00:00Z" }, // through Jan 20, 2027 (end of day Pacific)
];

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

// A client (or team member) asks Cultivate to update the brand's products to match
// their Price Spec Sheet. Emails the Cultivate inbox with who asked and a link back.
export async function POST(req: Request) {
  try {
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!supabaseUrl || !anonKey || !serviceKey) {
      return NextResponse.json({ error: "Missing env vars" }, { status: 500 });
    }

    const jwt = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
    if (!jwt) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: `Bearer ${jwt}` } },
    });
    const { data: { user } } = await userClient.auth.getUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const body = await req.json().catch(() => ({}));
    const brandId: string = typeof body.brand_id === "string" ? body.brand_id : "";
    const message: string = typeof body.message === "string" ? body.message.trim().slice(0, 5000) : "";
    if (!brandId || !message) {
      return NextResponse.json({ error: "Missing brand or message" }, { status: 400 });
    }

    const admin = createClient(supabaseUrl, serviceKey);
    const [{ data: profile }, { data: brand }, { data: link }] = await Promise.all([
      admin.from("profiles").select("full_name, role").eq("id", user.id).maybeSingle(),
      admin.from("brands").select("name").eq("id", brandId).maybeSingle(),
      admin.from("brand_users").select("user_id").eq("brand_id", brandId).eq("user_id", user.id).maybeSingle(),
    ]);
    const role = (profile as { role?: string } | null)?.role;
    const isTeam = role === "admin" || role === "rep";
    if (!brand || (!isTeam && !link)) {
      return NextResponse.json({ error: "Not allowed for this brand" }, { status: 403 });
    }

    const brandName = (brand as { name: string }).name;
    const senderName = (profile as { full_name?: string } | null)?.full_name?.trim() || user.email || "A client";
    const senderEmail = user.email ?? "";
    const productsUrl = `${APP_URL}/brands/${brandId}/products`;
    const recipients = (process.env.PRODUCT_UPDATE_EMAIL || DEFAULT_TO)
      .split(",").map((s) => s.trim()).filter(Boolean);
    const now = Date.now();
    for (const t of TEMPORARY_TO) {
      if (now < new Date(t.until).getTime() && !recipients.includes(t.email)) recipients.push(t.email);
    }

    const html = `<!DOCTYPE html><html><body style="margin:0;background:#f1f5f9;font-family:Arial,sans-serif;">
<table width="100%" cellpadding="0" cellspacing="0" style="padding:24px 0;"><tr><td align="center">
<table width="560" cellpadding="0" cellspacing="0" style="background:#ffffff;border-radius:12px;overflow:hidden;">
<tr><td style="background:#123b52;padding:20px 32px;color:#ffffff;font-size:18px;font-weight:bold;">Price Spec Sheet update request</td></tr>
<tr><td style="padding:24px 32px 8px;font-size:14px;color:#334155;">
<p style="margin:0 0 4px;"><strong>Brand:</strong> ${escapeHtml(brandName)}</p>
<p style="margin:0 0 16px;"><strong>From:</strong> ${escapeHtml(senderName)}${senderEmail ? ` (${escapeHtml(senderEmail)})` : ""}</p>
<div style="border-left:4px solid #123b52;background:#f8fafc;padding:12px 16px;white-space:normal;">${escapeHtml(message).replace(/\n/g, "<br>")}</div>
</td></tr>
<tr><td style="padding:16px 32px 28px;"><a href="${productsUrl}" style="display:inline-block;background:#123b52;color:#ffffff;text-decoration:none;padding:10px 18px;border-radius:8px;font-size:14px;">Open ${escapeHtml(brandName)} Products</a></td></tr>
</table></td></tr></table></body></html>`;

    const res = await fetch(`${supabaseUrl}/functions/v1/send-client-message-email`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: anonKey,
        Authorization: `Bearer ${anonKey}`,
      },
      body: JSON.stringify({
        brand_name: brandName,
        retailer_name: "Price Spec Sheet",
        message_body: message,
        subject: `Price Spec Sheet update request from ${brandName}`,
        recipients,
        actor_name: senderName,
        event_type: "message",
        html_body: html,
        reply_url: productsUrl,
        brand_id: brandId,
      }),
    });
    const result = await res.json().catch(() => ({}));
    if (!res.ok) {
      return NextResponse.json({ error: result?.error || "Email failed to send" }, { status: 502 });
    }
    return NextResponse.json({ success: true });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Unknown error" }, { status: 500 });
  }
}
