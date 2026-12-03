-- brand_products already has created_at (timestamptz, default now()).
-- Add updated_at: set on insert and bumped on every update by a trigger,
-- so every write path (Products page, Edit Mode, brand pages, scripts) is covered.
-- Existing rows stay null: there is no record of when they were last edited.

alter table public.brand_products
  add column if not exists updated_at timestamptz;

create or replace function public.brand_products_set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists brand_products_set_updated_at on public.brand_products;
create trigger brand_products_set_updated_at
  before insert or update on public.brand_products
  for each row execute function public.brand_products_set_updated_at();
