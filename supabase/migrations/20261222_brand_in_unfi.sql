-- Brand Roster "In UNFI": a hand-set Yes/No that overrides the automatic value.
-- null = automatic (Yes when any active product is listed in a UNFI DC).
alter table public.brands add column if not exists in_unfi boolean;
