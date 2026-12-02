-- Record who last added/edited each promo, and when.
-- A trigger fills these on every insert and update from auth.uid(), so every
-- write path in the app is covered without app changes.
-- Writes made with the service role (scripts, cron) have no auth.uid(): they
-- still bump updated_at but leave updated_by_name as it was.
-- Rows that existed before this migration stay null until next edited.

alter table public.promotions_stage
  add column if not exists updated_by_name text,
  add column if not exists updated_at      timestamptz;

create or replace function public.promotions_stage_stamp_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is not null then
    select coalesce(nullif(trim(p.full_name), ''), u.email)
      into new.updated_by_name
      from auth.users u
      left join public.profiles p on p.id = u.id
     where u.id = v_uid;
  end if;

  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists promotions_stage_stamp_user on public.promotions_stage;
create trigger promotions_stage_stamp_user
  before insert or update on public.promotions_stage
  for each row execute function public.promotions_stage_stamp_user();
