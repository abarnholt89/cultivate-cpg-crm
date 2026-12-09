"use client";

import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabaseClient";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { clearBrandAccessCache } from "@/lib/brandTeamAccess";

// Admin-only Brand Access: tick which client logins can see a brand and who on the team works it.
// Used from the Roster page (Access column) and the brand card (key icon).

type Person = { id: string; name: string; email: string | null; role: string };
type AccessData = {
  clientIds: string[];
  teamIds: string[];
  owners: Record<string, number>;
  allClients: Person[];
  allTeam: Person[];
  lockedIds?: string[]; // always on the team, can't be unticked
  teamTableMissing: boolean;
  teamOnly?: boolean; // "Choose who" (only ticked reps) can see the brand
  modeMissing?: boolean;
};

const DARK_TEAL = "#123b52";
const MINT = "#78f5cd";

async function authHeaders(): Promise<Record<string, string>> {
  const { data } = await supabase.auth.getSession();
  return { "Content-Type": "application/json", Authorization: `Bearer ${data.session?.access_token ?? ""}` };
}

// Loaded data per brand, so reopening is instant; hovering the Access button starts the load early.
const accessCache = new Map<string, Promise<AccessData>>();
export function prefetchBrandAccess(brandId: string): Promise<AccessData> {
  let p = accessCache.get(brandId);
  if (!p) {
    p = (async () => {
      const res = await fetch(`/api/admin/brand-access?brandId=${encodeURIComponent(brandId)}`, { headers: await authHeaders() });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error ?? "Couldn't load access.");
      return json as AccessData;
    })();
    p.catch(() => accessCache.delete(brandId));
    accessCache.set(brandId, p);
  }
  return p;
}

export type AccessSummary = { clients: number; team: number; reps?: number; teamOnly?: boolean };
export async function fetchBrandAccessSummary(): Promise<Record<string, AccessSummary>> {
  const res = await fetch("/api/admin/brand-access", { headers: await authHeaders() });
  const json = await res.json().catch(() => ({}));
  return res.ok ? (json.summary ?? {}) : {};
}

