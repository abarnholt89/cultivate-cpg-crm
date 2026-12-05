-- Brand onboarding (OB) checklist: one row per brand per checklist item.
-- The item list itself lives in the app (app/(dashboard)/admin/sales-ops/page.tsx);
-- item_key ties a row to an item. done_on is set when the box is ticked.
-- Admin-only, like the rest of Sales Ops.

create table if not exists public.brand_onboarding_checklist (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references public.brands(id) on delete cascade,
  item_key text not null,
  done_on date,
  notes text,
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null default auth.uid(),
  unique (brand_id, item_key)
);

alter table public.brand_onboarding_checklist enable row level security;

drop policy if exists brand_onboarding_checklist_admin_all on public.brand_onboarding_checklist;
create policy brand_onboarding_checklist_admin_all
  on public.brand_onboarding_checklist for all to authenticated
  using (exists (select 1 from public.profiles where id = auth.uid() and role = 'admin'))
  with check (exists (select 1 from public.profiles where id = auth.uid() and role = 'admin'));
