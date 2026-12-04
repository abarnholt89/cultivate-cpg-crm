-- Merge the duplicate "St. Augustine" DC columns in DC Assortment into one.
--
-- Each DC column is one dc_code in distributor_dc_listings. St. Augustine appears
-- under two codes. This keeps the code with the most rows (per distributor) and
-- moves the other code's rows onto it:
--   • a SKU listed under either code ends up listed under the kept code
--   • no SKU gets two rows for the same DC (the unique constraint is respected)
--   • the merged DC gets one name (its most common saved name)
--
-- Run STEP 1 first to see what will happen. Then run STEP 2 (all of it at once).
-- STEP 2 is one transaction: if anything fails, nothing changes.


-- ── STEP 1: preview (changes nothing) ───────────────────────────────────────
select upper(distributor) as distributor, dc_code, dc_name,
       count(*) as rows, count(*) filter (where listed) as listed_rows
from public.distributor_dc_listings
where (upper(distributor), dc_code) in (
  select upper(distributor), dc_code from public.distributor_dc_listings where dc_name ilike '%augustine%'
)
group by 1, 2, 3
order by 1, 2, 3;


-- ── STEP 2: merge ───────────────────────────────────────────────────────────
begin;

-- Which code moves into which (kept = the code with the most rows).
create temp table dc_merge on commit drop as
with codes as (
  select upper(distributor) as dist, dc_code, count(*) as n
  from public.distributor_dc_listings
  where (upper(distributor), dc_code) in (
    select upper(distributor), dc_code from public.distributor_dc_listings where dc_name ilike '%augustine%'
  )
  group by 1, 2
),
keep as (
  select distinct on (dist) dist, dc_code as keep_code
  from codes
  order by dist, n desc, dc_code
)
select c.dist, c.dc_code as from_code, k.keep_code
from codes c
join keep k using (dist)
where c.dc_code <> k.keep_code;

-- Shows the planned merge (e.g. KEHE | 41 → 12).
select * from dc_merge;

-- a) SKU already has a row on the kept code: keep it listed if either code was listed.
update public.distributor_dc_listings t
set listed = t.listed or f.listed
from public.distributor_dc_listings f
join dc_merge m on upper(f.distributor) = m.dist and f.dc_code = m.from_code
where t.brand_product_id = f.brand_product_id
  and upper(t.distributor) = m.dist
  and t.dc_code = m.keep_code;

-- b) Remove those now-duplicate rows from the old code.
delete from public.distributor_dc_listings f
using dc_merge m, public.distributor_dc_listings t
where upper(f.distributor) = m.dist
  and f.dc_code = m.from_code
  and t.brand_product_id = f.brand_product_id
  and upper(t.distributor) = m.dist
  and t.dc_code = m.keep_code;

-- c) Move every remaining row of the old code onto the kept code.
update public.distributor_dc_listings f
set dc_code = m.keep_code
from dc_merge m
where upper(f.distributor) = m.dist
  and f.dc_code = m.from_code;

-- d) One name for the merged DC: its most common saved name.
update public.distributor_dc_listings l
set dc_name = s.name
from (
  select distinct on (upper(distributor), dc_code)
         upper(distributor) as dist, dc_code, dc_name as name
  from public.distributor_dc_listings
  where dc_name is not null
    and (upper(distributor), dc_code) in (select dist, keep_code from dc_merge)
  group by upper(distributor), dc_code, dc_name
  order by upper(distributor), dc_code, count(*) desc
) s
where upper(l.distributor) = s.dist
  and l.dc_code = s.dc_code;

commit;
