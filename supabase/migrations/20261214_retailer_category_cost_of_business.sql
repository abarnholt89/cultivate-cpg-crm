-- Cost of Business by category: some retailers' Cost of Business differs by
-- category review. One note per retailer × category review, shared by every brand
-- (like the General note in retailer_cost_of_business).
create table if not exists public.retailer_category_cost_of_business (
  id uuid primary key default gen_random_uuid(),
  retailer_id uuid not null references public.retailers(id) on delete cascade,
  retailer_category_review_name text not null default '',
  universal_department text,
  universal_category text not null,
  notes text,
  updated_by uuid references public.profiles(id) on delete set null,
  updated_by_name text,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create unique index if not exists retailer_category_cob_unique
  on public.retailer_category_cost_of_business (retailer_id, lower(trim(retailer_category_review_name)), lower(trim(universal_category)));

alter table public.retailer_category_cost_of_business enable row level security;

-- Cultivate team (reps + admins): read and write.
drop policy if exists rccob_team_all on public.retailer_category_cost_of_business;
create policy rccob_team_all on public.retailer_category_cost_of_business for all to authenticated
  using (exists (select 1 from public.profiles where id = auth.uid() and role in ('admin', 'rep')))
  with check (exists (select 1 from public.profiles where id = auth.uid() and role in ('admin', 'rep')));

-- Clients: read only, for retailers one of their brands works with,
-- and only in categories that brand carries.
drop policy if exists rccob_client_read on public.retailer_category_cost_of_business;
create policy rccob_client_read on public.retailer_category_cost_of_business for select to authenticated
  using (exists (
    select 1
    from public.brand_users bu
    join public.brand_retailer_timing t on t.brand_id = bu.brand_id
    join public.brand_category_access bca on bca.brand_id = bu.brand_id
    where bu.user_id = auth.uid()
      and t.retailer_id = retailer_category_cost_of_business.retailer_id
      and lower(trim(bca.universal_category)) = lower(trim(retailer_category_cost_of_business.universal_category))
  ));

-- The category reviews a retailer has (Retailer Review Name, Department, Universal Category),
-- for the "+" picker. Same retailer matching as brand_category_review_view:
-- the calendar's retailer name = retailer name or banner, or a retailer_review_mapping row.
create or replace function public.retailer_review_categories(p_retailer_id uuid)
returns table (retailer_category_review_name text, universal_department text, universal_category text)
language sql stable
as $$
  select review_name, department, category
  from (
    select distinct on (lower(trim(coalesce(crc.retailer_category_review_name, ''))), lower(trim(crc.universal_category)))
      trim(coalesce(crc.retailer_category_review_name, '')) as review_name,
      nullif(trim(coalesce(crc.universal_department, '')), '') as department,
      trim(crc.universal_category) as category
    from public.category_review_calendar crc
    join public.retailers r on r.id = p_retailer_id
    where nullif(trim(coalesce(crc.universal_category, '')), '') is not null
      and (
        lower(trim(crc.retailer_name)) = lower(trim(r.name))
        or lower(trim(crc.retailer_name)) = lower(trim(coalesce(r.banner, '')))
        or exists (
          select 1 from public.retailer_review_mapping rrm
          where rrm.retailer_id = p_retailer_id
            and lower(trim(rrm.retailer_name)) = lower(trim(crc.retailer_name))
            and lower(trim(coalesce(rrm.retailer_category_review_name, ''))) = lower(trim(coalesce(crc.retailer_category_review_name, '')))
            and lower(trim(rrm.universal_category)) = lower(trim(crc.universal_category))
        )
      )
    order by lower(trim(coalesce(crc.retailer_category_review_name, ''))), lower(trim(crc.universal_category)),
      crc.universal_department nulls last
  ) x
  order by review_name, category;
$$;

grant execute on function public.retailer_review_categories(uuid) to authenticated;

notify pgrst, 'reload schema';