export function BrandAccessPanel({ brandId, brandName, onClose, onSaved }: {
  brandId: string;
  brandName: string;
  onClose: () => void;
  onSaved?: (counts: AccessSummary) => void;
}) {
  const [data, setData] = useState<AccessData | null>(null);
  const [error, setError] = useState("");
  const [clients, setClients] = useState<Set<string>>(new Set());
  const [team, setTeam] = useState<Set<string>>(new Set());
  const [suggested, setSuggested] = useState(false);
  const [teamOnly, setTeamOnly] = useState(false);
  const [clientQ, setClientQ] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      let d: AccessData;
      try { d = await prefetchBrandAccess(brandId); } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "Couldn't load access.");
        return;
      }
      if (cancelled) return;
      setData(d);
      setTeamOnly(!!d.teamOnly);
      setClients(new Set(d.clientIds));
      // No team saved yet: suggest the reps who own this brand's retailers.
      if (d.teamIds.length === 0 && Object.keys(d.owners).length > 0) {
        setTeam(new Set([...Object.keys(d.owners).filter((id) => d.allTeam.some((p) => p.id === id)), ...(d.lockedIds ?? [])]));
        setSuggested(true);
      } else {
        setTeam(new Set([...d.teamIds, ...(d.lockedIds ?? [])]));
      }
    })();
    return () => { cancelled = true; };
  }, [brandId]);

  const toggle = (set: Set<string>, id: string) => { const n = new Set(set); if (n.has(id)) n.delete(id); else n.add(id); return n; };

  const shownClients = useMemo(() => {
    if (!data) return [];
    const q = clientQ.trim().toLowerCase();
    const linked = new Set(data.clientIds);
    return data.allClients
      .filter((p) => linked.has(p.id) || clients.has(p.id) || (q && `${p.name} ${p.email ?? ""}`.toLowerCase().includes(q)))
      .sort((a, b) => Number(clients.has(b.id)) - Number(clients.has(a.id)) || a.name.localeCompare(b.name));
  }, [data, clientQ, clients]);

  const changes = useMemo(() => {
    if (!data) return { addC: [] as Person[], delC: [] as Person[], teamChanged: false, modeChanged: false };
    const was = new Set(data.clientIds);
    const addC = data.allClients.filter((p) => clients.has(p.id) && !was.has(p.id));
    const delC = data.allClients.filter((p) => !clients.has(p.id) && was.has(p.id));
    const wasT = new Set(data.teamIds);
    (data.lockedIds ?? []).forEach((id) => wasT.add(id)); // locked people don't count as a change
    const teamChanged = team.size !== wasT.size || [...team].some((id) => !wasT.has(id));
    const modeChanged = teamOnly !== !!data.teamOnly;
    return { addC, delC, teamChanged, modeChanged };
  }, [data, clients, team, teamOnly]);
  const dirty = changes.addC.length > 0 || changes.delC.length > 0 || changes.teamChanged || changes.modeChanged;
  const tickedReps = data ? data.allTeam.filter((p) => p.role === "rep" && team.has(p.id)) : [];
  // Saving a team hides the brand from reps who aren't on it — flag retailer owners being left off.
  const ownersLeftOff = data && teamOnly
    ? data.allTeam.filter((p) => p.role === "rep" && data.owners[p.id] && !team.has(p.id))
    : [];

  async function save() {
    if (!data) return;
    if (changes.delC.length && !window.confirm(`Remove ${brandName} from ${changes.delC.map((p) => p.name).join(", ")}?\n\nThey won't see this brand in the Hub any more. You can tick them again any time.`)) return;
    setSaving(true);
    setError("");
    try {
      const res = await fetch("/api/admin/brand-access", {
        method: "POST", headers: await authHeaders(),
        body: JSON.stringify({ brandId, clientIds: [...clients], teamIds: [...team], ...(data.modeMissing ? {} : { teamOnly }) }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) { setError(json.error ?? "Couldn't save."); return; }
      accessCache.delete(brandId); // next open shows the saved state
      clearBrandAccessCache();
      onSaved?.({ clients: clients.size, team: team.size, reps: tickedReps.length, teamOnly });
      onClose();
    } finally {
      setSaving(false);
    }
  }

  const row = (p: Person, checked: boolean, onChange: () => void, extra?: React.ReactNode, locked = false) => (
    <label key={p.id} className={`flex items-center gap-2.5 rounded-md px-2 py-1.5 text-sm ${locked ? "cursor-default" : "cursor-pointer hover:bg-black/5"}`}
      title={locked ? "Always on every brand's team" : undefined}>
      <input type="checkbox" className="h-4 w-4 shrink-0 disabled:opacity-60" style={{ accentColor: DARK_TEAL }} checked={checked} disabled={locked} onChange={onChange} />
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium text-foreground">{p.name}</span>
        {p.email && p.email !== p.name && <span className="block truncate text-[11px] text-muted-foreground">{p.email}</span>}
      </span>
      {extra}
    </label>
  );

  return (
    <Sheet open onOpenChange={(o) => { if (!o) onClose(); }}>
      <SheetContent side="right" className="w-full sm:max-w-xl p-0 gap-0 flex flex-col [&>button:last-child]:text-white">
        <SheetHeader className="px-5 py-4" style={{ background: DARK_TEAL }}>
          <SheetTitle className="text-white">Brand Access · {brandName}</SheetTitle>
          <SheetDescription style={{ color: MINT }}>Choose which clients and team members can see this brand.</SheetDescription>
        </SheetHeader>

        {error && <p className="px-5 pt-3 text-sm text-red-600">{error}</p>}
        {!data && !error && (
          <div className="space-y-3 p-5" aria-label="Loading">
            {[0, 1, 2, 3, 4].map((n) => <div key={n} className="h-9 animate-pulse rounded-md" style={{ background: "var(--muted)" }} />)}
          </div>
        )}

        {data && (
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
            {/* Clients */}
            <section className="flex min-h-0 flex-col rounded-lg" style={{ border: "1px solid var(--border)" }}>
              <div className="px-3 py-2" style={{ background: "#CCFBF1", color: DARK_TEAL }}>
                <div className="text-sm font-semibold">Visible to (client logins) · {clients.size}</div>
                <div className="text-[11px]">Ticked clients see this brand when they log in.</div>
              </div>
              <div className="p-2">
                <input type="search" value={clientQ} onChange={(e) => setClientQ(e.target.value)} placeholder="Find a client login to add…"
                  className="h-8 w-full rounded-md px-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#78f5cd]"
                  style={{ border: "1px solid var(--border)", background: "var(--card)" }} />
              </div>
              <div className="max-h-64 overflow-y-auto px-1 pb-2">
                {shownClients.length === 0
                  ? <p className="px-2 py-3 text-xs text-muted-foreground">{clientQ ? "No client logins match." : "No client logins yet. Search above to add one, or use the Add user icon on the brand to create a login."}</p>
                  : shownClients.map((p) => row(p, clients.has(p.id), () => setClients((s) => toggle(s, p.id))))}
              </div>
            </section>

            {/* Team */}
            <section className="flex min-h-0 flex-col rounded-lg" style={{ border: "1px solid var(--border)" }}>
              <div className="flex items-start justify-between gap-2 px-3 py-2" style={{ background: "#CCFBF1", color: DARK_TEAL }}>
                <div>
                  <div className="text-sm font-semibold">Team access · {teamOnly ? `${tickedReps.length} rep${tickedReps.length === 1 ? "" : "s"} chosen` : "everyone"}</div>
                  <div className="text-[11px]">Which reps can see and work this brand. Admins always can.</div>
                </div>
                {teamOnly && <div className="flex shrink-0 items-center gap-1 pt-0.5 text-xs font-semibold">
                  <button type="button" onClick={() => setTeam(new Set(data.allTeam.map((p) => p.id)))}
                    className="rounded px-2 py-0.5 hover:bg-white/60" style={{ border: `1px solid ${DARK_TEAL}` }}>All</button>
                  <button type="button" onClick={() => setTeam(new Set(data.lockedIds ?? []))}
                    className="rounded px-2 py-0.5 hover:bg-white/60" style={{ border: `1px solid ${DARK_TEAL}` }}>None</button>
                </div>}
              </div>
              {data.teamTableMissing && (
                <p className="mx-2 mt-2 rounded-md px-2 py-1.5 text-xs" style={{ background: "#fff7e6", color: "#6b4a00" }}>Run the Brand Access SQL in Supabase before saving the team.</p>
              )}
              {/* Two clear choices: everyone on the team, or only the people ticked below */}
              <div role="radiogroup" aria-label="Team access" className="mx-2 mt-2 grid grid-cols-2 gap-2">
                {([
                  { val: false, title: "All", body: "Every rep can see and work it." },
                  { val: true, title: "🔒 Choose who", body: "Only the reps you tick below." },
                ] as const).map((o) => {
                  const on = teamOnly === o.val;
                  return (
                    <button key={o.title} type="button" role="radio" aria-checked={on} disabled={data.modeMissing}
                      onClick={() => setTeamOnly(o.val)}
                      className="rounded-lg px-3 py-2 text-left transition disabled:opacity-50"
                      style={on
                        ? { background: DARK_TEAL, color: "#fff", border: `2px solid ${DARK_TEAL}` }
                        : { background: "var(--card)", color: DARK_TEAL, border: "2px solid var(--border)" }}>
                      <div className="text-sm font-semibold">{o.title}</div>
                      <div className="text-[11px]" style={{ color: on ? MINT : "var(--muted-foreground)" }}>{o.body}</div>
                    </button>
                  );
                })}
              </div>
              <p className="mx-2 mt-1.5 text-[11px] text-muted-foreground">
                {data.modeMissing ? "Run the Brand Access switch SQL in Supabase to use this."
                  : teamOnly
                    ? tickedReps.length
                      ? `Only ${tickedReps.map((p) => p.name).join(", ")} (and admins) will see it.`
                      : "No reps are ticked yet, so only admins will see it."
                    : "Everyone on the team has access."}
              </p>
              {ownersLeftOff.length > 0 && (
                <div className="mx-2 mt-2 rounded-md px-2 py-1.5 text-xs" style={{ background: "#fff7e6", border: "1px solid #f5d18a", color: "#6b4a00" }}>
                  <b>{ownersLeftOff.map((p) => `${p.name} (owns ${data.owners[p.id]})`).join(", ")}</b>{" "}
                  own{ownersLeftOff.length === 1 ? "s" : ""} retailers for this brand but {ownersLeftOff.length === 1 ? "isn't" : "aren't"} ticked, so they&apos;ll lose access.{" "}
                  <button type="button" className="font-semibold underline" onClick={() => setTeam((s) => new Set([...s, ...ownersLeftOff.map((p) => p.id)]))}>
                    Add {ownersLeftOff.length === 1 ? "them" : "them all"}
                  </button>
                </div>
              )}
              {teamOnly && suggested && (
                <p className="mx-2 mt-2 rounded-md px-2 py-1.5 text-xs" style={{ background: "#f1faf7", color: DARK_TEAL }}>
                  Suggested from who owns this brand&apos;s retailers. Click Save to keep it.
                </p>
              )}
              {teamOnly && <div className="px-1 py-2">
                {data.allTeam
                  .slice()
                  .sort((a, b) => Number((data.lockedIds ?? []).includes(b.id)) - Number((data.lockedIds ?? []).includes(a.id)))
                  .map((p) => {
                    const locked = (data.lockedIds ?? []).includes(p.id);
                    return row(p, locked || team.has(p.id), () => { if (!locked) setTeam((s) => toggle(s, p.id)); },
                      <span className="flex shrink-0 items-center gap-1">
                        {locked && <span className="rounded-full px-1.5 py-px text-[10px] font-semibold" style={{ background: DARK_TEAL, color: MINT }}>Always on the team</span>}
                        {data.owners[p.id] ? <span className="rounded-full px-1.5 py-px text-[10px] font-semibold" style={{ background: "#e3f8f0", color: DARK_TEAL }}>owns {data.owners[p.id]} retailer{data.owners[p.id] === 1 ? "" : "s"}</span> : null}
                        <span className="rounded px-1 text-[10px] uppercase text-muted-foreground">{p.role}</span>
                      </span>, locked);
                  })}
              </div>}
              {!teamOnly && <div className="pb-2" />}
            </section>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3" style={{ borderTop: "1px solid var(--border)" }}>
          <p className="text-xs text-muted-foreground">
            {!dirty ? "No changes." : [
              changes.addC.length ? `${changes.addC.length} client${changes.addC.length === 1 ? "" : "s"} added` : "",
              changes.delC.length ? `${changes.delC.length} client${changes.delC.length === 1 ? "" : "s"} removed` : "",
              changes.teamChanged ? "team updated" : "",
              changes.modeChanged ? (teamOnly ? "now only chosen reps" : "now everyone") : "",
            ].filter(Boolean).join(" · ")}
          </p>
          <div className="flex gap-2">
            <button type="button" onClick={onClose} className="rounded-lg px-3 py-1.5 text-sm text-muted-foreground hover:text-foreground">Cancel</button>
            <button type="button" onClick={save} disabled={!data || saving || !dirty}
              className="rounded-lg px-4 py-1.5 text-sm font-semibold disabled:opacity-50" style={{ background: DARK_TEAL, color: "#fff" }}>
              {saving ? "Saving…" : "Save"}
            </button>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}

// Key icon beside the brand name (admins): opens Brand Access.
export function BrandAccessButton({ brandId, brandName }: { brandId: string; brandName: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} aria-label="Brand access"
        onMouseEnter={() => { prefetchBrandAccess(brandId).catch(() => {}); }}
        className="group relative flex h-7 w-7 shrink-0 items-center justify-center rounded-md transition hover:opacity-90"
        style={{ background: "rgba(255,255,255,0.12)", color: MINT }}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="8" cy="15" r="4" /><path d="m10.8 12.2 8.2-8.2M17 6l2 2M14 9l2 2" />
        </svg>
        <span role="tooltip" className="pointer-events-none absolute left-1/2 bottom-full z-40 mb-1.5 -translate-x-1/2 whitespace-nowrap rounded-md px-2 py-1 text-xs font-semibold opacity-0 shadow-lg transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100" style={{ background: "#fff", color: "#123b52", border: "1px solid #78f5cd" }}>Brand access</span>
      </button>
      {open && <BrandAccessPanel brandId={brandId} brandName={brandName} onClose={() => setOpen(false)} />}
    </>
  );
}
