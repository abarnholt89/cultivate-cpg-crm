import { NextResponse } from "next/server";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

// Admin-only: for each person, add a brand contact, create (or find) a client
// login with the default temporary password, and link that login to the brand.
// Needs SUPABASE_SERVICE_ROLE_KEY (server only — never sent to the browser).

const TEMP_PASSWORD = process.env.TEMP_PASSWORD || "TempPass123!";

type NewUser = {
  contact_name: string;
  email: string;
  role?: string | null;
  phone?: string | null;
  website?: string | null;
  is_day_to_day?: boolean;
  notes?: string | null;
};

type Result = { email: string; status: "created" | "linked_existing" | "error"; message?: string };

async function findUserIdByEmail(admin: SupabaseClient, email: string): Promise<string | null> {
  for (let page = 1; page <= 50; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 });
    if (error || !data) return null;
    const hit = data.users.find((u) => u.email?.toLowerCase() === email);
    if (hit) return hit.id;
    if (data.users.length < 200) return null;
  }
  return null;
}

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

    const { brandId, users } = (await req.json()) as { brandId?: string; users?: NewUser[] };
    if (!brandId || !Array.isArray(users) || users.length === 0) {
      return NextResponse.json({ error: "brandId and at least one user are required." }, { status: 400 });
    }
    const { data: brand } = await admin.from("brands").select("id,name").eq("id", brandId).maybeSingle();
    if (!brand) return NextResponse.json({ error: "Brand not found." }, { status: 404 });

    const results: Result[] = [];
    for (const u of users) {
      const email = u.email?.trim().toLowerCase();
      const fullName = u.contact_name?.trim();
      if (!email || !fullName) {
        results.push({ email: email || "(blank)", status: "error", message: "Name and email are required." });
        continue;
      }

      // 1. Login: create it, or reuse the existing account with that email.
      let userId: string | null = null;
      let status: Result["status"] = "created";
      const { data: created, error: createErr } = await admin.auth.admin.createUser({
        email,
        password: TEMP_PASSWORD,
        email_confirm: true,
        user_metadata: { full_name: fullName, role: "client" },
      });
      if (createErr) {
        if (/already (been )?registered|already exists/i.test(createErr.message)) {
          userId = await findUserIdByEmail(admin, email);
          status = "linked_existing";
        }
        if (!userId) {
          results.push({ email, status: "error", message: createErr.message });
          continue;
        }
      } else {
        userId = created.user?.id ?? null;
      }
      if (!userId) { results.push({ email, status: "error", message: "No user id returned." }); continue; }

      // 2. Profile: add only if missing — never change an existing person's role.
      await admin.from("profiles").upsert({ id: userId, full_name: fullName, role: "client" }, { onConflict: "id", ignoreDuplicates: true });

      // 3. Link the login to the brand (skip if already linked).
      const { data: link } = await admin.from("brand_users").select("user_id").eq("brand_id", brandId).eq("user_id", userId).maybeSingle();
      if (!link) {
        const { error: linkErr } = await admin.from("brand_users").insert({ brand_id: brandId, user_id: userId });
        if (linkErr) { results.push({ email, status: "error", message: `Login ready, but not linked to brand: ${linkErr.message}` }); continue; }
      }

      // 4. Brand contact (same fields as Contacts > Add Contact).
      const { error: contactErr } = await admin.from("brand_contacts").insert({
        brand_id: brandId,
        brand_name: (brand as { name: string }).name,
        contact_name: fullName,
        email,
        role: u.role?.trim() || null,
        phone: u.phone?.trim() || null,
        website: u.website?.trim() || null,
        is_day_to_day: !!u.is_day_to_day,
        notes: u.notes?.trim() || null,
      });
      if (contactErr) { results.push({ email, status: "error", message: `Login ready, but contact not saved: ${contactErr.message}` }); continue; }

      results.push({ email, status });
    }

    return NextResponse.json({ results });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Unknown error" }, { status: 500 });
  }
}
