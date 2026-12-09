import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

// Creates a new brand's GDrive folder (copied from the template) by calling the
// "OB Brand Requests" sheet's Apps Script web app, then saves the folder link on the brand.
// Needs (server only): GDRIVE_FOLDER_SCRIPT_URL, GDRIVE_FOLDER_SCRIPT_SECRET, SUPABASE_SERVICE_ROLE_KEY.
// If the script settings are missing it returns { notConfigured: true } and the Hub falls back
// to the manual "paste the folder link" step.

// Copying the template folder can take 10–30 seconds.
export const maxDuration = 60;

type ScriptReply = { ok?: boolean; folderUrl?: string; existed?: boolean; note?: string; error?: string };

export async function POST(req: Request) {
  try {
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    const scriptUrl = process.env.GDRIVE_FOLDER_SCRIPT_URL;
    const scriptSecret = process.env.GDRIVE_FOLDER_SCRIPT_SECRET;
    if (!supabaseUrl || !serviceKey || !supabaseAnonKey) {
      return NextResponse.json({ error: "Server is missing SUPABASE_SERVICE_ROLE_KEY." }, { status: 500 });
    }
    if (!scriptUrl || !scriptSecret) {
      return NextResponse.json({ notConfigured: true }, { status: 200 });
    }

    // Caller must be signed in as a rep or admin.
    const userJwt = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
    if (!userJwt) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const userClient = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: `Bearer ${userJwt}` } },
    });
    const { data: { user: caller } } = await userClient.auth.getUser();
    if (!caller) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const admin = createClient(supabaseUrl, serviceKey);
    const { data: callerProfile } = await admin.from("profiles").select("role").eq("id", caller.id).maybeSingle();
    const role = (callerProfile as { role: string } | null)?.role;
    if (role !== "admin" && role !== "rep") {
      return NextResponse.json({ error: "Only the Cultivate team can create brand folders." }, { status: 403 });
    }

    const { brandId } = (await req.json().catch(() => ({}))) as { brandId?: string };
    if (!brandId) return NextResponse.json({ error: "brandId is required." }, { status: 400 });
    const { data: brand } = await admin.from("brands").select("id,name,gdrive_folder_url").eq("id", brandId).maybeSingle();
    if (!brand) return NextResponse.json({ error: "Brand not found." }, { status: 404 });

    // Apps Script web apps answer POSTs with a redirect; fetch follows it to the reply.
    const res = await fetch(scriptUrl, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ secret: scriptSecret, brand: (brand as { name: string }).name }),
      redirect: "follow",
    });
    const text = await res.text();
    let reply: ScriptReply;
    try {
      reply = JSON.parse(text) as ScriptReply;
    } catch {
      return NextResponse.json({ error: "The folder script didn't answer as expected. Check that it's deployed as a web app with access set to Anyone." }, { status: 502 });
    }
    if (!reply.ok || !reply.folderUrl) {
      return NextResponse.json({ error: reply.error || "The folder script couldn't create the folder." }, { status: 502 });
    }

    // Save the link unless the brand already has one.
    if (!(brand as { gdrive_folder_url: string | null }).gdrive_folder_url) {
      await admin.from("brands").update({ gdrive_folder_url: reply.folderUrl }).eq("id", brandId);
    }

    return NextResponse.json({ folderUrl: reply.folderUrl, existed: !!reply.existed, note: reply.note ?? "" });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Something went wrong." }, { status: 500 });
  }
}

// Lets the Add Brand page know whether automatic folder creation is set up.
export async function GET() {
  return NextResponse.json({ configured: !!(process.env.GDRIVE_FOLDER_SCRIPT_URL && process.env.GDRIVE_FOLDER_SCRIPT_SECRET) });
}
