import { NextResponse } from "next/server";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

// Admin-only Brand Access: who can see a brand (client logins in brand_users) and who on the
// team works it (brand_team). Uses the service key on the server because brand_users rows are
// only readable by their own user in the browser. Needs SUPABASE_SERVICE_ROLE_KEY.
//   GET                → { summary: { [brandId]: { clients, team } } }
//   GET ?brandId=…     → the brand's clients + team, every client login and team member to pick from
//   POST { brandId, clientIds, teamIds } → replaces the brand's client links and team list

type Person = { id: string; name: string; email: string | null; role: string };

// People who are on every brand's team and can't be unticked, by login email. Kept out of the code:
// set ALWAYS_ON_TEAM_EMAILS (comma-separated) in the server environment (Vercel / .env.local).
const ALWAYS_ON_TEAM_EMAILS = (process.env.ALWAYS_ON_TEAM_EMAILS ?? "")
  .split(",").map((e) => e.trim().toLowerCase()).filter(Boolean);

async function lockedTeamIds(admin: SupabaseClient, teamPeople: { id: string }[]): Promise<string[]> {
  if (ALWAYS_ON_TEAM_EMAILS.length === 0) return [];
  const res = await Promise.all(teamPeople.map((p) => admin.auth.admin.getUserById(p.id)));
  return teamPeople.filter((_, i) => ALWAYS_ON_TEAM_EMAILS.includes((res[i].data?.user?.email ?? "").toLowerCase())).map((p) => p.id);
}

async function requireAdmin(req: Request) {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceKey || !supabaseAnonKey) {
    return { error: NextResponse.json({ error: "Server is missing SUPABASE_SERVICE_ROLE_KEY." }, { status: 500 }) };
  }
  const userJwt = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (!userJwt) return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  const userClient = createClient(supabaseUrl, supabaseAnonKey, { global: { headers: { Authorization: `Bearer ${userJwt}` } } });
  const { data: { user: caller } } = await userClient.auth.getUser();
  if (!caller) return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  const admin = createClient(supabaseUrl, serviceKey);
  const { data: prof } = await admin.from("profiles").select("role").eq("id", caller.id).maybeSingle();
  if ((prof as { role: string } | null)?.role !== "admin") {
    return { error: NextResponse.json({ error: "Only admins can manage brand access." }, { status: 403 }) };
  }
  return { admin, callerId: caller.id };
}

const isTeamRole = (r: string | null | undefined) => r === "admin" || r === "rep";

// Emails for just these logins (fast). Only used for clients, so names can be told apart.
async function emailsFor(admin: SupabaseClient, ids: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  // Many ids: one paged listing is quicker than one call each.
  if (ids.length > 25) {
    const want = new Set(ids);
    for (let page = 1; page <= 50 && out.size < want.size; page++) {
      const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
      if (error || !data) break;
      data.users.forEach((u) => { if (u.email && want.has(u.id)) out.set(u.id, u.email); });
      if (data.users.length < 1000) break;
    }
    return out;
  }
  const res = await Promise.all(ids.map((id) => admin.auth.admin.getUserById(id)));
  res.forEach((r, i) => { const e = r.data?.user?.email; if (e) out.set(ids[i], e); });
  return out;
}

