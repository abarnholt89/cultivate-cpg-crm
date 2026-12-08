-- Reps can view OB Progress (read only). Admins keep full access via brand_onboarding_checklist_admin_all.
drop policy if exists brand_onboarding_checklist_rep_read on public.brand_onboarding_checklist;
create policy brand_onboarding_checklist_rep_read
  on public.brand_onboarding_checklist for select to authenticated
  using (exists (select 1 from public.profiles where id = auth.uid() and role = 'rep'));
