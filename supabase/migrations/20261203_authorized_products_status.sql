-- Item status on authorized_products:
--   status       — 'New' or 'Disco''d' (discontinued); null = not tagged
--   added_new_at — when the row was (most recently) tagged 'New'
-- A trigger stamps added_new_at whenever status becomes 'New' (on insert, or on
-- update from anything else). Changing to Disco'd keeps the existing stamp.
-- Existing rows stay null for both columns.

alter table public.authorized_products
  add column if not exists status       text,
  add column if not exists added_new_at timestamptz;

alter table public.authorized_products
  drop constraint if exists authorized_products_status_check;
alter table public.authorized_products
  add constraint authorized_products_status_check
  check (status is null or status in ('New', 'Disco''d'));

create or replace function public.authorized_products_stamp_new()
returns trigger
language plpgsql
as $$
begin
  if new.status = 'New'
     and (tg_op = 'INSERT' or old.status is distinct from 'New') then
    new.added_new_at := now();
  end if;
  return new;
end;
$$;

drop trigger if exists authorized_products_stamp_new on public.authorized_products;
create trigger authorized_products_stamp_new
  before insert or update on public.authorized_products
  for each row execute function public.authorized_products_stamp_new();
