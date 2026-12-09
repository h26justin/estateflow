-- RLS performance: evaluate auth.uid() / is_developer() / is_platform_admin()
-- once per statement instead of once per row (Supabase advisor
-- auth_rls_initplan), on the tables the app's boot query reads.
--
-- Why: on refresh the app loads every property with its rent_payments,
-- compliance_items and refurb_projects/refurb_lines in one nested query. Each
-- of those SELECT policies called auth.uid() (and is_developer()) per row, so
-- the cost grew with every rent month ever recorded. Wrapping the call in a
-- scalar sub-select lets Postgres compute it once (an InitPlan).
--
-- Semantics are unchanged: every expression below is the live policy text
-- (read from pg_policies on 2026-12-09) with only `f()` -> `(select f())`.
-- ALTER POLICY keeps each policy's name, command and roles.
--
-- rent_payments: its two permissive SELECT policies (landlord + tenant) are
-- folded into one with the same OR Postgres already applied between them
-- (advisor multiple_permissive_policies). Same roles (public), same result.

-- properties
ALTER POLICY properties_select ON public.properties
  USING ((select is_developer()) OR ((user_id)::text = ((select auth.uid()))::text) OR has_company_access(company_id));
ALTER POLICY properties_delete ON public.properties
  USING ((select is_developer()) OR (((user_id)::text = ((select auth.uid()))::text) AND ((company_id IS NULL) OR has_company_access(company_id))));

-- rent_payments
ALTER POLICY rent_payments_rls_select ON public.rent_payments
  USING ((select is_developer()) OR ((user_id)::text = ((select auth.uid()))::text) OR has_property_access(property_id) OR is_tenant_of_property(property_id));
DROP POLICY rent_payments_tenant_select ON public.rent_payments;

-- compliance_items
ALTER POLICY compliance_items_rls_select ON public.compliance_items
  USING ((select is_developer()) OR ((user_id)::text = ((select auth.uid()))::text) OR has_property_access(property_id));

-- refurb_projects / refurb_lines
ALTER POLICY refurb_projects_select ON public.refurb_projects
  USING ((select is_developer()) OR (user_id = (select auth.uid())) OR has_property_access(property_id));
ALTER POLICY refurb_lines_select ON public.refurb_lines
  USING (EXISTS (SELECT 1 FROM public.refurb_projects rp
                 WHERE rp.id = refurb_lines.project_id
                   AND ((select is_developer()) OR (rp.user_id = (select auth.uid())) OR has_property_access(rp.property_id))));

-- companies (write policies; companies_select has no per-row auth call)
ALTER POLICY companies_insert ON public.companies
  WITH CHECK ((select is_developer()) OR ((owner_id)::text = ((select auth.uid()))::text));
ALTER POLICY companies_update ON public.companies
  USING ((select is_developer()) OR ((owner_id)::text = ((select auth.uid()))::text));
ALTER POLICY companies_delete ON public.companies
  USING ((select is_developer()) OR ((owner_id)::text = ((select auth.uid()))::text));

-- subscriptions
ALTER POLICY sub_select ON public.subscriptions
  USING ((owner_id = (select auth.uid())) OR (select is_platform_admin()) OR user_has_company_access(company_id));
ALTER POLICY sub_insert ON public.subscriptions
  WITH CHECK ((owner_id = (select auth.uid())) OR (select is_platform_admin()));
ALTER POLICY sub_update ON public.subscriptions
  USING ((owner_id = (select auth.uid())) OR (select is_platform_admin()));

-- user_company_access
ALTER POLICY uca_select ON public.user_company_access
  USING ((select is_developer()) OR (user_id = ((select auth.uid()))::text) OR user_is_company_admin(company_id));
