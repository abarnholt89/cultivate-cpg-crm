"use client";

import { useViewAsClient } from "@/lib/viewAsClient";

// Admin | Client switch shown next to the brand name on brand pages (admins only).
export default function ViewAsToggle({ realRole }: { realRole: string | null }) {
  const [viewAsClient, setViewAsClient] = useViewAsClient();
  if (realRole !== "admin") return null;

  const opt = (label: string, active: boolean, onClick: () => void) => (
    <button
      type="button"
      role="radio"
      aria-checked={active}
      onClick={onClick}
      className="rounded-full px-3 py-1 text-xs font-semibold transition-colors"
      style={active ? { background: "#123b52", color: "#78f5cd" } : { background: "transparent", color: "#334155" }}
    >
      {label}
    </button>
  );

  return (
    <div
      role="radiogroup"
      aria-label="View page as"
      title="See this brand's pages the way the client sees them"
      className="inline-flex shrink-0 items-center gap-0.5 rounded-full p-0.5 align-middle"
      style={{ background: "#e2e8f0", border: "1px solid #c9d4dc" }}
    >
      {opt("Admin", !viewAsClient, () => setViewAsClient(false))}
      {opt("Client", viewAsClient, () => setViewAsClient(true))}
    </div>
  );
}
