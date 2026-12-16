"use client";

import { Fragment, useEffect, useMemo, useState } from "react";
import AccessRequests from "@/components/brands/AccessRequests";
import { isAccessApprover } from "@/lib/accessApprovers";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { supabase } from "@/lib/supabaseClient";
import { Combobox } from "@/components/ui/combobox";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

// Sales Ops: admin-only. One card: a title bar with Add Updates / New Tasks, the
// signed-in admin and their upcoming tasks on the left, and on the right view
// tabs (All Updates, OB Updates (coming soon), Task Updates) over a timeline.
// Rows live in sales_ops_updates and sales_ops_tasks (admin-only RLS).

type Role = "admin" | "rep" | "client" | null;
type Person = { id: string; full_name: string; role: string };
type BrandOption = { id: string; name: string; gdrive_folder_url: string | null; created_at: string | null };
type BrandRef = { name: string; archived: boolean | null } | null;

type UpdateRow = {
  id: string;
  created_at: string;
  person_id: string | null;
  created_by: string | null;
  brand_id: string | null;
  about: string;
  notes: string | null;
  private: boolean;
  brand: BrandRef;
  author: { full_name: string | null } | null;
};

type TaskRow = {
  id: string;
  created_at: string;
  person_id: string | null;
  brand_id: string | null;
  title: string;
  notes: string | null;
  due_date: string | null;
  done_on: string | null;
  brand: BrandRef;
  assignee: { full_name: string | null } | null;
  assigner: { full_name: string | null } | null;
};

const DARK_TEAL = "#123b52";
// Starting choices for an update's About; anything else people add joins the list.
// (OB Updates has its own tab.)
const ABOUT_PRESETS = ["NIFs", "KeHE Submission", "UNFI Submission"];
const MINT = "#78f5cd";
const field = "w-full rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500";
const fieldStyle = { border: "1px solid var(--border)", background: "var(--card)", color: "var(--foreground)" } as const;

