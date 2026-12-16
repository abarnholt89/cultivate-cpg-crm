"use client";

import { useState } from "react";
import { supabase } from "@/lib/supabaseClient";

const DARK_TEAL = "#123b52";

export const REQUEST_UPDATE_TEMPLATE =
  "Hi Cultivate Team!\n\nWe've made updates to our Price Spec Sheet. Please reflect those changes in The HUB as soon as you can.\n\nThanks!";

// "Request an Update": opens a pre-written message the brand can send as is (or edit),
// which emails the Cultivate team via /api/request-product-update.
export default function RequestUpdateButton({ brandId }: { brandId: string }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(REQUEST_UPDATE_TEMPLATE);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);

  function openBox() {
    setText(REQUEST_UPDATE_TEMPLATE);
    setError("");
    setSent(false);
    setOpen(true);
  }

  async function send() {
    if (!text.trim()) return;
    setSending(true);
    setError("");
    try {
      const { data: sess } = await supabase.auth.getSession();
      const res = await fetch("/api/request-product-update", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${sess.session?.access_token ?? ""}` },
        body: JSON.stringify({ brand_id: brandId, message: text }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.error || "Couldn't send. Please try again.");
      setSent(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't send. Please try again.");
    } finally {
      setSending(false);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={openBox}
        className="shrink-0 rounded-md px-3 py-1.5 text-xs font-semibold text-white hover:opacity-90"
        style={{ background: DARK_TEAL }}
      >
        Request an Update
      </button>

      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => !sending && setOpen(false)}>
          <div className="w-full max-w-md rounded-xl bg-card p-5 shadow-xl" style={{ border: `2px solid ${DARK_TEAL}` }} onClick={(e) => e.stopPropagation()}>
            {sent ? (
              <>
                <h2 className="text-base font-semibold text-foreground">Sent, thanks!</h2>
                <p className="mt-2 text-sm text-muted-foreground">The Cultivate team got your request and will update The HUB soon.</p>
                <div className="mt-4 flex justify-end">
                  <button type="button" onClick={() => setOpen(false)} className="rounded-md px-3 py-1.5 text-sm font-semibold text-white" style={{ background: DARK_TEAL }}>Close</button>
                </div>
              </>
            ) : (
              <>
                <h2 className="text-base font-semibold text-foreground">Request an Update</h2>
                <p className="mt-1 text-xs text-muted-foreground">This message will be emailed to the Cultivate team. Send it as is, or add details.</p>
                <textarea
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  rows={7}
                  className="mt-3 w-full rounded-md border bg-background p-2 text-sm text-foreground"
                  style={{ borderColor: "var(--border)" }}
                />
                {error && <p className="mt-2 text-xs text-red-600">{error}</p>}
                <div className="mt-4 flex justify-end gap-2">
                  <button type="button" onClick={() => setOpen(false)} disabled={sending} className="rounded-md border px-3 py-1.5 text-sm" style={{ borderColor: "var(--border)" }}>Cancel</button>
                  <button type="button" onClick={send} disabled={sending || !text.trim()} className="rounded-md px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-60" style={{ background: DARK_TEAL }}>
                    {sending ? "Sending…" : "Send"}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}
