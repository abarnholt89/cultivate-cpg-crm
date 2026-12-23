"use client";

import { useState } from "react";
import { createPortal } from "react-dom";
import { supabase } from "@/lib/supabaseClient";

// Admin-only "add user" icon beside the brand name. Opens the same Add User/s sheet as the
// Add Brand page: each person becomes a brand contact and gets a client login linked to this
// brand, with the default temporary password (set by the server, TempPass123! unless changed).
// mode="request": the "Request Access" button anyone on the brand sees. Same table, but it
// sends a request that Zyrah or Siobhan approves from Sales Ops (Access Requests).

type UserRow = { contact_name: string; role: string; email: string; phone: string; is_day_to_day: boolean; website: string; notes: string };
type UserResult = { email: string; status: "created" | "linked_existing" | "error"; message?: string };

const emptyUser = (): UserRow => ({ contact_name: "", role: "", email: "", phone: "", is_day_to_day: false, website: "", notes: "" });
const isBlankUser = (u: UserRow) =>
  !u.contact_name.trim() && !u.email.trim() && !u.role.trim() && !u.phone.trim() && !u.website.trim() && !u.notes.trim();
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const USER_FIELDS: { key: Exclude<keyof UserRow, "is_day_to_day">; label: string; type: string; required?: boolean }[] = [
  { key: "contact_name", label: "Name", type: "text", required: true },
  { key: "email", label: "Email", type: "email", required: true },
  { key: "role", label: "Role", type: "text" },
  { key: "phone", label: "Phone", type: "tel" },
  { key: "website", label: "Website", type: "url" },
  { key: "notes", label: "Notes", type: "text" },
];

