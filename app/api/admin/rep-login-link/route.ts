import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

// Admin-only "Open as rep": returns a one-time login link for a rep so an admin can
// open the Hub in a private/incognito window and see exactly what that rep sees.
// Only works for profiles with role "rep" (never admins or clients). The link is
// single-use and expires per the project's Supabase email-link settings.
// Needs SUPABASE_SERVICE_ROLE_KEY (server only — never sent to the browser).

export async function POST(req: Request) {
  try {
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!supabaseUrl || !serviceKey || !supabaseAnonKey) {
      return NextResponse.json({ error: "Server is missing SUPABASE_SERVICE_ROLE_KEY." }, { status: 500 });
    }

    // Verify the caller is an admin using their own session token.
    const userJwt = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
    if (!userJwt) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const userClient = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: `Bearer ${userJwt}` } },
    });
    const { data: { user: caller } } = await userClient.auth.getUser();
    if (!caller) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const admin = createClient(supabaseUrl, serviceKey);
    const { data: callerProfile } = await admin.from("profiles").select("role").eq("id", caller.id).maybeSingle();
    if ((callerProfile as { role: string } | null)?.role !== "admin") {
      return NextResponse.json({ error: "Only admins can open the Hub as a rep." }, { status: 403 });
    }

    const { repId } = (await req.json().catch(() => ({}))) as { repId?: string };
    if (!repId) return NextResponse.json({ error: "repId is required." }, { status: 400 });

    const { data: repProfile } = await admin.from("profiles").select("role,full_name").eq("id", repId).maybeSingle();
    if ((repProfile as { role: string } | null)?.role !== "rep") {
      return NextResponse.json({ error: "That person isn't a rep." }, { status: 400 });
    }

    const { data: repUser, error: userErr } = await admin.auth.admin.getUserById(repId);
    const email = repUser?.user?.email;
    if (userErr || !email) return NextResponse.json({ error: "Couldn't find that rep's login." }, { status: 404 });

    const origin = process.env.NEXT_PUBLIC_SITE_URL || new URL(req.url).origin;
    const { data: link, error: linkErr } = await admin.auth.admin.generateLink({
      type: "magiclink",
      email,
      options: { redirectTo: `${origin}/inbox` },
    });
    if (linkErr || !link?.properties?.action_link) {
      return NextResponse.json({ error: linkErr?.message ?? "Couldn't create the link." }, { status: 500 });
    }

    console.log(`[rep-login-link] admin ${caller.id} opened the Hub as rep ${repId}`);
    return NextResponse.json({ url: link.properties.action_link, name: (repProfile as { full_name: string | null }).full_name ?? "Rep" });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Unexpected error" }, { status: 500 });
  }
}
