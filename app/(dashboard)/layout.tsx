"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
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
      .select("id,sender_id,sender_name")
      .eq("visibility", "client")
      .in("retailer_id", retailerIds)
      .neq("sender_id", userId)
      .or("source.is.null,source.neq.gmail_addon")
      .order("created_at", { ascending: false })
      .limit(50);

    if (messagesError) {
      setInboxCount(0);
      return;
    }

    // Same rule as the Inbox page: only each sender's latest message counts.
    const seenSenders = new Set<string>();
    const messages = ((messageRows ?? []) as { id: string; sender_id: string | null; sender_name: string | null }[]).filter((m) => {
      const who = m.sender_id ?? `name:${(m.sender_name ?? "").trim().toLowerCase()}`;
      if (seenSenders.has(who)) return false;
      seenSenders.add(who);
      return true;
    });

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
          <Link href={brandsHref} className={linkClass("/brands")}>
            <span className="relative inline-block pb-1">
              Brands
              {pathname?.startsWith("/brands") && (
                <span className="absolute -bottom-[17px] hidden md:block left-0 h-[3px] w-full rounded-full bg-primary" />
              )}
            </span>
          </Link>

          <Link href="/board" className={linkClass("/board")}>
            <span className="relative inline-block pb-1">
              Board
              {isActive("/board") && (
                <span className="absolute -bottom-[17px] hidden md:block left-0 h-[3px] w-full rounded-full bg-primary" />
              )}
            </span>
          </Link>

          {role !== "client" ? (
            <Link href="/inbox" className={linkClass("/inbox")}>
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

          <Link href={promotionsHref} className={linkClass(promotionsHref)}>
            <span className="relative inline-block pb-1">
              Promotions
              {isActive(promotionsHref) && (
                <span className="absolute -bottom-[17px] hidden md:block left-0 h-[3px] w-full rounded-full bg-primary" />
              )}
            </span>
          </Link>

          {role !== "client" ? (
            <div className="relative" ref={productsMenuRef}>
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
            <Link href="/category-review" className={linkClass("/category-review")}>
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
              <Link href={catReviewHref} className={linkClass(catReviewHref)}>
                <span className="relative inline-block pb-1">
                  Category Review
                  {isActive(catReviewHref) && (
                    <span className="absolute -bottom-[17px] hidden md:block left-0 h-[3px] w-full rounded-full bg-primary" />
                  )}
                </span>
              </Link>
            );
          })()}

          {role === "admin" ? (
            <Link href="/admin/sales-ops" className={linkClass("/admin/sales-ops")}>
              <span className="relative inline-block pb-1">
                Sales Ops
                {isActive("/admin/sales-ops") && (
                  <span className="absolute -bottom-[17px] hidden md:block left-0 h-[3px] w-full rounded-full bg-primary" />
                )}
              </span>
            </Link>
          ) : null}

          <div className="flex items-center gap-4 border-t border-white/10 pt-3 md:ml-auto md:border-0 md:pt-0">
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
    </div>
  );
}