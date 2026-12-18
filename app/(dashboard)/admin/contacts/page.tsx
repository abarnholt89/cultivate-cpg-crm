"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabaseClient";
import { Combobox } from "@/components/ui/combobox";

type Role = "admin" | "rep" | "client" | "owner" | null;

type BrandContact = {
  id: string;
  brand_id: string | null;
  brand_name: string | null;
  contact_name: string | null;
  role: string | null;
  notes: string | null;
  email: string | null;
  phone: string | null;
  is_day_to_day: boolean | null;
  website: string | null;
  created_at: string;
};

type BrandMeta = {
  id: string;
  name: string;
  brand_status: string | null;
  cultivate_lead: string | null;
  archived: boolean;
};

type ColType = "text" | "email" | "tel" | "url" | "boolean";
type ColDef = { key: keyof BrandContact; label: string; type: ColType; width?: string };

// Editable contact-level columns. Brand-level Status/Lead are read-only from brands table.
const CONTACT_COLS: ColDef[] = [
  { key: "contact_name", label: "Contact", type: "text" },
  { key: "role",         label: "Role",    type: "text" },
  { key: "email",        label: "Email",   type: "email" },
  { key: "phone",        label: "Phone",   type: "tel" },
  { key: "is_day_to_day", label: "D2D",   type: "boolean" },
  { key: "website",      label: "Website", type: "url" },
  { key: "notes",        label: "Notes",   type: "text", width: "16rem" },
];
const N_COLS = CONTACT_COLS.length + 1; // + delete col

const norm = (s: string | null | undefined) => (s ?? "").trim().toLowerCase();

const SELECT_CONTACT = "id,brand_id,brand_name,contact_name,role,notes,email,phone,is_day_to_day,website,created_at";

// One row of the Add / Edit table.
type ContactForm = {
  brand_id: string;
  contact_name: string;
  role: string;
  email: string;
  phone: string;
  is_day_to_day: boolean;
  website: string;
  notes: string;
};
const blankForm = (brandId = ""): ContactForm => ({
  brand_id: brandId, contact_name: "", role: "", email: "", phone: "", is_day_to_day: false, website: "", notes: "",
});

