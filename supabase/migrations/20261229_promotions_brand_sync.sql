-- Keep every promotion tied to its brand, whatever saves it (app, imports, scripts).
--  1. On insert/update: no brand_id → find the brand by name (ignoring case and extra
--     spaces); brand_id set → brand_name is copied from the brand, so names never drift.
--  2. Renaming a brand renames it on all of its promotions.
--  3. One-time fix of the promotions saved so far.

create or replace function public.norm_brand_name(n text)
returns text language sql immutable as $$
  select lower(regexp_replace(trim(coalesce(n, '')), '\s+', ' ', 'g'))
$$;

create or replace function public.promotions_stage_brand_sync()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id   uuid;
  v_name text;
  v_hits int;
begin
  if new.brand_id is null and coalesce(trim(new.brand_name), '') <> '' then
    select count(*), min(b.id::text)::uuid
      into v_hits, v_id
      from public.brands b
     where public.norm_brand_name(b.name) = public.norm_brand_name(new.brand_name);
    if v_hits = 1 then new.brand_id := v_id; end if;  -- only when the name is unambiguous
  end if;

  if new.brand_id is not null then
    select b.name into v_name from public.brands b where b.id::text = new.brand_id::text;
    if v_name is not null then new.brand_name := v_name; end if;
  end if;

  return new;
end;
$$;

drop trigger if exists promotions_stage_brand_sync on public.promotions_stage;
create trigger promotions_stage_brand_sync
  before insert or update on public.promotions_stage
  for each row execute function public.promotions_stage_brand_sync();

-- Brand renamed → rename it on its promotions.
create or replace function public.brands_sync_promotion_names()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.promotions_stage
     set brand_name = new.name
   where brand_id::text = new.id::text
     and brand_name is distinct from new.name;
  return new;
end;
$$;

drop trigger if exists brands_sync_promotion_names on public.brands;
create trigger brands_sync_promotion_names
  after update of name on public.brands
  for each row
  when (old.name is distinct from new.name)
  execute function public.brands_sync_promotion_names();

-- "Last edited by" stamp: skip updates made by another trigger (like the rename above),
-- so renaming a brand doesn't mark all its promotions as edited.
create or replace function public.promotions_stage_stamp_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if pg_trigger_depth() > 1 then
    return new;
  end if;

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

-- One-time fix of existing promotions (without touching "last edited").
alter table public.promotions_stage disable trigger promotions_stage_stamp_user;

update public.promotions_stage p
   set brand_id = m.id
  from (
    select public.norm_brand_name(name) as k, min(id::text)::uuid as id
      from public.brands
     group by 1
    having count(*) = 1
  ) m
 where p.brand_id is null
   and public.norm_brand_name(p.brand_name) = m.k;

update public.promotions_stage p
   set brand_name = b.name
  from public.brands b
 where b.id::text = p.brand_id::text
   and p.brand_name is distinct from b.name;

alter table public.promotions_stage enable trigger promotions_stage_stamp_user;

-- Anything still not tied to a brand (name matches no brand, or several):
select brand_name, count(*) as promotions
  from public.promotions_stage
 where brand_id is null
 group by 1
 order by 2 desc;
