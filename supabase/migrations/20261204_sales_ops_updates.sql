-- Sales Ops: an admin-only log of updates and tasks, shown as one card per
-- person (admin or rep). Only admins can read or write these rows.

-- Updates. person_id is whose card it's on; created_by is who wrote it.
create table if not exists public.sales_ops_updates (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles(id) on delete set null default auth.uid(),
  person_id uuid references public.profiles(id) on delete cascade,
  brand_id uuid references public.brands(id) on delete set null,
  about text not null,
  notes text
);

create index if not exists sales_ops_updates_person_idx on public.sales_ops_updates (person_id, created_at desc);

-- Tasks. person_id is who it's for; done_on is set when it's ticked off.
create table if not exists public.sales_ops_tasks (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles(id) on delete set null default auth.uid(),
  person_id uuid references public.profiles(id) on delete cascade,
  brand_id uuid references public.brands(id) on delete set null,
  title text not null,
  notes text,
  due_date date,
  done_on date
);

create index if not exists sales_ops_tasks_person_idx on public.sales_ops_tasks (person_id, done_on);

alter table public.sales_ops_updates enable row level security;
alter table public.sales_ops_tasks enable row level security;

drop policy if exists sales_ops_updates_admin_all on public.sales_ops_updates;
create policy sales_ops_updates_admin_all
  on public.sales_ops_updates for all to authenticated
  using (exists (select 1 from public.profiles where id = auth.uid() and role = 'admin'))
  with check (exists (select 1 from public.profiles where id = auth.uid() and role = 'admin'));

drop policy if exists sales_ops_tasks_admin_all on public.sales_ops_tasks;
create policy sales_ops_tasks_admin_all
  on public.sales_ops_tasks for all to authenticated
  using (exists (select 1 from public.profiles where id = auth.uid() and role = 'admin'))
  with check (exists (select 1 from public.profiles where id = auth.uid() and role = 'admin'));
