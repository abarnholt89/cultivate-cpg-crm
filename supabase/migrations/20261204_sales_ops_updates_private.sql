-- Sales Ops updates: "Only me" visibility.
-- private = true: only the person who posted it can see, edit or delete it.
-- private = false (default): every admin can see it, as before.

alter table public.sales_ops_updates
  add column if not exists private boolean not null default false;

-- Replace the single admin "for all" policy with per-action policies that respect private.
drop policy if exists sales_ops_updates_admin_all on public.sales_ops_updates;
drop policy if exists sales_ops_updates_select on public.sales_ops_updates;
drop policy if exists sales_ops_updates_insert on public.sales_ops_updates;
drop policy if exists sales_ops_updates_update on public.sales_ops_updates;
drop policy if exists sales_ops_updates_delete on public.sales_ops_updates;

create policy sales_ops_updates_select
  on public.sales_ops_updates for select to authenticated
  using (
    exists (select 1 from public.profiles where id = auth.uid() and role = 'admin')
    and (not private or created_by = auth.uid())
  );

create policy sales_ops_updates_insert
  on public.sales_ops_updates for insert to authenticated
  with check (
    exists (select 1 from public.profiles where id = auth.uid() and role = 'admin')
    and (not private or created_by = auth.uid())
  );

create policy sales_ops_updates_update
  on public.sales_ops_updates for update to authenticated
  using (
    exists (select 1 from public.profiles where id = auth.uid() and role = 'admin')
    and (not private or created_by = auth.uid())
  )
  with check (
    exists (select 1 from public.profiles where id = auth.uid() and role = 'admin')
    and (not private or created_by = auth.uid())
  );

create policy sales_ops_updates_delete
  on public.sales_ops_updates for delete to authenticated
  using (
    exists (select 1 from public.profiles where id = auth.uid() and role = 'admin')
    and (not private or created_by = auth.uid())
  );
