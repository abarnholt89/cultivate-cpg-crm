"use client";

import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabaseClient";

// Brand Access (Hub-level): a brand with a saved team (brand_team) is only shown to the reps on it.
// Brands with no team saved stay open to everyone. Admins and clients are never affected here.
// This hides brands in the Hub; it is not a database lock.

let cached: { uid: string; blocked: Set<string>; at: number } | null = null;
const TTL_MS = 60_000;

/** Brand ids the signed-in rep can't see. Empty for admins, clients and brands with no team saved. */
export async function getBlockedBrandIds(): Promise<Set<string>> {
  // getSession reads the local session (no network round trip), so this stays quick.
  const { data: sess } = await supabase.auth.getSession();
  const uid = sess?.session?.user?.id;
  if (!uid) return new Set();
  if (cached && cached.uid === uid && Date.now() - cached.at < TTL_MS) return cached.blocked;

  const { data: prof } = await supabase.from("profiles").select("role").eq("id", uid).maybeSingle();
  if ((prof as { role: string | null } | null)?.role !== "rep") {
    cached = { uid, blocked: new Set(), at: Date.now() };
    return cached.blocked;
  }
  const [{ data, error }, { data: admins }] = await Promise.all([
    supabase.from("brand_team").select("brand_id,user_id"),
    supabase.from("profiles").select("id").eq("role", "admin"),
  ]);
  if (error) return new Set(); // table missing / not readable: hide nothing
  // Admins always have access, so a brand only counts as restricted when reps are on its team.
  const adminIds = new Set(((admins ?? []) as { id: string }[]).map((a) => a.id));
  const withTeam = new Set<string>();
  const mine = new Set<string>();
  for (const r of (data ?? []) as { brand_id: string; user_id: string }[]) {
    if (adminIds.has(r.user_id)) continue;
    withTeam.add(r.brand_id);
    if (r.user_id === uid) mine.add(r.brand_id);
  }
  const blocked = new Set([...withTeam].filter((b) => !mine.has(b)));
  cached = { uid, blocked, at: Date.now() };
  return blocked;
}

/** Call after saving a brand's team so the next check is fresh. */
export function clearBrandAccessCache() {
  cached = null;
}

/** React hook: blocked brand ids (null while loading). */
export function useBlockedBrandIds(): Set<string> | null {
  const [blocked, setBlocked] = useState<Set<string> | null>(null);
  useEffect(() => {
    let cancelled = false;
    getBlockedBrandIds().then((b) => { if (!cancelled) setBlocked(b); });
    return () => { cancelled = true; };
  }, []);
  return blocked;
}

/** Keep only rows whose brand the rep may see. */
export function withoutBlocked<T extends { brand_id?: string | null }>(rows: T[], blocked: Set<string> | null | undefined): T[] {
  if (!blocked || blocked.size === 0) return rows;
  return rows.filter((r) => !r.brand_id || !blocked.has(r.brand_id));
}
