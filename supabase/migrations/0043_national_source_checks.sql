-- National publications have no state.
--
-- The cost and yield releases from the Directorate of Economics and
-- Statistics cover the whole country, so pinning them to one state's LGD
-- code would be a lie told to satisfy a NOT NULL. Zero is not a valid LGD
-- code either, which is the other way this usually gets fudged.
--
-- Null means national. Nothing reads this column expecting a state for every
-- row: the monitor groups by source id.

ALTER TABLE public.advisory_source_checks
  ALTER COLUMN state_lgd DROP NOT NULL;

COMMENT ON COLUMN public.advisory_source_checks.state_lgd
  IS 'LGD code of the state a source covers, or null for a national publication.';