export async function GET(req: Request) {
  try {
    const auth = await requireAdmin(req);
    if ("error" in auth) return auth.error;
    const { admin } = auth;
    const brandId = new URL(req.url).searchParams.get("brandId");

    const { data: profs, error: profErr } = await admin.from("profiles").select("id,full_name,role");
    if (profErr) return NextResponse.json({ error: profErr.message }, { status: 500 });
    const roleOf = new Map(((profs ?? []) as { id: string; role: string | null }[]).map((p) => [p.id, p.role ?? ""]));

    if (!brandId) {
      const [links, team, modes] = await Promise.all([
        admin.from("brand_users").select("brand_id,user_id"),
        admin.from("brand_team").select("brand_id,user_id"),
        admin.from("brands").select("id").eq("team_only", true),
      ]);
      const summary: Record<string, { clients: number; team: number; reps: number; teamOnly: boolean }> = {};
      const entry = (b: string) => (summary[b] ??= { clients: 0, team: 0, reps: 0, teamOnly: false });
      const bump = (b: string, k: "clients" | "team") => { entry(b)[k]++; };
      ((modes.data ?? []) as { id: string }[]).forEach((m) => { entry(m.id).teamOnly = true; });
      ((links.data ?? []) as { brand_id: string; user_id: string | null }[]).forEach((l) => {
        if (l.user_id && !isTeamRole(roleOf.get(l.user_id))) bump(l.brand_id, "clients");
      });
      // Admins always have access, so only reps count toward a brand's team.
      ((team.data ?? []) as { brand_id: string; user_id: string }[]).forEach((t) => {
        if (isTeamRole(roleOf.get(t.user_id))) bump(t.brand_id, "team");
        if (roleOf.get(t.user_id) === "rep") entry(t.brand_id).reps++;
      });
      return NextResponse.json({ summary, teamTableMissing: !!team.error });
    }

    // Everything for this brand in one round trip.
    const [links, team, timing, mode] = await Promise.all([
      admin.from("brand_users").select("user_id").eq("brand_id", brandId),
      admin.from("brand_team").select("user_id").eq("brand_id", brandId),
      admin.from("brand_retailer_timing").select("retailer_id").eq("brand_id", brandId),
      admin.from("brands").select("team_only").eq("id", brandId).maybeSingle(),
    ]);
    const allProfs = (profs ?? []) as { id: string; full_name: string | null; role: string | null }[];
    const clientProfs = allProfs.filter((p) => !isTeamRole(p.role));
    const emails = await emailsFor(admin, clientProfs.map((p) => p.id));
    const people: Person[] = allProfs.map((p) => ({
      id: p.id, role: p.role ?? "", email: isTeamRole(p.role) ? null : emails.get(p.id) ?? null,
      name: p.full_name?.trim() || emails.get(p.id) || "Unnamed",
    }));
    // Who owns this brand's retailers (suggested team members).
    const retailerIds = [...new Set(((timing.data ?? []) as { retailer_id: string }[]).map((r) => r.retailer_id))];
    const owners: Record<string, number> = {};
    const chunks: string[][] = [];
    for (let i = 0; i < retailerIds.length; i += 300) chunks.push(retailerIds.slice(i, i + 300));
    const ownerRes = await Promise.all(chunks.map((c) => admin.from("retailers").select("rep_owner_user_id").in("id", c)));
    ownerRes.forEach(({ data }) => ((data ?? []) as { rep_owner_user_id: string | null }[]).forEach((r) => {
      if (r.rep_owner_user_id) owners[r.rep_owner_user_id] = (owners[r.rep_owner_user_id] ?? 0) + 1;
    }));
    const byName = (a: Person, b: Person) => a.name.localeCompare(b.name);
    return NextResponse.json({
      clientIds: ((links.data ?? []) as { user_id: string | null }[]).map((l) => l.user_id).filter((v): v is string => !!v && !isTeamRole(roleOf.get(v))),
      teamIds: ((team.data ?? []) as { user_id: string }[]).map((t) => t.user_id).filter((id) => isTeamRole(roleOf.get(id))),
      lockedIds: await lockedTeamIds(admin, allProfs.filter((p) => p.role === "admin")),
      teamTableMissing: !!team.error,
      teamOnly: !!(mode.data as { team_only?: boolean } | null)?.team_only,
      modeMissing: !!mode.error,
      owners,
      allClients: people.filter((p) => !isTeamRole(p.role)).sort(byName),
      allTeam: people.filter((p) => isTeamRole(p.role)).sort(byName),
    });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Unexpected error" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const auth = await requireAdmin(req);
    if ("error" in auth) return auth.error;
    const { admin, callerId } = auth;
    const { brandId, clientIds, teamIds, teamOnly } = (await req.json().catch(() => ({}))) as { brandId?: string; clientIds?: string[]; teamIds?: string[]; teamOnly?: boolean };
    if (!brandId || !Array.isArray(clientIds) || !Array.isArray(teamIds)) {
      return NextResponse.json({ error: "brandId, clientIds and teamIds are required." }, { status: 400 });
    }
    const { data: profs } = await admin.from("profiles").select("id,role");
    const roleOf = new Map(((profs ?? []) as { id: string; role: string | null }[]).map((p) => [p.id, p.role ?? ""]));

    // Client links: add the newly ticked, remove the unticked (team members' own links are left alone).
    const { data: cur } = await admin.from("brand_users").select("user_id").eq("brand_id", brandId);
    const currentClients = new Set(((cur ?? []) as { user_id: string | null }[]).map((l) => l.user_id).filter((v): v is string => !!v && !isTeamRole(roleOf.get(v))));
    const wantClients = new Set(clientIds.filter((id) => roleOf.has(id) && !isTeamRole(roleOf.get(id))));
    const addC = [...wantClients].filter((id) => !currentClients.has(id));
    const delC = [...currentClients].filter((id) => !wantClients.has(id));
    if (addC.length) {
      const { error } = await admin.from("brand_users").insert(addC.map((user_id) => ({ brand_id: brandId, user_id })));
      if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    }
    if (delC.length) {
      const { error } = await admin.from("brand_users").delete().eq("brand_id", brandId).in("user_id", delC);
      if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    }

    // Team: replace the list.
    const locked = await lockedTeamIds(admin, ((profs ?? []) as { id: string; role: string | null }[]).filter((p) => p.role === "admin"));
    const wantTeam = [...new Set([...teamIds.filter((id) => isTeamRole(roleOf.get(id))), ...locked])];
    const { error: delT } = await admin.from("brand_team").delete().eq("brand_id", brandId);
    if (delT) return NextResponse.json({ error: delT.message }, { status: 500 });
    if (wantTeam.length) {
      const { error } = await admin.from("brand_team").insert(wantTeam.map((user_id) => ({ brand_id: brandId, user_id, added_by: callerId })));
      if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    }
    // Who can see it: every rep, or only the reps ticked.
    if (typeof teamOnly === "boolean") {
      const { error } = await admin.from("brands").update({ team_only: teamOnly }).eq("id", brandId);
      if (error) return NextResponse.json({ error: `Team saved, but the "who can see it" setting didn't: ${error.message}` }, { status: 500 });
    }
    return NextResponse.json({ ok: true, added: addC.length, removed: delC.length, team: wantTeam.length });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Unexpected error" }, { status: 500 });
  }
}
