import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { addBrandUsers, type NewBrandUser } from "@/lib/brandUsersServer";

// Admin-only: for each person, add a brand contact, create (or find) a client
// login with the default temporary password, and link that login to the brand.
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
      return NextResponse.json({ error: "Only admins can add users." }, { status: 403 });
    }

    const { brandId, users } = (await req.json()) as { brandId?: string; users?: NewBrandUser[] };
    if (!brandId || !Array.isArray(users) || users.length === 0) {
      return NextResponse.json({ error: "brandId and at least one user are required." }, { status: 400 });
    }
    const { data: brand } = await admin.from("brands").select("id,name").eq("id", brandId).maybeSingle();
    if (!brand) return NextResponse.json({ error: "Brand not found." }, { status: 404 });

    const results = await addBrandUsers(admin, brand as { id: string; name: string }, users);

    return NextResponse.json({ results });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Unknown error" }, { status: 500 });
  }
}
