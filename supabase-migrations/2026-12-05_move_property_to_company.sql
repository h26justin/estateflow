-- ----------------------------------------------------------------------------
-- move_property_to_company(p_property_id, p_target_company_id)
-- 5 Dec 2026 — NOT YET APPLIED. Production change: apply only after the
-- owner has confirmed the open decisions at the bottom of this header.
--
-- WHY
--   Changing a property's company used to be a plain
--   UPDATE properties SET company_id = ... from the Edit property form. Many
--   child tables carry their OWN company_id (schema read from the live
--   catalogue of hqrhqbkqxzllmzhcofrh on 5 Dec 2026), so after such a move
--   the tenancies, rent receipts, refurb projects, e-sign envelopes and so on
--   still pointed at the old company: company-scoped screens, the audit
--   trail and company_is_live() checks then disagreed with the property.
--   This function is the one place a property changes company.
--
-- WHO MAY CALL IT
--   A signed-in user who administers BOTH companies: user_is_company_admin()
--   (platform admin, company owner, or a team row with is_admin / is_owner)
--   AND has_company_write() on the source and on the target. This is the
--   rule the live BEFORE UPDATE trigger properties_ownership_guard already
--   enforces for a company change; an editor of either company cannot move
--   a property. A property with no company counts as administered by its
--   own user. Developers are exempt, as in the trigger. The target must be
--   a live (subscribed / trialling / free-tier), not-deleted, non-holding
--   company.
--
-- WHY SECURITY DEFINER (the rest of the function is written to justify it)
--   SECURITY INVOKER cannot do this job consistently:
--     * xero_sync_map is SELECT-own-rows only, so the caller cannot see a
--       colleague's Xero sync records and the Xero refusal would miss them;
--       mtd_submissions and bank_accounts are likewise per-user.
--     * lettings_progressions is user-scoped ("own rows" policy), so an
--       invoker UPDATE silently skips a colleague's row and leaves it on the
--       old company; RLS never raises for rows it hides.
--   So the function runs as its owner, and makes up for it by: checking the
--   caller explicitly before reading anything (above); taking only two uuid
--   arguments, with no dynamic SQL beyond a fixed, literal table list;
--   pinning search_path; and granting EXECUTE to authenticated only. It
--   does not change any RLS policy. auth.uid() is still the caller inside
--   the function, so properties_ownership_guard and every audit trigger
--   still see and record the real user.
--
-- WHAT IT MOVES (company_id rewritten to the target, one transaction)
--   properties                the property itself
--   tenancies                 tenancy records
--   rent_receipts             money received
--   payment_plans             arrears payment plans
--   stl_adjustments           short-term-let refunds / fees
--   hmo_rooms, hmo_licences   HMO rooms and licences
--   epc_assessments, epc_certificates
--   letting_enquiries, lettings_progressions
--   referencing_checks        only finished ones can be present (see below)
--   refurb_projects           and, through project_id, their stages, tasks,
--                             lines, files, updates and events
--   rent_collection_mandates  only draft / cancelled / failed ones
--   esign_envelopes           only draft / signed / declined / voided / error
--   autopilot_actions         property-scoped suggestions
--   rra_compliance            the property-scoped row
--
-- WHAT FOLLOWS THE PROPERTY WITHOUT A WRITE (no company_id column; access
-- is decided through property_id, so these change company with it)
--   rent_payments, rent_overrides, rent_history, rent_allocations,
--   non_chargeable_periods, arrears_notes, property_expenses, refurb_costs,
--   refurb_phases, compliance_items, property_inspections, maintenance_jobs,
--   property_documents, property_notes, property_statement_aliases,
--   tenancy_details, deposit_protection, right_to_rent, legal_notices,
--   tenant_profiles, tenant_invites, tenant_messages, tenant_references,
--   stl_bookings, rent_collection_attempts.
--   NOTE: this means the property's rent and expense HISTORY is reported
--   under the target company from then on. That cannot be avoided without a
--   schema change and is the reason for the refusals below.
--
-- WHAT STAYS WITH THE SOURCE COMPANY (never touched)
--   audit_log history, report_snapshots, statement_imports / import_batches,
--   stl_manager_payouts, company_documents, portfolio_insights, bank
--   accounts and transactions, Xero connection / settings / sync map,
--   subscriptions. Insurance policies, external loans and refurb invoices
--   in Trash keep their link to the property and are left alone.
--
-- WHAT IT REFUSES (all reasons are reported together; nothing is changed)
--   xero            The property, or any of its rent / expense / deposit /
--                   refurb / mortgage-interest records, is in the source
--                   company's Xero sync map, is marked reconciled in Xero,
--                   came from Xero, or has a Xero bank / tracking mapping.
--                   Those entries exist in the SOURCE company's Xero
--                   organisation; moving would orphan or double-post them.
--   mtd             The move changes whether the property counts toward
--                   personal MTD ITSA (companies.legal_owner differs) and a
--                   quarter covering its income or expenses has already
--                   been submitted to HMRC.
--   bank_feed       A bank-feed transaction from an account assigned to
--                   another company is matched to this property's rent.
--   external_loan   A live external loan (a liability of the source
--                   company) is linked to the property.
--   insurance       A live insurance policy held by another company covers
--                   the property (a policy can cover several properties).
--   refurb_invoice  A live refurb invoice addressed to another company is
--                   allocated to the property (it may be split across
--                   several properties and may be approved).
--   deal            One of its refurb projects is linked to a deal in
--                   another company.
--   rent_collection An active or pending rent-collection mandate exists
--                   (the tenant authorised collection for the source
--                   company).
--   esign           An e-sign envelope is out for signature (sent in the
--                   source company's name).
--   referencing     A referencing / right-to-rent check is ordered or in
--                   progress with the provider.
--   bookkeeping_rule A bookkeeping rule of another company assigns bank
--                   lines to this property.
--   stl_manager     The property is assigned to a short-term-let manager
--                   belonging to another company (payouts are per company).
--   channel_manager A Hostaway / Lodgify listing mapping ties the property
--                   to another company's connection.
--   rra_conflict    The target already holds a Renters' Rights row for this
--                   property (would break the unique index).
--
-- LOGGING
--   audit_trigger on properties (and on tenancies, rent_receipts,
--   payment_plans, stl_adjustments, epc_*) records each row change as
--   usual. In addition one explicit audit_log row, action
--   'properties.moved_company', is written for the source company and one
--   for the target, with the per-table counts.
--
-- OPEN DECISIONS FOR THE OWNER (the function takes the cautious side)
--   1. History moves with the property (see NOTE above). Acceptable?
--   2. Billing: subscriptions are per company and the quantity sync cron
--      counts properties, so a move changes what each company is billed.
--   3. Should any refusal instead move / detach the record automatically
--      (e.g. clear a bookkeeping rule, carry a single-property policy)?
--   4. Direct UPDATEs of properties.company_id are still possible for an
--      admin of both companies (older clients). Once the new client is
--      live, properties_ownership_guard could be tightened to allow a
--      company change only from this function.
--
-- Idempotent: CREATE OR REPLACE. Changes no table, policy or trigger.
--
-- ROLLBACK
--   DROP FUNCTION IF EXISTS public.move_property_to_company(uuid, uuid);
--   (The client then shows "not available yet". A move already made is
--   undone by moving the property back with the same function; each move is
--   in audit_log under action 'properties.moved_company'.)
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.move_property_to_company(
  p_property_id uuid,
  p_target_company_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid         uuid := auth.uid();
  v_prop        record;
  v_target      record;
  v_src         uuid;
  v_src_limited boolean;
  v_tgt_limited boolean;
  v_n           bigint;
  v_m           bigint;
  v_codes       text[] := ARRAY[]::text[];
  v_reasons     text[] := ARRAY[]::text[];
  v_tbl         text;
  v_counts      jsonb := '{}'::jsonb;
  v_meta        jsonb;
BEGIN
  -- ── Who is asking ─────────────────────────────────────────────────────────
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sign in to move a property' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_property_id IS NULL OR p_target_company_id IS NULL THEN
    RAISE EXCEPTION 'A property and a target company are required' USING ERRCODE = 'invalid_parameter_value';
  END IF;

  -- Lock the property so two moves cannot interleave.
  SELECT id, company_id, user_id, name, deleted_at, stl_manager_id,
         mortgage_amount, mortgage_monthly_payment
    INTO v_prop
    FROM public.properties
   WHERE id = p_property_id
     FOR UPDATE;

  -- Same answer for "does not exist" and "not yours", so ids cannot be probed.
  IF NOT FOUND OR NOT coalesce(v_prop.user_id = v_uid OR public.has_property_access(p_property_id), false) THEN
    RAISE EXCEPTION 'Property not found, or you do not have access to it' USING ERRCODE = 'insufficient_privilege';
  END IF;
  v_src := v_prop.company_id;

  IF NOT public.is_developer() THEN
    IF v_src IS NULL THEN
      IF v_prop.user_id IS DISTINCT FROM v_uid THEN
        RAISE EXCEPTION 'Only the owner of this property can move it into a company' USING ERRCODE = 'insufficient_privilege';
      END IF;
    ELSIF NOT (public.user_is_company_admin(v_src) AND public.has_company_write(v_src)) THEN
      RAISE EXCEPTION 'You need to be an owner or admin of the property''s current company to move it' USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF NOT (public.user_is_company_admin(p_target_company_id) AND public.has_company_write(p_target_company_id)) THEN
      RAISE EXCEPTION 'You need to be an owner or admin of the company you are moving the property to' USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;

  SELECT id, name, company_type, legal_owner, deleted_at
    INTO v_target
    FROM public.companies
   WHERE id = p_target_company_id
     FOR SHARE;
  IF NOT FOUND OR v_target.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'The company you are moving the property to no longer exists' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF v_src IS NOT DISTINCT FROM p_target_company_id THEN
    RAISE EXCEPTION 'This property is already in that company' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF v_prop.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'This property is in Trash. Restore it before moving it' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF v_target.company_type = 'holding' THEN
    RAISE EXCEPTION 'A holding company cannot hold properties directly' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF NOT public.company_is_live(p_target_company_id) THEN
    RAISE EXCEPTION 'The company you are moving the property to has no active subscription' USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- ── Refusals: collect every reason, change nothing ───────────────────────
  -- Xero. The mortgage-interest sync uses ids derived from property + month,
  -- so it cannot be matched row by row: any mortgage-interest sync in the
  -- source company blocks a mortgaged property.
  SELECT count(*) INTO v_n
    FROM public.xero_sync_map m
   WHERE m.company_id IS DISTINCT FROM p_target_company_id
     AND (   m.local_id = p_property_id
          OR m.local_id IN (SELECT id FROM public.rent_payments     WHERE property_id = p_property_id)
          OR m.local_id IN (SELECT id FROM public.property_expenses WHERE property_id = p_property_id)
          OR m.local_id IN (SELECT id FROM public.tenancy_details   WHERE property_id = p_property_id)
          OR m.local_id IN (SELECT id FROM public.refurb_costs      WHERE property_id = p_property_id)
          OR (m.entity_type = 'mortgage_interest'
              AND m.company_id = v_src
              AND (coalesce(v_prop.mortgage_amount, 0) > 0 OR coalesce(v_prop.mortgage_monthly_payment, 0) > 0)));
  SELECT count(*) INTO v_m FROM public.rent_payments
   WHERE property_id = p_property_id AND xero_reconciled;
  v_n := v_n + v_m;
  SELECT count(*) INTO v_m FROM public.property_expenses
   WHERE property_id = p_property_id AND xero_reconciled;
  v_n := v_n + v_m;
  SELECT count(*) INTO v_m FROM public.rent_receipts
   WHERE property_id = p_property_id AND source = 'xero';
  v_n := v_n + v_m;
  SELECT count(*) INTO v_m FROM public.xero_sync_settings s
   WHERE s.company_id = v_src
     AND (   s.per_property_bank_accounts ? p_property_id::text
          OR s.property_tracking_options  ? p_property_id::text
          OR s.secondary_tracking_options ? p_property_id::text);
  v_n := v_n + v_m;
  IF v_n > 0 THEN
    v_codes := array_append(v_codes, 'xero'::text);
    v_reasons := array_append(v_reasons, ('its rent, expenses or settings are synced with the current company''s Xero')::text);
  END IF;

  -- MTD ITSA: only matters when the move changes personal vs limited-company
  -- ownership, and a filed quarter covers this property's figures.
  v_src_limited := coalesce((SELECT c.legal_owner = 'limited_company' FROM public.companies c WHERE c.id = v_src), false);
  v_tgt_limited := coalesce(v_target.legal_owner = 'limited_company', false);
  IF v_src_limited IS DISTINCT FROM v_tgt_limited THEN
    SELECT count(*) INTO v_n
      FROM public.mtd_submissions s
     WHERE (s.submitted_at IS NOT NULL OR s.hmrc_reference IS NOT NULL OR s.status IN ('submitted', 'accepted'))
       AND s.user_id IN (
             SELECT v_prop.user_id
             UNION SELECT v_uid
             UNION SELECT c.owner_id FROM public.companies c WHERE c.id IN (v_src, p_target_company_id))
       AND (   EXISTS (SELECT 1 FROM public.rent_payments rp
                        WHERE rp.property_id = p_property_id
                          AND (rp.period_start IS NULL OR rp.period_start BETWEEN s.period_from AND s.period_to))
            OR EXISTS (SELECT 1 FROM public.property_expenses pe
                        WHERE pe.property_id = p_property_id
                          AND pe.date BETWEEN s.period_from AND s.period_to));
    IF v_n > 0 THEN
      v_codes := array_append(v_codes, 'mtd'::text);
      v_reasons := array_append(v_reasons, ('its income is in a quarter already submitted to HMRC, and the move changes personal vs limited-company ownership')::text);
    END IF;
  END IF;

  SELECT count(*) INTO v_n
    FROM public.bank_transactions bt
    JOIN public.bank_accounts ba ON ba.id = bt.account_id
   WHERE bt.matched_rent_payment_id IN (SELECT id FROM public.rent_payments WHERE property_id = p_property_id)
     AND ba.company_id IS NOT NULL
     AND ba.company_id <> p_target_company_id;
  IF v_n > 0 THEN
    v_codes := array_append(v_codes, 'bank_feed'::text);
    v_reasons := array_append(v_reasons, (format('%s bank-feed transaction(s) from another company''s account are matched to its rent', v_n))::text);
  END IF;

  SELECT count(*) INTO v_n FROM public.external_loans
   WHERE property_id = p_property_id AND deleted_at IS NULL
     AND company_id <> p_target_company_id;
  IF v_n > 0 THEN
    v_codes := array_append(v_codes, 'external_loan'::text);
    v_reasons := array_append(v_reasons, (format('%s external loan(s) of the current company are linked to it', v_n))::text);
  END IF;

  SELECT count(*) INTO v_n
    FROM public.insurance_policy_properties ipp
    JOIN public.insurance_policies ip ON ip.id = ipp.policy_id
   WHERE ipp.property_id = p_property_id AND ip.deleted_at IS NULL
     AND ip.company_id <> p_target_company_id;
  IF v_n > 0 THEN
    v_codes := array_append(v_codes, 'insurance'::text);
    v_reasons := array_append(v_reasons, (format('%s insurance policy(ies) of the current company cover it', v_n))::text);
  END IF;

  SELECT count(DISTINCT ri.id) INTO v_n
    FROM public.refurb_invoice_allocations a
    JOIN public.refurb_invoices ri ON ri.id = a.invoice_id
   WHERE a.property_id = p_property_id AND ri.deleted_at IS NULL
     AND ri.company_id <> p_target_company_id;
  IF v_n > 0 THEN
    v_codes := array_append(v_codes, 'refurb_invoice'::text);
    v_reasons := array_append(v_reasons, (format('%s refurb invoice(s) addressed to the current company are allocated to it', v_n))::text);
  END IF;

  SELECT count(DISTINCT d.id) INTO v_n
    FROM public.refurb_projects rp
    JOIN public.deals d ON (d.id = rp.deal_id OR d.refurb_project_id = rp.id)
   WHERE rp.property_id = p_property_id AND rp.deleted_at IS NULL
     AND d.deleted_at IS NULL
     AND d.company_id IS NOT NULL
     AND d.company_id <> p_target_company_id;
  IF v_n > 0 THEN
    v_codes := array_append(v_codes, 'deal'::text);
    v_reasons := array_append(v_reasons, ('a refurb project on it is linked to a deal in another company')::text);
  END IF;

  SELECT count(*) INTO v_n FROM public.rent_collection_mandates
   WHERE property_id = p_property_id AND status IN ('active', 'pending_consent');
  IF v_n > 0 THEN
    v_codes := array_append(v_codes, 'rent_collection'::text);
    v_reasons := array_append(v_reasons, ('it has an active or pending rent collection mandate')::text);
  END IF;

  SELECT count(*) INTO v_n FROM public.esign_envelopes
   WHERE property_id = p_property_id AND status = 'sent';
  IF v_n > 0 THEN
    v_codes := array_append(v_codes, 'esign'::text);
    v_reasons := array_append(v_reasons, (format('%s document(s) are out for e-signature', v_n))::text);
  END IF;

  SELECT count(*) INTO v_n FROM public.referencing_checks
   WHERE property_id = p_property_id AND status IN ('ordered', 'in_progress');
  IF v_n > 0 THEN
    v_codes := array_append(v_codes, 'referencing'::text);
    v_reasons := array_append(v_reasons, (format('%s referencing check(s) are still in progress', v_n))::text);
  END IF;

  SELECT count(*) INTO v_n FROM public.txn_rules
   WHERE set_property_id = p_property_id AND company_id <> p_target_company_id;
  IF v_n > 0 THEN
    v_codes := array_append(v_codes, 'bookkeeping_rule'::text);
    v_reasons := array_append(v_reasons, (format('%s bookkeeping rule(s) of another company assign bank lines to it', v_n))::text);
  END IF;

  IF v_prop.stl_manager_id IS NOT NULL AND EXISTS (
       SELECT 1 FROM public.stl_managers sm
        WHERE sm.id = v_prop.stl_manager_id AND sm.company_id <> p_target_company_id) THEN
    v_codes := array_append(v_codes, 'stl_manager'::text);
    v_reasons := array_append(v_reasons, ('it is assigned to a short-term-let manager of the current company')::text);
  END IF;

  SELECT count(*) INTO v_n FROM (
    SELECT 1 FROM public.hostaway_property_mappings hm
      JOIN public.hostaway_connections hc ON hc.id = hm.connection_id
     WHERE hm.property_id = p_property_id AND hc.company_id <> p_target_company_id
    UNION ALL
    SELECT 1 FROM public.lodgify_property_mappings lm
      JOIN public.lodgify_connections lc ON lc.id = lm.connection_id
     WHERE lm.property_id = p_property_id AND lc.company_id <> p_target_company_id
  ) x;
  IF v_n > 0 THEN
    v_codes := array_append(v_codes, 'channel_manager'::text);
    v_reasons := array_append(v_reasons, ('it is mapped to a Hostaway or Lodgify listing on the current company''s connection')::text);
  END IF;

  IF EXISTS (SELECT 1 FROM public.rra_compliance
              WHERE property_id = p_property_id AND company_id = p_target_company_id)
     AND EXISTS (SELECT 1 FROM public.rra_compliance
              WHERE property_id = p_property_id AND company_id IS DISTINCT FROM p_target_company_id) THEN
    v_codes := array_append(v_codes, 'rra_conflict'::text);
    v_reasons := array_append(v_reasons, ('the target company already holds a Renters'' Rights record for it')::text);
  END IF;

  IF array_length(v_codes, 1) > 0 THEN
    RAISE EXCEPTION 'Cannot move this property: %', array_to_string(v_reasons, '; ')
      USING ERRCODE = 'P0001',
            DETAIL  = array_to_string(v_codes, ','),
            HINT    = 'Resolve each item in the current company, then try again. Nothing was changed.';
  END IF;

  -- ── Move ─────────────────────────────────────────────────────────────────
  -- properties_ownership_guard fires here and re-checks the caller.
  UPDATE public.properties SET company_id = p_target_company_id WHERE id = p_property_id;

  -- Fixed, literal list: every table that has both property_id and company_id.
  FOREACH v_tbl IN ARRAY ARRAY[
    'tenancies', 'rent_receipts', 'payment_plans', 'stl_adjustments',
    'hmo_rooms', 'hmo_licences', 'epc_assessments', 'epc_certificates',
    'letting_enquiries', 'lettings_progressions', 'referencing_checks',
    'refurb_projects', 'rent_collection_mandates', 'esign_envelopes',
    'autopilot_actions', 'rra_compliance'
  ] LOOP
    EXECUTE format(
      'UPDATE public.%I SET company_id = $1 WHERE property_id = $2 AND company_id IS DISTINCT FROM $1',
      v_tbl)
      USING p_target_company_id, p_property_id;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    IF v_n > 0 THEN
      v_counts := v_counts || jsonb_build_object(v_tbl, v_n);
    END IF;
  END LOOP;

  -- ── Log (one row per company involved) ───────────────────────────────────
  v_meta := jsonb_build_object(
    'from_company_id', v_src,
    'to_company_id', p_target_company_id,
    'rows_moved', v_counts);
  IF v_src IS NOT NULL THEN
    INSERT INTO public.audit_log (user_id, company_id, action, entity_type, entity_id, entity_name, metadata)
    VALUES (v_uid, v_src, 'properties.moved_company', 'properties', p_property_id, v_prop.name,
            v_meta || jsonb_build_object('direction', 'out'));
  END IF;
  INSERT INTO public.audit_log (user_id, company_id, action, entity_type, entity_id, entity_name, metadata)
  VALUES (v_uid, p_target_company_id, 'properties.moved_company', 'properties', p_property_id, v_prop.name,
          v_meta || jsonb_build_object('direction', 'in'));

  RETURN jsonb_build_object(
    'property_id', p_property_id,
    'from_company_id', v_src,
    'to_company_id', p_target_company_id,
    'rows_moved', v_counts);
END;
$$;

COMMENT ON FUNCTION public.move_property_to_company(uuid, uuid) IS
  'Moves one property and every dependent row that carries company_id to another company, in one transaction. Caller must be owner/admin of both companies. Refuses (changing nothing) when Xero, HMRC MTD, bank-feed, loan, insurance, refurb-invoice, deal, rent-collection, e-sign, referencing, bookkeeping-rule, STL-manager or channel-manager records tie the property to the source company.';

REVOKE ALL ON FUNCTION public.move_property_to_company(uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.move_property_to_company(uuid, uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.move_property_to_company(uuid, uuid) TO authenticated;
