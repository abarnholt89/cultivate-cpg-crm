"use client";

import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabaseClient";
import { useRouter } from "next/navigation";
import CategoryPicker from "@/components/brands/CategoryPicker";

// Same fields as Contacts > Add Contact. Name + Email also become a client login.
type UserRow = {
  contact_name: string;
  role: string;
  email: string;
  phone: string;
  is_day_to_day: boolean;
  website: string;
  notes: string;
};
type UserResult = { email: string; status: "created" | "linked_existing" | "error"; message?: string };

const emptyUser = (): UserRow => ({ contact_name: "", role: "", email: "", phone: "", is_day_to_day: false, website: "", notes: "" });
const isBlankUser = (u: UserRow) =>
  !u.contact_name.trim() && !u.email.trim() && !u.role.trim() && !u.phone.trim() && !u.website.trim() && !u.notes.trim();
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const USER_FIELDS: { key: Exclude<keyof UserRow, "is_day_to_day">; label: string; type: string; required?: boolean }[] = [
  { key: "contact_name", label: "Name", type: "text", required: true },
  { key: "email", label: "Email", type: "email", required: true },
  { key: "role", label: "Role", type: "text" },
  { key: "phone", label: "Phone", type: "tel" },
  { key: "website", label: "Website", type: "url" },
  { key: "notes", label: "Notes", type: "text" },
];

