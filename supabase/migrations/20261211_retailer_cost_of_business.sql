-- Cost of Business is now one note per RETAILER, shared by every brand.
-- Writing it on one brand's retailer card (or from the All Brands Board) shows it
-- on that retailer's card for all brands. The old per-brand table is kept, unused.
create table if not exists public.retailer_cost_of_business (
  retailer_id uuid primary key references public.retailers(id) on delete cascade,
  notes text,
  updated_by uuid references public.profiles(id) on delete set null,
  updated_by_name text,
  updated_at timestamptz not null default now()
);

alter table public.retailer_cost_of_business enable row level security;

-- Cultivate team (reps + admins): read and write.
drop policy if exists rcob_team_all on public.retailer_cost_of_business;
create policy rcob_team_all on public.retailer_cost_of_business for all to authenticated
  using (exists (select 1 from public.profiles where id = auth.uid() and role in ('admin', 'rep')))
  with check (exists (select 1 from public.profiles where id = auth.uid() and role in ('admin', 'rep')));

-- Clients: read only, for retailers that one of their brands works with.
drop policy if exists rcob_client_read on public.retailer_cost_of_business;
create policy rcob_client_read on public.retailer_cost_of_business for select to authenticated
  using (exists (
    select 1
    from public.brand_users bu
    join public.brand_retailer_timing t on t.brand_id = bu.brand_id
    where bu.user_id = auth.uid() and t.retailer_id = retailer_cost_of_business.retailer_id
  ));

-- Carry over notes already written per brand. One brand → copied as is.
-- Several brands → combined, each under its brand name, so nothing is lost.
insert into public.retailer_cost_of_business (retailer_id, notes, updated_by, updated_by_name, updated_at)
select
  c.retailer_id,
  case when count(*) = 1 then max(c.notes)
       else string_agg(b.name || ':' || E'\n' || trim(c.notes), E'\n\n' order by b.name) end,
  (array_agg(c.updated_by order by c.updated_at desc))[1],
  (array_agg(c.updated_by_name order by c.updated_at desc))[1],
  max(c.updated_at)
from public.brand_retailer_cost_of_business c
join public.brands b on b.id = c.brand_id
where nullif(trim(c.notes), '') is not null
group by c.retailer_id
on conflict (retailer_id) do nothing;

notify pgrst, 'reload schema';
