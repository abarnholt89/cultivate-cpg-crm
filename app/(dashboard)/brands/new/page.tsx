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

const DARK_TEAL = "#123b52";
const MINT = "#78f5cd";
// Step 1: the team's sheet that creates a new brand's GDrive folder.
const GDRIVE_FOLDER_CREATOR_URL = "https://docs.google.com/spreadsheets/d/1BTXI47xtjlfUbwbSxe9FLC6klzHbovENhdsYeQK236Y/edit?gid=0#gid=0";

// Numbered step card used for each part of the form.
function Step({ n, title, hint, aside, children }: { n: number; title: string; hint?: string; aside?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="rounded-xl bg-card p-4 sm:p-5 shadow-sm" style={{ border: "1px solid var(--border)" }}>
      <div className="flex items-start gap-3">
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-sm font-bold" style={{ background: DARK_TEAL, color: MINT }}>{n}</span>
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline justify-between gap-2">
            <h2 className="text-base font-semibold" style={{ color: DARK_TEAL }}>{title}</h2>
            {aside}
          </div>
          {hint && <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>}
          <div className="mt-3 space-y-2">{children}</div>
        </div>
      </div>
    </section>
  );
}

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
  // Automatic GDrive folder (via the OB Brand Requests sheet's script), when it's set up.
  const [autoFolderReady, setAutoFolderReady] = useState(false);
  const [autoFolder, setAutoFolder] = useState(true);
  const [loadingNote, setLoadingNote] = useState("");
  const [finished, setFinished] = useState(false); // brand created but we stayed to show a problem

  useEffect(() => {
    fetch("/api/brands/create-folder").then((r) => r.json()).then((d) => setAutoFolderReady(!!d.configured)).catch(() => {});
  }, []);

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

    // Build the brand's GDrive folder from the template (unless a link was pasted).
    let folderProblem = "";
    if (autoFolderReady && autoFolder && !folder) {
      setLoadingNote("Setting up the GDrive folder… this can take about 20 seconds.");
      const { data: sess } = await supabase.auth.getSession();
      try {
        const res = await fetch("/api/brands/create-folder", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${sess.session?.access_token ?? ""}` },
          body: JSON.stringify({ brandId: brand.id }),
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok || json.error) folderProblem = json.error ?? res.statusText;
      } catch (e) {
        folderProblem = e instanceof Error ? e.message : "network error";
      }
      setLoadingNote("");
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
    if (folderProblem) {
      setFinished(true);
      setError(`Brand created, but its GDrive folder wasn't made: ${folderProblem}. Make it from the folder sheet, then add the link with the Brand Folder button on the Brands page.`);
      return;
    }
    router.push("/brands");
  }

  const cellBorder = "1px solid var(--border)";

  const inputCls = "w-full rounded-lg px-3 py-2 text-sm bg-card focus:outline-none focus:ring-2 focus:ring-[#78f5cd]";
  const inputStyle = { border: "1px solid var(--border)", color: "var(--foreground)" };

  return (
    <div className="max-w-5xl space-y-4">
      <div className="rounded-xl px-5 py-4" style={{ background: DARK_TEAL }}>
        <h1 className="text-2xl font-bold text-white">Add Brand</h1>
        <p className="text-sm" style={{ color: MINT }}>Follow the steps below. Only the brand name is required.</p>
      </div>

      {autoFolderReady ? (
        <Step n={1} title="GDrive folder" hint="Made for you from the brand folder template when you click Create Brand.">
          <label className="flex cursor-pointer items-start gap-3 rounded-lg p-3"
            style={autoFolder && !folderUrl.trim() ? { background: "#e3f8f0", border: `1px solid ${MINT}` } : { border: "1px solid var(--border)" }}>
            <input type="checkbox" className="mt-0.5" checked={autoFolder} onChange={(e) => setAutoFolder(e.target.checked)} style={{ accentColor: DARK_TEAL }} />
            <span className="text-sm">
              <span className="font-semibold" style={{ color: DARK_TEAL }}>Create the GDrive folder automatically</span>
              <span className="block text-xs text-muted-foreground">Copies the template into Cultivate - Brand Folders, names the files after the brand, and adds a row to the OB Brand Requests sheet.</span>
            </span>
          </label>
          <details className="text-xs" open={!!folderUrl.trim()}>
            <summary className="cursor-pointer text-muted-foreground hover:text-foreground">Already have a folder? Paste its link instead</summary>
            <input id="gdrive-folder" type="url" className={`${inputCls} mt-2`} style={inputStyle}
              placeholder="https://drive.google.com/drive/folders/..."
              value={folderUrl} onChange={(e) => setFolderUrl(e.target.value)} />
            {folderUrl.trim() && <p className="mt-1 text-muted-foreground">This link will be used and no new folder will be made.</p>}
          </details>
        </Step>
      ) : (
      <Step n={1} title="Create the brand's GDrive folder"
        hint="Click below to open the folder creator, make the folder, then paste its link here.">
        <a href={GDRIVE_FOLDER_CREATOR_URL} target="_blank" rel="noopener noreferrer"
          className="inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold shadow-sm transition hover:opacity-90"
          style={{ background: MINT, color: DARK_TEAL }}>
          Click here to create the Brand GDrive Folder ↗
        </a>
        <label htmlFor="gdrive-folder" className="block pt-1 text-xs font-medium text-muted-foreground">GDrive folder link</label>
        <input id="gdrive-folder" type="url" className={inputCls} style={inputStyle}
          placeholder="https://drive.google.com/drive/folders/..."
          value={folderUrl} onChange={(e) => setFolderUrl(e.target.value)} />
        <p className="text-xs text-muted-foreground">Optional. Shows as the Brand Folder button next to this brand on the Brands page.</p>
      </Step>
      )}

      <Step n={2} title="Brand name" aside={<span className="text-[11px] font-semibold text-red-600">Required</span>}>
        <input className={inputCls} style={inputStyle} placeholder="e.g., Meiji"
          value={name} onChange={(e) => setName(e.target.value)} />
      </Step>

      <Step n={3} title="Categories" hint="Pick what the brand sells. Its retailer cards are set up from these.">
      <CategoryPicker selected={selected} onChange={setSelected} />
      </Step>

      {isAdmin && (
        <Step n={4} title="Client logins" aside={<span className="text-[11px] text-muted-foreground">Admins only</span>}>
          <p className="text-xs text-muted-foreground">
            Each person is added as a brand contact and gets a client login (Name + Email) with the temporary
            password <span className="font-mono">TempPass123!</span>. Ask them to change it after signing in.
          </p>

          <div className="overflow-x-auto rounded-lg border bg-card">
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
        </Step>
      )}

      {error && <p className="rounded-lg px-3 py-2 text-sm text-red-700" style={{ background: "#fdecec", border: "1px solid #f5c2c2" }}>{error}</p>}

      {loadingNote && <p className="text-sm" style={{ color: DARK_TEAL }}>{loadingNote}</p>}

      <div className="flex flex-wrap items-center gap-2 pb-4">
        <button
          onClick={handleCreate}
          className="rounded-lg px-5 py-2.5 text-sm font-semibold shadow-sm transition hover:opacity-90 disabled:opacity-50"
          style={{ background: DARK_TEAL, color: "#fff" }}
          disabled={loading || !name.trim() || userResults !== null || finished}
        >
          {loading ? "Creating…" : "Create Brand"}
        </button>
        {userResults !== null || finished ? (
          <button type="button" onClick={() => router.push("/brands")}
            className="rounded-lg px-4 py-2.5 text-sm" style={{ border: "1px solid var(--border)" }}>
            Go to Brands
          </button>
        ) : (
          <button type="button" onClick={() => router.push("/brands")}
            className="rounded-lg px-4 py-2.5 text-sm text-muted-foreground hover:text-foreground">
            Cancel
          </button>
        )}
      </div>
    </div>
  );
}
