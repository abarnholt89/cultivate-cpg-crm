// Server-only: send a simple branded Hub email through the existing Supabase edge
// function (send-client-message-email), the same service every other Hub email uses.

export const APP_URL =
  process.env.NEXT_PUBLIC_SITE_URL ||
  process.env.NEXT_PUBLIC_APP_URL ||
  "https://cultivate-cpg-crm.vercel.app";

export function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export async function sendHubEmail({
  to,
  subject,
  heading,
  innerHtml,
  plainText,
  ctaUrl,
  ctaLabel,
  brandName,
  actorName,
  brandId,
}: {
  to: string[];
  subject: string;
  heading: string;
  innerHtml: string; // already-escaped HTML for the body
  plainText: string;
  ctaUrl?: string;
  ctaLabel?: string;
  brandName: string;
  actorName: string;
  brandId?: string;
}): Promise<{ ok: boolean; error?: string }> {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!supabaseUrl || !anonKey) return { ok: false, error: "Missing Supabase env vars" };
  const recipients = [...new Set(to.map((e) => e.trim().toLowerCase()).filter(Boolean))];
  if (recipients.length === 0) return { ok: false, error: "No recipients" };

  const cta = ctaUrl
    ? `<tr><td style="padding:8px 32px 28px;"><a href="${ctaUrl}" style="display:inline-block;background:#123b52;color:#ffffff;text-decoration:none;padding:10px 18px;border-radius:8px;font-size:14px;">${escapeHtml(ctaLabel || "Open The HUB")}</a></td></tr>`
    : "";
  const html = `<!DOCTYPE html><html><body style="margin:0;background:#f1f5f9;font-family:Arial,sans-serif;">
<table width="100%" cellpadding="0" cellspacing="0" style="padding:24px 0;"><tr><td align="center">
<table width="600" cellpadding="0" cellspacing="0" style="background:#ffffff;border-radius:12px;overflow:hidden;">
<tr><td style="background:#123b52;padding:20px 32px;color:#ffffff;font-size:18px;font-weight:bold;border-bottom:3px solid #78f5cd;">${escapeHtml(heading)}</td></tr>
<tr><td style="padding:24px 32px 12px;font-size:14px;line-height:1.5;color:#334155;">${innerHtml}</td></tr>
${cta}
</table></td></tr></table></body></html>`;

  try {
    const res = await fetch(`${supabaseUrl}/functions/v1/send-client-message-email`, {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: anonKey, Authorization: `Bearer ${anonKey}` },
      body: JSON.stringify({
        brand_name: brandName,
        retailer_name: "The HUB",
        message_body: plainText,
        subject,
        recipients,
        actor_name: actorName,
        event_type: "message",
        html_body: html,
        reply_url: ctaUrl ?? APP_URL,
        brand_id: brandId ?? "",
      }),
    });
    if (!res.ok) {
      const j = await res.json().catch(() => ({}));
      return { ok: false, error: (j as { error?: string }).error || `Email failed (${res.status})` };
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Email failed" };
  }
}

// A small HTML table of requested people for emails.
export function peopleTableHtml(users: { contact_name?: string; email?: string; role?: string | null }[]): string {
  const td = "padding:6px 10px;border:1px solid #e2e8f0;font-size:13px;";
  const rows = users
    .map((u) => `<tr><td style="${td}">${escapeHtml(u.contact_name ?? "")}</td><td style="${td}">${escapeHtml(u.email ?? "")}</td><td style="${td}">${escapeHtml(u.role ?? "")}</td></tr>`)
    .join("");
  return `<table cellpadding="0" cellspacing="0" style="border-collapse:collapse;width:100%;margin:8px 0 4px;">
<tr style="background:#ccfbf1;"><th align="left" style="${td}color:#123b52;">Name</th><th align="left" style="${td}color:#123b52;">Email</th><th align="left" style="${td}color:#123b52;">Role</th></tr>${rows}</table>`;
}
