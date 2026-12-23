import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

// Admin-only: a brand's client accounts, for the Retailers page "View as" picker.
// A client is anyone linked to the brand in brand_users whose role is not admin or rep.
// Runs on the server with the service key because brand_users rows are only readable
// by their own user in the browser. Needs SUPABASE_SERVICE_ROLE_KEY (never sent to the browser).

export async function GET(req: Request) {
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
    return NextResponse.json({ error: "Only admins can see a brand's clients." }, { status: 403 });
  }

  const brandId = new URL(req.url).searchParams.get("brandId");
  if (!brandId) return NextResponse.json({ error: "brandId is required." }, { status: 400 });

  const { data: links, error: linkErr } = await admin.from("brand_users").select("user_id").eq("brand_id", brandId);
  if (linkErr) return NextResponse.json({ error: linkErr.message }, { status: 500 });
  const ids = [...new Set(((links ?? []) as { user_id: string | null }[]).map((l) => l.user_id).filter((v): v is string => !!v))];
  if (!ids.length) return NextResponse.json({ clients: [] });

  const { data: profs, error: profErr } = await admin.from("profiles").select("id,full_name,role").in("id", ids);
  if (profErr) return NextResponse.json({ error: profErr.message }, { status: 500 });
  const profById = new Map(((profs ?? []) as { id: string; full_name: string | null; role: string | null }[]).map((p) => [p.id, p]));

  const clients: { id: string; name: string; email: string | null }[] = [];
  for (const id of ids) {
    const p = profById.get(id);
    const role = (p?.role ?? "").toLowerCase();
    if (role === "admin" || role === "rep") continue;
    const { data } = await admin.auth.admin.getUserById(id);
    const email = data?.user?.email ?? null;
    // No name on the profile: fall back to the login email.
    const name = p?.full_name?.trim() || email || "Unnamed client";
    clients.push({ id, name, email });
  }
  clients.sort((a, b) => a.name.localeCompare(b.name));
  return NextResponse.json({ clients });
}
