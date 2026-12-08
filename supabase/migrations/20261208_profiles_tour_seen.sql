-- Quick tour: remember (per person) that the welcome card was seen/dismissed.
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS tour_seen_at timestamptz;

-- Lets a signed-in user stamp only their own row, without opening up profile updates.
CREATE OR REPLACE FUNCTION public.mark_tour_seen()
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  UPDATE public.profiles SET tour_seen_at = now() WHERE id = auth.uid();
$$;

REVOKE ALL ON FUNCTION public.mark_tour_seen() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.mark_tour_seen() TO authenticated;
