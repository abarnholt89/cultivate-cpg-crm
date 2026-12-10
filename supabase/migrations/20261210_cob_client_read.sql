-- Cost of Business: clients can READ (not edit) the records for brands they're linked to.
drop policy if exists cob_client_read on public.brand_retailer_cost_of_business;
create policy cob_client_read on public.brand_retailer_cost_of_business for select to authenticated
  using (exists (
    select 1 from public.brand_users bu
    where bu.brand_id = brand_retailer_cost_of_business.brand_id and bu.user_id = auth.uid()
  ));

notify pgrst, 'reload schema';
