"use client";

import { useCallback, useEffect, useLayoutEffect, useState } from "react";

// Lightweight guided tour: dims the page, spotlights one element at a time
// (found by its data-tour="…" attribute) and shows a small card with Back / Next / Skip.
// A step whose element isn't on screen (e.g. collapsed phone menu) shows as a centred card.
// Loaded only when someone starts the tour, so it adds nothing to normal page loads.

export type TourStep = {
  target?: string; // data-tour value; omit for a centred card
  path?: string; // open this page first (the tour waits for it to load)
  title: string;
  body: string;
};

const DARK_TEAL = "#123b52";
const MINT = "#78f5cd";
const PAD = 6;
const CARD_W = 340;

function findTarget(key?: string): HTMLElement | null {
  if (!key) return null;
  const el = document.querySelector<HTMLElement>(`[data-tour="${key}"]`);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 ? el : null;
}

export default function HubTour({ steps, onClose, navigate }: { steps: TourStep[]; onClose: () => void; navigate?: (href: string) => void }) {
  const [i, setI] = useState(0);
  const [rect, setRect] = useState<DOMRect | null>(null);
  const [waiting, setWaiting] = useState(false);
  const step = steps[i];
  const last = i === steps.length - 1;

  const measure = useCallback(() => {
    const el = findTarget(step?.target);
    setRect(el ? el.getBoundingClientRect() : null);
  }, [step?.target]);

  // Open the step's page if needed, wait for its element, bring it into view, then measure.
  useLayoutEffect(() => {
    let cancelled = false;
    const timers: number[] = [];
    const show = () => {
      if (cancelled) return;
      setWaiting(false);
      const el = findTarget(step?.target);
      if (el) el.scrollIntoView({ block: "center", inline: "nearest" });
      timers.push(window.setTimeout(measure, el ? 250 : 0));
    };
    const needsPage = !!step?.path && window.location.pathname !== step.path;
    if (needsPage && navigate) {
      timers.push(window.setTimeout(() => { if (!cancelled) { setWaiting(true); setRect(null); } }, 0));
      navigate(step!.path!);
      const t0 = Date.now();
      const poll = () => {
        if (cancelled) return;
        if (window.location.pathname === step!.path && (!step?.target || findTarget(step.target))) { timers.push(window.setTimeout(show, 150)); return; }
        if (Date.now() - t0 > 8000) { show(); return; }
        timers.push(window.setTimeout(poll, 200));
      };
      poll();
    } else {
      show();
    }
    return () => { cancelled = true; timers.forEach((t) => window.clearTimeout(t)); };
  }, [step, measure, navigate]);

  useEffect(() => {
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    return () => {
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
    };
  }, [measure]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowRight") setI((n) => Math.min(n + 1, steps.length - 1));
      else if (e.key === "ArrowLeft") setI((n) => Math.max(n - 1, 0));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, steps.length]);

  if (!step) return null;

  if (waiting) {
    return (
      <div className="fixed inset-0 z-[100] flex items-center justify-center" style={{ background: "rgba(10,25,35,0.55)" }} role="status">
        <div className="rounded-xl px-5 py-3 text-sm font-semibold shadow-2xl" style={{ background: "#fff", color: DARK_TEAL }}>Opening the next page…</div>
      </div>
    );
  }

  // Card position: below the element if there's room, otherwise above; centred when no element.
  let cardStyle: React.CSSProperties;
  if (rect) {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const left = Math.min(Math.max(12, rect.left + rect.width / 2 - CARD_W / 2), vw - CARD_W - 12);
    const below = rect.bottom + PAD + 12;
    cardStyle = below + 200 < vh
      ? { top: below, left }
      : { top: Math.max(12, rect.top - PAD - 12 - 200), left };
  } else {
    cardStyle = { top: "50%", left: "50%", transform: "translate(-50%, -50%)" };
  }

  return (
    <div className="fixed inset-0 z-[100]" role="dialog" aria-modal="true" aria-label={`Quick tour: ${step.title}`}>
      {/* Click-catcher so the page underneath isn't clicked by accident */}
      <div className="absolute inset-0" style={rect ? undefined : { background: "rgba(10,25,35,0.55)" }} />
      {rect && (
        <div
          className="pointer-events-none absolute rounded-lg transition-all duration-200"
          style={{
            top: rect.top - PAD,
            left: rect.left - PAD,
            width: rect.width + PAD * 2,
            height: rect.height + PAD * 2,
            boxShadow: `0 0 0 3px ${MINT}, 0 0 0 9999px rgba(10,25,35,0.55)`,
          }}
        />
      )}
      <div className="absolute rounded-xl p-4 shadow-2xl" style={{ ...cardStyle, width: CARD_W, background: "#fff", color: DARK_TEAL }}>
        <div className="mb-1 flex items-center justify-between gap-2">
          <span className="text-[11px] font-bold uppercase tracking-wide" style={{ color: "#2f7d6b" }}>
            Quick tour · {i + 1} of {steps.length}
          </span>
          <button type="button" onClick={onClose} aria-label="Close tour" className="text-sm opacity-60 hover:opacity-100">✕</button>
        </div>
        <h3 className="text-base font-bold">{step.title}</h3>
        <p className="mt-1 text-sm leading-relaxed" style={{ color: "#33566a" }}>{step.body}</p>
        <div className="mt-3 flex items-center justify-between gap-2">
          <button type="button" onClick={onClose} className="text-xs underline opacity-70 hover:opacity-100">
            {last ? "Close" : "Skip tour"}
          </button>
          <div className="flex items-center gap-2">
            {i > 0 && (
              <button type="button" onClick={() => setI(i - 1)} className="rounded-md px-3 py-1.5 text-xs font-semibold" style={{ border: `1px solid ${DARK_TEAL}` }}>
                Back
              </button>
            )}
            <button type="button" autoFocus onClick={() => (last ? onClose() : setI(i + 1))}
              className="rounded-md px-3.5 py-1.5 text-xs font-semibold" style={{ background: DARK_TEAL, color: "#fff" }}>
              {last ? "Finish" : "Next"}
            </button>
          </div>
        </div>
        <div className="mt-3 flex justify-center gap-1" aria-hidden="true">
          {steps.map((_, n) => (
            <span key={n} className="h-1.5 rounded-full transition-all" style={{ width: n === i ? 16 : 6, background: n === i ? DARK_TEAL : "#cfe3dc" }} />
          ))}
        </div>
      </div>
    </div>
  );
}
