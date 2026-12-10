-- Cost of Business becomes one free-text notepad. Copies anything already filled in
-- (the old separate fields) into the notepad so nothing is lost. Old columns are kept.
alter table public.brand_retailer_cost_of_business add column if not exists notes text;

update public.brand_retailer_cost_of_business
set notes = nullif(concat_ws(E'\n',
  case when nullif(trim(stores), '') is not null then 'Stores: ' || trim(stores) end,
  case when nullif(trim(store_type), '') is not null then 'Type: ' || trim(store_type) end,
  case when nullif(trim(states_in), '') is not null then 'States in: ' || trim(states_in) end,
  case when nullif(trim(review), '') is not null then 'Review: ' || trim(review) end,
  case when nullif(trim(distribution), '') is not null then 'Distribution: ' || trim(distribution) end,
  case when nullif(trim(cost), '') is not null then 'Cost: ' || trim(cost) end,
  case when nullif(trim(competitors), '') is not null then 'Competitors: ' || trim(competitors) end,
  case when data_driven is not null then 'Data driven: ' || case when data_driven then 'Yes' else 'No' end end,
  case when nullif(trim(adoption), '') is not null then 'Adoption: ' || trim(adoption) end,
  case when halo_effect is not null then 'Halo Effect: ' || case when halo_effect then 'Yes' else 'No' end end
), '')
where notes is null;

-- "Last edited … by …": keep the editor's name with the note (clients can't look up team profiles).
alter table public.brand_retailer_cost_of_business add column if not exists updated_by_name text;

update public.brand_retailer_cost_of_business c
set updated_by_name = p.full_name
from public.profiles p
where p.id = c.updated_by and c.updated_by_name is null;

notify pgrst, 'reload schema';
