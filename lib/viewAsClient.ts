"use client";

import { useCallback, useSyncExternalStore } from "react";

// Admin-only "view as client" switch for the brand pages. Remembered for this browser
// tab (sessionStorage), so it carries across Overview, Retailers, Products and the rest
// until it's switched back. It only changes what is shown; the signed-in account and its
// permissions don't change.

const KEY = "hub:viewAsClient";
const EVENT = "hub:viewAsClient";

function read(): boolean {
  try { return sessionStorage.getItem(KEY) === "1"; } catch { return false; }
}

function subscribe(onChange: () => void) {
  window.addEventListener(EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

export function useViewAsClient(): [boolean, (on: boolean) => void] {
  const on = useSyncExternalStore(subscribe, read, () => false);
  const set = useCallback((next: boolean) => {
    try { sessionStorage.setItem(KEY, next ? "1" : "0"); } catch { /* ignore */ }
    window.dispatchEvent(new Event(EVENT));
  }, []);
  return [on, set];
}

// The role a page should act on: an admin with the switch on is shown the client page.
export function effectiveRole<R extends string | null>(realRole: R, viewAsClient: boolean): R | "client" {
  return realRole === "admin" && viewAsClient ? "client" : realRole;
}
