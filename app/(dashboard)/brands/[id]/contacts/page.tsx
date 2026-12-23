"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { supabase } from "@/lib/supabaseClient";
import { useViewAsClient, effectiveRole } from "@/lib/viewAsClient";

// Brand > Contacts (team only): everyone on the Contacts page for this brand, plus
// (admins) the brand's Hub logins. A contact whose email has a login gets a "Hub login"
// badge; a login with no contact row is listed as "Login only".

type Contact = {
  id: string;
  contact_name: string | null;
  role: string | null;
  email: string | null;
  phone: string | null;
  website: string | null;
  notes: string | null;
  is_day_to_day: boolean | null;
};

type Login = { id: string; name: string; email: string | null };

type Row = {
  key: string;
  name: string;
  role: string;
  email: string;
  phone: string;
  website: string;
  notes: string;
  d2d: boolean;
  login: boolean;
  loginOnly: boolean;
};

const norm = (v: string | null | undefined) => (v ?? "").trim().toLowerCase();

export default function BrandContactsPage() {
  const params = useParams();
  const idParam = params?.id;
  const brandId = (Array.isArray(idParam) ? idParam[0] : idParam) ?? "";

  const [realRole, setRealRole] = useState<string | null>(null);
  const [viewAsClient] = useViewAsClient();
  const role = effectiveRole(realRole, viewAsClient);
  const [contacts, setContacts] = useState<Contact[] | null>(null);
  const [logins, setLogins] = useState<Login[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!brandId) return;
    let cancelled = false;
    (async () => {
      const { data: { session } } = await supabase.auth.getSession();
      const uid = session?.user?.id;
      if (!uid) return;
      const { data: prof } = await supabase.from("profiles").select("role").eq("id", uid).maybeSingle();
      const r = ((prof as { role: string | null } | null)?.role) ?? "client";
      if (cancelled) return;
      setRealRole(r);
      if (r !== "admin" && r !== "rep") return;

      const { data, error: err } = await supabase
        .from("brand_contacts")
        .select("id,contact_name,role,email,phone,website,notes,is_day_to_day")
        .eq("brand_id", brandId)
        .order("contact_name", { ascending: true, nullsFirst: false });
      if (cancelled) return;
      if (err) setError(err.message);
      setContacts((data as Contact[]) ?? []);

      // Hub logins: admin-only server route (brand_users isn't readable in the browser).
      if (r === "admin") {
        try {
          const res = await fetch(`/api/brand-users/clients?brandId=${encodeURIComponent(brandId)}`, {
            headers: { Authorization: `Bearer ${session?.access_token ?? ""}` },
          });
          const body = await res.json();
          if (!cancelled) setLogins(res.ok ? ((body.clients as Login[]) ?? []) : []);
        } catch {
          if (!cancelled) setLogins([]);
        }
      } else {
        setLogins([]);
      }
    })();
    return () => { cancelled = true; };
  }, [brandId]);

  const rows = useMemo<Row[]>(() => {
    const list = contacts ?? [];
    const loginEmails = new Set((logins ?? []).map((l) => norm(l.email)).filter(Boolean));
    const contactEmails = new Set(list.map((c) => norm(c.email)).filter(Boolean));
    const contactNames = new Set(list.map((c) => norm(c.contact_name)).filter(Boolean));
    const out: Row[] = list.map((c) => ({
      key: c.id,
      name: c.contact_name ?? "",
      role: c.role ?? "",
      email: c.email ?? "",
      phone: c.phone ?? "",
      website: c.website ?? "",
      notes: c.notes ?? "",
      d2d: !!c.is_day_to_day,
      login: !!c.email && loginEmails.has(norm(c.email)),
      loginOnly: false,
    }));
    for (const l of logins ?? []) {
      if (l.email ? contactEmails.has(norm(l.email)) : contactNames.has(norm(l.name))) continue;
      out.push({ key: `login-${l.id}`, name: l.name, role: "", email: l.email ?? "", phone: "", website: "", notes: "", d2d: false, login: true, loginOnly: true });
    }
    // Day-to-day first, then by name.
    return out.sort((a, b) => Number(b.d2d) - Number(a.d2d) || a.name.localeCompare(b.name));
  }, [contacts, logins]);

  if (realRole === null) return <p className="text-sm text-muted-foreground">Loading…</p>;
  if (role !== "admin" && role !== "rep") {
    return <p className="text-sm text-muted-foreground">Contacts are only visible to the Cultivate team.</p>;
  }

  const th = "px-3 py-2.5 text-left text-xs font-semibold uppercase tracking-wide whitespace-nowrap";
  const loading = contacts === null || logins === null;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="text-lg font-semibold" style={{ color: "#123b52" }}>Contacts</h2>
        {!loading && <span className="text-xs text-muted-foreground">{rows.length} {rows.length === 1 ? "person" : "people"}</span>}
        <Link href="/admin/contacts" className="ml-auto text-sm underline" style={{ color: "#123b52" }}>
          Add or edit on the Contacts page →
        </Link>
      </div>

      {error && <p className="text-sm text-red-600">{error}</p>}

      {loading ? (
        <p className="text-sm text-muted-foreground">Loading contacts…</p>
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">No contacts for this brand yet.</p>
      ) : (
        <div className="overflow-auto rounded-xl" style={{ border: "2px solid #123b52", maxHeight: "70vh" }}>
          <table className="w-full text-sm [&_td+td]:border-l [&_td+td]:border-[#e2e8f0] [&_th+th]:border-l [&_th+th]:border-white/15">
            <thead className="sticky top-0 z-10">
              <tr style={{ background: "#123b52", color: "#fff" }}>
                <th className={th}>Name</th>
                <th className={th}>Role</th>
                <th className={th}>Email</th>
                <th className={th}>Phone</th>
                <th className={th}>Website</th>
                <th className={th}>Notes</th>
                <th className={th} title="Day-to-day contact">D2D</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={r.key} className={`transition-colors hover:bg-[#e6f7f3] ${i % 2 ? "bg-[#f8fafc]" : "bg-white"}`} style={{ borderBottom: "1px solid #e2e8f0" }}>
                  <td className="px-3 py-2 align-middle">
                    <span className="font-semibold" style={{ color: "#123b52" }}>{r.name || "—"}</span>
                    {r.login && (
                      <span className="ml-2 whitespace-nowrap rounded px-1.5 py-0.5 text-[10px] font-bold uppercase"
                        style={{ background: "#e3f8f0", color: "#123b52", border: "1px solid #b8ead8" }}
                        title={r.loginOnly ? "Has a Hub login but isn't on the Contacts page" : "Has a Hub login"}>
                        {r.loginOnly ? "Login only" : "Hub login"}
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2 align-middle text-muted-foreground">{r.role || "—"}</td>
                  <td className="px-3 py-2 align-middle">
                    {r.email ? <a href={`mailto:${r.email}`} className="underline-offset-2 hover:underline" style={{ color: "#123b52" }}>{r.email}</a> : "—"}
                  </td>
                  <td className="px-3 py-2 align-middle whitespace-nowrap">{r.phone || "—"}</td>
                  <td className="px-3 py-2 align-middle">
                    {r.website ? (
                      <a href={/^https?:\/\//i.test(r.website) ? r.website : `https://${r.website}`} target="_blank" rel="noopener noreferrer"
                        className="underline-offset-2 hover:underline" style={{ color: "#123b52" }}>{r.website}</a>
                    ) : "—"}
                  </td>
                  <td className="px-3 py-2 align-middle text-muted-foreground">{r.notes || "—"}</td>
                  <td className="px-3 py-2 align-middle">{r.d2d ? <span className="font-semibold" style={{ color: "#123b52" }}>Yes</span> : <span className="text-muted-foreground">—</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
