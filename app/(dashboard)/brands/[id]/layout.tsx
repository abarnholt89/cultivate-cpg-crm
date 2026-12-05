"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { useParams, usePathname } from "next/navigation";
import { supabase } from "@/lib/supabaseClient";
import BrandHeader, { type BrandTab } from "@/components/brands/BrandHeader";
import { BrandHeaderSlotProvider, useBrandHeaderSlotValue } from "@/components/brands/BrandHeaderContext";
import { useViewAsClient, effectiveRole } from "@/lib/viewAsClient";

// Brand layout: the brand header (brand card + file tabs) is rendered here once, so it
// stays on screen and doesn't reload while switching between the brand's tabs.

function tabFor(pathname: string, brandId: string): BrandTab | null {
  const base = `/brands/${brandId}`;
  if (pathname === base || pathname === `${base}/`) return "activity";
  if (pathname === `${base}/retailers`) return "retailers";
  if (pathname === `${base}/products`) return "products";
  if (pathname === `${base}/category-review`) return "category-review";
  if (pathname === `${base}/promotions`) return "promotions";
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
