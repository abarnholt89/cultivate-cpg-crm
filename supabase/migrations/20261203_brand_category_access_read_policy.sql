-- brand_category_access has RLS enabled but no SELECT policy, so every
-- signed-in browser read returns [] (server routes using the service role
-- were unaffected). Allow reads for:
--   * admins and reps — every brand
--   * brand users — only the brands they belong to (via brand_users)
-- Read-only: inserts/updates/deletes stay service-role only, as before.

drop policy if exists brand_category_access_select on public.brand_category_access;

create policy brand_category_access_select
  on public.brand_category_access
  for select
  to authenticated
  using (
    exists (
      select 1 from public.profiles
      where id = auth.uid() and role in ('admin', 'rep')
    )
    or exists (
      select 1 from public.brand_users bu
      where bu.user_id = auth.uid()
        and bu.brand_id = brand_category_access.brand_id
    )
  );
