-- Cost of Business: one record per brand × retailer, shown on the retailer card
-- (replaces the old Authorized Items notes box). Cultivate team only (reps + admins).
create table if not exists public.brand_retailer_cost_of_business (
  brand_id uuid not null references public.brands(id) on delete cascade,
  retailer_id uuid not null references public.retailers(id) on delete cascade,
  stores text,
  store_type text,
  states_in text,
  review text,
  distribution text,
  cost text,
  competitors text,
  data_driven boolean,
  adoption text,
  halo_effect boolean,
  updated_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (brand_id, retailer_id)
);

alter table public.brand_retailer_cost_of_business enable row level security;

drop policy if exists cob_team_all on public.brand_retailer_cost_of_business;
create policy cob_team_all on public.brand_retailer_cost_of_business for all to authenticated
  using (exists (select 1 from public.profiles where id = auth.uid() and role in ('admin', 'rep')))
  with check (exists (select 1 from public.profiles where id = auth.uid() and role in ('admin', 'rep')));

notify pgrst, 'reload schema';
