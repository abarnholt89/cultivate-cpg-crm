-- Brand Access: "Only reps ticked below" switch. false (default) = every rep can see the brand.
ALTER TABLE public.brands ADD COLUMN IF NOT EXISTS team_only boolean NOT NULL DEFAULT false;
