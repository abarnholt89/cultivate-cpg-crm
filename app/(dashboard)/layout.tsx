"use client";

import Link from "next/link";
import dynamic from "next/dynamic";
import { repAdminTourSteps, brandTourSteps, retailerTourSteps, clientTourSteps, TOUR_SECTIONS, type TourKey } from "@/components/tour/tourSteps";
import { countPendingAccessRequests } from "@/components/brands/AccessRequests";
import { isAccessApprover } from "@/lib/accessApprovers";

// The tour code only downloads when someone starts the tour.
const HubTour = dynamic(() => import("@/components/tour/HubTour"), { ssr: false });
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { supabase } from "@/lib/supabaseClient";

type Role = "admin" | "rep" | "client" | null;

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();

  const brandMatch = pathname?.match(/^\/brands\/([^/]+)/);
  const brandId = brandMatch ? brandMatch[1] : null;
  const inBrandContext = Boolean(brandId);

  const [ready, setReady] = useState(false);
  const [role, setRole] = useState<Role>(null);
  const [clientBrandId, setClientBrandId] = useState<string | null>(null);
  const [inboxCount, setInboxCount] = useState(0);
  // Pending Request Access submissions, shown on Sales Ops for the approvers only.
  const [accessCount, setAccessCount] = useState(0);
  // Quick tour (reps/admins): welcome card on first visit + "Quick tour" link any time.
  const [tourOpen, setTourOpen] = useState<TourKey | null>(null);
  const [tourPicker, setTourPicker] = useState(false);
  const [tourLoading, setTourLoading] = useState<TourKey | null>(null);
  const [tourBrandId, setTourBrandId] = useState<string | null>(null);
  const [tourOffer, setTourOffer] = useState(false);
  // Products menu in the top navigation (Products / APL / DC Assortment)
  const [productsMenuOpen, setProductsMenuOpen] = useState(false);
  // Phone: the links fold into a menu behind a ☰ button.
  const [navOpen, setNavOpen] = useState(false);
  const productsMenuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!productsMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (productsMenuRef.current && !productsMenuRef.current.contains(e.target as Node)) setProductsMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setProductsMenuOpen(false); };
    document.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDown); window.removeEventListener("keydown", onKey); };
  }, [productsMenuOpen]);

  useEffect(() => {
    let mounted = true;

    async function check() {
      const { data: sessionData } = await supabase.auth.getSession();

      if (!mounted) return;

      if (!sessionData.session) {
        const next = encodeURIComponent(pathname || "/brands");
        router.replace(`/login?next=${next}`);
        return;
      }

      const { data: authData } = await supabase.auth.getUser();
      const userId = authData?.user?.id;

      if (!userId) {
        const next = encodeURIComponent(pathname || "/brands");
        router.replace(`/login?next=${next}`);
        return;
      }

      const { data: profile, error: profileError } = await supabase
        .from("profiles")
        .select("role")
        .eq("id", userId)
        .single();

      if (!mounted) return;

      if (profileError) {
        setRole(null);
        setInboxCount(0);
        setReady(true);
        return;
      }

      const nextRole = (profile?.role as Role) ?? null;
      setRole(nextRole);

      if (nextRole === "client") {
        const { data: brandUserData } = await supabase
          .from("brand_users")
          .select("brand_id")
          .eq("user_id", userId)
          .limit(1)
          .maybeSingle();
        if (mounted) setClientBrandId(brandUserData?.brand_id ?? null);
      }

      if (!mounted) return;
      setReady(true);
    }

    check();

    const { data: sub } = supabase.auth.onAuthStateChange(() => {
      check();
      loadInboxCount();
    });

    return () => {
      mounted = false;
      sub.subscription.unsubscribe();
    };
  }, [router, pathname]);

  useEffect(() => {
    if (!ready) return;
    loadInboxCount();
  }, [ready, pathname, role]);

  useEffect(() => {
    if (!ready || role !== "admin") { setAccessCount(0); return; }
    const load = async () => {
      const { data } = await supabase.auth.getUser();
      if (!isAccessApprover(data.user?.email)) { setAccessCount(0); return; }
      setAccessCount(await countPendingAccessRequests().catch(() => 0));
    };
    load();
    // Sales Ops fires this after an approve/decline so the badge updates right away.
    window.addEventListener("access-requests-changed", load);
    return () => window.removeEventListener("access-requests-changed", load);
  }, [ready, pathname, role]);

  // The Inbox page fires this after marking a message done/undone so the badge updates right away.
  useEffect(() => {
    const refresh = () => { loadInboxCount(); };
    window.addEventListener("inbox-count-changed", refresh);
    return () => window.removeEventListener("inbox-count-changed", refresh);
  }, []);

  async function loadInboxCount() {
    const { data: authData } = await supabase.auth.getUser();
    const userId = authData?.user?.id;

    if (!userId) {
      setInboxCount(0);
      return;
    }

    const { data: profile, error: profileError } = await supabase
      .from("profiles")
      .select("role")
      .eq("id", userId)
      .single();

    if (profileError) {
      setInboxCount(0);
      return;
    }

    const nextRole = (profile?.role as Role) ?? null;
    setRole(nextRole);

    if (nextRole === "client") {
      setInboxCount(0);
      return;
    }

    const { data: ownedRetailers, error: ownedRetailersError } = await supabase
      .from("retailers")
      .select("id")
      .eq("rep_owner_user_id", userId);

    if (ownedRetailersError) {
      setInboxCount(0);
      return;
    }

    const retailerIds = (ownedRetailers ?? []).map((r) => r.id);

    if (retailerIds.length === 0) {
      setInboxCount(0);
      return;
    }

    const { data: messageRows, error: messagesError } = await supabase
      .from("brand_retailer_messages")
      .select("id")
      .eq("visibility", "client")
      .in("retailer_id", retailerIds)
      .or(`sender_id.is.null,sender_id.neq.${userId}`)
      .or("source.is.null,source.neq.gmail_addon")
      .order("created_at", { ascending: false })
      .limit(150);

    if (messagesError) {
      setInboxCount(0);
      return;
    }

    // Same rule as the Inbox page: every client message not yet marked done counts.
    const messages = (messageRows ?? []) as { id: string }[];

    if (messages.length === 0) {
      setInboxCount(0);
      return;
    }

    const messageIds = messages.map((m) => m.id);

    const { data: readRows, error: readError } = await supabase
      .from("message_reads")
      .select("message_id")
      .eq("user_id", userId)
      .in("message_id", messageIds);

    if (readError) {
      setInboxCount(messages.length);
      return;
    }

    const readIds = new Set((readRows ?? []).map((r) => r.message_id));
    const unreadCount = messages.filter((m) => !readIds.has(m.id)).length;

    setInboxCount(unreadCount);
  }

  // Show the welcome card once per person (saved on their profile once the SQL is run;
  // until then, once per browser).
  useEffect(() => {
    if (!ready || (role !== "admin" && role !== "rep" && role !== "client")) return;
    let cancelled = false;
    (async () => {
      if (window.localStorage.getItem("hub_tour_seen")) return;
      const { data: authData } = await supabase.auth.getUser();
      const uid = authData?.user?.id;
      if (!uid) return;
      const { data, error } = await supabase.from("profiles").select("tour_seen_at").eq("id", uid).maybeSingle();
      if (cancelled) return;
      if (!error && (data as { tour_seen_at: string | null } | null)?.tour_seen_at) {
        window.localStorage.setItem("hub_tour_seen", "1");
        return;
      }
      setTourOffer(true);
    })();
    return () => { cancelled = true; };
  }, [ready, role]);

  function markTourSeen() {
    setTourOffer(false);
    window.localStorage.setItem("hub_tour_seen", "1");
    supabase.rpc("mark_tour_seen").then(() => {}, () => {});
  }

  // Quick tour: first choose a section.
  function startTour() {
    markTourSeen();
    setNavOpen(false);
    if (role === "client") runTour("client");
    else setTourPicker(true);
  }

  // Wait (up to ~8s) for the page the tour points at to finish loading.
  function waitForTarget(key: string) {
    return new Promise<void>((resolve) => {
      const t0 = Date.now();
      const tick = () => {
        if (document.querySelector(`[data-tour="${key}"]`) || Date.now() - t0 > 8000) resolve();
        else window.setTimeout(tick, 200);
      };
      tick();
    });
  }

  async function runTour(key: TourKey) {
    setTourLoading(key);
    try {
      if (key === "basics") {
        if (!pathname?.startsWith("/inbox")) router.push("/inbox");
        await waitForTarget("inbox-pulse");
      } else {
        // Use the brand that's open; otherwise (clients) their brand, or the first active brand A–Z.
        let id = inBrandContext ? brandId : role === "client" ? clientBrandId : null;
        if (!id) {
          const { data } = await supabase.from("brands").select("id").eq("brand_status", "Active").order("name").limit(1);
          id = (data as { id: string }[] | null)?.[0]?.id ?? null;
        }
        setTourBrandId(id);
        if (id) {
          const href = key === "retailer" ? `/brands/${id}/retailers` : `/brands/${id}`;
          if (pathname !== href) router.push(href);
          await waitForTarget(key === "retailer" ? "rc-card" : "brand-activity");
        }
      }
    } finally {
      setTourLoading(null);
      setTourPicker(false);
    }
    setTourOpen(key);
  }

  const tourNavigate = useCallback((href: string) => router.push(href), [router]);
  const tourSteps = useMemo(
    () => !tourOpen ? []
      : tourOpen === "basics" ? repAdminTourSteps(role === "admin")
      : tourOpen === "brand" ? brandTourSteps(tourBrandId)
      : tourOpen === "client" ? clientTourSteps(tourBrandId)
      : retailerTourSteps(),
    [tourOpen, role, tourBrandId]
  );

  const isActive = (href: string) => pathname?.startsWith(href);

  const linkClass = (href: string) =>
    `relative text-sm transition-colors ${
      isActive(href)
        ? "font-semibold text-white"
        : "text-white/60 hover:text-white"
    }`;

  const promotionsHref = inBrandContext ? `/brands/${brandId}/promotions` : "/promotions";
  const brandsHref = inBrandContext ? `/brands/${brandId}` : "/brands";

  if (!ready) {
    return (
      <div className="min-h-screen bg-background p-6 text-sm text-muted-foreground">
        Checking session…
      </div>
    );
  }

  return (
    <div className="h-screen flex flex-col bg-background text-foreground">
      <div className="flex-shrink-0 border-b" style={{ background: "#123b52", borderColor: "rgba(255,255,255,0.08)" }}>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2.5 md:flex-nowrap md:px-6 md:py-4">
          <Link href="/brands" title="Brands" aria-label="Go to Brands" className="shrink-0 rounded transition-opacity hover:opacity-80">
            <img
              src="/cultivate-square-logo.png"
              alt="The Hub"
              width={26}
              height={26}
              className="h-[26px] w-[26px] object-contain"
            />
          </Link>

          {/* Phone: menu button (links below fold away until it's tapped) */}
          <button
            type="button"
            onClick={() => setNavOpen((o) => !o)}
            aria-label={navOpen ? "Close menu" : "Open menu"}
            aria-expanded={navOpen}
            className="ml-auto flex h-9 w-9 items-center justify-center rounded-md text-white transition hover:bg-white/10 md:hidden"
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
              {navOpen ? <path d="M6 6l12 12M18 6 6 18" /> : <path d="M4 7h16M4 12h16M4 17h16" />}
            </svg>
          </button>

          <div
            className={`${navOpen ? "flex" : "hidden"} basis-full flex-col gap-3 pb-2 pt-1 md:flex md:basis-auto md:flex-1 md:flex-row md:items-center md:gap-4 md:p-0`}
            onClick={(e) => { if ((e.target as HTMLElement).closest("a")) setNavOpen(false); }}
          >
          <Link href={brandsHref} className={linkClass("/brands")} data-tour="nav-brands">
            <span className="relative inline-block pb-1">
              Brands
              {pathname?.startsWith("/brands") && (
                <span className="absolute -bottom-[17px] hidden md:block left-0 h-[3px] w-full rounded-full bg-primary" />
              )}
            </span>
          </Link>

          <Link href="/board" className={linkClass("/board")} data-tour="nav-board">
            <span className="relative inline-block pb-1">
              Board
              {isActive("/board") && (
                <span className="absolute -bottom-[17px] hidden md:block left-0 h-[3px] w-full rounded-full bg-primary" />
              )}
            </span>
          </Link>

          {role !== "client" ? (
            <Link href="/inbox" className={linkClass("/inbox")} data-tour="nav-inbox">
              <span className="relative inline-flex items-center gap-2 pb-1">
                <span>Inbox</span>
                {inboxCount > 0 && (
                  <span className="inline-flex min-w-[22px] items-center justify-center rounded-full bg-primary/15 px-2 py-0.5 text-xs font-semibold text-foreground">
                    {inboxCount}
                  </span>
                )}
                {isActive("/inbox") && (
                  <span className="absolute -bottom-[17px] hidden md:block left-0 right-0 h-[3px] rounded-full bg-primary" />
                )}
              </span>
            </Link>
          ) : null}

          <Link href={promotionsHref} className={linkClass(promotionsHref)} data-tour="nav-promotions">
            <span className="relative inline-block pb-1">
              Promotions
              {isActive(promotionsHref) && (
                <span className="absolute -bottom-[17px] hidden md:block left-0 h-[3px] w-full rounded-full bg-primary" />
              )}
            </span>
          </Link>

          {role !== "client" ? (
            <div className="relative" ref={productsMenuRef} data-tour="nav-products">
              <button
                type="button"
                onClick={() => setProductsMenuOpen((v) => !v)}
                aria-haspopup="menu"
                aria-expanded={productsMenuOpen}
                className={linkClass("/products")}
              >
                <span className="relative inline-flex items-center gap-1 pb-1">
                  Products
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"
                    className={`transition-transform ${productsMenuOpen ? "rotate-180" : ""}`}>
                    <path d="M6 9l6 6 6-6" />
                  </svg>
                  {isActive("/products") && (
                    <span className="absolute -bottom-[17px] hidden md:block left-0 h-[3px] w-full rounded-full bg-primary" />
                  )}
                </span>
              </button>
              {productsMenuOpen && (
                <div role="menu" className="absolute left-0 top-full z-50 mt-3 w-44 overflow-hidden rounded-lg border border-border bg-card py-1 shadow-lg">
                  {[
                    { label: "Products", href: "/products" },
                    { label: "APL", href: "/products?tab=apl" },
                    { label: "DC Assortment", href: "/products?tab=dc" },
                  ].map((m) => (
                    <Link
                      key={m.label}
                      role="menuitem"
                      href={m.href}
                      onClick={() => setProductsMenuOpen(false)}
                      className="block px-4 py-2 text-sm text-foreground transition hover:bg-secondary"
                    >
                      {m.label}
                    </Link>
                  ))}
                </div>
              )}
            </div>
          ) : null}

          {/* Contacts — stricter than the other internal links: admin/rep only,
              no owner. Owners get the rest of the internal nav but not this. */}
          {(role === "admin" || role === "rep") ? (
            <Link href="/admin/contacts" className={linkClass("/admin/contacts")}>
              <span className="relative inline-block pb-1">
                Contacts
                {isActive("/admin/contacts") && (
                  <span className="absolute -bottom-[17px] hidden md:block left-0 h-[3px] w-full rounded-full bg-primary" />
                )}
              </span>
            </Link>
          ) : null}

          {(role === "admin" || role === "rep") ? (
            <Link href="/admin/roster" className={linkClass("/admin/roster")}>
              <span className="relative inline-block pb-1">
                Roster
                {isActive("/admin/roster") && (
                  <span className="absolute -bottom-[17px] hidden md:block left-0 h-[3px] w-full rounded-full bg-primary" />
                )}
              </span>
            </Link>
          ) : null}

          {role === "admin" ? (
            <Link href="/admin/reports" className={linkClass("/admin/reports")}>
              <span className="relative inline-block pb-1">
                Reports
                {isActive("/admin/reports") && (
                  <span className="absolute -bottom-[17px] hidden md:block left-0 h-[3px] w-full rounded-full bg-primary" />
                )}
              </span>
            </Link>
          ) : null}

          {role !== "client" ? (
            <Link href="/category-review" className={linkClass("/category-review")} data-tour="nav-reviews">
              <span className="relative inline-block pb-1">
                Reviews Universe
                {isActive("/category-review") && (
                  <span className="absolute -bottom-[17px] hidden md:block left-0 h-[3px] w-full rounded-full bg-primary" />
                )}
              </span>
            </Link>
          ) : (() => {
            const catReviewHref = inBrandContext && brandId
              ? `/brands/${brandId}/category-review`
              : clientBrandId
                ? `/brands/${clientBrandId}/category-review`
                : "/brands";
            return (
              <Link href={catReviewHref} className={linkClass(catReviewHref)} data-tour="nav-reviews">
                <span className="relative inline-block pb-1">
                  Category Review
                  {isActive(catReviewHref) && (
                    <span className="absolute -bottom-[17px] hidden md:block left-0 h-[3px] w-full rounded-full bg-primary" />
                  )}
                </span>
              </Link>
            );
          })()}

          {role === "admin" || role === "rep" ? (
            <Link href="/admin/sales-ops" className={linkClass("/admin/sales-ops")} data-tour="nav-salesops">
              <span className="relative inline-block pb-1">
                {role === "rep" ? "OB Progress" : "Sales Ops"}
                {role === "admin" && accessCount > 0 && (
                  <span title={`${accessCount} access request${accessCount !== 1 ? "s" : ""} waiting`} className="ml-1.5 inline-flex min-w-[22px] items-center justify-center rounded-full bg-primary/15 px-2 py-0.5 text-xs font-semibold text-foreground">
                    {accessCount}
                  </span>
                )}
                {isActive("/admin/sales-ops") && (
                  <span className="absolute -bottom-[17px] hidden md:block left-0 h-[3px] w-full rounded-full bg-primary" />
                )}
              </span>
            </Link>
          ) : null}

          <div className="flex items-center gap-4 border-t border-white/10 pt-3 md:ml-auto md:border-0 md:pt-0">
            {(role === "admin" || role === "rep" || role === "client") && (
              <button type="button" data-tour="nav-tour" onClick={startTour}
                className="text-sm text-white/50 transition-colors hover:text-white">
                Quick tour
              </button>
            )}
            <Link
              href="/change-password"
              className="text-sm text-white/50 transition-colors hover:text-white"
            >
              Change Password
            </Link>
            <button
              type="button"
              onClick={async () => {
                await supabase.auth.signOut();
                router.replace("/login");
              }}
              className="text-sm text-white/60 transition-colors hover:text-white"
            >
              Logout
            </button>
          </div>
          </div>
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto">{children}</div>

      {tourOffer && !tourOpen && (
        <div className="fixed bottom-5 right-5 z-50 w-80 rounded-xl p-4 shadow-2xl" role="dialog" aria-label="Quick tour"
          style={{ background: "#123b52", color: "#fff", borderTop: "3px solid #78f5cd" }}>
          <div className="flex items-start justify-between gap-2">
            <p className="text-base font-bold">New to the Hub? 👋</p>
            <button type="button" onClick={markTourSeen} aria-label="Close" className="text-sm text-white/60 hover:text-white">✕</button>
          </div>
          <p className="mt-1 text-sm text-white/80">Take a one-minute tour of where everything is.</p>
          <div className="mt-3 flex items-center gap-2">
            <button type="button" onClick={startTour} className="rounded-md px-3.5 py-1.5 text-sm font-semibold" style={{ background: "#78f5cd", color: "#123b52" }}>
              Start tour
            </button>
            <button type="button" onClick={markTourSeen} className="rounded-md px-3 py-1.5 text-sm text-white/70 hover:text-white">
              No thanks
            </button>
          </div>
          <p className="mt-2 text-[11px] text-white/50">You can start it any time from Quick tour in the top menu.</p>
        </div>
      )}

      {tourPicker && (
        <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/45 p-4" onClick={() => !tourLoading && setTourPicker(false)}>
          <div className="w-full max-w-md rounded-xl bg-white p-5 shadow-2xl" style={{ color: "#123b52" }} onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Choose a tour">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold">Quick tour</h2>
              <button type="button" onClick={() => setTourPicker(false)} aria-label="Close" className="text-sm opacity-60 hover:opacity-100">✕</button>
            </div>
            <p className="mt-0.5 text-sm" style={{ color: "#33566a" }}>What would you like a tour of?</p>
            <div className="mt-3 space-y-2">
              {[...TOUR_SECTIONS, ...(role === "admin" ? [{ key: "client" as TourKey, title: "Client tour (preview)", blurb: "What brand users see when they take the tour. Tip: switch the brand to Client view first.", minutes: "1 min" }] : [])].map((t) => (
                <button key={t.key} type="button" disabled={!!tourLoading} onClick={() => runTour(t.key)}
                  className="flex w-full items-center gap-3 rounded-lg px-3.5 py-3 text-left transition hover:shadow-md disabled:opacity-60"
                  style={{ background: "#f3f6f8", border: "1px solid #c9d4dc", borderLeft: "4px solid #123b52" }}>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold">{t.title}</span>
                    <span className="block text-xs" style={{ color: "#5b7383" }}>{t.blurb}</span>
                  </span>
                  <span className="shrink-0 text-[11px] font-semibold" style={{ color: "#2f7d6b" }}>
                    {tourLoading === t.key ? "Opening…" : t.minutes}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {tourOpen && tourSteps.length > 0 && (
        <HubTour key={tourOpen} steps={tourSteps} navigate={tourNavigate} onClose={() => setTourOpen(null)} />
      )}
    </div>
  );
}