function todayISO() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function fmtDay(v: string | null) {
  if (!v) return "";
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  const d = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date(v);
  return Number.isNaN(d.getTime()) ? v : d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

const PersonIcon = ({ size = 28 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <circle cx="12" cy="8" r="4" />
    <path d="M4 20c0-4 3.6-6.5 8-6.5s8 2.5 8 6.5z" />
  </svg>
);
const PencilIcon = (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" />
  </svg>
);
const LockIcon = (
  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" />
  </svg>
);
const EyeIcon = (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" />
  </svg>
);
const TrashIcon = (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6M10 11v6M14 11v6" />
  </svg>
);
// Updates, with the "private" column when it exists. Until 20261204_sales_ops_updates_private.sql
// has been run, it loads without it (every update counts as visible to all).
async function loadUpdates() {
  const base = "id,created_at,person_id,created_by,brand_id,about,notes,brand:brands(name,archived),author:profiles!sales_ops_updates_created_by_fkey(full_name)";
  const withPrivate = await supabase.from("sales_ops_updates").select(`${base},private`).order("created_at", { ascending: false });
  if (withPrivate.error?.code !== "42703" && !/private/.test(withPrivate.error?.message ?? "")) return withPrivate;
  return supabase.from("sales_ops_updates").select(base).order("created_at", { ascending: false });
}


export default function SalesOpsPage() {
  const router = useRouter();
  const [authorized, setAuthorized] = useState(false);
  const [repView, setRepView] = useState(false); // reps: OB Progress only, view only
  const [me, setMe] = useState<Person | null>(null);
  const [admins, setAdmins] = useState<Person[]>([]);
  const [brands, setBrands] = useState<BrandOption[]>([]);
  const [updates, setUpdates] = useState<UpdateRow[]>([]);
  const [tasks, setTasks] = useState<TaskRow[]>([]);
  // OB checklist rows, keyed `${brand_id}|${item_key}`. Shared by OB Progress and the OB Updates tab.
  const [obRows, setObRows] = useState<Record<string, ObRow>>({});
  const [obError, setObError] = useState("");
  const [checklistId, setChecklistId] = useState<string | null>(null); // brand whose OB Checklist is open
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [isApprover, setIsApprover] = useState(false);


  async function loadData() {
    setLoading(true);
    const [u, t, ob] = await Promise.all([
      loadUpdates(),
      supabase
        .from("sales_ops_tasks")
        .select("id,created_at,person_id,brand_id,title,notes,due_date,done_on,brand:brands(name,archived),assignee:profiles!sales_ops_tasks_person_id_fkey(full_name),assigner:profiles!sales_ops_tasks_created_by_fkey(full_name)")
        .order("due_date", { ascending: true, nullsFirst: false }),
      supabase
        .from("brand_onboarding_checklist")
        .select("brand_id,item_key,done_on,notes,updated_by,updated_at,updater:profiles!brand_onboarding_checklist_updated_by_fkey(full_name)"),
    ]);
    setObError(ob.error?.message ?? "");
    const obMap: Record<string, ObRow> = {};
    for (const r of (ob.data ?? []) as unknown as ObRow[]) obMap[obKey(r)] = r;
    setObRows(obMap);
    if (u.error || t.error) setError((u.error ?? t.error)!.message);
    // Anything for an archived brand is hidden (items with no brand still show).
    setUpdates(((u.data ?? []) as unknown as UpdateRow[])
      .map((r) => ({ ...r, private: !!r.private }))
      .filter((r) => !r.brand?.archived));
    setTasks(((t.data ?? []) as unknown as TaskRow[]).filter((r) => !r.brand?.archived));
    setLoading(false);
  }

  useEffect(() => {
    (async () => {
      const { data: authData } = await supabase.auth.getUser();
      const uid = authData?.user?.id;
      if (!uid) { router.replace("/login"); return; }
      const { data: profile } = await supabase.from("profiles").select("role").eq("id", uid).maybeSingle();
      const myRole = (profile as { role: Role } | null)?.role;
      if (myRole !== "admin" && myRole !== "rep") { router.replace("/brands"); return; }
      setAuthorized(true);
      setIsApprover(myRole === "admin" && isAccessApprover(authData.user?.email));
      if (myRole === "rep") {
        // Reps see OB Progress only, read-only (no tasks/updates).
        setRepView(true);
        const [brandsRes, ob] = await Promise.all([
          supabase.from("brands").select("id,name,gdrive_folder_url,created_at").eq("archived", false).order("name"),
          supabase.from("brand_onboarding_checklist")
            .select("brand_id,item_key,done_on,notes,updated_by,updated_at,updater:profiles!brand_onboarding_checklist_updated_by_fkey(full_name)"),
        ]);
        setBrands((brandsRes.data ?? []) as BrandOption[]);
        setObError(ob.error?.message ?? "");
        const obMap: Record<string, ObRow> = {};
        ((ob.data ?? []) as unknown as ObRow[]).forEach((r) => { obMap[obKey(r)] = r; });
        setObRows(obMap);
        setMe({ id: uid, full_name: authData.user?.email ?? "Me", role: "rep" });
        setLoading(false);
        return;
      }
      const [brandsRes, adminsRes] = await Promise.all([
        supabase.from("brands").select("id,name,gdrive_folder_url,created_at").eq("archived", false).order("name"),
        // Only admins can open Sales Ops, so tasks are assigned between admins.
        supabase.from("profiles").select("id,full_name,role").eq("role", "admin").order("full_name"),
      ]);
      setBrands((brandsRes.data ?? []) as BrandOption[]);
      const list = ((adminsRes.data ?? []) as Person[]).filter((p) => p.full_name);
      setAdmins(list);
      setMe(list.find((p) => p.id === uid) ?? { id: uid, full_name: authData.user?.email ?? "Me", role: "admin" });
      await loadData();
    })();
  }, [router]);

  if (!authorized || !me) return <div className="p-6 text-sm text-muted-foreground">Loading…</div>;

  if (repView) {
    return (
      <div className="space-y-6 p-6">
        <div>
          <h1 className="text-3xl font-bold text-foreground">OB Progress</h1>
          <p className="mt-1 text-muted-foreground">View only. Ask an admin to make changes.</p>
        </div>
        {loading ? <p className="text-sm text-muted-foreground">Loading…</p> : (
          <ObProgress brands={brands} me={me} rows={obRows} setRows={setObRows} loadError={obError}
            checklistId={checklistId} setChecklistId={setChecklistId} readOnly />
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6 p-6">
      <div>
        <h1 className="text-3xl font-bold text-foreground">Sales Ops</h1>
        <p className="mt-1 text-muted-foreground">Admin only. Your tasks, and everyone&apos;s updates.</p>
      </div>


      {error && <p className="text-sm text-red-600">Error: {error}</p>}
      {loading && <p className="text-sm text-muted-foreground">Loading…</p>}

      {/* Request Access approvals: only Zyrah and Siobhan (lib/accessApprovers) */}
      {isApprover && <div id="access-requests" className="scroll-mt-4"><AccessRequests /></div>}

      {!loading && (
        <PersonCard
          person={me}
          admins={admins}
          brands={brands}
          myTasks={tasks.filter((t) => t.person_id === me.id)}
          allUpdates={updates}
          allTasks={tasks}
          onChanged={loadData}
          setTasks={setTasks}
          setUpdates={setUpdates}
          obRows={obRows}
          onOpenChecklist={setChecklistId}
        />
      )}

      {!loading && <ObProgress brands={brands} me={me} rows={obRows} setRows={setObRows} loadError={obError}
        checklistId={checklistId} setChecklistId={setChecklistId} />}
    </div>
  );
}

type View = "brand" | "ob" | "task";
const VIEWS: { value: View; label: string }[] = [
  { value: "brand", label: "All Updates" },
  { value: "ob", label: "OB Updates" },
  { value: "task", label: "Task Updates" },
];
const YEAR_BLUE = "#1f7fb6";

function PersonCard({
  person, admins, brands, myTasks, allUpdates, allTasks, onChanged, setTasks, setUpdates, obRows, onOpenChecklist,
}: {
  person: Person;
  admins: Person[];
  brands: BrandOption[];
  myTasks: TaskRow[];
  allUpdates: UpdateRow[];
  allTasks: TaskRow[];
  onChanged: () => Promise<void>;
  setTasks: React.Dispatch<React.SetStateAction<TaskRow[]>>;
  setUpdates: React.Dispatch<React.SetStateAction<UpdateRow[]>>;
  obRows: Record<string, ObRow>;
  onOpenChecklist: (brandId: string) => void;
}) {
  // Right side: view tabs (All Updates / OB Updates / Task Updates) and a timeline.
  // The title-bar buttons open the add forms.
  const [view, setView] = useState<View>("brand");
  const [showUpdForm, setShowUpdForm] = useState(false);
  const [showTaskForm, setShowTaskForm] = useState(false);
  const [cardError, setCardError] = useState("");
  const [upd, setUpd] = useState({ brand_id: "", about: "", notes: "" });
  const blankTask = () => ({ brand_id: "", title: "", due_date: "", notes: "", assigned_to: person.id, assigned_by: person.id });
  const [tsk, setTsk] = useState(blankTask);
  const [saving, setSaving] = useState<"" | "update" | "task">("");
  const [savedMsg, setSavedMsg] = useState("");
  // Editing a posted update in place.
  const [editId, setEditId] = useState<string | null>(null);
  const [edit, setEdit] = useState({ brand_id: "", about: "", notes: "" });
  // Editing a task in place (Task Updates).
  const [taskEditId, setTaskEditId] = useState<string | null>(null);
  const [taskEdit, setTaskEdit] = useState({ brand_id: "", title: "", due_date: "", notes: "", person_id: "" });

  const brandOptions = [{ value: "", label: "— No brand —" }, ...brands.map((b) => ({ value: b.id, label: b.name }))];
  const adminOptions = admins.map((a) => ({ value: a.id, label: a.id === person.id ? `${a.full_name} (me)` : a.full_name }));
  const openTasks = myTasks.filter((t) => !t.done_on);
  const followUps = obFollowUps(brands, obRows);
  const [followOpen, setFollowOpen] = useState(false);
  // Kick off dates from today on, soonest first.
  const kickoffs = brands
    .filter((b) => isObBrand(b, obRows))
    .map((b) => ({ brand: b, date: obRows[`${b.id}|${OB_KICKOFF_KEY}`]?.done_on ?? "" }))
    .filter((k) => k.date && k.date >= todayISO())
    .map((k) => ({ ...k, days: -daysSince(k.date) }))
    .sort((a, b) => a.date.localeCompare(b.date));
  const today = todayISO();
  const overdueCount = openTasks.filter((t) => t.due_date && t.due_date < today).length;

  // Search box plus "Show" filters. Kind is an update's About (All Updates only).
  // User is who posted the update / who did the task.
  const [query, setQuery] = useState("");
  const [showBrand, setShowBrand] = useState("all");
  const [showKind, setShowKind] = useState("all");
  const [showUser, setShowUser] = useState("all");

  const kindOptions = useMemo(() => {
    const seen = new Map<string, string>();
    for (const k of [...ABOUT_PRESETS, ...allUpdates.map((u) => u.about.trim())]) {
      if (k && !seen.has(k.toLowerCase())) seen.set(k.toLowerCase(), k);
    }
    return [
      { value: "all", label: "All Kinds" },
      ...[...seen.values()].sort((a, b) => a.localeCompare(b)).map((k) => ({ value: k.toLowerCase(), label: k })),
    ];
  }, [allUpdates]);

  // About choices: the presets plus every About already used, A to Z, no duplicates.
  const aboutOptions = useMemo(() => {
    const seen = new Map<string, string>();
    for (const k of [...ABOUT_PRESETS, ...allUpdates.map((u) => u.about.trim())]) {
      if (k && !seen.has(k.toLowerCase())) seen.set(k.toLowerCase(), k);
    }
    return [...seen.values()].sort((a, b) => a.localeCompare(b)).map((k) => ({ value: k, label: k }));
  }, [allUpdates]);

  const q = query.trim().toLowerCase();
  const matches = (...parts: (string | null | undefined)[]) => !q || parts.filter(Boolean).join(" ").toLowerCase().includes(q);
  const brandOk = (id: string | null) => showBrand === "all" || id === showBrand;
  const userOk = (id: string | null) => showUser === "all" || id === showUser;
  const updateFeed = allUpdates
    .filter((u) => brandOk(u.brand_id) && userOk(u.created_by) && (showKind === "all" || u.about.trim().toLowerCase() === showKind)
      && matches(u.about, u.notes, u.brand?.name, u.author?.full_name))
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
  // Task Updates: every task, open or done. Open first (overdue / soonest due on top, no due date last),
  // then done tasks, most recently done first.
  const taskFeed = allTasks
    .filter((t) => brandOk(t.brand_id) && userOk(t.person_id)
      && matches(t.title, t.notes, t.brand?.name, t.assignee?.full_name, t.assigner?.full_name))
    .sort((a, b) => {
      if (!!a.done_on !== !!b.done_on) return a.done_on ? 1 : -1;
      if (a.done_on && b.done_on) return b.done_on.localeCompare(a.done_on);
      return (a.due_date ?? "9999").localeCompare(b.due_date ?? "9999") || a.title.localeCompare(b.title);
    });
  // OB Updates: notes for brands in OB Progress (archived and pre-OB_START brands left out).
  const brandName = new Map(brands
    .filter((b) => isObBrand(b, obRows))
    .map((b) => [b.id, b.name]));
  // OB Updates filters by Brand only; User applies to the other two tabs, Kind to All Updates.
  const filtering = !!q || showBrand !== "all" || (view !== "ob" && showUser !== "all") || (view === "brand" && showKind !== "all");

  function flash(msg: string) {
    setSavedMsg(msg);
    setTimeout(() => setSavedMsg(""), 2500);
  }

  async function addUpdate() {
    if (!upd.about.trim()) { setCardError("About is required."); return; }
    setSaving("update"); setCardError("");
    const { error } = await supabase.from("sales_ops_updates").insert({
      person_id: person.id, brand_id: upd.brand_id || null, about: upd.about.trim(), notes: upd.notes.trim() || null,
    });
    setSaving("");
    if (error) { setCardError(error.message); return; }
    setUpd({ brand_id: "", about: "", notes: "" });
    setShowUpdForm(false);
    flash("Update added");
    await onChanged();
  }

  async function addTask() {
    if (!tsk.title.trim()) { setCardError("Task title is required."); return; }
    setSaving("task"); setCardError("");
    const { error } = await supabase.from("sales_ops_tasks").insert({
      person_id: tsk.assigned_to || person.id, created_by: tsk.assigned_by || person.id,
      brand_id: tsk.brand_id || null, title: tsk.title.trim(),
      due_date: tsk.due_date || null, notes: tsk.notes.trim() || null,
    });
    setSaving("");
    if (error) { setCardError(error.message); return; }
    const toName = admins.find((a) => a.id === tsk.assigned_to)?.full_name;
    setTsk(blankTask());
    setShowTaskForm(false);
    flash(tsk.assigned_to === person.id ? "Task added" : `Task assigned to ${toName ?? "them"}`);
    await onChanged();
  }

  // Tick = done today; untick = back to upcoming. The done date can be changed in Task Updates.
  async function setDone(t: TaskRow, doneOn: string | null) {
    setTasks((prev) => prev.map((x) => (x.id === t.id ? { ...x, done_on: doneOn } : x)));
    const { data, error } = await supabase.from("sales_ops_tasks").update({ done_on: doneOn }).eq("id", t.id).select("id");
    if (error || !data?.length) {
      setTasks((prev) => prev.map((x) => (x.id === t.id ? { ...x, done_on: t.done_on } : x)));
      setCardError(error?.message ?? "Not saved: you don't have permission to change this task.");
    }
  }

  // Visible to everyone, or only to the person who posted it.
  async function setPrivate(u: UpdateRow, value: boolean) {
    setUpdates((prev) => prev.map((x) => (x.id === u.id ? { ...x, private: value } : x)));
    const { data, error } = await supabase.from("sales_ops_updates").update({ private: value }).eq("id", u.id).select("id");
    if (error || !data?.length) {
      setUpdates((prev) => prev.map((x) => (x.id === u.id ? { ...x, private: u.private } : x)));
      setCardError(error?.message ?? "Not saved: you can only change your own updates.");
    }
  }

  function startEdit(u: UpdateRow) {
    setEditId(u.id);
    setEdit({ brand_id: u.brand_id ?? "", about: u.about, notes: u.notes ?? "" });
    setCardError("");
  }

  function startTaskEdit(t: TaskRow) {
    setTaskEditId(t.id);
    setTaskEdit({ brand_id: t.brand_id ?? "", title: t.title, due_date: t.due_date ?? "", notes: t.notes ?? "", person_id: t.person_id ?? "" });
    setCardError("");
  }

  async function saveTaskEdit() {
    if (!taskEditId) return;
    if (!taskEdit.title.trim()) { setCardError("Task title is required."); return; }
    setSaving("task"); setCardError("");
    const { data, error } = await supabase.from("sales_ops_tasks")
      .update({
        brand_id: taskEdit.brand_id || null, title: taskEdit.title.trim(), due_date: taskEdit.due_date || null,
        notes: taskEdit.notes.trim() || null, ...(taskEdit.person_id ? { person_id: taskEdit.person_id } : {}),
      })
      .eq("id", taskEditId).select("id");
    setSaving("");
    if (error || !data?.length) { setCardError(error?.message ?? "Not saved: you don't have permission to edit this task."); return; }
    setTaskEditId(null);
    flash("Task saved");
    await onChanged();
  }

  async function saveEdit() {
    if (!editId) return;
    if (!edit.about.trim()) { setCardError("About is required."); return; }
    setSaving("update"); setCardError("");
    const { data, error } = await supabase.from("sales_ops_updates")
      .update({ brand_id: edit.brand_id || null, about: edit.about.trim(), notes: edit.notes.trim() || null })
      .eq("id", editId).select("id");
    setSaving("");
    if (error || !data?.length) { setCardError(error?.message ?? "Not saved: you don't have permission to edit this update."); return; }
    setEditId(null);
    flash("Update saved");
    await onChanged();
  }

  async function remove(table: "sales_ops_updates" | "sales_ops_tasks", id: string, label: string) {
    if (!window.confirm(`Delete ${label}? This can't be undone.`)) return;
    const { error } = await supabase.from(table).delete().eq("id", id);
    if (error) { setCardError(error.message); return; }
    if (table === "sales_ops_tasks") setTasks((prev) => prev.filter((x) => x.id !== id));
    else setUpdates((prev) => prev.filter((x) => x.id !== id));
  }

  // Title-bar buttons jump to their view and open (or close) its form.
  function openUpdateForm() { setView("brand"); setShowTaskForm(false); setShowUpdForm((s) => view !== "brand" || !s); setCardError(""); }
  function openTaskForm() { setView("task"); setShowUpdForm(false); setShowTaskForm((s) => view !== "task" || !s); setCardError(""); }

  const smallBtn = "flex h-6 w-6 shrink-0 items-center justify-center rounded-md transition hover:opacity-80";
  const smallBtnStyle = { border: "1px solid var(--border)", color: "var(--foreground)" } as const;
  const barBtn = "inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-sm font-medium transition hover:bg-white/20";
  const barBtnStyle = (on: boolean) => ({
    background: on ? "rgba(255,255,255,0.22)" : "rgba(255,255,255,0.10)",
    border: "1px solid rgba(255,255,255,0.25)",
    color: "#fff",
  });
  const filterInput = "h-8 rounded-lg text-xs md:text-xs shadow-none";
  const emptyBox = (text: string) => (
    <div className="rounded-xl px-4 py-6 text-sm text-center" style={{ border: "1px dashed var(--border)", color: "var(--muted-foreground)" }}>
      {text}
    </div>
  );

  // icon: shown in a small circle on the timeline line instead of the plain dot (OB Updates).
  type Item = { key: string; when: string; dot: string; body: React.ReactNode; tail: React.ReactNode; group?: string; icon?: React.ReactNode; iconFg?: string };
  const itemRow = (it: Item) => (
    <div key={it.key} className="group relative flex items-start gap-3 rounded-lg px-2 py-2 hover:bg-[var(--muted)]">
      {it.icon ? (
        <span className="absolute top-2 flex h-5 w-5 items-center justify-center rounded-full"
          style={{ left: -31, background: it.dot, color: it.iconFg ?? "#fff", boxShadow: "0 0 0 3px var(--card)" }}>
          {it.icon}
        </span>
      ) : (
        <span className="absolute top-3.5 h-3 w-3 rounded-full" style={{ left: -27, background: it.dot, boxShadow: "0 0 0 3px var(--card)" }} />
      )}
      <div className="min-w-0 flex-1">{it.body}</div>
      <div className="flex items-center gap-2 shrink-0">{it.tail}</div>
    </div>
  );

  // Timeline: a red "Now" line, then items newest first.
  // Task Updates: open tasks always on top ("To do"), done tasks pushed below ("Done").
  function taskSections(open: Item[], done: Item[], emptyText: string) {
    const head = (label: string, n: number, color: string) => (
      <div className="flex items-center gap-2 pl-1">
        <span className="text-xs font-bold uppercase tracking-wider" style={{ color }}>{label}</span>
        <span className="rounded-full px-1.5 text-[10px] font-semibold" style={{ background: "var(--muted)", color }}>{n}</span>
        <span className="h-px flex-1" style={{ background: "var(--border)" }} />
      </div>
    );
    if (open.length + done.length === 0) return <div className="max-h-[40vh] overflow-y-auto pr-1">{emptyBox(emptyText)}</div>;
    return (
      <div className="space-y-3 max-h-[40vh] overflow-y-auto pr-1">
        {head("To do", open.length, DARK_TEAL)}
        {open.length === 0
          ? <div className="pl-1 text-sm text-muted-foreground">Nothing open.</div>
          : <div className="ml-2 pl-5 space-y-1" style={{ borderLeft: "2px solid var(--border)" }}>{open.map(itemRow)}</div>}
        {done.length > 0 && head("Done", done.length, "#15803d")}
        {done.length > 0 && <div className="ml-2 pl-5 space-y-1" style={{ borderLeft: "2px solid var(--border)" }}>{done.map(itemRow)}</div>}
      </div>
    );
  }

  function timeline(items: Item[], emptyText: string) {
    return (
      <div className="space-y-4 max-h-[40vh] overflow-y-auto pr-1">
        <div className="flex items-center gap-2 pl-1">
          <span className="h-2.5 w-2.5 rounded-full bg-red-500" />
          <span className="h-px flex-1 bg-red-500" />
          <span className="text-sm font-medium text-red-500">Now</span>
        </div>
        {items.length === 0 ? emptyBox(emptyText) : (
          <div className="ml-2 pl-5 space-y-1" style={{ borderLeft: "2px solid var(--border)" }}>
            {items.map(itemRow)}
          </div>
        )}
      </div>
    );
  }

  const updateItems: Item[] = updateFeed.map((u) => ({
    key: `u-${u.id}`,
    when: u.created_at,
    dot: MINT,
    body: editId === u.id ? (
      <div className="space-y-2">
        <div className="grid grid-cols-1 md:grid-cols-[180px_1fr] gap-2">
          <Combobox options={brandOptions} value={edit.brand_id} onSelect={(v) => setEdit((d) => ({ ...d, brand_id: v }))}
            placeholder="Brand…" emptyText="No matching brand." />
          <Combobox options={aboutOptions} value={edit.about} onSelect={(v) => setEdit((d) => ({ ...d, about: v }))}
            creatable placeholder="About * (pick or type a new one)" emptyText="Type to add a new one." />
        </div>
        <textarea rows={2} className={field} style={fieldStyle} placeholder="Notes about the update" value={edit.notes}
          onChange={(e) => setEdit((d) => ({ ...d, notes: e.target.value }))} />
        <div className="flex justify-end gap-2">
          <button type="button" onClick={() => setEditId(null)} className="px-3 py-1.5 rounded-lg text-sm" style={smallBtnStyle}>Cancel</button>
          <button type="button" onClick={saveEdit} disabled={saving !== ""}
            className="px-4 py-1.5 rounded-lg text-sm font-medium disabled:opacity-50" style={{ background: DARK_TEAL, color: "#fff" }}>
            {saving === "update" ? "Saving…" : "Save"}
          </button>
        </div>
      </div>
    ) : (
      <>
        <div className="text-sm text-foreground">
          <span className="font-semibold">{u.brand?.name ? `${u.brand.name}: ` : ""}{u.about}</span>
          <span className="text-xs text-muted-foreground">
            {u.author?.full_name ? ` · ${u.author.full_name}` : ""} · {fmtDay(u.created_at)}
          </span>
          {u.private && (
            <span className="ml-1.5 inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 align-middle text-[10px] font-semibold"
              style={{ background: "#e5e7eb", color: "#374151" }} title="Only you can see this update">
              {LockIcon} Only me
            </span>
          )}
        </div>
        {u.notes && <div className="text-xs whitespace-pre-wrap text-foreground">{u.notes}</div>}
      </>
    ),
    tail: (
      <>
        {editId !== u.id && (
          <button type="button" title="Edit update" aria-label="Edit update" className={smallBtn} style={smallBtnStyle}
            onClick={() => startEdit(u)}>{PencilIcon}</button>
        )}
        {u.created_by === person.id && (
          <button type="button" onClick={() => setPrivate(u, !u.private)} aria-pressed={u.private}
            title={u.private ? "Only you can see this. Click to show it to everyone." : "Everyone can see this. Click to make it only visible to you."}
            aria-label={u.private ? "Make visible to all" : "Make visible only to me"}
            className={smallBtn} style={u.private ? { ...smallBtnStyle, background: "#e5e7eb" } : smallBtnStyle}>
            {u.private ? LockIcon : EyeIcon}
          </button>
        )}
        <button type="button" title="Delete update" aria-label="Delete update" className={smallBtn} style={smallBtnStyle}
          onClick={() => remove("sales_ops_updates", u.id, "this update")}>{TrashIcon}</button>
      </>
    ),
  }));

  // OB Updates = notes: the brand card's notes and any notes on OB Checklist items, newest first.
  // Only the latest version of each note is stored, so there's one entry per brand / item.
  const obNoteItems: Item[] = Object.values(obRows)
    .filter((r) => (r.item_key === OB_BRAND_NOTES_KEY || OB_LABEL.has(r.item_key)) && r.notes?.trim() && r.updated_at
      && brandName.has(r.brand_id) && brandOk(r.brand_id)
      && matches(brandName.get(r.brand_id), r.item_key === OB_BRAND_NOTES_KEY ? "brand notes" : OB_LABEL.get(r.item_key), r.notes, r.updater?.full_name))
    .map((r) => ({
      key: `obn-${obKey(r)}`,
      when: r.updated_at!,
      group: r.brand_id,
      dot: "#fde68a",
      iconFg: "#92400e",
      icon: ObNoteIcon,
      body: (
        <>
          <div className="text-sm text-foreground">
            <span className="font-semibold">{brandName.get(r.brand_id)}</span>
            {r.item_key === OB_BRAND_NOTES_KEY ? (
              <span className="text-muted-foreground"> · Brand notes</span>
            ) : (
              <span className="text-muted-foreground"> · Checklist: <span className="font-medium text-foreground">{OB_LABEL.get(r.item_key)}</span>
                {!!r.done_on && <span className="ml-1 rounded-full px-1.5 py-px text-[10px] font-semibold" style={{ background: "#dcfce7", color: "#15803d" }}>Done</span>}
              </span>
            )}
          </div>
          <div className="mt-1 rounded-md px-2.5 py-1.5 text-sm leading-relaxed whitespace-pre-wrap break-words text-foreground" style={{ background: "#fffbeb", border: "1px solid #fde68a" }}>
            {r.notes}
          </div>
          {r.updater?.full_name && <div className="text-xs text-muted-foreground">Edited by {r.updater.full_name}</div>}
        </>
      ),
      tail: <span className="text-sm whitespace-nowrap" style={{ color: YEAR_BLUE }}>{fmtDay(r.updated_at!.slice(0, 10))}</span>,
    }));
  const obItems: Item[] = obNoteItems.slice().sort((a, b) => b.when.localeCompare(a.when));
  const obEmpty = filtering ? "Nothing matches these filters." : "No OB notes yet.";

  const taskEditForm = (
    <div className="space-y-2">
      <div className="grid grid-cols-1 md:grid-cols-[180px_1fr_150px] gap-2">
        <Combobox options={brandOptions} value={taskEdit.brand_id} onSelect={(v) => setTaskEdit((d) => ({ ...d, brand_id: v }))}
          placeholder="Brand…" emptyText="No matching brand." />
        <input className={field} style={fieldStyle} placeholder="Task *" value={taskEdit.title} autoFocus
          onChange={(e) => setTaskEdit((d) => ({ ...d, title: e.target.value }))} />
        <input type="date" title="Due date" className={field} style={fieldStyle} value={taskEdit.due_date}
          onChange={(e) => setTaskEdit((d) => ({ ...d, due_date: e.target.value }))} />
      </div>
      <textarea rows={2} className={field} style={fieldStyle} placeholder="Notes (optional)" value={taskEdit.notes}
        onChange={(e) => setTaskEdit((d) => ({ ...d, notes: e.target.value }))} />
      <label className="block space-y-1">
        <span className="text-xs font-medium text-muted-foreground">Assigned to</span>
        <Combobox options={adminOptions} value={taskEdit.person_id} onSelect={(v) => setTaskEdit((d) => ({ ...d, person_id: v }))}
          placeholder="Search admins…" emptyText="No match." />
      </label>
      <div className="flex justify-end gap-2">
        <button type="button" onClick={() => setTaskEditId(null)} className="px-3 py-1.5 rounded-lg text-sm" style={smallBtnStyle}>Cancel</button>
        <button type="button" onClick={saveTaskEdit} disabled={saving !== ""}
          className="px-4 py-1.5 rounded-lg text-sm font-medium disabled:opacity-50" style={{ background: DARK_TEAL, color: "#fff" }}>
          {saving === "task" ? "Saving…" : "Save"}
        </button>
      </div>
    </div>
  );
  const editTaskBtn = (t: TaskRow) => (
    <button type="button" title="Edit task" aria-label={`Edit ${t.title}`} className={smallBtn} style={smallBtnStyle}
      onClick={() => startTaskEdit(t)}>{PencilIcon}</button>
  );

  const taskItems: Item[] = taskFeed.map((t) => {
    if (taskEditId === t.id) {
      return { key: `t-${t.id}`, when: t.due_date ?? t.done_on ?? "", dot: DARK_TEAL, body: taskEditForm, tail: null };
    }
    const meta = [t.assignee?.full_name ? `${t.done_on ? "by" : "for"} ${t.assignee.full_name}` : "", t.brand?.name, t.notes,
      t.assigner?.full_name && t.assigner.full_name !== t.assignee?.full_name ? `assigned by ${t.assigner.full_name}` : ""].filter(Boolean).join(" · ");
    if (!t.done_on) {
      const overdue = !!t.due_date && t.due_date < today;
      return {
        key: `t-${t.id}`,
        when: t.due_date ?? "",
        dot: overdue ? "#dc2626" : "#f59e0b",
        body: (
          <div className="flex items-start gap-2.5">
            <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer" title="Mark done (today)"
              aria-label={`Mark "${t.title}" done`} checked={false} onChange={() => setDone(t, today)} />
            <div className="min-w-0">
              <div className="text-sm font-semibold text-foreground">{t.title}</div>
              {meta && <div className="text-xs text-muted-foreground">{meta}</div>}
            </div>
          </div>
        ),
        tail: (
          <>
            {t.due_date
              ? <span className={`text-xs whitespace-nowrap ${overdue ? "text-red-600 font-semibold" : "text-muted-foreground"}`}>{overdue ? "Overdue · " : "Due "}{fmtDay(t.due_date)}</span>
              : <span className="text-xs text-muted-foreground whitespace-nowrap">No due date</span>}
            {editTaskBtn(t)}
            <button type="button" title="Delete task" aria-label={`Delete ${t.title}`} className={smallBtn} style={smallBtnStyle}
              onClick={() => remove("sales_ops_tasks", t.id, `the task "${t.title}"`)}>{TrashIcon}</button>
          </>
        ),
      };
    }
    return {
    key: `t-${t.id}`,
    when: t.done_on,
    dot: MINT,
    body: (
      <>
        <div className="text-sm font-semibold text-foreground">Done: {t.title}</div>
        {meta && <div className="text-xs text-muted-foreground">{meta}</div>}
        <button type="button" className="text-xs underline text-muted-foreground" onClick={() => setDone(t, null)}>Mark not done</button>
      </>
    ),
    tail: (
      <>
        <input type="date" title="Done date" className="rounded-md px-1.5 py-0.5 text-sm" style={{ ...fieldStyle, color: YEAR_BLUE }}
          value={t.done_on ?? ""} onChange={(e) => { if (e.target.value) setDone(t, e.target.value); }} />
        {editTaskBtn(t)}
      </>
    ),
    };
  });

  const stat = (label: string, value: React.ReactNode) => (
    <div className="flex-1 rounded-lg px-2 py-1.5 text-center" style={{ background: "var(--muted)", border: "1px solid var(--border)" }}>
      <div className="text-lg font-bold leading-tight text-foreground">{value}</div>
      <div className="text-[11px] text-muted-foreground">{label}</div>
    </div>
  );

  return (
    <div className="rounded-2xl overflow-hidden" style={{ border: "1px solid var(--border)", background: "var(--card)" }}>
      {/* Title bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3" style={{ background: DARK_TEAL, color: "#fff" }}>
        {/* Person: icon, name and role in the title bar */}
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full" style={{ background: MINT, color: DARK_TEAL }}>
            <PersonIcon size={24} />
          </div>
          <div className="min-w-0">
            <div className="text-2xl font-semibold leading-tight truncate">{person.full_name}</div>
            <div className="text-xs capitalize" style={{ color: "#cfe9e1" }}>{person.role}</div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={barBtn} style={barBtnStyle(view === "brand" && showUpdForm)} onClick={openUpdateForm}
            aria-expanded={view === "brand" && showUpdForm}>
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke={MINT} strokeWidth="2.8" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
            Add Updates
          </button>
          <button type="button" className={barBtn} style={barBtnStyle(view === "task" && showTaskForm)} onClick={openTaskForm}
            aria-expanded={view === "task" && showTaskForm}>
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#4ade80" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12.5 10 17.5 19 7" /></svg>
            New Tasks
          </button>
          <button type="button" className={barBtn} style={barBtnStyle(false)}
            onClick={() => document.getElementById("ob-progress")?.scrollIntoView({ behavior: "smooth", block: "start" })}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke={MINT} strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 5v14M6 13l6 6 6-6" /></svg>
            Jump to OB Progress
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,0.85fr)_minmax(0,1.4fr)]">
        {/* Left: person details, OB follow-ups, kick offs (tasks live in the Task Updates tab) */}
        <div className="p-5 space-y-5 min-w-0 lg:border-r lg:max-h-[58vh] lg:overflow-y-auto" style={{ borderColor: "var(--border)" }}>
          <div className="flex gap-2">
            {stat("Open tasks", openTasks.length)}
            {stat("Overdue", <span className={overdueCount ? "text-red-600" : ""}>{overdueCount}</span>)}
            {stat("Updates", allUpdates.filter((u) => u.created_by === person.id).length)}
          </div>

          {/* Brands needing an OB follow-up: opens in a side panel */}
          <button type="button" onClick={() => setFollowOpen(true)} title="See the brands that need an OB follow-up"
            className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left transition hover:opacity-85"
            style={{ background: "var(--muted)", border: "1px solid var(--border)" }}>
            <span className="text-sm font-semibold text-foreground">Brands that need OB Follow Up ({followUps.length})</span>
            <span className="ml-auto flex items-center gap-1">
              {([1, 2, 3] as ObTier[]).map((t) => {
                const n = followUps.filter((f) => f.tier === t).length;
                return n ? (
                  <span key={t} title={TIERS[t].label} className="rounded-full px-1.5 text-[11px] font-semibold"
                    style={{ background: TIERS[t].bg, color: TIERS[t].color }}>{n}</span>
                ) : null;
              })}
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"
                aria-hidden="true" className="text-foreground"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
            </span>
          </button>

          {/* Upcoming kick offs (from the Kick Off Date on OB Progress cards) */}
          <div className="space-y-2">
            <div className="text-sm font-semibold text-foreground">Upcoming Kick Offs ({kickoffs.length})</div>
            {kickoffs.length === 0 ? (
              <div className="text-sm text-muted-foreground">No kick offs scheduled.</div>
            ) : (
              <ul className="space-y-1.5">
                {kickoffs.map((k) => (
                  <li key={k.brand.id} className="flex items-center gap-2.5 rounded-lg px-2.5 py-2"
                    style={{ background: "var(--muted)", border: "1px solid var(--border)", borderLeft: `4px solid ${MINT}` }}>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-medium text-foreground truncate">{k.brand.name}</div>
                      <div className="text-xs text-muted-foreground">{fmtDay(k.date)}</div>
                    </div>
                    <span className="text-xs font-semibold whitespace-nowrap" style={{ color: k.days === 0 ? "#16a34a" : DARK_TEAL }}>
                      {k.days === 0 ? "Today" : k.days === 1 ? "Tomorrow" : `In ${k.days} days`}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Follow-up side panel, grouped by tier */}
          <Sheet open={followOpen} onOpenChange={setFollowOpen}>
            <SheetContent side="right" className="w-full sm:max-w-md gap-0 p-0">
              <SheetHeader className="px-4 py-3 pr-12 gap-0.5" style={{ background: DARK_TEAL, color: "#fff" }}>
                <SheetTitle className="text-lg" style={{ color: "#fff" }}>Brands that need OB Follow Up</SheetTitle>
                <SheetDescription className="text-xs" style={{ color: "rgba(255,255,255,0.8)" }}>
                  {followUps.length} brand{followUps.length === 1 ? "" : "s"}. Click one to open its OB Checklist.
                </SheetDescription>
              </SheetHeader>
              <div className="flex-1 overflow-y-auto p-4 space-y-4">
                {followUps.length === 0 ? (
                  <div className="text-sm text-center text-muted-foreground py-6">All OB brands are on track.</div>
                ) : ([1, 2, 3] as ObTier[]).map((tier) => {
                  const group = followUps.filter((f) => f.tier === tier);
                  if (group.length === 0) return null;
                  return (
                    <div key={tier} className="space-y-1.5">
                      <div className="flex items-center gap-2">
                        <TierChip tier={tier} />
                        <span className="text-xs text-muted-foreground">{group.length}</span>
                      </div>
                      <ul className="space-y-1.5">
                        {group.map((f) => (
                          <li key={f.brand.id}>
                            <button type="button" onClick={() => { setFollowOpen(false); onOpenChecklist(f.brand.id); }} title="Open the OB Checklist"
                              className="w-full flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition hover:opacity-80"
                              style={{ background: TIERS[tier].bg, border: "1px solid var(--border)", borderLeft: `4px solid ${TIERS[tier].color}` }}>
                              <div className="min-w-0 flex-1">
                                <div className="text-sm font-medium truncate" style={{ color: "#1f2937" }}>{f.brand.name}</div>
                                <div className="text-xs" style={{ color: "#4b5563" }}>{f.reason} · OB start {fmtDay(obStartOf(f.brand, obRows))}</div>
                              </div>
                              <span className="text-xs font-semibold whitespace-nowrap" style={{ color: TIERS[tier].color }}>
                                {Math.round((f.done / OB_ITEMS.length) * 100)}%
                              </span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    </div>
                  );
                })}
              </div>
            </SheetContent>
          </Sheet>
        </div>

        {/* Right: view tabs, search, filters, timeline */}
        <div className="min-w-0">
          <div className="flex flex-wrap items-end gap-3 px-4 pt-2.5" style={{ borderBottom: `3px solid ${DARK_TEAL}` }}>
            {/* File tabs, same look as the Rep Inbox tabs */}
            <div role="tablist" aria-label="View" className="flex items-end gap-1 overflow-x-auto">
              {VIEWS.map((v) => {
                const on = view === v.value;
                return (
                  <button key={v.value} type="button" role="tab" aria-selected={on}
                    onClick={() => { setView(v.value); setCardError(""); }}
                    className="inline-flex shrink-0 items-center whitespace-nowrap rounded-t-[6px] px-3 text-xs font-semibold transition"
                    style={on
                      ? { background: DARK_TEAL, color: "#fff", borderTop: `3px solid ${MINT}`, paddingTop: 9, paddingBottom: 10 }
                      : { background: "#2f5f78", color: "#d3ebe6", borderTop: "3px solid transparent", paddingTop: 7, paddingBottom: 7 }}>
                    {v.label}
                  </button>
                );
              })}
            </div>
            <div className="relative ml-auto mb-2 w-full sm:w-64">
              <svg className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
                <circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" />
              </svg>
              <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search"
                className="h-8 w-full rounded-lg pl-8 pr-2 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500" style={fieldStyle} />
            </div>
          </div>

          <div className="p-4 space-y-3">
            {cardError && <p className="text-sm text-red-600">{cardError}</p>}
            {savedMsg && <p className="text-sm text-green-700">✓ {savedMsg}</p>}

                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm text-muted-foreground">Show</span>
                  <Combobox className="w-44" value={showBrand} onSelect={setShowBrand} placeholder="All Brands" emptyText="No matches"
                    options={[{ value: "all", label: "All Brands" }, ...brands
                      // On OB Updates, only the brands in OB Progress.
                      .filter((b) => view !== "ob" || isObBrand(b, obRows))
                      .map((b) => ({ value: b.id, label: b.name }))]} inputClassName={filterInput} />
                  {view === "brand" && (
                    <Combobox className="w-44" value={showKind} onSelect={setShowKind} placeholder="All Kinds" emptyText="No matches"
                      options={kindOptions} inputClassName={filterInput} />
                  )}
                  {view !== "ob" && (
                    <Combobox className="w-44" value={showUser} onSelect={setShowUser} placeholder="All Users" emptyText="No matches"
                      options={[{ value: "all", label: "All Users" }, ...admins.map((a) => ({ value: a.id, label: a.full_name }))]} inputClassName={filterInput} />
                  )}
                  {filtering && (
                    <button type="button" className="text-xs underline text-muted-foreground"
                      onClick={() => { setQuery(""); setShowBrand("all"); setShowKind("all"); setShowUser("all"); }}>
                      Clear
                    </button>
                  )}
                </div>

                {view === "brand" && showUpdForm && (
                  <div className="rounded-xl p-3 space-y-2" style={{ border: "1px solid var(--border)", background: "var(--muted)" }}>
                    <div className="text-sm font-semibold text-foreground">New Update</div>
                    <div className="grid grid-cols-1 md:grid-cols-[200px_1fr] gap-2">
                      <Combobox options={brandOptions} value={upd.brand_id} onSelect={(v) => setUpd((d) => ({ ...d, brand_id: v }))}
                        placeholder="Brand…" emptyText="No matching brand." />
                      <Combobox options={aboutOptions} value={upd.about} onSelect={(v) => setUpd((d) => ({ ...d, about: v }))}
                        creatable placeholder="About * (pick or type a new one)" emptyText="Type to add a new one." />
                    </div>
                    <textarea rows={2} className={field} style={fieldStyle} placeholder="Notes about the update" value={upd.notes}
                      onChange={(e) => setUpd((d) => ({ ...d, notes: e.target.value }))} />
                    <div className="flex justify-end gap-2">
                      <button type="button" onClick={() => setShowUpdForm(false)} className="px-3 py-1.5 rounded-lg text-sm" style={smallBtnStyle}>Cancel</button>
                      <button type="button" onClick={addUpdate} disabled={saving !== ""}
                        className="px-4 py-1.5 rounded-lg text-sm font-medium disabled:opacity-50" style={{ background: DARK_TEAL, color: "#fff" }}>
                        {saving === "update" ? "Saving…" : "Add Update"}
                      </button>
                    </div>
                  </div>
                )}

                {view === "task" && showTaskForm && (
                  <div className="rounded-xl p-3 space-y-2" style={{ border: "1px solid var(--border)", background: "var(--muted)" }}>
                    <div className="text-sm font-semibold text-foreground">New Task</div>
                    <div className="grid grid-cols-1 md:grid-cols-[200px_1fr_150px] gap-2">
                      <Combobox options={brandOptions} value={tsk.brand_id} onSelect={(v) => setTsk((d) => ({ ...d, brand_id: v }))}
                        placeholder="Brand…" emptyText="No matching brand." />
                      <input className={field} style={fieldStyle} placeholder="Task *" value={tsk.title}
                        onChange={(e) => setTsk((d) => ({ ...d, title: e.target.value }))} />
                      <input type="date" title="Due date" className={field} style={fieldStyle} value={tsk.due_date}
                        onChange={(e) => setTsk((d) => ({ ...d, due_date: e.target.value }))} />
                    </div>
                    <input className={field} style={fieldStyle} placeholder="Notes (optional)" value={tsk.notes}
                      onChange={(e) => setTsk((d) => ({ ...d, notes: e.target.value }))} />
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                      <label className="space-y-1">
                        <span className="text-xs font-medium text-muted-foreground">Assign to</span>
                        <Combobox options={adminOptions} value={tsk.assigned_to} onSelect={(v) => setTsk((d) => ({ ...d, assigned_to: v }))}
                          placeholder="Search admins…" emptyText="No match." />
                      </label>
                      <label className="space-y-1">
                        <span className="text-xs font-medium text-muted-foreground">Assigned by</span>
                        <Combobox options={adminOptions} value={tsk.assigned_by} onSelect={(v) => setTsk((d) => ({ ...d, assigned_by: v }))}
                          placeholder="Search admins…" emptyText="No match." />
                      </label>
                    </div>
                    <div className="flex justify-end gap-2">
                      <button type="button" onClick={() => setShowTaskForm(false)} className="px-3 py-1.5 rounded-lg text-sm" style={smallBtnStyle}>Cancel</button>
                      <button type="button" onClick={addTask} disabled={saving !== ""}
                        className="px-4 py-1.5 rounded-lg text-sm font-medium disabled:opacity-50" style={{ background: DARK_TEAL, color: "#fff" }}>
                        {saving === "task" ? "Saving…" : "Add Task"}
                      </button>
                    </div>
                  </div>
                )}

                {view === "brand"
                  ? timeline(updateItems, filtering ? "Nothing matches these filters." : "No updates yet.")
                  : view === "ob"
                    ? (
                      timeline(obItems, obEmpty)
                    )
                    : taskSections(
                        taskItems.filter((_, i) => !taskFeed[i].done_on),
                        taskItems.filter((_, i) => !!taskFeed[i].done_on),
                        filtering ? "Nothing matches these filters." : "No tasks yet.")}
          </div>
        </div>
      </div>
    </div>
  );
}

// OB brands: those added from the 2nd week of November 2026 on (brands.created_at).
const OB_START = "2026-11-01";

// Brand onboarding checklist. Keys are stored in brand_onboarding_checklist.item_key,
// so don't change a key once it's in use (the label can change freely).
const OB_ITEMS: { key: string; label: string; hint?: string }[] = [
  { key: "price_list_spec_sheet", label: "Cultivate Price List and Spec Sheet", hint: "Note on certifications ONLY included certification notes for active certifications" },
  { key: "product_images", label: "Product Images/Renderings w/ transparent background", hint: ".PNG format preferred" },
  { key: "can_top_image", label: "Can Top Image for Canned Beverages", hint: "To confirm state bottle deposits" },
  { key: "label_flats", label: "Label Flats" },
  { key: "case_pack_image", label: "Live Case Pack Image w/ UPC for all Items" },
  { key: "barcode_images", label: "Barcode Images/Renderings" },
  { key: "brand_logo", label: "Brand Logo" },
  { key: "new_brand_slide", label: "New Brand Slide" },
  { key: "sell_sheets", label: "Sell Sheet(s)" },
  { key: "sales_deck", label: "Brief Sales deck", hint: "10-15 slides" },
  { key: "retailer_assortment", label: "Brand Retailer Assortment", hint: "Mark X under active accounts" },
  { key: "dc_assortment", label: "Distributor DC Assortment", hint: "UNFI & KeHE" },
  { key: "promos", label: "KeHE, UNFI, and Retailer Promos" },
  { key: "elevator_pitch", label: "Brand Elevator Pitch" },
  { key: "ingredients", label: "Ingredient Listing by Item" },
  { key: "broker_of_record", label: "Update UNFI & KeHE Broker of Record", hint: "KeHE BOR needs to be submitted to suppliersupport@kehe.com by an officer of the company" },
  { key: "w9", label: "Copy of W9", hint: "Needed for certain retailer submissions" },
  { key: "certifications", label: "Copy of any applicable certifications", hint: "Organic, Non-GMO, GF etc." },
  { key: "warehouse_locations", label: "Warehouse Locations" },
  { key: "billing_address", label: "Billing Address & Email", hint: "Needed for certain retailer submissions" },
  { key: "intake_form", label: "Brand Intake Form" },
];

type ObTile = "active" | "kickoff" | "stalled" | "paused" | "completed";
const OB_TILES: { key: ObTile; label: string; color: string; bg: string; hint: string }[] = [
  { key: "active", label: "In progress", color: "#123b52", bg: "#d6f9ee", hint: "Not complete and not paused" },
  { key: "kickoff", label: "Kick off this week", color: "#1d4ed8", bg: "#dbeafe", hint: "Kick Off Date in the next 7 days" },
  { key: "stalled", label: "Stalled", color: "#b45309", bg: "#fef3c7", hint: "Nothing checked off or edited in 14+ days" },
  { key: "paused", label: "Paused", color: "#374151", bg: "#e5e7eb", hint: "Paused follow-ups" },
  { key: "completed", label: "Completed", color: "#15803d", bg: "#dcfce7", hint: "Every checklist item done" },
];

type ObRow = {
  brand_id: string;
  item_key: string;
  done_on: string | null;
  notes: string | null;
  updated_by: string | null;
  updated_at: string | null;
  updater: { full_name: string | null } | null;
};
// A brand pushed by hand to "Follow Up with Brand Leads" is stored as a checklist row with
// this key (done_on = the day it was pushed). It is not a checklist item and doesn't count toward progress.
const OB_BRAND_LEAD_KEY = "__brand_lead__";
// Taken out of "Follow Up with Brand Leads" by hand: stays out of follow-up until the
// brand moves again (then the usual rules apply). done_on = the day it was removed.
const OB_BL_REMOVED_KEY = "__brand_lead_removed__";
const ObNoteIcon = (
  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M4 4h12l4 4v12H4z" /><path d="M8 11h8M8 15h5" />
  </svg>
);
// Brand-level OB info, also kept as special rows: the kick off date (done_on) and general notes (notes).
const OB_KICKOFF_KEY = "__kickoff__";
const OB_BRAND_NOTES_KEY = "__brand_notes__";
// Paused: out of follow-ups until one week before the pause-until date (done_on), then back in.
const OB_PAUSED_KEY = "__paused__";
const PAUSE_WARN_DAYS = 7;
// A brand added to OB Progress by hand (e.g. one created before OB_START). done_on = the day it was added,
// which then counts as its OB start.
const OB_ADDED_KEY = "__ob_added__";
// A brand taken off OB Progress by hand (done_on = the day it was removed). Adding it back clears this.
const OB_REMOVED_KEY = "__ob_removed__";
// "Transferred to Master Copy / the Hub" per checklist item, kept as its own row with key
// `__xfer__:<item_key>` (done_on = the day it was transferred). Not counted in progress or follow-ups.
const OB_XFER_PREFIX = "__xfer__:";
const xferKey = (itemKey: string) => `${OB_XFER_PREFIX}${itemKey}`;
const OB_LABEL = new Map(OB_ITEMS.map((it) => [it.key, it.label]));
const obKey = (r: { brand_id: string; item_key: string }) => `${r.brand_id}|${r.item_key}`;
// In OB Progress: added since OB_START, or added to it by hand, and not removed by hand.
const isObBrand = (b: BrandOption, rows: Record<string, ObRow>) =>
  !rows[`${b.id}|${OB_REMOVED_KEY}`]?.done_on
  && (!!rows[`${b.id}|${OB_ADDED_KEY}`]?.done_on || (!!b.created_at && b.created_at.slice(0, 10) >= OB_START));
// When a brand's OB started: the day it was added by hand, else the day the brand was created.
const obStartOf = (b: BrandOption, rows: Record<string, ObRow>) =>
  rows[`${b.id}|${OB_ADDED_KEY}`]?.done_on ?? b.created_at ?? "";

// Whole days from a date/timestamp to today.
function daysSince(v: string) {
  const [y, m, d] = v.slice(0, 10).split("-").map(Number);
  const now = new Date();
  return Math.floor((Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) - Date.UTC(y, m - 1, d)) / 86_400_000);
}

// OB follow-up tiers, color coded:
//  1 First Follow Up: no movement (nothing ticked, no notes) one week after OB.
//  2 2nd Follow Up: made progress, then no movement one week after the last movement.
//  3 Follow Up with Brand Leads: never any movement two weeks after OB, or pushed there by hand.
// A brand with a complete checklist needs no follow-up.
type ObTier = 1 | 2 | 3;
const TIERS: Record<ObTier, { label: string; color: string; bg: string }> = {
  1: { label: "First Follow Up", color: "#a16207", bg: "#fef9c3" },
  2: { label: "2nd Follow Up", color: "#c2410c", bg: "#ffedd5" },
  3: { label: "Follow Up with Brand Leads", color: "#b91c1c", bg: "#fee2e2" },
};

type TierResult = { tier: ObTier; reason: string; done: number };

function obTier(b: BrandOption, rows: Record<string, ObRow>): TierResult | null {
  const base = obTierBase(b, rows);
  const until = rows[`${b.id}|${OB_PAUSED_KEY}`]?.done_on;
  if (!until || !isObBrand(b, rows)) return base;
  // Paused: hidden until a week before the pause ends, then back in follow-ups.
  const daysLeft = -daysSince(until);
  if (daysLeft > PAUSE_WARN_DAYS) return null;
  const done = OB_ITEMS.filter((it) => rows[`${b.id}|${it.key}`]?.done_on).length;
  if (done === OB_ITEMS.length) return null;
  const note = daysLeft >= 0 ? `Pause ends ${fmtDay(until)}` : `Pause ended ${fmtDay(until)}`;
  return base ? { ...base, reason: `${base.reason} · ${note}` } : { tier: 1, reason: note, done };
}

function obTierBase(b: BrandOption, rows: Record<string, ObRow>): TierResult | null {
  if (!isObBrand(b, rows)) return null;
  const items = OB_ITEMS.map((it) => rows[`${b.id}|${it.key}`]).filter((r): r is ObRow => !!r && !!(r.done_on || r.notes));
  const done = items.filter((r) => r.done_on).length;
  if (done === OB_ITEMS.length) return null;
  const pushed = rows[`${b.id}|${OB_BRAND_LEAD_KEY}`]?.done_on;
  if (pushed) return { tier: 3, reason: `Pushed to Brand Lead on ${fmtDay(pushed)}`, done };
  const days = daysSince(obStartOf(b, rows));
  const removed = rows[`${b.id}|${OB_BL_REMOVED_KEY}`];
  if (removed?.done_on) {
    // Out of follow-up until there's movement after it was removed.
    const removedAt = Date.parse(removed.updated_at ?? removed.done_on);
    if (!items.some((r) => r.updated_at && Date.parse(r.updated_at) > removedAt)) return null;
  }
  if (items.length === 0) {
    if (days >= 14) return { tier: 3, reason: `No movement in ${days} days since OB`, done };
    if (days >= 7) return { tier: 1, reason: `No movement in ${days} days since OB`, done };
    return null;
  }
  const last = items.map((r) => r.updated_at ?? "").sort().at(-1);
  const idle = last ? daysSince(last) : 0;
  if (idle >= 7) return { tier: 2, reason: `No movement in ${idle} days since last update`, done };
  return null;
}

function obFollowUps(brands: BrandOption[], rows: Record<string, ObRow>) {
  const out: { brand: BrandOption; tier: ObTier; reason: string; done: number }[] = [];
  for (const b of brands) {
    const t = obTier(b, rows);
    if (t) out.push({ brand: b, ...t });
  }
  // Highest tier first, then oldest brand first.
  return out.sort((a, b) => b.tier - a.tier || (a.brand.created_at ?? "").localeCompare(b.brand.created_at ?? ""));
}

// Circular progress with the percent in the middle.
const ProgressRing = ({ pct, label }: { pct: number; label: string }) => {
  const r = 24;
  const c = 2 * Math.PI * r;
  return (
    <div className="relative h-14 w-14 shrink-0" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
      <svg width="56" height="56" viewBox="0 0 56 56" className="-rotate-90" aria-hidden="true">
        <circle cx="28" cy="28" r={r} fill="none" stroke="var(--border)" strokeWidth="4" />
        <circle cx="28" cy="28" r={r} fill="none" stroke={pct === 100 ? "#16a34a" : "#14b8a6"} strokeWidth="4" strokeLinecap="round"
          strokeDasharray={c} strokeDashoffset={c * (1 - pct / 100)} style={{ transition: "stroke-dashoffset .3s" }} />
      </svg>
      <span className="absolute inset-0 flex items-center justify-center text-[11px] font-semibold text-foreground">{pct}%</span>
    </div>
  );
};

const TierChip = ({ tier }: { tier: ObTier }) => (
  <span className="inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap"
    style={{ background: TIERS[tier].bg, color: TIERS[tier].color }}>
    <span className="h-1.5 w-1.5 rounded-full" style={{ background: TIERS[tier].color }} />
    {TIERS[tier].label}
  </span>
);

const FolderIcon = (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
  </svg>
);

const BigChecklistIcon = (
  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M10 6h11M10 12h11M10 18h11" /><path d="m3 6 1.5 1.5L7 5M3 12l1.5 1.5L7 11M3 18l1.5 1.5L7 17" />
  </svg>
);
const PushIcon = (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 19V5M5 12l7-7 7 7" />
  </svg>
);
const PauseIcon = (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <rect x="6" y="5" width="4" height="14" rx="1" /><rect x="14" y="5" width="4" height="14" rx="1" />
  </svg>
);
const PlayIcon = (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M7 5v14l12-7z" />
  </svg>
);
const BigFolderIcon = (
  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
  </svg>
);

// Small dark label that appears above a button on hover/focus (parent needs "group relative").
function HoverTip({ text, alignRight }: { text: string; alignRight?: boolean }) {
  return (
    <span role="tooltip"
      className={`pointer-events-none absolute bottom-full z-40 mb-1.5 ${alignRight ? "right-0" : "left-1/2 -translate-x-1/2"} whitespace-nowrap rounded-md px-2 py-1 text-[11px] font-medium opacity-0 shadow-md transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100`}
      style={{ background: "#0f2f42", color: "#fff" }}>
      {text}
    </span>
  );
}

// "OB Progress": brands added since OB_START, newest first, with their Brand Folder link.
function ObProgress({ brands, me, rows, setRows, loadError, checklistId, setChecklistId, readOnly = false }: {
  readOnly?: boolean; // reps: can look, can't change anything
  checklistId: string | null;
  setChecklistId: (id: string | null) => void;
  brands: BrandOption[];
  me: Person;
  rows: Record<string, ObRow>;
  setRows: React.Dispatch<React.SetStateAction<Record<string, ObRow>>>;
  loadError: string;
}) {
  const [query, setQuery] = useState("");
  const [saveError, setSaveError] = useState("");
  const [neededId, setNeededId] = useState<string | null>(null); // brand whose Still needed panel is open
  const [notesId, setNotesId] = useState<string | null>(null); // brand whose card is expanded to edit notes
  const [pauseFor, setPauseFor] = useState<string | null>(null); // brand whose "pause until" picker is open
  const [pauseDate, setPauseDate] = useState("");
  const [noteDrafts, setNoteDrafts] = useState<Record<string, string>>({});
  const [kickoffEdit, setKickoffEdit] = useState<string | null>(null); // brand whose Kick Off Date picker is open

  const obBrands = useMemo(
    () => brands
      .filter((b) => isObBrand(b, rows))
      .sort((a, b) => obStartOf(b, rows).localeCompare(obStartOf(a, rows)) || a.name.localeCompare(b.name)),
    [brands, rows],
  );
  // "+ Add Brand": put an existing brand on OB Progress.
  const [addOpen, setAddOpen] = useState(false);
  const [addQuery, setAddQuery] = useState("");
  const aq = addQuery.trim().toLowerCase();
  const addable = brands
    .filter((b) => !isObBrand(b, rows) && (!aq || b.name.toLowerCase().includes(aq)))
    .sort((a, b) => a.name.localeCompare(b.name));
  const [showCompleted, setShowCompleted] = useState(false);
  // OB Progress sort: name A–Z / Z–A, or date added to OB (brand created, or added here by hand).
  // Oldest first by default.
  const [obSort, setObSort] = useState<"az" | "za" | "newest" | "oldest">("oldest");
  // Cards or Table (like All Brands); remembered in this browser.
  const [obView, setObViewState] = useState<"cards" | "table">(() => {
    try { return typeof window !== "undefined" && localStorage.getItem("hub:obView") === "cards" ? "cards" : "table"; } catch { return "table"; }
  });
  const setObView = (v: "cards" | "table") => {
    setObViewState(v);
    try { localStorage.setItem("hub:obView", v); } catch { /* ignore */ }
  };
  const q = query.trim().toLowerCase();

  // Onboarding progress: share of checklist items ticked, 0–100.
  const doneCount = (brandId: string) => OB_ITEMS.filter((it) => rows[`${brandId}|${it.key}`]?.done_on).length;
  const obProgress = (brandId: string) => Math.round((doneCount(brandId) / OB_ITEMS.length) * 100);
  // A brand whose checklist is fully cleared leaves OB Progress (unless "Show completed" is on).
  const completedCount = obBrands.filter((b) => doneCount(b.id) === OB_ITEMS.length).length;
  // Sorted by the Sort picker; paused brands still go last.
  const isPaused = (brandId: string) => (rows[`${brandId}|${OB_PAUSED_KEY}`]?.done_on ?? "") >= todayISO();
  // ── Summary tiles ──
  const STALL_DAYS = 14;
  const dayDiff = (fromISO: string, toISO: string) => {
    const a = new Date(fromISO.slice(0, 10) + "T00:00:00"), b = new Date(toISO.slice(0, 10) + "T00:00:00");
    return Math.round((b.getTime() - a.getTime()) / 86400000);
  };
  const kickoffOf = (brandId: string) => rows[`${brandId}|${OB_KICKOFF_KEY}`]?.done_on ?? null;
  // Last time anything on the checklist moved (ticked, or edited); falls back to the OB start.
  const lastMoveOf = (b: BrandOption) => {
    let last = obStartOf(b, rows).slice(0, 10);
    for (const it of OB_ITEMS) {
      const r = rows[`${b.id}|${it.key}`];
      for (const v of [r?.done_on, r?.updated_at]) if (v && v.slice(0, 10) > last) last = v.slice(0, 10);
    }
    return last;
  };
  const todayStr = todayISO();
  const isDone = (id: string) => doneCount(id) === OB_ITEMS.length;
  const stalledDays = (b: BrandOption) => (isDone(b.id) || isPaused(b.id) ? 0 : dayDiff(lastMoveOf(b), todayStr));
  const tileTest: Record<ObTile, (b: BrandOption) => boolean> = {
    active: (b) => !isDone(b.id) && !isPaused(b.id),
    kickoff: (b) => { const k = kickoffOf(b.id); return !!k && !isDone(b.id) && dayDiff(todayStr, k) >= 0 && dayDiff(todayStr, k) <= 7; },
    stalled: (b) => stalledDays(b) >= STALL_DAYS,
    paused: (b) => !isDone(b.id) && isPaused(b.id),
    completed: (b) => isDone(b.id),
  };
  const [obTile, setObTile] = useState<ObTile | null>(null);
  const tileCount = (t: ObTile) => obBrands.filter(tileTest[t]).length;

  const list = obBrands
    .filter((b) => (obTile ? tileTest[obTile](b) : showCompleted || doneCount(b.id) < OB_ITEMS.length) && (!q || b.name.toLowerCase().includes(q)))
    .sort((a, b) => {
      const p = Number(isPaused(a.id)) - Number(isPaused(b.id));
      if (p) return p;
      if (obSort === "az") return a.name.localeCompare(b.name);
      if (obSort === "za") return b.name.localeCompare(a.name);
      const da = obStartOf(a, rows).slice(0, 10), db = obStartOf(b, rows).slice(0, 10);
      const byDate = obSort === "newest" ? db.localeCompare(da) : da.localeCompare(db);
      return byDate || a.name.localeCompare(b.name);
    });

  // Save one item. Optimistic; puts the old value back if the save fails.
  async function save(brandId: string, itemKey: string, patch: Partial<Pick<ObRow, "done_on" | "notes">>) {
    if (readOnly) return;
    const k = `${brandId}|${itemKey}`;
    const before = rows[k];
    const next: ObRow = {
      brand_id: brandId, item_key: itemKey, done_on: before?.done_on ?? null, notes: before?.notes ?? null, ...patch,
      updated_by: me.id, updated_at: new Date().toISOString(), updater: { full_name: me.full_name },
    };
    setRows((m) => ({ ...m, [k]: next }));
    setSaveError("");
    const { error } = await supabase
      .from("brand_onboarding_checklist")
      .upsert({
        brand_id: next.brand_id, item_key: next.item_key, done_on: next.done_on, notes: next.notes,
        updated_by: me.id, updated_at: new Date().toISOString(),
      }, { onConflict: "brand_id,item_key" });
    if (error) {
      setRows((m) => { const c = { ...m }; if (before) c[k] = before; else delete c[k]; return c; });
      setSaveError(error.message);
    }
  }

  // OB Checklist: the left box marks an item done on this date (today by default);
  // the bar's buttons apply it to the whole list.
  const [bulkDate, setBulkDate] = useState(todayISO());
  // Notes column in the OB Checklist: collapsed to a small icon column by default; remembered in this browser.
  // (Read lazily: the checklist sheet only renders after a click, so there's no server/client mismatch.)
  const [notesOpen, setNotesOpenState] = useState(() => {
    try { return typeof window !== "undefined" && localStorage.getItem("hub:obNotesOpen") === "1"; } catch { return false; }
  });
  // Each saved note shows as a one-line preview until clicked open (keys `${brand_id}|${item_key}`).
  const [openNoteKeys, setOpenNoteKeys] = useState<Set<string>>(new Set());
  const toggleNote = (k: string, open: boolean) => setOpenNoteKeys((cur) => {
    const next = new Set(cur);
    if (open) next.add(k); else next.delete(k);
    return next;
  });
  const setNotesOpen = (v: boolean) => {
    setNotesOpenState(v);
    try { localStorage.setItem("hub:obNotesOpen", v ? "1" : "0"); } catch { /* ignore */ }
  };

  async function saveMany(brandId: string, itemKeys: string[], doneOn: string | null) {
    if (itemKeys.length === 0) return;
    const before = rows;
    const now = new Date().toISOString();
    const next = itemKeys.map((itemKey): ObRow => {
      const old = rows[`${brandId}|${itemKey}`];
      return {
        brand_id: brandId, item_key: itemKey, done_on: doneOn, notes: old?.notes ?? null,
        updated_by: me.id, updated_at: now, updater: { full_name: me.full_name },
      };
    });
    setRows((m) => { const c = { ...m }; for (const r of next) c[obKey(r)] = r; return c; });
    setSaveError("");
    const { error } = await supabase.from("brand_onboarding_checklist").upsert(
      next.map((r) => ({ brand_id: r.brand_id, item_key: r.item_key, done_on: r.done_on, notes: r.notes, updated_by: me.id, updated_at: now })),
      { onConflict: "brand_id,item_key" },
    );
    if (error) { setRows(before); setSaveError(error.message); return; }
  }

  function saveNote(brandId: string, itemKey: string) {
    const k = `${brandId}|${itemKey}`;
    const draft = noteDrafts[k];
    if (draft === undefined) return;
    const value = draft.trim() || null;
    if (value !== (rows[k]?.notes ?? null)) save(brandId, itemKey, { notes: value });
    setNoteDrafts((d) => { const c = { ...d }; delete c[k]; return c; });
  }

  const today = todayISO();
  const cb = obBrands.find((b) => b.id === checklistId) ?? null; // brand in the open checklist
  const nb = obBrands.find((b) => b.id === neededId) ?? null; // brand in the open Still needed panel
  const progressBar = (p: number, label: string) => (
    <div className="h-2.5 rounded-full overflow-hidden" style={{ background: "var(--border)" }}
      role="progressbar" aria-valuenow={p} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
      <div className="h-full rounded-full transition-all" style={{ width: `${p}%`, background: p === 100 ? "#16a34a" : MINT }} />
    </div>
  );

  return (
    <div id="ob-progress" className="scroll-mt-4 rounded-2xl overflow-hidden" style={{ border: "1px solid var(--border)", background: "var(--card)" }}>
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3" style={{ background: DARK_TEAL, color: "#fff" }}>
        <div>
          <div className="text-2xl font-semibold">OB Progress</div>
          <div className="text-xs opacity-80">Brands added since {fmtDay(OB_START)}, plus any added here.</div>
        </div>
        {!readOnly && <button type="button" onClick={() => { setAddOpen(true); setAddQuery(""); }}
          className="ml-auto inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition hover:bg-white/20"
          style={{ background: "rgba(255,255,255,0.10)", border: "1px solid rgba(255,255,255,0.25)", color: "#fff" }}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke={MINT} strokeWidth="2.8" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
          Add Brand
        </button>}
        <div className="relative w-full sm:w-64">
          <svg className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#123b52" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
            <circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" />
          </svg>
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search brands"
            className="h-8 w-full rounded-lg pl-8 pr-2 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500" style={fieldStyle} />
        </div>
      </div>
      {/* Add Brand pop-up: a table of brands not yet on OB Progress */}
      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent className="sm:max-w-2xl p-0 gap-0 overflow-hidden [&_[data-slot=dialog-close]]:!bg-transparent [&_[data-slot=dialog-close]]:!text-white">
          <DialogHeader className="px-5 py-3" style={{ background: DARK_TEAL, color: "#fff" }}>
            <DialogTitle style={{ color: "#fff" }}>Add Brand to OB Progress</DialogTitle>
            <DialogDescription className="text-xs" style={{ color: "rgba(255,255,255,0.8)" }}>
              Its OB start will be today. New brand?{" "}
              <Link href="/brands/new" className="underline" style={{ color: MINT }}>Create it</Link> and it shows up here on its own.
            </DialogDescription>
          </DialogHeader>
          <div className="px-5 pt-3">
            <input type="search" autoFocus value={addQuery} onChange={(e) => setAddQuery(e.target.value)} placeholder="Search brands"
              className="h-9 w-full rounded-lg px-3 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500" style={fieldStyle} />
          </div>
          <div className="m-5 mt-3 max-h-[55vh] overflow-y-auto rounded-xl" style={{ border: "1px solid var(--border)" }}>
            <table className="w-full text-sm">
              <thead className="sticky top-0 z-10" style={{ background: "#d6f9ee", color: DARK_TEAL }}>
                <tr>
                  <th className="px-3 py-2 align-middle text-left font-bold">Brand</th>
                  <th className="px-3 py-2 align-middle text-left font-bold w-36">Created</th>
                  <th className="px-3 py-2 align-middle w-24" />
                </tr>
              </thead>
              <tbody>
                {addable.length === 0 ? (
                  <tr><td colSpan={3} className="px-3 py-4 align-middle text-center text-muted-foreground">
                    {aq ? "No brands match." : "Every brand is already on OB Progress."}
                  </td></tr>
                ) : addable.map((b) => (
                  <tr key={b.id} style={{ borderTop: "1px solid var(--border)" }}>
                    <td className="px-3 py-2 align-middle text-foreground">{b.name}</td>
                    <td className="px-3 py-2 align-middle text-muted-foreground whitespace-nowrap">{fmtDay(b.created_at)}</td>
                    <td className="px-3 py-2 align-middle text-right">
                      <button type="button" onClick={async () => {
                        if (rows[`${b.id}|${OB_REMOVED_KEY}`]?.done_on) await save(b.id, OB_REMOVED_KEY, { done_on: null });
                        await save(b.id, OB_ADDED_KEY, { done_on: todayISO() });
                      }}
                        className="inline-flex items-center gap-1 rounded-md px-3 py-1 text-xs font-semibold transition hover:opacity-85"
                        style={{ background: DARK_TEAL, color: "#fff" }}>
                        + Add
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </DialogContent>
      </Dialog>
      {loadError && <p className="px-5 pt-3 text-sm text-red-600">Couldn&apos;t load OB checklists: {loadError}</p>}
      {/* Summary tiles: click one to show just those brands; click again to clear */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2 px-5 pt-4">
        {OB_TILES.map((t) => {
          const on = obTile === t.key;
          const n = tileCount(t.key);
          return (
            <button key={t.key} type="button" title={t.hint} aria-pressed={on}
              onClick={() => setObTile(on ? null : t.key)}
              className="flex flex-col items-start rounded-xl px-3 py-2 text-left transition hover:opacity-90"
              style={{ background: on ? t.color : t.bg, color: on ? "#fff" : t.color, border: `1px solid ${on ? t.color : "transparent"}` }}>
              <span className="text-2xl font-bold leading-none">{n}</span>
              <span className="mt-1 text-xs font-semibold">{t.label}</span>
            </button>
          );
        })}
      </div>
      <div className="flex flex-wrap items-center gap-4 px-5 pt-3 text-xs text-muted-foreground">
        {obTile && (
          <span className="inline-flex items-center gap-1.5 rounded-full py-0.5 pl-2.5 pr-1 text-xs font-medium" style={{ background: "#d6f9ee", color: DARK_TEAL }}>
            Showing: {OB_TILES.find((t) => t.key === obTile)?.label}
            <button type="button" onClick={() => setObTile(null)} aria-label="Clear tile filter" className="rounded-full px-1 hover:bg-black/10">✕</button>
          </span>
        )}
        <div role="radiogroup" aria-label="View" className="inline-flex items-center gap-0.5 rounded-md p-0.5" style={{ background: "#e2e8f0", border: "1px solid #c9d4dc" }}>
          {(["cards", "table"] as const).map((v) => (
            <button key={v} type="button" role="radio" aria-checked={obView === v} onClick={() => setObView(v)}
              className="rounded px-3 py-1 text-xs font-semibold capitalize transition"
              style={obView === v ? { background: DARK_TEAL, color: MINT } : { background: "transparent", color: "#334155" }}>
              {v}
            </button>
          ))}
        </div>
        <label className="flex items-center gap-1.5">
          <span className="font-semibold text-foreground">Sort</span>
          <select value={obSort} onChange={(e) => setObSort(e.target.value as typeof obSort)}
            className="h-7 rounded-md px-1.5 text-xs" style={fieldStyle} aria-label="Sort OB Progress">
            <option value="az">A–Z</option>
            <option value="za">Z–A</option>
            <option value="newest">Newest added</option>
            <option value="oldest">Oldest added</option>
          </select>
        </label>
        {completedCount > 0 && !obTile && (
          <label className="flex items-center gap-2 cursor-pointer w-fit">
            <input type="checkbox" className="h-3.5 w-3.5" checked={showCompleted} onChange={(e) => setShowCompleted(e.target.checked)} />
            Show completed ({completedCount})
          </label>
        )}
      </div>
      <div className="p-4 max-h-[70vh] overflow-y-auto">
        {list.length === 0 ? (
          <div className="rounded-xl px-4 py-6 text-sm text-center" style={{ border: "1px dashed var(--border)", color: "var(--muted-foreground)" }}>
            {q ? "No brands match." : obBrands.length ? "All caught up: every brand's OB checklist is complete." : `No brands added since ${fmtDay(OB_START)}.`}
          </div>
        ) : obView === "table" ? (
          <div className="rounded-xl overflow-hidden" style={{ border: `2px solid ${DARK_TEAL}` }}>
            <table className="w-full table-fixed text-sm">
              {/* Fixed widths so the action buttons always fit on screen; Brand and Notes share the rest. */}
              <colgroup>
                <col />
                <col className="w-[150px]" />
                <col className="w-[96px]" />
                <col className="w-[92px]" />
                <col className="w-[26%]" />
                <col className="w-[256px]" />
              </colgroup>
              <thead className="sticky top-0 z-10">
                <tr style={{ background: DARK_TEAL, color: "#fff" }}>
                  {[
                    ["name", "Brand"], [null, "Progress"], [null, "Kick off"], ["added", "Added"], [null, "Notes"], [null, ""],
                  ].map(([key, label]) => (
                    <th key={label || "actions"} className="px-3 py-2.5 text-left text-xs font-semibold uppercase tracking-wide whitespace-nowrap">
                      {key ? (
                        <button type="button" className="inline-flex items-center gap-1 uppercase hover:text-[#78f5cd]"
                          onClick={() => setObSort(key === "name" ? (obSort === "az" ? "za" : "az") : (obSort === "oldest" ? "newest" : "oldest"))}>
                          {label}
                          {key === "name" && (obSort === "az" || obSort === "za") && <span aria-hidden="true">{obSort === "az" ? "▲" : "▼"}</span>}
                          {key === "added" && (obSort === "oldest" || obSort === "newest") && <span aria-hidden="true">{obSort === "oldest" ? "▲" : "▼"}</span>}
                        </button>
                      ) : label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {list.map((b, i) => {
                  const p = obProgress(b.id);
                  const tier = obTier(b, rows);
                  const pushed = !!rows[`${b.id}|${OB_BRAND_LEAD_KEY}`]?.done_on;
                  const pausedUntil = rows[`${b.id}|${OB_PAUSED_KEY}`]?.done_on ?? null;
                  const paused = !!pausedUntil && pausedUntil >= today;
                  const st = stalledDays(b);
                  const k = kickoffOf(b.id);
                  const nk = `${b.id}|${OB_BRAND_NOTES_KEY}`;
                  const note = rows[nk]?.notes?.trim() ?? "";
                  const editingNotes = notesId === b.id;
                  const needed = OB_ITEMS.length - doneCount(b.id);
                  const iconBtn = "group relative flex h-8 w-8 items-center justify-center rounded-full transition hover:bg-[var(--muted)]";
                  return (
                    <Fragment key={b.id}>
                      <tr className={i % 2 ? "bg-[#f8fafc]" : "bg-white"}
                        style={{ borderBottom: "1px solid #e2e8f0", ...(paused ? { filter: "grayscale(1)", opacity: 0.75 } : {}) }}>
                        <td className="px-3 py-2 align-middle" style={{ borderLeft: `4px solid ${paused ? "#4b5563" : tier ? TIERS[tier.tier].color : MINT}` }}>
                          <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5">
                            <Link href={`/brands/${b.id}`} className="truncate font-semibold hover:underline" style={{ color: DARK_TEAL }} title={b.name}>{b.name}</Link>
                            {paused && <span className="rounded-full px-1.5 py-px text-[10px] font-semibold whitespace-nowrap" style={{ background: "#f3f4f6", color: "#374151" }}>Paused until {fmtDay(pausedUntil)}</span>}
                            {st >= STALL_DAYS && <span className="rounded-full px-1.5 py-px text-[10px] font-semibold whitespace-nowrap" style={{ background: "#fef3c7", color: "#b45309" }} title={`Nothing checked off or edited since ${fmtDay(lastMoveOf(b))}`}>Stalled {st}d</span>}
                            {isDone(b.id) && <span className="rounded-full px-1.5 py-px text-[10px] font-semibold" style={{ background: "#dcfce7", color: "#15803d" }}>Completed</span>}
                            {pushed && <span className="rounded-full px-1.5 py-px text-[10px] font-semibold whitespace-nowrap" style={{ background: TIERS[3].bg, color: TIERS[3].color }}>Pushed</span>}
                            {tier && !paused && <span className="rounded-full px-1.5 py-px text-[10px] font-semibold whitespace-nowrap" style={{ background: TIERS[tier.tier].bg, color: TIERS[tier.tier].color }}>{TIERS[tier.tier].label}</span>}
                          </div>
                        </td>
                        <td className="px-3 py-2 align-middle">
                          <div className="flex items-center gap-2">
                            <div className="flex-1">{progressBar(p, `${b.name} onboarding progress`)}</div>
                            <span className="text-xs font-semibold tabular-nums whitespace-nowrap" style={{ color: DARK_TEAL }}>{doneCount(b.id)}/{OB_ITEMS.length}</span>
                          </div>
                        </td>
                        <td className="px-3 py-2 align-middle whitespace-nowrap">
                          {readOnly ? (
                            <span className="text-xs" style={{ color: k ? (dayDiff(todayStr, k) < 0 && !isDone(b.id) ? "#b91c1c" : DARK_TEAL) : "var(--muted-foreground)" }}>
                              {k ? fmtDay(k) : "—"}
                            </span>
                          ) : kickoffEdit === b.id ? (
                            <input type="date" autoFocus aria-label={`${b.name} kick off date`} className="h-7 rounded-md px-1.5 text-xs" style={fieldStyle}
                              value={k ?? ""} onBlur={() => setKickoffEdit(null)}
                              onChange={(e) => save(b.id, OB_KICKOFF_KEY, { done_on: e.target.value || null })} />
                          ) : (
                            <button type="button" onClick={() => setKickoffEdit(b.id)} title="Change Kick Off Date"
                              className="rounded px-1.5 py-0.5 text-xs hover:bg-[var(--muted)]"
                              style={{ color: k ? (dayDiff(todayStr, k) < 0 && !isDone(b.id) ? "#b91c1c" : DARK_TEAL) : "var(--muted-foreground)" }}>
                              {k ? fmtDay(k) : "Set date"}
                            </button>
                          )}
                        </td>
                        <td className="px-3 py-2 align-middle text-xs text-muted-foreground whitespace-nowrap">{fmtDay(obStartOf(b, rows))}</td>
                        <td className="px-3 py-2 align-middle">
                          <button type="button" onClick={() => { if (notesId && notesId !== b.id) saveNote(notesId, OB_BRAND_NOTES_KEY); setNotesId(editingNotes ? null : b.id); }}
                            disabled={readOnly && !note}
                            title={note ? note : readOnly ? "No notes" : "Add notes"} className={`block w-full truncate text-left text-xs enabled:hover:underline ${note ? "text-foreground" : "text-muted-foreground italic"}`}>
                            {note || (readOnly ? "No notes" : "Add notes…")}
                          </button>
                        </td>
                        <td className="px-2 py-1.5 align-middle">
                          <div className="flex items-center justify-end gap-0.5 whitespace-nowrap">
                            <button type="button" onClick={() => { setChecklistId(b.id); setSaveError(""); }} aria-label={`${b.name} OB Checklist`} className={iconBtn} style={{ color: DARK_TEAL }}>
                              {BigChecklistIcon}<HoverTip text="Open the OB Checklist" />
                            </button>
                            {needed > 0 && (
                              <button type="button" onClick={() => setNeededId(b.id)} 
                                className="group relative rounded-full px-2 py-1 text-[11px] font-semibold hover:bg-[var(--muted)]" style={{ color: DARK_TEAL }}>
                                Needed ({needed})<HoverTip text="See what's still needed, with notes" />
                              </button>
                            )}
                            {!readOnly && (<>
                            <button type="button" aria-pressed={pushed}
                              onClick={() => {
                                if (pushed && !window.confirm(`Undo the Brand Lead push for ${b.name}?`)) return;
                                save(b.id, OB_BRAND_LEAD_KEY, { done_on: pushed ? null : today });
                              }}
                              className={iconBtn} style={{ color: pushed ? TIERS[3].color : "#64748b" }}>
                              {PushIcon}<HoverTip text={pushed ? "Pushed to Brand Lead · click to undo" : "Push to Brand Lead"} />
                            </button>
                            {paused ? (
                              <button type="button" onClick={() => save(b.id, OB_PAUSED_KEY, { done_on: null })} className={iconBtn} style={{ color: "#374151" }}>
                                {PlayIcon}<HoverTip text={`Paused until ${fmtDay(pausedUntil)} · click to resume`} />
                              </button>
                            ) : (
                              <button type="button" aria-expanded={pauseFor === b.id}
                                onClick={() => {
                                  const d = new Date(); d.setDate(d.getDate() + 14);
                                  setPauseDate(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`);
                                  setPauseFor(pauseFor === b.id ? null : b.id);
                                }}
                                className={iconBtn} style={{ color: "#6b7280" }}>
                                {PauseIcon}<HoverTip text="Pause follow-ups until a date" />
                              </button>
                            )}
                            </>)}
                            {b.gdrive_folder_url ? (
                              <a href={b.gdrive_folder_url} target="_blank" rel="noopener noreferrer" aria-label={`${b.name} Brand Folder`} className={iconBtn} style={{ color: DARK_TEAL }}>
                                {BigFolderIcon}<HoverTip text="Open Brand Folder (Google Drive)" alignRight />
                              </a>
                            ) : (
                              <span className={`${iconBtn} group relative`}><span className="opacity-30">{BigFolderIcon}</span><HoverTip text="No Brand Folder link yet" alignRight /></span>
                            )}
                            {!readOnly && <button type="button" aria-label={`Remove ${b.name} from OB Progress`}
                              onClick={() => {
                                if (!window.confirm(`Remove ${b.name} from OB Progress?\n\nIts checklist and notes are kept. You can add it back with + Add Brand.`)) return;
                                save(b.id, OB_REMOVED_KEY, { done_on: today });
                              }}
                              className={`${iconBtn} text-muted-foreground hover:!bg-red-50 hover:text-red-600`}>
                              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" /></svg>
                              <HoverTip text="Remove from OB Progress" alignRight />
                            </button>}
                          </div>
                        </td>
                      </tr>
                      {pauseFor === b.id && !readOnly && (
                        <tr className="bg-[var(--muted)]">
                          <td colSpan={6} className="px-3 py-2">
                            <div className="flex flex-wrap items-center gap-2 text-xs">
                              <span className="font-medium text-foreground">Pause {b.name} until</span>
                              <input type="date" autoFocus aria-label={`Pause ${b.name} until`} min={today}
                                className="h-7 rounded-md px-1.5 text-xs" style={fieldStyle} value={pauseDate} onChange={(e) => setPauseDate(e.target.value)} />
                              <button type="button" disabled={!pauseDate || pauseDate < today}
                                onClick={async () => { await save(b.id, OB_PAUSED_KEY, { done_on: pauseDate }); setPauseFor(null); }}
                                className="h-7 rounded-md px-2.5 font-semibold disabled:opacity-40" style={{ background: DARK_TEAL, color: "#fff" }}>
                                Pause
                              </button>
                              <button type="button" onClick={() => setPauseFor(null)} className="h-7 rounded-md px-2 text-muted-foreground hover:text-foreground">Cancel</button>
                            </div>
                          </td>
                        </tr>
                      )}
                      {editingNotes && readOnly && (
                        <tr className="bg-[#f1faf7]">
                          <td colSpan={6} className="px-3 py-2">
                            <div className="flex items-center justify-between gap-2 pb-1.5">
                              <span className="text-xs font-semibold" style={{ color: DARK_TEAL }}>Notes · {b.name}</span>
                              <button type="button" onClick={() => setNotesId(null)} className="rounded-md px-3 py-1 text-xs font-semibold" style={{ background: DARK_TEAL, color: "#fff" }}>Close</button>
                            </div>
                            <div className="whitespace-pre-wrap break-words rounded-md px-3 py-2 text-sm leading-relaxed" style={fieldStyle}>{note}</div>
                          </td>
                        </tr>
                      )}
                      {editingNotes && !readOnly && (
                        <tr className="bg-[#f1faf7]">
                          <td colSpan={6} className="px-3 py-2">
                            <div className="flex items-center justify-between gap-2 pb-1.5">
                              <span className="text-xs font-semibold" style={{ color: DARK_TEAL }}>Notes · {b.name}</span>
                              <button type="button" onMouseDown={(e) => e.preventDefault()}
                                onClick={() => { saveNote(b.id, OB_BRAND_NOTES_KEY); setNotesId(null); }}
                                className="rounded-md px-3 py-1 text-xs font-semibold" style={{ background: DARK_TEAL, color: "#fff" }}>
                                Done
                              </button>
                            </div>
                            <textarea aria-label={`${b.name} notes`} placeholder="Write notes for this brand…" autoFocus
                              className="min-h-[7rem] w-full resize-y rounded-md px-3 py-2 text-sm leading-relaxed focus:outline-none focus:ring-2 focus:ring-teal-500"
                              style={fieldStyle}
                              value={noteDrafts[nk] ?? rows[nk]?.notes ?? ""}
                              onChange={(e) => setNoteDrafts((d) => ({ ...d, [nk]: e.target.value }))}
                              onBlur={() => saveNote(b.id, OB_BRAND_NOTES_KEY)}
                              onKeyDown={(e) => {
                                if ((e.key === "Enter" && (e.metaKey || e.ctrlKey)) || e.key === "Escape") { e.preventDefault(); saveNote(b.id, OB_BRAND_NOTES_KEY); setNotesId(null); }
                              }} />
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3">
            {list.map((b) => {
              const p = obProgress(b.id);
              const tier = obTier(b, rows);
              const pushed = !!rows[`${b.id}|${OB_BRAND_LEAD_KEY}`]?.done_on;
              const manual = !!rows[`${b.id}|${OB_ADDED_KEY}`]?.done_on;
              const pausedUntil = rows[`${b.id}|${OB_PAUSED_KEY}`]?.done_on ?? null;
              const paused = !!pausedUntil && pausedUntil >= today;
              const editingNotes = notesId === b.id;
              return (
                <div key={b.id}
                  className={`rounded-xl p-4 gap-3 flex flex-col min-w-0 ${editingNotes ? "sm:col-span-2 md:row-span-2" : ""} ${paused
                    ? "[&_textarea]:min-h-[5rem] [&_input]:!bg-gray-100 [&_textarea]:!bg-gray-100 [&_input]:!border-gray-400 [&_textarea]:!border-gray-400" : editingNotes ? "" : "min-h-[23rem]"}`}
                  style={paused
                    ? { border: "1px solid #9ca3af", background: "#d1d5db", borderLeft: "4px solid #4b5563", filter: "grayscale(1)" }
                    : { border: "1px solid var(--border)", background: "var(--card)", borderLeft: `4px solid ${tier ? TIERS[tier.tier].color : MINT}` }}>
                  <div className="relative flex items-center gap-3 pr-6">
                    {!readOnly && <button type="button" title="Remove from OB Progress" aria-label={`Remove ${b.name} from OB Progress`}
                      onClick={() => {
                        if (!window.confirm(`Remove ${b.name} from OB Progress?\n\nIts checklist and notes are kept. You can add it back with + Add Brand.`)) return;
                        save(b.id, OB_REMOVED_KEY, { done_on: today });
                      }}
                      className="absolute -right-1 -top-1 flex h-6 w-6 items-center justify-center rounded-full text-muted-foreground transition hover:bg-red-50 hover:text-red-600">
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" /></svg>
                    </button>}
                    <ProgressRing pct={p} label={`${b.name} onboarding progress`} />
                    <div className="min-w-0">
                      <Link href={`/brands/${b.id}`} className="block text-xl font-semibold leading-tight text-foreground truncate hover:underline" title={b.name}>
                        {b.name}
                      </Link>
                      <div className="text-xs text-muted-foreground" title={manual ? "Date added to OB Progress" : "Date created"}>
                        {fmtDay(obStartOf(b, rows))} · {doneCount(b.id)}/{OB_ITEMS.length} done
                      </div>
                      {(() => {
                        const next = OB_ITEMS.find((it) => !rows[`${b.id}|${it.key}`]?.done_on);
                        const st = stalledDays(b);
                        return (
                          <div className="mt-0.5 flex min-w-0 items-center gap-1.5 text-xs">
                            {next && <span className="truncate font-medium" style={{ color: DARK_TEAL }} title={next.label}>Next: {next.label}</span>}
                            {st >= STALL_DAYS && (
                              <span className="shrink-0 rounded-full px-1.5 py-px text-[10px] font-semibold" style={{ background: "#fef3c7", color: "#b45309" }}
                                title={`Nothing checked off or edited since ${fmtDay(lastMoveOf(b))}`}>
                                Stalled {st}d
                              </span>
                            )}
                          </div>
                        );
                      })()}
                    </div>
                  </div>
                  {paused && (
                    <div className="-mt-1">
                      <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap"
                        style={{ background: "#f3f4f6", color: "#374151" }}>
                        Paused until {fmtDay(pausedUntil)}
                      </span>
                    </div>
                  )}
                  <div className="flex-1 min-h-0 flex flex-col gap-2">
                    {(() => {
                      // Kick off as a chip ("Kick off Dec 12 · in 5 days"); click to change the date.
                      const k = kickoffOf(b.id);
                      if (readOnly && !k) return <span className="text-xs text-muted-foreground">No kick off date</span>;
                      if (!k || (!readOnly && kickoffEdit === b.id)) {
                        return (
                          <label className="flex items-center gap-2 text-xs text-muted-foreground">
                            <span className="font-medium whitespace-nowrap">Kick Off Date</span>
                            <input type="date" aria-label={`${b.name} kick off date`} className="h-7 rounded-md px-1.5 text-xs" style={fieldStyle}
                              autoFocus={kickoffEdit === b.id}
                              value={k ?? ""}
                              onBlur={() => setKickoffEdit(null)}
                              onChange={(e) => save(b.id, OB_KICKOFF_KEY, { done_on: e.target.value || null })} />
                          </label>
                        );
                      }
                      const d = dayDiff(todayStr, k);
                      const when = d === 0 ? "today" : d === 1 ? "tomorrow" : d > 1 ? `in ${d} days` : d === -1 ? "yesterday" : `${-d} days ago`;
                      const done = isDone(b.id);
                      const style = done || d < 0
                        ? (done ? { background: "#f3f4f6", color: "#4b5563" } : { background: "#fee2e2", color: "#b91c1c" })
                        : d <= 7 ? { background: "#dbeafe", color: "#1d4ed8" } : { background: "var(--muted)", color: "var(--foreground)" };
                      return (
                        <button type="button" onClick={() => { if (!readOnly) setKickoffEdit(b.id); }} title={readOnly ? "Kick Off Date" : "Change Kick Off Date"} disabled={readOnly}
                          className="inline-flex w-fit items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium transition hover:opacity-85" style={style}>
                          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <rect x="3" y="5" width="18" height="16" rx="2" /><path d="M16 3v4M8 3v4M3 11h18" />
                          </svg>
                          Kick off {fmtDay(k)} · {when}
                        </button>
                      );
                    })()}
                    {(() => {
                      // Click Notes to expand this card into a bigger notes box; otherwise a short preview.
                      const nk = `${b.id}|${OB_BRAND_NOTES_KEY}`;
                      const note = rows[nk]?.notes?.trim() ?? "";
                      const close = () => { saveNote(b.id, OB_BRAND_NOTES_KEY); setNotesId(null); };
                      if (editingNotes && readOnly) {
                        return (
                          <div className="flex flex-1 flex-col gap-2">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-medium text-muted-foreground">Notes</span>
                              <button type="button" onClick={() => setNotesId(null)}
                                className="rounded-md px-3 py-1 text-xs font-semibold" style={{ background: DARK_TEAL, color: "#fff" }}>
                                Close
                              </button>
                            </div>
                            <div className="min-h-[8rem] flex-1 whitespace-pre-wrap break-words rounded-md px-3 py-2 text-sm leading-relaxed" style={fieldStyle}>
                              {note || <span className="italic text-muted-foreground">No notes.</span>}
                            </div>
                          </div>
                        );
                      }
                      if (editingNotes) {
                        const dirty = noteDrafts[nk] !== undefined && (noteDrafts[nk].trim() || null) !== (rows[nk]?.notes ?? null);
                        return (
                          <div className="flex flex-1 flex-col gap-2">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-medium text-muted-foreground">Notes</span>
                              <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={close}
                                className="rounded-md px-3 py-1 text-xs font-semibold" style={{ background: DARK_TEAL, color: "#fff" }}>
                                Done
                              </button>
                            </div>
                            <textarea aria-label={`${b.name} notes`} placeholder="Write notes for this brand…" autoFocus
                              className="min-h-[14rem] w-full flex-1 resize-y rounded-md px-3 py-2 text-sm leading-relaxed focus:outline-none focus:ring-2 focus:ring-teal-500"
                              style={fieldStyle}
                              value={noteDrafts[nk] ?? rows[nk]?.notes ?? ""}
                              onChange={(e) => setNoteDrafts((d) => ({ ...d, [nk]: e.target.value }))}
                              onBlur={() => saveNote(b.id, OB_BRAND_NOTES_KEY)}
                              onKeyDown={(e) => {
                                if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); close(); }
                                if (e.key === "Escape") { e.preventDefault(); close(); }
                              }} />
                            <div className="text-[11px] text-muted-foreground">
                              {dirty ? "Unsaved changes" : "Saved"} · ⌘/Ctrl + Enter or Esc to close
                            </div>
                          </div>
                        );
                      }
                      return (
                        <button type="button" disabled={readOnly && !note}
                          onClick={() => { if (notesId && notesId !== b.id) saveNote(notesId, OB_BRAND_NOTES_KEY); setNotesId(b.id); }} title={note ? "Expand notes" : readOnly ? "No notes" : "Add notes"}
                          className="flex flex-1 min-h-[6rem] w-full flex-col items-stretch justify-start overflow-hidden rounded-md px-2.5 py-2 text-left text-sm leading-snug transition hover:opacity-85"
                          style={fieldStyle}>
                          <span className="flex items-center justify-between gap-2 text-xs font-medium text-muted-foreground">
                            Notes
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                              <path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />
                            </svg>
                          </span>
                          <span className={`mt-1 block line-clamp-4 whitespace-pre-wrap break-words ${note ? "text-foreground" : "text-muted-foreground italic"}`}>
                            {note || (readOnly ? "No notes" : "Add notes…")}
                          </span>
                        </button>
                      );
                    })()}
                  </div>
                  {(() => {
                    // What's still needed opens in a side panel.
                    const needed = OB_ITEMS.length - doneCount(b.id);
                    if (needed === 0) return <div className="text-sm font-medium" style={{ color: "#16a34a" }}>Everything is in.</div>;
                    return (
                      <button type="button" onClick={() => setNeededId(b.id)} title="See what's still needed, with notes"
                        className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-sm font-medium transition hover:opacity-85"
                        style={{ background: "var(--muted)", color: "var(--foreground)", border: "1px solid var(--border)" }}>
                        <span>Still needed ({needed})</span>
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <path d="M5 12h14M13 6l6 6-6 6" />
                        </svg>
                      </button>
                    );
                  })()}
                  {pauseFor === b.id && (
                    <div className="flex flex-wrap items-center gap-2 rounded-lg px-2.5 py-2 text-xs shrink-0" style={{ background: "var(--muted)", border: "1px solid var(--border)" }}>
                      <span className="font-medium text-foreground">Pause until</span>
                      <input type="date" autoFocus aria-label={`Pause ${b.name} until`} min={today}
                        className="h-7 rounded-md px-1.5 text-xs" style={fieldStyle} value={pauseDate} onChange={(e) => setPauseDate(e.target.value)} />
                      <button type="button" disabled={!pauseDate || pauseDate < today}
                        onClick={async () => { await save(b.id, OB_PAUSED_KEY, { done_on: pauseDate }); setPauseFor(null); }}
                        className="h-7 rounded-md px-2.5 font-semibold disabled:opacity-40" style={{ background: DARK_TEAL, color: "#fff" }}>
                        Pause
                      </button>
                      <button type="button" onClick={() => setPauseFor(null)} className="h-7 rounded-md px-2 text-muted-foreground hover:text-foreground">
                        Cancel
                      </button>
                    </div>
                  )}
                  <div className="mt-auto pt-2 flex items-center gap-2 shrink-0" style={{ borderTop: "1px solid var(--border)" }}>
                    <button type="button" onClick={() => { setChecklistId(b.id); setSaveError(""); }} title="OB Checklist"
                      aria-label={`${b.name} OB Checklist`}
                      className="flex h-9 w-9 items-center justify-center rounded-full transition hover:bg-[var(--muted)]" style={{ color: DARK_TEAL }}>
                      {BigChecklistIcon}
                    </button>
                    {readOnly ? (pushed && (
                      <span className="inline-flex h-8 items-center gap-1 rounded-full px-3 text-xs font-semibold"
                        style={{ background: TIERS[3].bg, color: TIERS[3].color, border: `1px solid ${TIERS[3].color}` }}>
                        {PushIcon} Pushed
                      </span>
                    )) : (<>
                    <button type="button"
                      title={pushed ? "Pushed to Brand Lead. Click to undo." : "Push with Brand Lead"}
                      onClick={() => {
                        if (pushed && !window.confirm(`Undo the Brand Lead push for ${b.name}?`)) return;
                        save(b.id, OB_BRAND_LEAD_KEY, { done_on: pushed ? null : today });
                      }}
                      aria-pressed={pushed}
                      className="inline-flex h-8 items-center gap-1 rounded-full px-3 text-xs font-semibold transition hover:opacity-85"
                      style={pushed
                        ? { background: TIERS[3].bg, color: TIERS[3].color, border: `1px solid ${TIERS[3].color}` }
                        : { background: TIERS[3].color, color: "#fff" }}>
                      {PushIcon}
                      {pushed ? "Pushed" : "Push"}
                    </button>
                    {paused ? (
                      <button type="button" title={`Paused until ${fmtDay(pausedUntil)}. Click to resume follow-ups now.`}
                        onClick={() => save(b.id, OB_PAUSED_KEY, { done_on: null })}
                        className="inline-flex h-8 items-center gap-1 rounded-full px-3 text-xs font-semibold transition hover:opacity-85"
                        style={{ background: "#e5e7eb", color: "#374151", border: "1px solid #9ca3af" }}>
                        {PlayIcon}
                        Resume
                      </button>
                    ) : (
                      <button type="button" title="Pause follow-ups until a date"
                        onClick={() => {
                          const d = new Date(); d.setDate(d.getDate() + 14);
                          setPauseDate(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`);
                          setPauseFor(pauseFor === b.id ? null : b.id);
                        }}
                        aria-expanded={pauseFor === b.id}
                        className="inline-flex h-8 items-center gap-1 rounded-full px-3 text-xs font-semibold transition hover:opacity-85"
                        style={{ background: "#6b7280", color: "#fff" }}>
                        {PauseIcon}
                        Pause
                      </button>
                    )}
                    </>)}
                    {b.gdrive_folder_url ? (
                      <a href={b.gdrive_folder_url} target="_blank" rel="noopener noreferrer" title="Brand Folder (Google Drive)"
                        aria-label={`${b.name} Brand Folder`}
                        className="ml-auto flex h-9 w-9 items-center justify-center rounded-full transition hover:bg-[var(--muted)]"
                        style={{ color: DARK_TEAL }}>
                        {BigFolderIcon}
                      </a>
                    ) : (
                      <span title="No Brand Folder link yet" aria-label="No Brand Folder link"
                        className="ml-auto flex h-9 w-9 items-center justify-center rounded-full opacity-30" style={{ color: "var(--muted-foreground)" }}>
                        {BigFolderIcon}
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Still needed: slides in from the right */}
      <Sheet open={!!nb} onOpenChange={(o) => { if (!o) setNeededId(null); }}>
        <SheetContent side="right" className="w-full sm:max-w-md gap-0 p-0">
          {nb && (() => {
            const needed = OB_ITEMS.filter((it) => !rows[`${nb.id}|${it.key}`]?.done_on);
            return (
              <>
                <SheetHeader className="px-4 py-3 pr-12 gap-0.5" style={{ background: DARK_TEAL, color: "#fff" }}>
                  <SheetTitle className="text-lg" style={{ color: "#fff" }}>Still needed: {nb.name}</SheetTitle>
                  <SheetDescription className="text-xs" style={{ color: "rgba(255,255,255,0.8)" }}>
                    {needed.length} of {OB_ITEMS.length} items · {obProgress(nb.id)}% done
                  </SheetDescription>
                </SheetHeader>
                <div className="flex-1 overflow-y-auto">
                  {needed.length === 0 ? (
                    <div className="px-4 py-6 text-sm text-center text-muted-foreground">Everything is in.</div>
                  ) : (
                    <table className="w-full text-xs">
                      <thead className="sticky top-0" style={{ background: "#fdf3d7", color: DARK_TEAL }}>
                        <tr>
                          <th className="px-3 py-1.5 align-middle text-left font-bold">Still needed</th>
                          <th className="px-3 py-1.5 align-middle text-left font-bold w-[45%]">Notes</th>
                        </tr>
                      </thead>
                      <tbody>
                        {needed.map((it) => {
                          const r = rows[`${nb.id}|${it.key}`];
                          return (
                            <tr key={it.key} style={{ borderTop: "1px solid var(--border)" }}>
                              <td className="px-3 py-1.5 align-middle leading-snug text-foreground" title={it.hint ? `${it.label}: ${it.hint}` : it.label}>
                                {it.label}
                              </td>
                              <td className="px-3 py-1.5 align-middle leading-snug">
                                {r?.notes ? (
                                  <span className="text-foreground whitespace-pre-wrap">
                                    {r.notes}
                                    {r.updater?.full_name && <span className="text-muted-foreground"> ({r.updater.full_name})</span>}
                                  </span>
                                ) : (
                                  <span className="text-muted-foreground">-</span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  )}
                </div>
                <div className="px-4 py-3" style={{ borderTop: "1px solid var(--border)" }}>
                  <button type="button" onClick={() => { const id = nb.id; setNeededId(null); setChecklistId(id); setSaveError(""); }}
                    className="w-full rounded-lg px-4 py-2 text-sm font-medium transition hover:opacity-90" style={{ background: DARK_TEAL, color: "#fff" }}>
                    Open OB Checklist
                  </button>
                </div>
              </>
            );
          })()}
        </SheetContent>
      </Sheet>

      {/* OB Checklist: slides in from the right */}
      <Sheet open={!!cb} onOpenChange={(o) => { if (!o) setChecklistId(null); }}>
        <SheetContent side="right" className="w-full sm:max-w-4xl gap-0 p-0">
          {cb && (
            <>
              <SheetHeader className="px-4 py-2.5 pr-12 gap-1" style={{ background: DARK_TEAL, color: "#fff" }}>
                <div className="flex flex-wrap items-baseline gap-x-3">
                  <SheetTitle className="text-lg" style={{ color: "#fff" }}>OB Checklist: {cb.name}</SheetTitle>
                  <SheetDescription className="text-xs" style={{ color: "rgba(255,255,255,0.8)" }}>OB start {fmtDay(obStartOf(cb, rows))}</SheetDescription>
                </div>
                <div className="flex items-center gap-3">
                  <div className="flex-1">{progressBar(obProgress(cb.id), `${cb.name} onboarding progress`)}</div>
                  <span className="text-sm font-semibold whitespace-nowrap">
                    {obProgress(cb.id)}% ({doneCount(cb.id)}/{OB_ITEMS.length})
                  </span>
                  {cb.gdrive_folder_url && (
                    <a href={cb.gdrive_folder_url} target="_blank" rel="noopener noreferrer" title="Open the brand's Google Drive folder"
                      className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition hover:opacity-80"
                      style={{ background: MINT, color: DARK_TEAL }}>
                      {FolderIcon}
                      Brand Folder
                    </a>
                  )}
                </div>
              </SheetHeader>
              {readOnly && (
                <div className="px-4 py-2 text-xs font-medium" style={{ borderBottom: "1px solid var(--border)", background: "var(--muted)", color: DARK_TEAL }}>
                  View only. Ask an admin to tick items or edit notes.
                </div>
              )}
              <fieldset disabled={readOnly} className="contents">
              {!readOnly && (() => {
                const notDone = OB_ITEMS.filter((it) => !rows[`${cb.id}|${it.key}`]?.done_on).map((it) => it.key);
                const doneNotMoved = OB_ITEMS.filter((it) => rows[`${cb.id}|${it.key}`]?.done_on && !rows[`${cb.id}|${xferKey(it.key)}`]?.done_on).map((it) => it.key);
                const anyDone = notDone.length < OB_ITEMS.length;
                return (
                  <div className="flex flex-wrap items-center gap-2 px-4 py-2 text-xs" style={{ borderBottom: "1px solid var(--border)", background: "var(--muted)" }}>
                    <label className="flex items-center gap-1.5 text-muted-foreground">
                      <span className="font-semibold text-foreground">Done on</span>
                      <input type="date" className="h-7 rounded-md px-1.5 text-xs" style={fieldStyle} value={bulkDate}
                        onChange={(e) => setBulkDate(e.target.value || todayISO())} aria-label="Date used when ticking items" />
                    </label>
                    <span className="text-muted-foreground">Tick a box on the left to mark it done on this date.</span>
                    <span className="ml-auto flex flex-wrap items-center gap-2">
                      <button type="button" disabled={notDone.length === 0} onClick={() => saveMany(cb.id, notDone, bulkDate)}
                        className="h-7 rounded-md px-3 font-semibold disabled:opacity-40" style={{ background: DARK_TEAL, color: "#fff" }}>
                        Mark all done{notDone.length ? ` (${notDone.length})` : ""}
                      </button>
                      <button type="button" disabled={doneNotMoved.length === 0} onClick={() => saveMany(cb.id, doneNotMoved.map(xferKey), bulkDate)}
                        title="Mark every completed item as transferred to the Master Copy / Hub on this date"
                        className="h-7 rounded-md px-3 font-semibold disabled:opacity-40" style={{ background: MINT, color: DARK_TEAL }}>
                        Mark done items transferred{doneNotMoved.length ? ` (${doneNotMoved.length})` : ""}
                      </button>
                      <button type="button" disabled={!anyDone}
                        onClick={() => { if (window.confirm("Clear every item back to not done?")) saveMany(cb.id, OB_ITEMS.map((it) => it.key), null); }}
                        className="h-7 rounded-md px-3 font-semibold disabled:opacity-40" style={{ border: "1px solid var(--border)", color: "var(--foreground)", background: "var(--card)" }}>
                        Clear all
                      </button>
                    </span>
                  </div>
                );
              })()}
              {saveError && <p className="px-4 pt-2 text-xs text-red-600">Not saved: {saveError}</p>}
              <div className="flex-1 overflow-y-auto">
                <table className="w-full text-xs">
                  <thead className="sticky top-0 z-10" style={{ background: "#fdf3d7", color: DARK_TEAL }}>
                    <tr>
                      <th className="pl-3 pr-1 py-1.5 align-middle w-8" title="Done">
                        <span className="sr-only">Done</span>
                      </th>
                      <th className="px-2 py-1.5 align-middle text-left font-bold">Documents/Assets Needed</th>
                      <th className="px-2 py-1.5 align-middle text-left font-bold w-36">Mark When Complete</th>
                      <th className="px-2 py-1.5 align-middle text-left font-bold w-36 leading-tight" title="Transferred to the Master Copy or the Hub">
                        Transferred<span className="block text-[10px] font-medium opacity-75">Master Copy / Hub</span>
                      </th>
                      <th className={`py-1.5 align-middle text-left font-bold ${notesOpen || readOnly ? "px-3 w-[30%]" : "px-1 w-20"}`}>
                        <button type="button" onClick={() => setNotesOpen(!notesOpen)} aria-expanded={notesOpen}
                          title={notesOpen ? "Collapse notes" : "Expand notes"}
                          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-black/5">
                          <span className="text-[10px]">{notesOpen ? "▾" : "▸"}</span>
                          Notes
                          {!notesOpen && (() => {
                            const n = OB_ITEMS.filter((it) => rows[`${cb.id}|${it.key}`]?.notes).length;
                            return n ? <span className="rounded px-1 text-[10px] font-bold" style={{ background: DARK_TEAL, color: "#fff" }}>{n}</span> : null;
                          })()}
                        </button>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {OB_ITEMS.map((it) => {
                      const k = `${cb.id}|${it.key}`;
                      const r = rows[k];
                      const done = !!r?.done_on;
                      return (
                        <tr key={it.key} style={{ borderTop: "1px solid var(--border)", background: done ? "rgba(120,245,205,0.12)" : undefined }}>
                          <td className="pl-3 pr-1 py-1 align-middle">
                            <input type="checkbox" className="h-4 w-4 cursor-pointer accent-teal-700" checked={done}
                              onChange={(e) => save(cb.id, it.key, { done_on: e.target.checked ? bulkDate : null })}
                              aria-label={`${it.label} complete`} title={done ? "Untick to mark not done" : `Mark done on ${fmtDay(bulkDate)}`} />
                          </td>
                          <td className="px-2 py-1 align-middle leading-tight" title={it.hint ? `${it.label}: ${it.hint}` : it.label}>
                            <span className={done ? "text-muted-foreground line-through" : "text-foreground"}>{it.label}</span>
                            {it.hint && <span className="text-muted-foreground"> · {it.hint}</span>}
                          </td>
                          <td className="px-2 py-1 align-middle">
                            {/* Completed date only (set by the box on the left; editable here). */}
                            {done ? (
                              <input type="date" title={`Completed on${r?.updater?.full_name ? ` · marked by ${r.updater.full_name}` : ""}`} aria-label={`${it.label} completed on`}
                                className="h-6 rounded-md px-1 text-xs" style={fieldStyle} value={r!.done_on ?? ""}
                                onChange={(e) => { if (e.target.value) save(cb.id, it.key, { done_on: e.target.value }); }} />
                            ) : (
                              <span className="text-muted-foreground">—</span>
                            )}
                          </td>
                          <td className="px-2 py-1 align-middle">
                            {(() => {
                              const xr = rows[`${cb.id}|${xferKey(it.key)}`];
                              const moved = !!xr?.done_on;
                              return (
                                <div className="flex items-center gap-2">
                                  <input type="checkbox" className="h-4 w-4 cursor-pointer accent-teal-700" checked={moved}
                                    aria-label={`${it.label} transferred to Master Copy or Hub`}
                                    title={moved ? `Transferred ${fmtDay(xr!.done_on!)}${xr?.updater?.full_name ? ` by ${xr.updater.full_name}` : ""}` : "Mark as transferred to the Master Copy or the Hub"}
                                    onChange={(e) => save(cb.id, xferKey(it.key), { done_on: e.target.checked ? today : null })} />
                                  {moved && (
                                    <input type="date" title="Transferred on" aria-label={`${it.label} transferred on`}
                                      className="h-6 rounded-md px-1 text-xs" style={fieldStyle} value={xr!.done_on ?? ""}
                                      onChange={(e) => { if (e.target.value) save(cb.id, xferKey(it.key), { done_on: e.target.value }); }} />
                                  )}
                                </div>
                              );
                            })()}
                          </td>
                          {!notesOpen && !readOnly ? (
                            <td className="px-1 py-1 align-middle">
                              {/* Collapsed: an icon shows there's a note (hover to read); click to open the Notes column. */}
                              <button type="button" onClick={() => setNotesOpen(true)}
                                title={r?.notes ? r.notes : "Add a note"} aria-label={r?.notes ? `${it.label} note: ${r.notes}` : `Add a note for ${it.label}`}
                                className="ml-1.5 inline-flex h-6 w-6 items-center justify-center rounded-md transition hover:opacity-80"
                                style={r?.notes ? { background: DARK_TEAL, color: MINT } : { color: "var(--muted-foreground)", border: "1px dashed var(--border)" }}>
                                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 4h16v12H8l-4 4z" /></svg>
                              </button>
                            </td>
                          ) : (
                          <td className="px-3 py-1 align-middle">
                            {/* Multi-line: Enter starts a new line (blank line = paragraph break); the box grows with the text.
                                Saved when you click away, or Ctrl/Cmd+Enter. */}
                            {(() => {
                              const val = noteDrafts[k] ?? r?.notes ?? "";
                              const saved = r?.notes ?? "";
                              // View only: the full note as plain text.
                              if (readOnly) return <div className="whitespace-pre-wrap break-words text-xs text-foreground">{saved || <span className="text-muted-foreground">—</span>}</div>;
                              // Collapsed: first line + how much more; click to open and edit.
                              if (saved && !openNoteKeys.has(k) && noteDrafts[k] === undefined) {
                                const lines = saved.split("\n").filter((l) => l.trim());
                                const more = lines.length - 1;
                                return (
                                  <button type="button" onClick={() => toggleNote(k, true)} title="Click to open the note"
                                    className="flex w-full items-center gap-1.5 rounded-md px-2 py-1 text-left text-xs transition hover:bg-black/5"
                                    style={{ border: "1px solid var(--border)", background: "var(--card)" }}>
                                    <span className="text-[10px] text-muted-foreground">▸</span>
                                    <span className="min-w-0 flex-1 truncate text-foreground">{lines[0] ?? saved}</span>
                                    {(more > 0 || (lines[0] ?? "").length > 60) && (
                                      <span className="shrink-0 rounded px-1 text-[10px] font-semibold" style={{ background: "#CCFBF1", color: DARK_TEAL }}>
                                        {more > 0 ? `+${more} line${more === 1 ? "" : "s"}` : "more"}
                                      </span>
                                    )}
                                  </button>
                                );
                              }
                              return (
                                <div className="flex items-start gap-1">
                                {saved && (
                                  <button type="button" onClick={() => { saveNote(cb.id, it.key); toggleNote(k, false); }}
                                    title="Collapse note" aria-label="Collapse note"
                                    className="mt-1 text-[10px] text-muted-foreground hover:text-foreground">▾</button>
                                )}
                                <textarea
                                  autoFocus={!!saved}
                                  className="block w-full resize-y rounded-md px-2 py-1 text-xs leading-relaxed focus:outline-none focus:ring-2 focus:ring-teal-500"
                                  style={{ ...fieldStyle, minHeight: 24, whiteSpace: "pre-wrap" }}
                                  rows={Math.max(1, val.split("\n").length)}
                                  placeholder="Add a note" aria-label={`${it.label} notes`}
                                  value={val}
                                  onChange={(e) => setNoteDrafts((d) => ({ ...d, [k]: e.target.value }))}
                                  onBlur={() => { saveNote(cb.id, it.key); toggleNote(k, false); }}
                                  onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) e.currentTarget.blur(); }}
                                />
                                </div>
                              );
                            })()}
                          </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              </fieldset>
            </>
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}
