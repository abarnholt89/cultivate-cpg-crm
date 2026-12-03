"use client";

import { useState } from "react";
import { supabase } from "@/lib/supabaseClient";
import { useRouter } from "next/navigation";
import CategoryPicker from "@/components/brands/CategoryPicker";

export default function NewBrandPage() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const [selected, setSelected] = useState<Set<string>>(new Set());

  async function handleCreate() {
    if (!name.trim()) return;
    setLoading(true);
    setError("");

    const { data: brand, error: brandErr } = await supabase
      .from("brands")
      .insert({ name: name.trim() })
      .select("id")
      .single();

    if (brandErr || !brand) {
      setLoading(false);
      setError(brandErr?.message ?? "Could not create the brand.");
      return;
    }

    if (selected.size > 0) {
      // Granting categories also seeds the brand's retailer timing rows (DB trigger).
      const { error: catErr } = await supabase
        .from("brand_category_access")
        .insert([...selected].map((universal_category) => ({ brand_id: brand.id, universal_category })));
      if (catErr) {
        setLoading(false);
        setError(`Brand created, but its categories were not saved: ${catErr.message}`);
        return;
      }
    }

    setLoading(false);
    router.push("/brands");
  }

  return (
    <div className="max-w-lg space-y-5">
      <h1 className="text-2xl font-bold">Add Brand</h1>

      <input
        className="w-full border rounded p-2"
        placeholder="Brand name"
        value={name}
        onChange={(e) => setName(e.target.value)}
      />

      <CategoryPicker selected={selected} onChange={setSelected} />

      {error && <p className="text-sm text-red-600">{error}</p>}

      <button
        onClick={handleCreate}
        className="bg-black text-white px-4 py-2 rounded disabled:opacity-50"
        disabled={loading || !name.trim()}
      >
        {loading ? "Creating..." : "Create Brand"}
      </button>
    </div>
  );
}
