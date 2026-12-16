-- Request Access: anyone on a brand (client or team) asks for logins for new people.
-- Zyrah and Siobhan approve or decline from the Inbox (list also in lib/accessApprovers.ts). All writes go through /api/brand-access-requests
-- (service role); these policies only cover reading.

create table if not exists public.brand_access_requests (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references public.brands(id) on delete cascade,
  brand_name text not null default '',
  requested_by uuid references auth.users(id) on delete set null,
  requester_name text not null default '',
  requester_email text not null default '',
  users jsonb not null default '[]'::jsonb,       -- [{contact_name, email, role, phone, website, notes, is_day_to_day}]
  status text not null default 'pending' check (status in ('pending', 'approved', 'declined')),
  decided_by uuid references auth.users(id) on delete set null,
  decided_by_name text,
  decided_at timestamptz,
  decline_reason text,
  results jsonb,                                  -- per-person outcome after approval
  created_at timestamptz not null default now()
);

create index if not exists brand_access_requests_status_idx on public.brand_access_requests (status, created_at desc);

alter table public.brand_access_requests enable row level security;

drop policy if exists "approvers read access requests" on public.brand_access_requests;
create policy "approvers read access requests" on public.brand_access_requests
  for select using (lower(auth.jwt() ->> 'email') in ('zyrah@cultivatecpg.com', 'siobhan@cultivatecpg.com'));

drop policy if exists "requesters read own access requests" on public.brand_access_requests;
create policy "requesters read own access requests" on public.brand_access_requests
  for select using (requested_by = auth.uid());