export default function AddBrandUsersButton({ brandId, brandName, mode = "add" }: { brandId: string; brandName: string; mode?: "add" | "request" }) {
  const isRequest = mode === "request";
  const [sent, setSent] = useState(false);
  const [open, setOpen] = useState(false);
  const [users, setUsers] = useState<UserRow[]>([emptyUser()]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [results, setResults] = useState<UserResult[] | null>(null);

  function close() {
    setOpen(false);
    setUsers([emptyUser()]);
    setError("");
    setResults(null);
    setSent(false);
  }

  function setField<K extends keyof UserRow>(i: number, key: K, value: UserRow[K]) {
    setUsers((prev) => prev.map((u, idx) => (idx === i ? { ...u, [key]: value } : u)));
  }

  async function save() {
    setError("");
    const toAdd = users.filter((u) => !isBlankUser(u));
    if (toAdd.length === 0) { setError("Add at least one person."); return; }
    const bad = toAdd.find((u) => !u.contact_name.trim() || !EMAIL_RE.test(u.email.trim()));
    if (bad) { setError("Each person needs a name and a valid email."); return; }
    setSaving(true);
    try {
      const { data: sess } = await supabase.auth.getSession();
      const res = await fetch(isRequest ? "/api/brand-access-requests" : "/api/brand-users/create", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${sess.session?.access_token ?? ""}` },
        body: JSON.stringify({ brandId, users: toAdd }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) { setError(json.error ?? res.statusText); return; }
      if (isRequest) { setSent(true); return; }
      setResults((json.results ?? []) as UserResult[]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Network error");
    } finally {
      setSaving(false);
    }
  }

  const cellBorder = "1px solid var(--border)";

  return (
    <>
      {isRequest ? (
        <button
          type="button"
          data-tour="brand-request-access"
          onClick={() => setOpen(true)}
          className="flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2.5 text-xs font-semibold transition hover:opacity-90"
          style={{ background: "rgba(255,255,255,0.12)", color: "#78f5cd", border: "1px solid rgba(120,245,205,0.5)" }}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="9" cy="8" r="4" /><path d="M2 21a7 7 0 0 1 14 0" /><path d="M19 8v6M16 11h6" />
          </svg>
          Request Access
        </button>
      ) : (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label="Add user"
          className="group relative flex h-7 w-7 shrink-0 items-center justify-center rounded-md transition hover:opacity-90"
          style={{ background: "rgba(255,255,255,0.12)", color: "#78f5cd" }}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="9" cy="8" r="4" /><path d="M2 21a7 7 0 0 1 14 0" /><path d="M19 8v6M16 11h6" />
          </svg>
          <span role="tooltip" className="pointer-events-none absolute left-1/2 bottom-full z-40 mb-1.5 -translate-x-1/2 whitespace-nowrap rounded-md px-2 py-1 text-xs font-semibold opacity-0 shadow-lg transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100" style={{ background: "#fff", color: "#123b52", border: "1px solid #78f5cd" }}>Add user</span>
        </button>
      )}

      {/* Drawn on document.body: inside the brand card (which brightens on hover on All Brands)
          the overlay was pinned to the card instead of the screen and jumped around. */}
      {open && createPortal(
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          // Close only on a press that starts on the backdrop, so dragging out of a field doesn't close it.
          onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
          <div className="w-full max-w-4xl max-h-[90vh] overflow-y-auto space-y-3 rounded-xl border bg-background p-5 text-foreground shadow-xl">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold">{isRequest ? "Request Access" : "Add User/s"}{brandName ? ` ${isRequest ? "for" : "to"} ${brandName}` : ""}</h2>
              <button type="button" onClick={close} aria-label="Close" className="text-muted-foreground hover:text-foreground">✕</button>
            </div>
            {isRequest ? (
              <p className="text-xs text-muted-foreground">
                List the people who need access to {brandName || "this brand"} in The HUB. Your request goes to the Cultivate
                team for approval, and you&apos;ll get an email once it&apos;s reviewed.
              </p>
            ) : (
            <p className="text-xs text-muted-foreground">
              Each person is added as a brand contact and gets a client login (Name + Email) with the temporary
              password <span className="font-mono">TempPass123!</span>. Ask them to change it after signing in.
              Someone who already has a login is just linked to this brand.
            </p>
            )}

            {sent ? (
              <div className="rounded-lg px-4 py-3 text-sm" style={{ background: "rgba(16,185,129,0.08)", borderLeft: "4px solid #10b981" }}>
                <p className="font-semibold">Request sent, thanks!</p>
                <p className="mt-1 text-muted-foreground">The Cultivate team will review it. We&apos;ve emailed you a copy, and you&apos;ll get another email once it&apos;s approved.</p>
              </div>
            ) : (

            <div className="overflow-x-auto rounded-lg border">
              <table className="text-xs w-full" style={{ borderCollapse: "collapse", minWidth: "max-content" }}>
                <thead>
                  <tr style={{ background: "#CCFBF1" }}>
                    {USER_FIELDS.map((f) => (
                      <th key={f.key} className="px-2 h-8 text-left font-semibold whitespace-nowrap"
                        style={{ border: cellBorder, color: "#123b52", minWidth: f.key === "notes" ? 180 : f.key === "email" ? 170 : 120 }}>
                        {f.label}{f.required && <span className="text-red-600"> *</span>}
                      </th>
                    ))}
                    <th className="px-2 h-8 font-semibold" style={{ border: cellBorder, color: "#123b52" }} title="Day-to-day contact">D2D</th>
                    <th className="w-8" style={{ border: cellBorder }} />
                  </tr>
                </thead>
                <tbody>
                  {users.map((u, i) => (
                    <tr key={i}>
                      {USER_FIELDS.map((f) => (
                        <td key={f.key} className="p-0" style={{ border: cellBorder }}>
                          <input
                            type={f.type}
                            className="w-full h-8 px-2 text-xs bg-transparent outline-none focus:ring-2 focus:ring-inset focus:ring-teal-500"
                            value={u[f.key]}
                            onChange={(e) => setField(i, f.key, e.target.value)}
                            disabled={results !== null}
                          />
                        </td>
                      ))}
                      <td className="text-center" style={{ border: cellBorder }}>
                        <input type="checkbox" checked={u.is_day_to_day} onChange={(e) => setField(i, "is_day_to_day", e.target.checked)} disabled={results !== null} />
                      </td>
                      <td className="text-center" style={{ border: cellBorder }}>
                        <button type="button" title="Remove row" className="text-muted-foreground hover:text-red-600" disabled={results !== null}
                          onClick={() => setUsers((prev) => (prev.length > 1 ? prev.filter((_, idx) => idx !== i) : [emptyUser()]))}>
                          ×
                        </button>
                      </td>
                    </tr>
                  ))}
                  {results === null && (
                    <tr>
                      <td colSpan={USER_FIELDS.length + 2} className="p-0" style={{ border: cellBorder }}>
                        <button type="button" title="Add row" onClick={() => setUsers((prev) => [...prev, emptyUser()])}
                          className="w-full h-8 text-left px-2 text-sm text-muted-foreground hover:text-foreground hover:bg-secondary">
                          +
                        </button>
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            )}

            {results && (
              <ul className="text-sm space-y-1">
                {results.map((r) => (
                  <li key={r.email} className={r.status === "error" ? "text-red-600" : "text-green-700"}>
                    {r.email}: {r.status === "created" ? "login created" : r.status === "linked_existing" ? "existing login linked" : r.message}
                  </li>
                ))}
              </ul>
            )}
            {error && <p className="text-sm text-red-600">{error}</p>}

            <div className="flex justify-end gap-2 pt-1">
              {results === null && !sent ? (
                <>
                  <button type="button" onClick={close} className="px-3 py-1.5 rounded-lg text-sm text-muted-foreground hover:text-foreground">Cancel</button>
                  <button type="button" onClick={save} disabled={saving}
                    className="px-4 py-1.5 rounded-lg text-sm font-semibold disabled:opacity-50" style={{ background: "#123b52", color: "#fff" }}>
                    {saving ? (isRequest ? "Sending…" : "Adding…") : (isRequest ? "Send Request" : "Add Users")}
                  </button>
                </>
              ) : (
                <button type="button" onClick={close} className="px-4 py-1.5 rounded-lg text-sm font-semibold" style={{ background: "#123b52", color: "#fff" }}>Done</button>
              )}
            </div>
          </div>
        </div>,
        document.body
      )}
    </>
  );
}
