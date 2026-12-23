"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { useParams, usePathname } from "next/navigation";
import { supabase } from "@/lib/supabaseClient";
import BrandHeader, { type BrandTab } from "@/components/brands/BrandHeader";
import { BrandHeaderSlotProvider, useBrandHeaderSlotValue } from "@/components/brands/BrandHeaderContext";
import { useViewAsClient, effectiveRole } from "@/lib/viewAsClient";
import { useBlockedBrandIds } from "@/lib/brandTeamAccess";

// Brand layout: the brand header (brand card + file tabs) is rendered here once, so it
// stays on screen and doesn't reload while switching between the brand's tabs.

function tabFor(pathname: string, brandId: string): BrandTab | null {
  const base = `/brands/${brandId}`;
  if (pathname === base || pathname === `${base}/`) return "activity";
  if (pathname === `${base}/retailers`) return "retailers";
  if (pathname === `${base}/products`) return "products";
  if (pathname === `${base}/category-review`) return "category-review";
  if (pathname === `${base}/promotions`) return "promotions";
  if (pathname === `${base}/contacts`) return "contacts";
  return null; // other brand pages (retailer detail, …) keep their own header
}

export default function BrandLayout({ children }: { children: ReactNode }) {
  return (
    <BrandHeaderSlotProvider>
      <BrandLayoutInner>{children}</BrandLayoutInner>
    </BrandHeaderSlotProvider>
  );
}

function BrandLayoutInner({ children }: { children: ReactNode }) {
  const params = useParams();
  const idParam = params?.id;
  const brandId = (Array.isArray(idParam) ? idParam[0] : idParam) ?? "";
  const pathname = usePathname() ?? "";
  const tab = tabFor(pathname, brandId);
  const slot = useBrandHeaderSlotValue();

  const [realRole, setRealRole] = useState<string | null>(null);
  const [viewAsClient] = useViewAsClient();
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;
      const { data } = await supabase.from("profiles").select("role").eq("id", user.id).maybeSingle();
      if (!cancelled) setRealRole(((data as { role: string | null } | null)?.role) ?? "client");
    })();
    return () => { cancelled = true; };
  }, []);

  // Brand Access: reps not on this brand's saved team don't see any of it (every page under the brand).
  const blocked = useBlockedBrandIds();
  if (brandId && blocked === null) return <div className="p-6 text-sm text-muted-foreground">Loading…</div>;
  if (brandId && blocked?.has(brandId)) {
    return (
      <div className="p-6">
        <Link href="/brands" className="underline text-sm">← Back to Brands</Link>
        <div className="mx-auto mt-10 max-w-md rounded-xl p-6 text-center" style={{ background: "#f3f6f8", border: "1px solid #c9d4dc", borderTop: "4px solid #123b52" }}>
          <div className="text-3xl" aria-hidden="true">🔒</div>
          <h1 className="mt-2 text-lg font-semibold" style={{ color: "#123b52" }}>You don&apos;t have access to this brand</h1>
          <p className="mt-1 text-sm text-muted-foreground">Ask an admin to add you to its team in Brand Access.</p>
        </div>
      </div>
    );
  }

  if (!tab || !brandId) return <>{children}</>;

  return (
    <div className="p-6 space-y-6">
      <Link href="/brands" className="underline text-sm">← Back to Brands</Link>
      <BrandHeader
        brandId={brandId}
        realRole={realRole}
        role={effectiveRole(realRole, viewAsClient)}
        activeTab={tab}
        note={slot.note}
        onRecentUpdatesClick={slot.onRecentUpdatesClick}
        onRenamed={slot.onRenamed}
      >
        {children}
      </BrandHeader>
    </div>
  );
}
