-- 60-day free trial (was 14 days). 5 Dec 2026.
--
-- Three places in the live DB encode the trial length:
--   1. companies.trial_ends_at column default: now() + 14 days.
--   2. enforce_company_billing_guard(): a non-admin INSERT may not set
--      trial_ends_at beyond now() + 31 days (self-grant guard). Raised to
--      61 days so the new default passes, with the same 1-day slack shape.
--   3. nightly_audit_checks(): "Trials" check fails if any company's trial
--      runs beyond now() + 32 days. Raised to 62 days.
--
-- Existing companies keep the trial_ends_at they already have; only new
-- companies get 60 days. The one-trial-per-owner rule is unchanged.
--
-- 2 and 3 are patched in place from the live definitions (replace + assert)
-- so nothing else in either function body changes.

BEGIN;

ALTER TABLE public.companies
  ALTER COLUMN trial_ends_at SET DEFAULT (now() + interval '60 days');

DO $$
DECLARE
  def  text;
  def2 text;
BEGIN
  def := pg_get_functiondef('public.enforce_company_billing_guard()'::regprocedure);
  IF position($q$now() + interval '31 days'$q$ IN def) = 0 THEN
    RAISE EXCEPTION 'enforce_company_billing_guard: 31-day cap not found, aborting';
  END IF;
  EXECUTE replace(def, $q$now() + interval '31 days'$q$, $q$now() + interval '61 days'$q$);

  def2 := pg_get_functiondef('public.nightly_audit_checks()'::regprocedure);
  IF position($q$trial_ends_at > now() + interval '32 days'$q$ IN def2) = 0
     OR position('BEYOND 32d CAP' IN def2) = 0 THEN
    RAISE EXCEPTION 'nightly_audit_checks: 32-day trial cap not found, aborting';
  END IF;
  def2 := replace(def2, $q$trial_ends_at > now() + interval '32 days'$q$, $q$trial_ends_at > now() + interval '62 days'$q$);
  def2 := replace(def2, 'BEYOND 32d CAP', 'BEYOND 62d CAP');
  EXECUTE def2;
END;
$$;

-- CREATE OR REPLACE keeps the ACL; restate the hardening anyway.
REVOKE ALL ON FUNCTION public.enforce_company_billing_guard() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.enforce_company_billing_guard() FROM anon;

COMMIT;

-- VERIFY
--   SELECT column_default FROM information_schema.columns
--    WHERE table_schema = 'public' AND table_name = 'companies' AND column_name = 'trial_ends_at';
--   -- expect (now() + '60 days'::interval)
--   SELECT pg_get_functiondef('public.enforce_company_billing_guard()'::regprocedure) ~ '61 days';
--   SELECT pg_get_functiondef('public.nightly_audit_checks()'::regprocedure) ~ '62 days';
