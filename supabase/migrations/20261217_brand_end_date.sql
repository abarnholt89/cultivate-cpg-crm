-- Roster "End Date": a brand turns Inactive the day after its end date.
-- Runs daily at 08:05 UTC (just after midnight Pacific) via pg_cron.
-- Requires the pg_cron extension (Supabase → Database → Extensions → pg_cron).

alter table public.brands add column if not exists end_date date;

create extension if not exists pg_cron;

create or replace function public.brands_apply_end_date()
returns integer
language sql
as $$
  with ended as (
    update public.brands
       set brand_status = 'Inactive',
           archived = true
     where end_date is not null
       and end_date < (now() at time zone 'America/Los_Angeles')::date
       and coalesce(archived, false) = false  -- archived brands already count as Inactive (and may be locked by a trigger)
    returning 1
  )
  select count(*)::integer from ended;
$$;

-- Re-running this file replaces the job instead of creating a duplicate.
select cron.unschedule(jobid)
  from cron.job
 where jobname = 'brands-apply-end-date';

select cron.schedule(
  'brands-apply-end-date',
  '5 8 * * *',
  $$select public.brands_apply_end_date();$$
);

-- Apply to anything already past its end date right away.
select public.brands_apply_end_date();