export default function BrandContactsAdminPage() {
  const router = useRouter();

  const [authChecked, setAuthChecked] = useState(false);
  const [authorized, setAuthorized] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [contacts, setContacts] = useState<BrandContact[]>([]);
  const [brandsMap, setBrandsMap] = useState<Map<string, BrandMeta>>(new Map());
  // Add / Edit table: editId null = adding (any number of rows), otherwise editing that one contact.
  const [form, setForm] = useState<{ editId: string | null; rows: ContactForm[] } | null>(null);
  const [formError, setFormError] = useState("");
  const [savingForm, setSavingForm] = useState(false);

  const [showInactive, setShowInactive] = useState(false);
  const [showOrphanPanel, setShowOrphanPanel] = useState(false);
  const [filterBrand, setFilterBrand] = useState("");
  const [filterLead, setFilterLead] = useState("");

  const [editing, setEditing] = useState<{ id: string; col: keyof BrandContact } | null>(null);
  const [editValue, setEditValue] = useState("");

  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    (async () => {
      const { data: authData } = await supabase.auth.getUser();
      const uid = authData?.user?.id;
      if (!uid) { router.replace("/login"); return; }
      const { data: profile } = await supabase
        .from("profiles").select("role").eq("id", uid).maybeSingle();
      const role = (profile?.role as Role) ?? null;
      setAuthChecked(true);
      if (role !== "admin" && role !== "rep") { router.replace("/brands"); return; }
      setAuthorized(true);
      await loadAll();
    })();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function loadAll() {
    setLoading(true);
    const [contactsRes, brandsRes] = await Promise.all([
      supabase
        .from("brand_contacts")
        .select(SELECT_CONTACT)
        .order("brand_name", { ascending: true, nullsFirst: false }),
      supabase
        .from("brands")
        .select("id,name,brand_status,cultivate_lead,archived"),
    ]);
    if (contactsRes.error) { setError(contactsRes.error.message); setLoading(false); return; }

    // Build lookup keyed by brand_id
    const map = new Map<string, BrandMeta>();
    (brandsRes.data ?? []).forEach((b: BrandMeta) => map.set(b.id, b));
    setBrandsMap(map);
    setContacts((contactsRes.data as BrandContact[]) ?? []);
    setLoading(false);
  }

  // ── helpers ──────────────────────────────────────────────────────────────

  const getMeta = (brandId: string | null) => (brandId ? brandsMap.get(brandId) : undefined);

  const isInactiveBrand = (brandId: string | null) => {
    const m = getMeta(brandId);
    if (!m) return false;
    return m.brand_status === "Inactive" || m.archived;
  };

  // Orphan now means a dangling brand_id — it points at a brand row that no
  // longer exists. A null brand_id (no link) is not an orphan.
  const isOrphan = (brandId: string | null) => {
    if (!brandId) return false;
    return !brandsMap.has(brandId);
  };

  // Lead options from brands table (not from stale contact rows)
  const leadOptions = useMemo(() => {
    const leads = new Set<string>();
    brandsMap.forEach((b) => { if (b.cultivate_lead) leads.add(b.cultivate_lead); });
    return [...leads].sort();
  }, [brandsMap]);

  // Orphan contacts — brand_id set but not found in the brands table
  // (a real integrity problem, distinct from "no brand linked yet")
  const orphanBrandNames = useMemo(() => {
    const seen = new Set<string>();
    const orphans: string[] = [];
    contacts.forEach((c) => {
      if (c.brand_id && isOrphan(c.brand_id) && !seen.has(c.brand_id)) {
        seen.add(c.brand_id);
        orphans.push(c.brand_name?.trim() || c.brand_id);
      }
    });
    return orphans.sort();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contacts, brandsMap]);

  // Count of inactive brand groups (for toggle label)
  const inactiveBrandCount = useMemo(() => {
    const ids = new Set(contacts.map((c) => c.brand_id).filter(Boolean) as string[]);
    return [...ids].filter((id) => isInactiveBrand(id)).length;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contacts, brandsMap]);

  // Grouped contacts after filters
  const groups = useMemo(() => {
    // Junk filter — skip rows with no name AND no email
    let rows = contacts.filter((c) => c.contact_name?.trim() || c.email?.trim());

    // Inactive brand filter
    if (!showInactive) rows = rows.filter((c) => !isInactiveBrand(c.brand_id));

    // Brand search (by display name, falling back to stored text if unlinked)
    const q = filterBrand.trim().toLowerCase();
    if (q) rows = rows.filter((c) => {
      const label = getMeta(c.brand_id)?.name ?? c.brand_name ?? "";
      return norm(label).includes(q);
    });

    // Lead filter (from brands map)
    if (filterLead) {
      rows = rows.filter((c) => getMeta(c.brand_id)?.cultivate_lead === filterLead);
    }

    // Group by brand_id; contacts with no link fall back to their raw
    // brand_name text, or "(No Brand)" when that's blank too.
    const map = new Map<string, BrandContact[]>();
    rows.forEach((c) => {
      const key = c.brand_id ?? (c.brand_name?.trim() || "(No Brand)");
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(c);
    });

    return [...map.entries()].sort(([aKey, aRows], [bKey, bRows]) => {
      const aLabel = getMeta(aRows[0]?.brand_id ?? null)?.name ?? aRows[0]?.brand_name ?? aKey;
      const bLabel = getMeta(bRows[0]?.brand_id ?? null)?.name ?? bRows[0]?.brand_name ?? bKey;
      return aLabel.localeCompare(bLabel);
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contacts, brandsMap, showInactive, filterBrand, filterLead]);

  const totalVisible = groups.reduce((n, [, g]) => n + g.length, 0);

  // ── toast ────────────────────────────────────────────────────────────────

  function showToast(msg: string) {
    setToast(msg);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 2000);
  }

  async function copyToClipboard(value: string) {
    try { await navigator.clipboard.writeText(value); showToast(`Copied · ${value}`); }
    catch { showToast("Copy failed"); }
  }

  // ── edit ─────────────────────────────────────────────────────────────────

  function startEdit(id: string, col: keyof BrandContact, current: unknown) {
    setEditing({ id, col });
    setEditValue(typeof current === "string" ? current : current == null ? "" : String(current));
  }

  function cancelEdit() { setEditing(null); setEditValue(""); }

  async function commitEdit() {
    if (!editing) return;
    const { id, col } = editing;
    const original = contacts.find((c) => c.id === id);
    if (!original) { cancelEdit(); return; }

    const trimmed = editValue.trim();
    const newVal: string | null = trimmed === "" ? null : trimmed;
    setEditing(null);
    setEditValue("");
    if ((original[col] ?? null) === newVal) return;

    setContacts((prev) => prev.map((c) => c.id === id ? { ...c, [col]: newVal } : c));
    const { error: err } = await supabase.from("brand_contacts").update({ [col]: newVal }).eq("id", id);
    if (err) {
      setContacts((prev) => prev.map((c) => c.id === id ? original : c));
      showToast(`Save failed · ${err.message}`);
    }
  }

  async function toggleDayToDay(id: string, current: boolean | null) {
    const next = !current;
    const original = contacts.find((c) => c.id === id);
    setContacts((prev) => prev.map((c) => c.id === id ? { ...c, is_day_to_day: next } : c));
    const { error: err } = await supabase.from("brand_contacts").update({ is_day_to_day: next }).eq("id", id);
    if (err && original) {
      setContacts((prev) => prev.map((c) => c.id === id ? original : c));
      showToast(`Save failed · ${err.message}`);
    }
  }

  // Brands for the form's picker: active first, then inactive (labelled).
  const brandOptions = useMemo(() => {
    const all = [...brandsMap.values()];
    const inactive = (b: BrandMeta) => b.brand_status === "Inactive" || b.archived;
    return all
      .sort((x, y) => Number(inactive(x)) - Number(inactive(y)) || x.name.localeCompare(y.name))
      .map((b) => ({ value: b.id, label: inactive(b) ? `${b.name} (Inactive)` : b.name }));
  }, [brandsMap]);

  function openAdd(brandId = "") {
    setFormError("");
    setForm({ editId: null, rows: [blankForm(brandId)] });
  }

  function openEdit(c: BrandContact) {
    setFormError("");
    setForm({
      editId: c.id,
      rows: [{
        brand_id: c.brand_id && brandsMap.has(c.brand_id) ? c.brand_id : "",
        contact_name: c.contact_name ?? "",
        role: c.role ?? "",
        email: c.email ?? "",
        phone: c.phone ?? "",
        is_day_to_day: !!c.is_day_to_day,
        website: c.website ?? "",
        notes: c.notes ?? "",
      }],
    });
  }

  function setFormField<K extends keyof ContactForm>(i: number, key: K, value: ContactForm[K]) {
    setForm((f) => (f ? { ...f, rows: f.rows.map((r, idx) => (idx === i ? { ...r, [key]: value } : r)) } : f));
  }

  function addFormRow() {
    // New rows start on the brand used in the row above.
    setForm((f) => (f ? { ...f, rows: [...f.rows, blankForm(f.rows[f.rows.length - 1]?.brand_id ?? "")] } : f));
  }

  function removeFormRow(i: number) {
    setForm((f) => (f ? { ...f, rows: f.rows.length > 1 ? f.rows.filter((_, idx) => idx !== i) : [blankForm()] } : f));
  }

  async function saveForm() {
    if (!form) return;
    const isBlank = (r: ContactForm) =>
      !r.contact_name.trim() && !r.email.trim() && !r.role.trim() && !r.phone.trim() && !r.website.trim() && !r.notes.trim();
    const rows = form.editId ? form.rows : form.rows.filter((r) => !isBlank(r));
    if (rows.length === 0) { setFormError("Add at least one contact."); return; }

    const v = (x: string) => (x.trim() === "" ? null : x.trim());
    const payloads = [];
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const label = rows.length > 1 ? `Row ${form.rows.indexOf(r) + 1}: ` : "";
      const brand = brandsMap.get(r.brand_id);
      const email = r.email.trim();
      if (!brand) { setFormError(`${label}pick a brand.`); return; }
      if (!r.contact_name.trim() && !email) { setFormError(`${label}add a name or an email.`); return; }
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { setFormError(`${label}that email doesn't look right.`); return; }
      payloads.push({
        brand_id: brand.id,
        brand_name: brand.name,
        contact_name: v(r.contact_name),
        role: v(r.role),
        email: v(r.email),
        phone: v(r.phone),
        is_day_to_day: r.is_day_to_day,
        website: v(r.website),
        notes: v(r.notes),
      });
    }

    setSavingForm(true);
    setFormError("");
    const res = form.editId
      ? await supabase.from("brand_contacts").update(payloads[0]).eq("id", form.editId).select(SELECT_CONTACT)
      : await supabase.from("brand_contacts").insert(payloads).select(SELECT_CONTACT);
    setSavingForm(false);
    if (res.error || !res.data?.length) { setFormError(res.error?.message ?? "Couldn't save. Please try again."); return; }
    const saved = res.data as BrandContact[];
    setContacts((prev) => form.editId
      ? prev.map((c) => (c.id === saved[0].id ? saved[0] : c))
      : [...saved, ...prev]);

    // Make sure what was just saved is visible.
    const savedBrands = saved.map((c) => brandsMap.get(c.brand_id ?? "")).filter(Boolean) as BrandMeta[];
    if (filterBrand && savedBrands.some((b) => !norm(b.name).includes(norm(filterBrand)))) setFilterBrand("");
    if (filterLead && savedBrands.some((b) => b.cultivate_lead !== filterLead)) setFilterLead("");
    if (!showInactive && savedBrands.some((b) => b.brand_status === "Inactive" || b.archived)) setShowInactive(true);
    setForm(null);
    showToast(form.editId ? "Contact updated" : `${saved.length} contact${saved.length !== 1 ? "s" : ""} added`);
  }

  async function deleteRow(id: string) {
    const ok = window.confirm("Delete this contact? This can't be undone.");
    if (!ok) return;
    const original = contacts.find((c) => c.id === id);
    setContacts((prev) => prev.filter((c) => c.id !== id));
    const { error: err } = await supabase.from("brand_contacts").delete().eq("id", id);
    if (err && original) {
      setContacts((prev) => [original, ...prev]);
      showToast(`Delete failed · ${err.message}`);
    }
  }

  // ── render ───────────────────────────────────────────────────────────────

  if (!authChecked) return <div className="p-6 text-sm" style={{ color: "var(--muted-foreground)" }}>Checking access…</div>;
  if (!authorized) return null;

  return (
    <div className="p-6 space-y-5 min-h-screen">
      {toast && (
        <div className="fixed bottom-5 right-5 z-50 rounded-lg px-4 py-2 text-sm font-medium shadow-lg"
          style={{ background: "var(--foreground)", color: "var(--background)" }}>
          {toast}
        </div>
      )}

      <div>
        <div className="flex items-center gap-3">
          <h1 className="text-3xl font-bold" style={{ color: "var(--foreground)" }}>Brand Contacts</h1>
          <button
            type="button"
            onClick={() => openAdd()}
            disabled={loading}
            className="text-sm px-3 py-1.5 rounded-lg font-medium disabled:opacity-50"
            style={{ background: "var(--foreground)", color: "var(--background)" }}
          >
            + Add Contact
          </button>
        </div>
        <p className="mt-1 text-sm" style={{ color: "var(--muted-foreground)" }}>
          Internal-only directory. Use + Add Contact or ✎ to add and edit · click a cell for a quick edit · click email/phone to copy.
          Status & lead mirror the Roster — edit there.
        </p>
      </div>

      {/* Orphan warning banner */}
      {orphanBrandNames.length > 0 && (
        <div className="rounded-lg border px-4 py-3 text-sm" style={{ background: "#fff7ed", borderColor: "#fed7aa" }}>
          <div className="flex items-center justify-between">
            <span className="font-medium text-orange-800">
              ⚠ {orphanBrandNames.length} contact{orphanBrandNames.length !== 1 ? "s" : ""} linked to a brand_id that no longer exists
            </span>
            <button onClick={() => setShowOrphanPanel((p) => !p)}
              className="text-xs text-orange-700 hover:underline ml-4">
              {showOrphanPanel ? "Hide" : "Show list"}
            </button>
          </div>
          {showOrphanPanel && (
            <div className="mt-2 text-orange-900 text-xs space-y-0.5">
              {orphanBrandNames.map((n) => <div key={n}>· {n}</div>)}
              <div className="mt-2 text-orange-700">
                These contacts are flagged ⚠ in the table. Delete individually with × if confirmed — no bulk removal.
              </div>
            </div>
          )}
        </div>
      )}

      {/* Controls */}
      <div className="flex flex-wrap items-center gap-3">
        <input
          type="text"
          placeholder="Filter by brand name…"
          value={filterBrand}
          onChange={(e) => setFilterBrand(e.target.value)}
          className="w-full max-w-xs rounded-lg px-4 py-2 text-sm focus:outline-none focus:ring-2"
          style={{ border: "1px solid var(--border)", background: "var(--card)", color: "var(--foreground)" }}
        />
        <select
          value={filterLead}
          onChange={(e) => setFilterLead(e.target.value)}
          className="rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2"
          style={{ border: "1px solid var(--border)", background: "var(--card)", color: "var(--foreground)" }}
        >
          <option value="">All leads</option>
          {leadOptions.map((l) => <option key={l} value={l}>{l}</option>)}
        </select>
        <button
          onClick={() => setShowInactive((v) => !v)}
          className="rounded-lg px-3 py-2 text-sm border transition-colors"
          style={showInactive
            ? { background: "#fef2f2", borderColor: "#fca5a5", color: "#991b1b" }
            : { background: "var(--card)", color: "var(--muted-foreground)" }}
        >
          {showInactive ? "Hiding inactive ×" : `Show inactive brands (${inactiveBrandCount})`}
        </button>
        <span className="text-sm ml-auto" style={{ color: "var(--muted-foreground)" }}>
          {totalVisible} contact{totalVisible !== 1 ? "s" : ""} · {groups.length} brand{groups.length !== 1 ? "s" : ""}
        </span>
      </div>

      {error && <p className="text-sm text-red-600">{error}</p>}

      {loading ? (
        <p className="text-sm" style={{ color: "var(--muted-foreground)" }}>Loading…</p>
      ) : (
        <div className="rounded-xl overflow-auto" style={{ border: "1px solid var(--border)", background: "var(--card)" }}>
          <table className="w-full text-sm">
            <thead>
              <tr style={{ background: "var(--secondary)", color: "var(--muted-foreground)", borderBottom: "1px solid var(--border)" }}>
                {CONTACT_COLS.map((col) => (
                  <th key={col.key as string} className="text-left px-3 py-2 font-medium whitespace-nowrap" style={{ minWidth: col.width }}>
                    {col.label}
                  </th>
                ))}
                <th className="px-2 py-2" />
              </tr>
            </thead>

            {groups.map(([groupKey, groupContacts]) => {
              const brandId = groupContacts[0]?.brand_id ?? null;
              const meta = getMeta(brandId);
              const displayName = meta?.name ?? groupContacts[0]?.brand_name?.trim() ?? "(No Brand)";
              const inactive = isInactiveBrand(brandId);
              const orphan = isOrphan(brandId);

              return (
                <tbody key={groupKey}>
                  {/* Brand group header */}
                  <tr style={{
                    background: inactive ? "#fff1f2" : "var(--muted)",
                    borderTop: "2px solid var(--border)",
                  }}>
                    <td colSpan={N_COLS} className="px-3 py-1.5">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-semibold text-xs" style={{ color: "var(--foreground)" }}>
                          {displayName}
                        </span>

                        {orphan && (
                          <span className="text-[10px] font-bold px-1.5 py-0.5 rounded"
                            style={{ background: "#fed7aa", color: "#92400e" }}>
                            ⚠ orphan
                          </span>
                        )}

                        {meta?.cultivate_lead && (
                          <span className="text-xs" style={{ color: "var(--muted-foreground)" }}>
                            · {meta.cultivate_lead}
                          </span>
                        )}

                        {inactive ? (
                          <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded"
                            style={{ background: "#fecaca", color: "#991b1b" }}>
                            Inactive
                          </span>
                        ) : meta ? (
                          <span className="text-[10px] px-1.5 py-0.5 rounded"
                            style={{ background: "#dcfce7", color: "#15803d" }}>
                            Active
                          </span>
                        ) : null}

                        {meta && (
                          <button
                            type="button"
                            onClick={() => openAdd(meta.id)}
                            className="ml-auto text-xs font-medium hover:underline"
                            style={{ color: "var(--foreground)" }}
                            title={`Add a contact to ${meta.name}`}
                          >
                            + Add contact
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>

                  {/* Contact rows */}
                  {groupContacts.map((c, idx) => (
                    <tr
                      key={c.id}
                      style={{
                        background: inactive
                          ? (idx % 2 === 0 ? "#fff1f2" : "#ffe4e6")
                          : (idx % 2 === 0 ? "var(--card)" : "var(--secondary)"),
                        borderTop: "1px solid var(--border)",
                      }}
                    >
                      {CONTACT_COLS.map((col) => {
                        const isEditingCell = editing?.id === c.id && editing.col === col.key;
                        const value = c[col.key];

                        if (col.type === "boolean") {
                          return (
                            <td key={col.key as string} className="px-3 py-2">
                              <input
                                type="checkbox"
                                checked={!!value}
                                onChange={() => toggleDayToDay(c.id, value as boolean | null)}
                                style={{ cursor: "pointer" }}
                              />
                            </td>
                          );
                        }

                        if (isEditingCell) {
                          return (
                            <td key={col.key as string} className="px-1 py-1">
                              <input
                                type={col.type === "email" ? "email" : col.type === "tel" ? "tel" : col.type === "url" ? "url" : "text"}
                                value={editValue}
                                autoFocus
                                onChange={(e) => setEditValue(e.target.value)}
                                onBlur={commitEdit}
                                onKeyDown={(e) => {
                                  if (e.key === "Enter") { e.preventDefault(); commitEdit(); }
                                  else if (e.key === "Escape") { e.preventDefault(); cancelEdit(); }
                                }}
                                className="w-full rounded px-2 py-1 text-sm focus:outline-none focus:ring-1"
                                style={{ border: "1px solid var(--border)", background: "var(--background)", color: "var(--foreground)" }}
                              />
                            </td>
                          );
                        }

                        const isCopyable = col.key === "email" || col.key === "phone";
                        const display = (value as string | null) ?? "";

                        return (
                          <td
                            key={col.key as string}
                            className="px-3 py-2"
                            style={{
                              cursor: isCopyable && display ? "copy" : "text",
                              color: display ? "var(--foreground)" : "var(--muted-foreground)",
                              maxWidth: col.width ?? "16rem",
                              overflow: "hidden",
                              textOverflow: "ellipsis",
                              whiteSpace: "nowrap",
                            }}
                            title={isCopyable && display
                              ? `${display} · click to copy · double-click to edit`
                              : display || "Click to edit"}
                            onClick={() => {
                              if (isCopyable && display) copyToClipboard(display);
                              else startEdit(c.id, col.key, value);
                            }}
                            onDoubleClick={() => startEdit(c.id, col.key, value)}
                          >
                            {display || <span className="italic" style={{ color: "var(--muted-foreground)" }}>—</span>}
                          </td>
                        );
                      })}
                      <td className="px-2 py-2 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => openEdit(c)}
                          title="Edit contact"
                          className="mr-2 text-xs hover:text-foreground transition-colors"
                          style={{ color: "var(--muted-foreground)" }}
                        >
                          ✎
                        </button>
                        <button
                          type="button"
                          onClick={() => deleteRow(c.id)}
                          title="Delete contact"
                          className="text-xs hover:text-red-600 transition-colors"
                          style={{ color: "var(--muted-foreground)" }}
                        >
                          ×
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              );
            })}

            {groups.length === 0 && !loading && (
              <tbody>
                <tr>
                  <td colSpan={N_COLS} className="px-4 py-8 text-sm italic text-center"
                    style={{ color: "var(--muted-foreground)" }}>
                    No contacts match.
                  </td>
                </tr>
              </tbody>
            )}
          </table>

        </div>
      )}
      {form && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => !savingForm && setForm(null)}>
          <div className="w-full max-w-6xl space-y-3 rounded-xl border bg-background p-5 text-foreground shadow-xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold">{form.editId ? "Edit Contact" : "Add Contact/s"}</h2>
              <button type="button" onClick={() => !savingForm && setForm(null)} aria-label="Close" className="text-muted-foreground hover:text-foreground">✕</button>
            </div>
            <p className="text-xs text-muted-foreground">
              {form.editId
                ? "Change any cell, then Save Changes."
                : "One contact per row. Click + for another row (it starts on the same brand). Blank rows are skipped."}
            </p>

            <div className="overflow-x-auto rounded-lg border">
              <table className="text-xs w-full" style={{ borderCollapse: "collapse", minWidth: "max-content" }}>
                <thead>
                  <tr style={{ background: "#CCFBF1" }}>
                    {([
                      ["Brand", 200, true], ["Name", 140, false], ["Role", 120, false], ["Email", 180, false],
                      ["Phone", 120, false], ["Website", 150, false], ["Notes", 200, false],
                    ] as const).map(([label, w, req]) => (
                      <th key={label} className="px-2 h-8 text-left font-semibold whitespace-nowrap"
                        style={{ border: "1px solid var(--border)", color: "#123b52", minWidth: w }}>
                        {label}{req && <span className="text-red-600"> *</span>}
                      </th>
                    ))}
                    <th className="px-2 h-8 font-semibold" style={{ border: "1px solid var(--border)", color: "#123b52" }} title="Day-to-day contact">D2D</th>
                    {!form.editId && <th className="w-8" style={{ border: "1px solid var(--border)" }} />}
                  </tr>
                </thead>
                <tbody>
                  {form.rows.map((r, i) => (
                    <tr key={i}>
                      <td className="p-0" style={{ border: "1px solid var(--border)" }}>
                        <Combobox
                          options={brandOptions}
                          value={r.brand_id}
                          onSelect={(id) => setFormField(i, "brand_id", id)}
                          placeholder="Search brands…"
                          emptyText="No matching brand"
                          inputClassName="h-8 rounded-none border-0 bg-transparent px-2 text-xs shadow-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-teal-500"
                        />
                      </td>
                      {([
                        ["contact_name", "text"], ["role", "text"], ["email", "email"],
                        ["phone", "tel"], ["website", "url"], ["notes", "text"],
                      ] as const).map(([key, type]) => (
                        <td key={key} className="p-0" style={{ border: "1px solid var(--border)" }}>
                          <input
                            type={type}
                            className={"w-full h-8 px-2 text-xs bg-transparent outline-none focus:ring-2 focus:ring-inset focus:ring-teal-500"}
                            value={r[key]}
                            onChange={(e) => setFormField(i, key, e.target.value)}
                          />
                        </td>
                      ))}
                      <td className="text-center" style={{ border: "1px solid var(--border)" }}>
                        <input type="checkbox" checked={r.is_day_to_day} onChange={(e) => setFormField(i, "is_day_to_day", e.target.checked)} />
                      </td>
                      {!form.editId && (
                        <td className="text-center" style={{ border: "1px solid var(--border)" }}>
                          <button type="button" title="Remove row" className="text-muted-foreground hover:text-red-600" onClick={() => removeFormRow(i)}>×</button>
                        </td>
                      )}
                    </tr>
                  ))}
                  {!form.editId && (
                    <tr>
                      <td colSpan={9} className="p-0" style={{ border: "1px solid var(--border)" }}>
                        <button type="button" title="Add row" onClick={addFormRow}
                          className="w-full h-8 text-left px-2 text-sm text-muted-foreground hover:text-foreground hover:bg-secondary">
                          +
                        </button>
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            {formError && <p className="text-sm text-red-600">{formError}</p>}
            <div className="flex justify-end gap-2 pt-1">
              <button type="button" onClick={() => setForm(null)} disabled={savingForm}
                className="px-3 py-1.5 rounded-lg text-sm text-muted-foreground hover:text-foreground disabled:opacity-50">
                Cancel
              </button>
              <button type="button" onClick={saveForm} disabled={savingForm}
                className="px-4 py-1.5 rounded-lg text-sm font-semibold disabled:opacity-50" style={{ background: "#123b52", color: "#fff" }}>
                {savingForm ? "Saving…" : form.editId ? "Save Changes" : "Add Contacts"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
