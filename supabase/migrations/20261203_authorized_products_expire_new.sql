-- Expire the 'New' tag on authorized_products 3 months after it was set.
-- Runs daily at 07:00 UTC via pg_cron. Only status is cleared (set to null);
-- added_new_at is kept as a record of when the item was added as New.
-- Requires the pg_cron extension (Supabase → Database → Extensions → pg_cron).

create extension if not exists pg_cron;

create or replace function public.authorized_products_expire_new()
returns integer
language sql
as $$
  with expired as (
    update public.authorized_products
       set status = null
     where status = 'New'
       and added_new_at is not null
       and added_new_at <= now() - interval '3 months'
    returning 1
  )
  select count(*)::integer from expired;
$$;

-- Re-running this file replaces the job instead of creating a duplicate.
select cron.unschedule(jobid)
  from cron.job
 where jobname = 'authorized-products-expire-new';

select cron.schedule(
  'authorized-products-expire-new',
  '0 7 * * *',
  $$select public.authorized_products_expire_new();$$
);

-- Clear anything already past 3 months right away.
select public.authorized_products_expire_new();
