"use client";

import { useState } from "react";
import { supabase } from "@/lib/supabaseClient";

// A brand's name with a pencil to rename it (admins only). Saves to brands.name.
// onDark: white text for dark headers (the All Brands side panel).
export default function BrandNameEditor({
  brandId,
  name,
  canEdit,
  onSaved,
  className = "text-3xl font-bold",
  onDark = false,
}: {
  brandId: string;
  name: string;
  canEdit: boolean;
  onSaved: (newName: string) => void;
  className?: string;
  onDark?: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(name);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  function start() {
    setDraft(name);
    setError("");
    setEditing(true);
  }

  async function save() {
    const next = draft.trim();
    if (!next) { setError("Brand name can't be empty."); return; }
    if (next === name) { setEditing(false); return; }
    setSaving(true);
    setError("");
    const { error: err } = await supabase.from("brands").update({ name: next }).eq("id", brandId);
    setSaving(false);
    if (err) {
      setError(err.message.toLowerCase().includes("duplicate") ? "Another brand already has that name." : err.message);
      return;
    }
    onSaved(next);
    setEditing(false);
  }

  if (editing) {
    return (
      <div className="space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <input
            autoFocus
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") save();
              if (e.key === "Escape") setEditing(false);
            }}
            aria-label="Brand name"
            className={`${className} rounded-md px-2 py-0.5 min-w-0 focus:outline-none`}
            style={{ border: "2px solid #78f5cd", background: "#fff", color: "#123b52", width: `${Math.max(draft.length, 8) + 2}ch`, maxWidth: "100%" }}
          />
          <button
            type="button"
            onClick={save}
            disabled={saving}
            className="rounded-md px-3 py-1 text-xs font-semibold disabled:opacity-50"
            style={{ background: onDark ? "#78f5cd" : "#123b52", color: onDark ? "#123b52" : "#fff" }}
          >
            {saving ? "Saving…" : "Save"}
          </button>
          <button
            type="button"
            onClick={() => setEditing(false)}
            className="rounded-md px-3 py-1 text-xs font-medium"
            style={{ border: `1px solid ${onDark ? "rgba(255,255,255,0.4)" : "#c9d4dc"}`, color: onDark ? "#fff" : "#334155" }}
          >
            Cancel
          </button>
        </div>
        {error && <p className={`text-xs ${onDark ? "text-red-200" : "text-red-600"}`}>{error}</p>}
      </div>
    );
  }

  return (
    <span className="inline-flex items-center gap-2 min-w-0">
      <span className={className} style={onDark ? { color: "#fff" } : undefined}>{name}</span>
      {canEdit && (
        <button
          type="button"
          onClick={start}
          title="Edit brand name"
          aria-label="Edit brand name"
          className="shrink-0 rounded-md p-1 transition hover:opacity-100 opacity-60"
          style={{ color: onDark ? "#78f5cd" : "#123b52" }}
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M12 20h9" />
            <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
          </svg>
        </button>
      )}
    </span>
  );
}
