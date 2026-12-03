-- Remove categories from a brand, with everything tied to them, in one
-- transaction (all or nothing). Admins and reps only.
--
-- For the brand + each category (matched ignoring case / extra spaces) it deletes:
--   1. rep_tasks linked to that category's brand_retailer_timing rows
--   2. brand_retailer_timing rows for that category (retailer status & timing)
--   3. brand_retailer_category_timing rows (per-retailer review dates)
--   4. brand_category_access rows (the category tag itself)
--
-- p_dry_run = true only counts what would be deleted (used by the confirm popup).

create or replace function public.remove_brand_categories(
  p_brand_id   uuid,
  p_categories text[],
  p_dry_run    boolean default false
)
returns table (rep_tasks int, retailer_timing int, category_timing int, categories int)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cats   text[];
  v_tasks  int;
  v_timing int;
  v_cat_t  int;
  v_access int;
begin
  if not exists (
    select 1 from profiles where id = auth.uid() and role in ('admin', 'rep')
  ) then
    raise exception 'Only admins and reps can remove categories';
  end if;

  select array_agg(distinct lower(trim(c))) into v_cats
  from unnest(p_categories) as c
  where trim(coalesce(c, '')) <> '';
  if v_cats is null then
    return query select 0, 0, 0, 0;
    return;
  end if;

  if p_dry_run then
    select count(*) into v_tasks from rep_tasks t
     where t.brand_retailer_timing_id in (
       select brt.id from brand_retailer_timing brt
        where brt.brand_id = p_brand_id
          and lower(trim(brt.universal_category)) = any (v_cats));
    select count(*) into v_timing from brand_retailer_timing brt
     where brt.brand_id = p_brand_id and lower(trim(brt.universal_category)) = any (v_cats);
    select count(*) into v_cat_t from brand_retailer_category_timing bct
     where bct.brand_id = p_brand_id and lower(trim(bct.category)) = any (v_cats);
    select count(*) into v_access from brand_category_access bca
     where bca.brand_id = p_brand_id and lower(trim(bca.universal_category)) = any (v_cats);
    return query select v_tasks, v_timing, v_cat_t, v_access;
    return;
  end if;

  delete from rep_tasks t
   where t.brand_retailer_timing_id in (
     select brt.id from brand_retailer_timing brt
      where brt.brand_id = p_brand_id
        and lower(trim(brt.universal_category)) = any (v_cats));
  get diagnostics v_tasks = row_count;

  delete from brand_retailer_timing brt
   where brt.brand_id = p_brand_id and lower(trim(brt.universal_category)) = any (v_cats);
  get diagnostics v_timing = row_count;

  delete from brand_retailer_category_timing bct
   where bct.brand_id = p_brand_id and lower(trim(bct.category)) = any (v_cats);
  get diagnostics v_cat_t = row_count;

  delete from brand_category_access bca
   where bca.brand_id = p_brand_id and lower(trim(bca.universal_category)) = any (v_cats);
  get diagnostics v_access = row_count;

  return query select v_tasks, v_timing, v_cat_t, v_access;
end;
$$;

revoke all on function public.remove_brand_categories(uuid, text[], boolean) from public;
grant execute on function public.remove_brand_categories(uuid, text[], boolean) to authenticated;

notify pgrst, 'reload schema';
