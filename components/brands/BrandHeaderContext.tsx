"use client";

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";

// Lets a brand tab page pass small extras to the shared brand header (which lives in the
// brand layout, so it stays put while switching tabs): a line under the brand name, and
// what the Recent Updates tile does on that tab.

type Slot = { note?: ReactNode; onRecentUpdatesClick?: () => void; onRenamed?: (name: string) => void };

const BrandHeaderSlotContext = createContext<{ slot: Slot; setSlot: (s: Slot) => void } | null>(null);

export function BrandHeaderSlotProvider({ children }: { children: ReactNode }) {
  const [slot, setSlot] = useState<Slot>({});
  return <BrandHeaderSlotContext.Provider value={{ slot, setSlot }}>{children}</BrandHeaderSlotContext.Provider>;
}

export function useBrandHeaderSlotValue(): Slot {
  return useContext(BrandHeaderSlotContext)?.slot ?? {};
}

// Call from a tab page. Cleared again when the page goes away.
export function useBrandHeaderSlot(opts: { note?: ReactNode; onRecentUpdatesClick?: () => void; onRenamed?: (name: string) => void }) {
  const ctx = useContext(BrandHeaderSlotContext);
  const setSlot = ctx?.setSlot;
  // Keep the latest handlers without re-setting the slot on every render.
  const ref = useRef(opts);
  useEffect(() => { ref.current = opts; });
  const hasClick = !!opts.onRecentUpdatesClick;
  const hasRename = !!opts.onRenamed;
  const noteKey = typeof opts.note === "string" ? opts.note : opts.note ? "node" : "";
  useEffect(() => {
    if (!setSlot) return;
    setSlot({
      note: ref.current.note,
      onRecentUpdatesClick: hasClick ? () => ref.current.onRecentUpdatesClick?.() : undefined,
      onRenamed: hasRename ? (name: string) => ref.current.onRenamed?.(name) : undefined,
    });
  }, [setSlot, noteKey, hasClick, hasRename]);
  useEffect(() => () => setSlot?.({}), [setSlot]);
}
