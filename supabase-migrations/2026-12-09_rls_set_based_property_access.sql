-- RLS performance, part 2: set-based property access check.
--
-- Why: the boot-time properties request (one nested select over properties,
-- rent_payments, compliance_items, rent_receipts/allocations, stl_bookings,
-- rent_overrides, tenancies, payment_plans, non_chargeable_periods, refurbs)
-- took 0.8-3.9 s server-side (edge logs, 2026-12-08/09) while every other boot
-- request took ~20 ms. Each of those tables' SELECT policies called
-- is_developer() and has_property_access(property_id) PER ROW; both are
-- plpgsql functions that run their own queries (has_property_access ->
-- properties lookup -> has_company_access -> is_developer + companies +
-- user_company_access), i.e. several queries for every row scanned.
--
-- Fix: my_accessible_property_ids() / my_accessible_company_ids() return the
-- caller's accessible ids once per statement (hashed subplan), and the SELECT
-- policies test membership instead. is_developer() is wrapped in (select ...)
-- so it is also evaluated once.
--
-- Equivalence: has_property_access(p) = is_developer() OR p's company is owned
-- by auth.uid() OR has a user_company_access row for auth.uid() (text
-- comparison) — exactly the set returned below; the developer branch stays in
-- each policy. Verified on production 2026-12-09 before applying: 0 mismatches
-- across all 194 properties for the largest owner and the largest
-- collaborator. Timing of the access check over the boot tables for the
-- largest owner: 1149 ms -> 236 ms.
--
-- Only SELECT policies change; write policies keep has_property_permission().

CREATE OR REPLACE FUNCTION public.my_accessible_company_ids()
RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $f$
  SELECT c.id FROM public.companies c WHERE c.owner_id::text = (SELECT auth.uid())::text
  UNION
  SELECT a.company_id FROM public.user_company_access a WHERE a.user_id::text = (SELECT auth.uid())::text
$f$;

CREATE OR REPLACE FUNCTION public.my_accessible_property_ids()
RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $f$
  SELECT p.id FROM public.properties p
  WHERE p.company_id IN (SELECT public.my_accessible_company_ids())
$f$;


ALTER POLICY properties_select ON public.properties
  USING ((select is_developer()) OR ((user_id)::text = ((select auth.uid()))::text) OR (company_id IN (SELECT public.my_accessible_company_ids())));
ALTER POLICY rent_payments_rls_select ON public.rent_payments
  USING ((select is_developer()) OR ((user_id)::text = ((select auth.uid()))::text) OR (property_id IN (SELECT public.my_accessible_property_ids())) OR is_tenant_of_property(property_id));
ALTER POLICY compliance_items_rls_select ON public.compliance_items
  USING ((select is_developer()) OR ((user_id)::text = ((select auth.uid()))::text) OR (property_id IN (SELECT public.my_accessible_property_ids())));
ALTER POLICY refurb_projects_select ON public.refurb_projects
  USING ((select is_developer()) OR (user_id = (select auth.uid())) OR (property_id IN (SELECT public.my_accessible_property_ids())));
ALTER POLICY refurb_lines_select ON public.refurb_lines
  USING (EXISTS (SELECT 1 FROM public.refurb_projects rp
                 WHERE rp.id = refurb_lines.project_id
                   AND ((select is_developer()) OR (rp.user_id = (select auth.uid())) OR (rp.property_id IN (SELECT public.my_accessible_property_ids())))));
ALTER POLICY non_chargeable_periods_select ON public.non_chargeable_periods
  USING ((select is_developer()) OR (property_id IN (SELECT public.my_accessible_property_ids())));
ALTER POLICY payment_plans_select ON public.payment_plans
  USING ((select is_developer()) OR (property_id IN (SELECT public.my_accessible_property_ids())));
ALTER POLICY rent_allocations_select ON public.rent_allocations
  USING ((select is_developer()) OR ((SELECT r.property_id FROM public.rent_receipts r WHERE r.id = rent_allocations.receipt_id) IN (SELECT public.my_accessible_property_ids())));
ALTER POLICY rent_overrides_select ON public.rent_overrides
  USING ((select is_developer()) OR (property_id IN (SELECT public.my_accessible_property_ids())));
ALTER POLICY rent_receipts_select ON public.rent_receipts
  USING ((select is_developer()) OR (property_id IN (SELECT public.my_accessible_property_ids())));
ALTER POLICY stl_bookings_select ON public.stl_bookings
  USING ((select is_developer()) OR (property_id IN (SELECT public.my_accessible_property_ids())));
ALTER POLICY tenancies_select ON public.tenancies
  USING ((select is_developer()) OR (property_id IN (SELECT public.my_accessible_property_ids())));
ALTER POLICY tenant_profiles_select ON public.tenant_profiles
  USING ((user_id = (select auth.uid())) OR (select is_platform_admin()) OR (select is_developer()) OR (property_id IN (SELECT public.my_accessible_property_ids())));
