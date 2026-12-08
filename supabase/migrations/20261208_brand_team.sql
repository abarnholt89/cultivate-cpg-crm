-- Brand Access: who on the Cultivate team works each brand (assignment only — everyone on the
-- team can still see every brand). Managed by admins from Roster / the brand page.
create table if not exists public.brand_team (
  brand_id uuid not null references public.brands(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  added_by uuid references public.profiles(id) on delete set null,
  added_at timestamptz not null default now(),
  primary key (brand_id, user_id)
);

alter table public.brand_team enable row level security;

-- Team members can read the list (e.g. for "My brands"); only admins change it.
drop policy if exists brand_team_team_read on public.brand_team;
create policy brand_team_team_read on public.brand_team for select to authenticated
  using (exists (select 1 from public.profiles where id = auth.uid() and role in ('admin', 'rep')));

drop policy if exists brand_team_admin_write on public.brand_team;
create policy brand_team_admin_write on public.brand_team for all to authenticated
  using (exists (select 1 from public.profiles where id = auth.uid() and role = 'admin'))
  with check (exists (select 1 from public.profiles where id = auth.uid() and role = 'admin'));
