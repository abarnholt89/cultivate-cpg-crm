-- Brand-only category reviews (brand_retailer_category_timing) are now dismissed instead of
-- deleted, like shared-calendar reviews. dismissed_at set = hidden for this brand (restorable).
ALTER TABLE public.brand_retailer_category_timing
  ADD COLUMN IF NOT EXISTS dismissed_at timestamptz;