export default function NewBrandPage() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [folderUrl, setFolderUrl] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const [selected, setSelected] = useState<Set<string>>(new Set());

  const [isAdmin, setIsAdmin] = useState(false);
  const [users, setUsers] = useState<UserRow[]>([emptyUser()]);
  const [userResults, setUserResults] = useState<UserResult[] | null>(null);

  useEffect(() => {
    (async () => {
      const { data } = await supabase.auth.getUser();
      if (!data.user) return;
      const { data: profile } = await supabase.from("profiles").select("role").eq("id", data.user.id).maybeSingle();
      setIsAdmin((profile as { role: string } | null)?.role === "admin");
    })();
  }, []);

  function setUserField<K extends keyof UserRow>(i: number, key: K, value: UserRow[K]) {
    setUsers((prev) => prev.map((u, idx) => (idx === i ? { ...u, [key]: value } : u)));
  }

  async function handleCreate() {
    if (!name.trim()) return;
    setError("");
    setUserResults(null);

    const folder = folderUrl.trim();
    if (folder && !/^https?:\/\/\S+$/i.test(folder)) {
      setError("The GDrive folder link should be a full link starting with https://");
      return;
    }

    // Check user rows before creating anything.
    const toAdd = isAdmin ? users.filter((u) => !isBlankUser(u)) : [];
    for (const [i, u] of toAdd.entries()) {
      if (!u.contact_name.trim() || !u.email.trim()) { setError(`User ${i + 1}: Name and Email are required.`); return; }
      if (!EMAIL_RE.test(u.email.trim())) { setError(`User ${i + 1}: "${u.email}" is not a valid email.`); return; }
    }
    const emails = toAdd.map((u) => u.email.trim().toLowerCase());
    if (new Set(emails).size !== emails.length) { setError("The same email is listed twice."); return; }

    setLoading(true);

    const { data: brand, error: brandErr } = await supabase
      .from("brands")
      .insert({ name: name.trim(), gdrive_folder_url: folder || null })
      .select("id")
      .single();

    if (brandErr || !brand) {
      setLoading(false);
      setError(
        brandErr?.code === "23505" || brandErr?.message.includes("brands_name_unique")
          ? `A brand named "${name.trim()}" already exists. Use a different name, or open that brand from the Brands page.`
          : brandErr?.message ?? "Could not create the brand."
      );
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

    if (toAdd.length > 0) {
      const { data: sess } = await supabase.auth.getSession();
      try {
        const res = await fetch("/api/brand-users/create", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${sess.session?.access_token ?? ""}` },
          body: JSON.stringify({ brandId: brand.id, users: toAdd }),
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) {
          setLoading(false);
          setError(`Brand created, but users were not added: ${json.error ?? res.statusText}`);
          return;
        }
        const results = (json.results ?? []) as UserResult[];
        if (results.some((r) => r.status === "error")) {
          // Stay on the page so the admin can see what failed.
          setLoading(false);
          setUserResults(results);
          setError("Brand created, but some users could not be added. See below.");
          return;
        }
      } catch (e) {
        setLoading(false);
        setError(`Brand created, but users were not added: ${e instanceof Error ? e.message : "network error"}`);
        return;
      }
    }

    setLoading(false);
    router.push("/brands");
  }

  const cellBorder = "1px solid var(--border)";

  return (
    <div className="max-w-5xl space-y-5">
      <h1 className="text-2xl font-bold">Add Brand</h1>

      <input
        className="w-full border rounded p-2"
        placeholder="Brand name"
        value={name}
        onChange={(e) => setName(e.target.value)}
      />

      <div className="space-y-1">
        <label htmlFor="gdrive-folder" className="text-sm font-medium">GDrive Folder Link</label>
        <input
          id="gdrive-folder"
          type="url"
          className="w-full border rounded p-2"
          placeholder="https://drive.google.com/drive/folders/..."
          value={folderUrl}
          onChange={(e) => setFolderUrl(e.target.value)}
        />
        <p className="text-xs text-muted-foreground">
          Optional. Shows as the Brand Folder button next to this brand on the Brands page.
        </p>
      </div>

      <CategoryPicker selected={selected} onChange={setSelected} />

      {isAdmin && (
        <div className="space-y-3">
          <div className="flex items-baseline justify-between">
            <span className="text-sm font-medium">Add User/s</span>
            <span className="text-xs text-muted-foreground">Admins only</span>
          </div>
          <p className="text-xs text-muted-foreground">
            Each person is added as a brand contact and gets a client login (Name + Email) with the temporary
            password <span className="font-mono">TempPass123!</span>. Ask them to change it after signing in.
          </p>

          <div className="overflow-x-auto rounded-lg border">
            <table className="text-xs w-full" style={{ borderCollapse: "collapse", minWidth: "max-content" }}>
              <thead>
                <tr className="bg-secondary">
                  {USER_FIELDS.map((f) => (
                    <th key={f.key} className="px-2 h-8 text-left font-medium text-muted-foreground whitespace-nowrap"
                      style={{ border: cellBorder, minWidth: f.key === "notes" ? 180 : f.key === "email" ? 170 : 120 }}>
                      {f.label}{f.required && <span className="text-red-600"> *</span>}
                    </th>
                  ))}
                  <th className="px-2 h-8 font-medium text-muted-foreground" style={{ border: cellBorder }}>D2D</th>
                  <th className="w-8" style={{ border: cellBorder }} />
                </tr>
              </thead>
              <tbody>
                {users.map((u, i) => (
                  <tr key={i}>
                    {USER_FIELDS.map((f) => (
                      <td key={f.key} className="p-0" style={{ border: cellBorder }}>
                        <input
                          type={f.type}
                          className="w-full h-8 px-2 text-xs bg-transparent outline-none focus:ring-2 focus:ring-inset focus:ring-teal-500"
                          style={{ color: "var(--foreground)" }}
                          value={u[f.key]}
                          onChange={(e) => setUserField(i, f.key, e.target.value)}
                        />
                      </td>
                    ))}
                    <td className="text-center" style={{ border: cellBorder }}>
                      <input type="checkbox" checked={u.is_day_to_day}
                        onChange={(e) => setUserField(i, "is_day_to_day", e.target.checked)} />
                    </td>
                    <td className="text-center" style={{ border: cellBorder }}>
                      <button type="button" title="Remove row" className="text-muted-foreground hover:text-red-600"
                        onClick={() => setUsers((prev) => prev.length > 1 ? prev.filter((_, idx) => idx !== i) : [emptyUser()])}>
                        ×
                      </button>
                    </td>
                  </tr>
                ))}
                <tr>
                  <td colSpan={USER_FIELDS.length + 2} className="p-0" style={{ border: cellBorder }}>
                    <button type="button" title="Add row"
                      onClick={() => setUsers((prev) => [...prev, emptyUser()])}
                      className="w-full h-8 text-left px-2 text-sm text-muted-foreground hover:text-foreground hover:bg-secondary">
                      + 
                    </button>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          {userResults && (
            <ul className="text-sm space-y-1">
              {userResults.map((r) => (
                <li key={r.email} className={r.status === "error" ? "text-red-600" : "text-green-700"}>
                  {r.email}: {r.status === "created" ? "login created" : r.status === "linked_existing" ? "existing login linked" : r.message}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {error && <p className="text-sm text-red-600">{error}</p>}

      <button
        onClick={handleCreate}
        className="bg-black text-white px-4 py-2 rounded disabled:opacity-50"
        disabled={loading || !name.trim() || userResults !== null}
      >
        {loading ? "Creating..." : "Create Brand"}
      </button>
      {userResults !== null && (
        <button type="button" onClick={() => router.push("/brands")}
          className="ml-2 px-4 py-2 rounded text-sm border">
          Go to Brands
        </button>
      )}
    </div>
  );
}
