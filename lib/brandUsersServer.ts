import type { SupabaseClient } from "@supabase/supabase-js";

// Server-only helpers shared by Add User/s (/api/brand-users/create) and approved
// access requests (/api/brand-access-requests). Needs a service-role client.

export const TEMP_PASSWORD = process.env.TEMP_PASSWORD || "TempPass123!";

export type NewBrandUser = {
  contact_name: string;
  email: string;
  role?: string | null;
  phone?: string | null;
  website?: string | null;
  is_day_to_day?: boolean;
  notes?: string | null;
};

export type AddUserResult = { email: string; status: "created" | "linked_existing" | "error"; message?: string };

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

// For each person: create (or find) a client login with the temporary password,
// link it to the brand and add them as a brand contact.
export async function addBrandUsers(
  admin: SupabaseClient,
  brand: { id: string; name: string },
  users: NewBrandUser[]
): Promise<AddUserResult[]> {
  const results: AddUserResult[] = [];
  for (const u of users) {
    const email = u.email?.trim().toLowerCase();
    const fullName = u.contact_name?.trim();
    if (!email || !fullName) {
      results.push({ email: email || "(blank)", status: "error", message: "Name and email are required." });
      continue;
    }

    // 1. Login: create it, or reuse the existing account with that email.
    let userId: string | null = null;
    let status: AddUserResult["status"] = "created";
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
    const { data: link } = await admin.from("brand_users").select("user_id").eq("brand_id", brand.id).eq("user_id", userId).maybeSingle();
    if (!link) {
      const { error: linkErr } = await admin.from("brand_users").insert({ brand_id: brand.id, user_id: userId });
      if (linkErr) { results.push({ email, status: "error", message: `Login ready, but not linked to brand: ${linkErr.message}` }); continue; }
    }

    // 4. Brand contact (same fields as Contacts > Add Contact).
    const { error: contactErr } = await admin.from("brand_contacts").insert({
      brand_id: brand.id,
      brand_name: brand.name,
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
  return results;
}
