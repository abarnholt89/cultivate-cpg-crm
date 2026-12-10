"use client";

import { useEffect, useState } from "react";

// "Cost of Business" for one brand × retailer: a free notepad on the retailer card.
// The empty box shows a grey guide of what to write. Team edits; clients read.

const DARK_TEAL = "#123b52";
const MINT = "#78f5cd";

// One-line guide shown in the empty box.
export const COB_GUIDE = "e.g. Stores, Type, States in, Review, Distribution, Cost, Competitors, Data driven (Y/N), Adoption, Halo Effect (Y/N)";

/** Notepad box. `onSave` left out = read only (clients). onSave returns an error message or null. */
export function CostOfBusinessBox({
  value,
  onSave,
  editedAt,
  editedBy,
}: {
  value: string | null | undefined;
  onSave?: (next: string) => Promise<string | null>;
  editedAt?: string | null; // "Last edited …"
  editedBy?: string | null; // "… by …"
}) {
  const saved = value ?? "";
  const [draft, setDraft] = useState(saved);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState("");

  // Follow the saved value when it changes (e.g. after loading).
  useEffect(() => {
    const t = setTimeout(() => setDraft(saved), 0);
    return () => clearTimeout(t);
  }, [saved]);

  const dirty = draft !== saved;

  async function save() {
    if (!onSave || !dirty) return;
    setSaving(true);
    setMsg("");
    const err = await onSave(draft);
    setSaving(false);
    setMsg(err ? err : "Saved");
    if (!err) setTimeout(() => setMsg(""), 2000);
  }

  return (
    <div data-tour="rc-cob" className="rounded-xl p-3 space-y-2 min-w-0" style={{ border: "1px solid var(--border)" }}>
      <div className="flex items-center justify-between gap-2">
        <div className="text-sm font-semibold" style={{ color: "var(--foreground)" }}>Cost of Business</div>
        {onSave && (
          <div className="flex items-center gap-2">
            {msg && <span className={`text-[11px] ${msg === "Saved" ? "text-muted-foreground" : "text-red-600"}`}>{msg === "Saved" ? "✓ Saved" : msg}</span>}
            {dirty && (
              <button type="button" onClick={save} disabled={saving}
                className="rounded-md px-2.5 py-1 text-xs font-semibold transition hover:opacity-85 disabled:opacity-50"
                style={{ background: DARK_TEAL, color: MINT }}>
                {saving ? "Saving…" : "Save"}
              </button>
            )}
          </div>
        )}
      </div>
      {onSave ? (
        <textarea
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void save(); } }}
          placeholder={COB_GUIDE}
          rows={3}
          className="w-full resize-y rounded-lg px-3 py-2 text-sm leading-relaxed focus:outline-none focus:ring-2 focus:ring-[#78f5cd]"
          style={{ border: "1px solid var(--border)", background: "var(--card)", color: "var(--foreground)" }}
        />
      ) : saved.trim() ? (
        <p className="whitespace-pre-wrap break-words text-sm leading-relaxed" style={{ color: "var(--foreground)" }}>{saved}</p>
      ) : (
        <p className="px-1 py-2 text-xs text-muted-foreground">Nothing added yet.</p>
      )}
      {editedAt && (saved.trim() || onSave) && (
        <p className="text-[11px] text-muted-foreground">
          Last edited {new Date(editedAt).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}
          {editedBy ? ` by ${editedBy}` : ""}
        </p>
      )}
    </div>
  );
}
