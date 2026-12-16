"use client";

import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/lib/supabaseClient";

// Sales Ops section for the approvers (lib/accessApprovers): Request Access submissions from brand cards. Approve creates the logins
// (same as Add User/s); Decline can include a note. Either way the requester is emailed.

const DARK_TEAL = "#123b52";
const MINT = "#78f5cd";

type Person = { contact_name: string; email: string; role?: string | null; phone?: string | null; website?: string | null; notes?: string | null; is_day_to_day?: boolean };
type Result = { email: string; status: "created" | "linked_existing" | "error"; message?: string };
type AccessRequest = {
  id: string;
  brand_id: string;
  brand_name: string;
  requester_name: string;
  requester_email: string;
  users: Person[];
  status: "pending" | "approved" | "declined";
  decided_by_name: string | null;
  decided_at: string | null;
  decline_reason: string | null;
  results: Result[] | null;
  created_at: string;
};

function fmt(iso: string | null) {
  if (!iso) return "";
  return new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
}

export async function countPendingAccessRequests(): Promise<number> {
  const { count } = await supabase.from("brand_access_requests").select("id", { count: "exact", head: true }).eq("status", "pending");
  return count ?? 0;
}

export default function AccessRequests({ onCountChange }: { onCountChange?: (n: number) => void }) {
  const [rows, setRows] = useState<AccessRequest[]>([]);
  const [showAll, setShowAll] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [declining, setDeclining] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [notice, setNotice] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    setLoading(true);
    let q = supabase.from("brand_access_requests").select("*").order("created_at", { ascending: false }).limit(200);
    if (!showAll) q = q.eq("status", "pending");
    const { data, error: err } = await q;
    if (err) setError(/relation|does not exist|schema cache/i.test(err.message) ? "Access requests aren't set up yet: run the brand_access_requests SQL migration in Supabase." : err.message);
    else setError("");
    setRows((data ?? []) as AccessRequest[]);
    setLoading(false);
    onCountChange?.(await countPendingAccessRequests());
    window.dispatchEvent(new Event("access-requests-changed"));
  }, [showAll, onCountChange]);

  useEffect(() => { void load(); }, [load]);

  async function act(r: AccessRequest, action: "approve" | "decline") {
    setBusy(r.id);
    setNotice((n) => ({ ...n, [r.id]: "" }));
    try {
      const { data: sess } = await supabase.auth.getSession();
      const res = await fetch("/api/brand-access-requests", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${sess.session?.access_token ?? ""}` },
        body: JSON.stringify({ id: r.id, action, reason: action === "decline" ? reason : undefined }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) { setNotice((n) => ({ ...n, [r.id]: json.error ?? "Something went wrong." })); return; }
      setDeclining(null);
      setReason("");
      await load();
    } finally {
      setBusy(null);
    }
  }

  const th = "px-2 h-8 text-left font-semibold whitespace-nowrap";
  const cell = { border: "1px solid var(--border)" };

  return (
    <section className="space-y-4 rounded-xl border border-border bg-card p-4 overflow-hidden">
      <div className="-mx-4 -mt-4 px-4 py-2.5 flex items-center justify-between gap-3" style={{ background: DARK_TEAL, borderBottom: `3px solid ${MINT}` }}>
        <h2 className="text-lg font-semibold text-white">Access Requests</h2>
        <div role="radiogroup" aria-label="Which requests" className="inline-flex overflow-hidden rounded-md text-xs font-semibold" style={{ border: `1px solid ${MINT}` }}>
          {([[false, "Pending"], [true, "All requests"]] as const).map(([all, label]) => (
            <button key={label} type="button" role="radio" aria-checked={showAll === all} onClick={() => setShowAll(all)}
              className="px-2.5 py-1 whitespace-nowrap transition"
              style={showAll === all ? { background: MINT, color: DARK_TEAL } : { background: "transparent", color: MINT }}>
              {label}
            </button>
          ))}
        </div>
      </div>

      {error && <p className="text-sm text-red-600">{error}</p>}
      {loading && rows.length === 0 && !error && <p className="text-sm text-muted-foreground">Loading…</p>}
      {!loading && rows.length === 0 && !error && (
        <p className="text-sm text-muted-foreground">{showAll ? "No access requests yet." : "No pending access requests. 🎉"}</p>
      )}

      {rows.map((r) => (
        <div key={r.id} className="rounded-lg border p-3 space-y-2" style={{ borderLeft: `4px solid ${r.status === "pending" ? "#f59e0b" : r.status === "approved" ? "#10b981" : "#94a3b8"}` }}>
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <a href={`/brands/${r.brand_id}`} className="font-semibold hover:underline">{r.brand_name}</a>
              <div className="text-xs text-muted-foreground">
                Requested by {r.requester_name}{r.requester_email ? ` (${r.requester_email})` : ""} · {fmt(r.created_at)}
              </div>
            </div>
            {r.status === "pending" ? (
              <div className="flex items-center gap-2">
                <button type="button" disabled={busy === r.id} onClick={() => { setDeclining(declining === r.id ? null : r.id); setReason(""); }}
                  className="rounded-md border px-3 py-1 text-xs font-semibold text-muted-foreground hover:text-foreground disabled:opacity-50">
                  Decline
                </button>
                <button type="button" disabled={busy === r.id} onClick={() => act(r, "approve")}
                  className="rounded-md px-3 py-1 text-xs font-semibold text-white disabled:opacity-50" style={{ background: DARK_TEAL }}>
                  {busy === r.id && declining !== r.id ? "Approving…" : "Approve"}
                </button>
              </div>
            ) : (
              <span className="rounded px-2 py-0.5 text-xs font-semibold"
                style={r.status === "approved" ? { background: "rgba(16,185,129,0.12)", color: "#047857" } : { background: "rgba(148,163,184,0.2)", color: "#475569" }}>
                {r.status === "approved" ? "Approved" : "Declined"}{r.decided_by_name ? ` by ${r.decided_by_name}` : ""} · {fmt(r.decided_at)}
              </span>
            )}
          </div>

          <div className="overflow-x-auto rounded-md">
            <table className="text-xs w-full" style={{ borderCollapse: "collapse" }}>
              <thead>
                <tr style={{ background: "#CCFBF1", color: DARK_TEAL }}>
                  {["Name", "Email", "Role", "Phone", "Website", "Notes", "D2D"].map((h) => <th key={h} className={th} style={cell}>{h}</th>)}
                  {r.results && <th className={th} style={cell}>Result</th>}
                </tr>
              </thead>
              <tbody>
                {(r.users ?? []).map((u, i) => {
                  const res = r.results?.find((x) => x.email === u.email.toLowerCase());
                  return (
                    <tr key={i}>
                      <td className="px-2 py-1" style={cell}>{u.contact_name}</td>
                      <td className="px-2 py-1" style={cell}>{u.email}</td>
                      <td className="px-2 py-1" style={cell}>{u.role}</td>
                      <td className="px-2 py-1" style={cell}>{u.phone}</td>
                      <td className="px-2 py-1" style={cell}>{u.website}</td>
                      <td className="px-2 py-1" style={cell}>{u.notes}</td>
                      <td className="px-2 py-1 text-center" style={cell}>{u.is_day_to_day ? "✓" : ""}</td>
                      {r.results && (
                        <td className={`px-2 py-1 ${res?.status === "error" ? "text-red-600" : "text-green-700"}`} style={cell}>
                          {res ? (res.status === "created" ? "Login created" : res.status === "linked_existing" ? "Existing login linked" : res.message) : ""}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {r.status === "declined" && r.decline_reason && <p className="text-xs text-muted-foreground">Note: {r.decline_reason}</p>}

          {declining === r.id && r.status === "pending" && (
            <div className="space-y-2 rounded-md p-2" style={{ background: "var(--accent)" }}>
              <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={2}
                placeholder="Optional note to the requester (included in their email)"
                className="w-full rounded-md border bg-background p-2 text-xs" />
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setDeclining(null)} className="px-3 py-1 text-xs text-muted-foreground hover:text-foreground">Cancel</button>
                <button type="button" disabled={busy === r.id} onClick={() => act(r, "decline")}
                  className="rounded-md bg-red-600 px-3 py-1 text-xs font-semibold text-white disabled:opacity-50">
                  {busy === r.id ? "Declining…" : "Decline request"}
                </button>
              </div>
            </div>
          )}
          {notice[r.id] && <p className="text-xs text-red-600">{notice[r.id]}</p>}
        </div>
      ))}
    </section>
  );
}
