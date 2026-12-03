-- Let admins and reps grant categories to a brand from the CRM (Add Brand page).
-- Reads were opened in 20261203_brand_category_access_read_policy.sql; until
-- now writes were service-role only.

drop policy if exists brand_category_access_insert on public.brand_category_access;

create policy brand_category_access_insert
  on public.brand_category_access
  for insert
  to authenticated
  with check (
    exists (
      select 1 from public.profiles
      where id = auth.uid() and role in ('admin', 'rep')
    )
  );

