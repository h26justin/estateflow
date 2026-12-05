-- ----------------------------------------------------------------------------
-- move_property_to_company(p_property_id, p_target_company_id)
-- 5 Dec 2026 — APPLIED to production (hqrhqbkqxzllmzhcofrh) on 5 Dec 2026
-- after the owner confirmed. The live function body was checked identical to
-- this file. Every refusal query was run read-only against the live schema
-- before applying; a real move has NOT yet been executed, so try it on one
-- property first.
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
--   a property. A property with NO company can be put into its first
--   company only by the user who added it (properties.user_id), who must
--   also administer the target. Developers are exempt, as in the trigger.
--   The target must be a live (subscribed / trialling / free-tier),
--   not-deleted, non-holding company.
--
--   Moving a property to the company it is already in is a no-op that
--   succeeds (returns no_op = true, writes nothing, logs nothing), so a
--   retry after a lost response is safe.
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
--   caller explicitly before reading anything else or taking any lock;
--   taking only two uuid arguments, with no dynamic SQL beyond a fixed,
--   literal table list; pinning search_path; and granting EXECUTE to
--   authenticated only. It does not change any RLS policy. auth.uid() is
--   still the caller inside the function, so properties_ownership_guard and
--   every audit trigger still see and record the real user.
--
-- ORDER OF WORK, LOCKS AND CONCURRENCY
--   1. Without any lock: read the property, check the caller can see it and
--      administers both companies. A caller who fails here never holds a
--      lock on anything.
--   2. Take a transaction-scoped advisory lock keyed on the property (two
--      moves of the same property queue up), lock the source and target
--      company rows FOR SHARE in id order (they cannot be deleted, change
--      legal_owner or change owner until this transaction ends; moves of
--      OTHER properties are not held up), then lock the property row FOR
--      UPDATE.
--   3. Re-read the property and repeat every check from step 1. If its
--      company changed while waiting, stop: "changed at the same moment".
--   4. All refusal checks, then the writes, then the log rows. One
--      transaction: any error rolls everything back.
--   NOT SERIALISED BY THIS (residual risk, accepted and stated):
--     The Xero sync, bank-feed matching, statement import, rent collection
--     and e-sign edge functions do not take the advisory lock and do not
--     lock the property row. One of them can insert a child row (a sync-map
--     entry, a bank match, a bank receipt, a 'sent' envelope, a mandate)
--     after the refusal checks have read that table and before this
--     transaction commits (a window of milliseconds). The result would be
--     a record tied to the source company on a property now in the target:
--     exactly what the refusals exist to prevent. Mitigations: the checks
--     run immediately before the writes; a child row inserted in that
--     window with a company_id still shows in audit_log; running a move
--     while a sync is in progress for the same property should be avoided
--     until those functions take the same advisory lock (see open decision
--     5). A transaction that already holds the property row and then
--     updates one of the two company rows can deadlock with a move;
--     Postgres aborts one of the two and nothing is half-done.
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
--   esign_envelopes           property-linked; only draft / signed /
--                             declined / voided / error
--   autopilot_actions         property-scoped suggestions
--   rra_compliance            the property-scoped row (at most one)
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
--   in Trash keep their link to the property and are left alone. A
--   company-level e-sign envelope (property_id NULL) that merely points at
--   one of this property's documents stays with the company that sent it.
--
-- WHAT IT REFUSES (all reasons are reported together; nothing is changed;
-- when in doubt it refuses: a false refusal is harmless, a wrong move is not)
--   xero            The property, or any of its rent / receipt / expense /
--                   deposit / tenancy / tenant / refurb / mortgage-interest
--                   records, is in another company's Xero sync map, is
--                   marked reconciled in Xero, came from Xero, or has a Xero
--                   bank / tracking mapping. Those entries exist in the
--                   SOURCE company's Xero organisation; moving would orphan
--                   or double-post them. ('contact' sync-map rows: the type
--                   is allowed by the table's CHECK but no code in src/ or
--                   supabase-functions/ writes one, so what local_id would
--                   hold is unknown; any sync-map row of any type whose
--                   local_id is this property or one of its tenancies,
--                   tenancy_details, tenant_profiles or other listed rows
--                   refuses.) Mortgage-interest rows are matched exactly
--                   (local_id = first 16 bytes of SHA-256 of
--                   '<property_id>:<YYYY-MM>', as xero-sync writes it) and,
--                   as a backstop, any mortgage-interest sync in the source
--                   company blocks a property that has a mortgage now.
--   mtd             The move changes whose personal MTD ITSA figures the
--                   property counts toward (personal vs limited company, or
--                   a different company owner: the MTD page scopes by
--                   companies.owner_id and legal_owner), and a quarter that
--                   has been submitted to HMRC by anyone with access to
--                   either company (owners, team members, the caller, the
--                   property's creator, or whoever entered its figures)
--                   covers a rent period, a rent receipt (received_date), an
--                   expense, or - for a property with any mortgage figure -
--                   falls on or after the property's purchase / creation
--                   date (mortgage interest is an accrual with no row of
--                   its own).
--   bank_feed       A bank-feed transaction is matched to this property's
--                   rent from an account that is not assigned to the target
--                   company (an unassigned account counts), or the property
--                   has a rent receipt with source = 'bank' (it cannot be
--                   tied to an account, so it always refuses).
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
--                   company), or the property has a rent-collection event
--                   in the last 30 days that is not one of the three
--                   lifecycle events written today. rent_collection_attempts
--                   has no status column and the edge function executes no
--                   collection, so there is no "pending / processing"
--                   attempt to test for; an unrecognised recent event is
--                   treated as one.
--   esign           An e-sign envelope is out for signature (sent in the
--                   source company's name): either linked to the property,
--                   or a company-level envelope (property_id NULL) for one
--                   of the property's documents. Envelopes have no tenancy
--                   link in the live schema; document_id is the only other
--                   route to a property.
--   referencing     A referencing / right-to-rent check is ordered or in
--                   progress with the provider.
--   bookkeeping_rule A bookkeeping rule of another company assigns bank
--                   lines to this property.
--   stl_manager     The property is assigned to a short-term-let manager
--                   belonging to another company (payouts are per company).
--   channel_manager A Hostaway / Lodgify listing mapping ties the property
--                   to another company's connection.
--   rra_conflict    More than one Renters' Rights row exists for this
--                   property (in the target and elsewhere, or in two other
--                   companies): moving them would break the unique index
--                   (company_id, property_id), and which row is right is
--                   not for this function to guess.
--   concurrent_change  The property changed company while this call waited
--                   for its locks.
--
-- BILLING (read from supabase-functions/sync-subscription-quantity; this
-- function does not touch subscriptions or Stripe)
--   The daily sync-subscription-quantity job sets each Stripe subscription's
--   quantity to max(1, minimum, properties of that company not in Trash),
--   where minimum is the 10-pound floor (5 Starter / 2 Investor) for
--   subscriptions carrying min_quantity metadata and 1 otherwise. Archived
--   and sold properties count. So at the next daily run after a move the
--   source company's quantity falls by one unless it is already at its
--   minimum, and the target's rises by one unless it is still below its
--   minimum. The change uses proration_behavior = 'none': it applies from
--   each subscription's next invoice, with no mid-cycle charge or credit.
--   Subscriptions marked quantity_locked, without a Stripe subscription id,
--   or not active / trialing / past_due, and free-tier companies, are not
--   changed. subscriptions.property_count is refreshed by the same job and
--   each quantity change is logged as 'billing.quantity_synced'.
--
-- LOGGING
--   audit_trigger on properties (and on tenancies, rent_receipts,
--   payment_plans, stl_adjustments, epc_*) records each row change as
--   usual. In addition one explicit audit_log row, action
--   'properties.moved_company', is written for the source company (when
--   there is one) and one for the target, with the per-table counts.
--
-- OPEN DECISIONS FOR THE OWNER (the function takes the cautious side)
--   1. History moves with the property (see NOTE above). Acceptable?
--   2. Billing changes as described under BILLING. Acceptable?
--   3. Should any refusal instead move / detach the record automatically
--      (e.g. clear a bookkeeping rule, carry a single-property policy)?
--   4. Direct UPDATEs of properties.company_id are still possible for an
--      admin of both companies (older clients). Once the new client is
--      live, properties_ownership_guard could be tightened to allow a
--      company change only from this function.
--   5. Should xero-sync, the bank functions and esign-envelope take the
--      same per-property advisory lock, to close the window described
--      under CONCURRENCY?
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
  v_is_dev      boolean;
  v_prop        record;
  v_target      record;
  v_src         uuid;
  v_src_legal   text;
  v_src_owner   uuid;
  v_src_taxed   uuid;     -- whose personal MTD the property counts toward now
  v_tgt_taxed   uuid;     -- ... and after the move (NULL = nobody's)
  v_mortgaged   boolean;
  v_first_day   date;
  v_mtd_users   text[];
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
  v_is_dev := coalesce(public.is_developer(), false);

  -- Pass 1 checks the caller WITHOUT locking anything, so a user with no
  -- right to the property never holds a lock on it. Pass 2 takes the locks
  -- and repeats the same checks on what is then the settled state.
  FOR v_pass IN 1..2 LOOP
    IF v_pass = 1 THEN
      SELECT id, company_id, user_id, name, deleted_at, stl_manager_id,
             mortgage_amount, mortgage_rate, mortgage_monthly_payment,
             purchase_date, created_at
        INTO v_prop
        FROM public.properties
       WHERE id = p_property_id;
    ELSE
      -- Two moves of the same property queue here.
      PERFORM pg_advisory_xact_lock(hashtextextended('move_property_to_company:' || p_property_id::text, 0));
      -- Source and target company, in id order so two moves between the same
      -- pair cannot deadlock. FOR SHARE: no delete / legal_owner / owner
      -- change until this transaction ends; other moves are not blocked.
      PERFORM 1
         FROM public.companies c
        WHERE c.id IN (v_src, p_target_company_id)
        ORDER BY c.id
          FOR SHARE;
      SELECT id, company_id, user_id, name, deleted_at, stl_manager_id,
             mortgage_amount, mortgage_rate, mortgage_monthly_payment,
             purchase_date, created_at
        INTO v_prop
        FROM public.properties
       WHERE id = p_property_id
         FOR UPDATE;
    END IF;

    -- Same answer for "does not exist" and "not yours", so ids cannot be probed.
    IF NOT FOUND OR NOT coalesce(v_prop.user_id = v_uid OR public.has_property_access(p_property_id), false) THEN
      RAISE EXCEPTION 'Property not found, or you do not have access to it' USING ERRCODE = 'insufficient_privilege';
    END IF;

    IF v_pass = 2 AND v_prop.company_id IS DISTINCT FROM v_src THEN
      RAISE EXCEPTION 'Cannot move this property: it was changed by someone else at the same moment'
        USING ERRCODE = 'P0001',
              DETAIL  = 'concurrent_change',
              HINT    = 'Nothing was changed. Reload and try again.';
    END IF;
    v_src := v_prop.company_id;

    -- Already there: succeed without doing anything, so a retry is safe.
    IF v_src IS NOT DISTINCT FROM p_target_company_id THEN
      RETURN jsonb_build_object(
        'property_id', p_property_id,
        'from_company_id', v_src,
        'to_company_id', p_target_company_id,
        'rows_moved', '{}'::jsonb,
        'no_op', true);
    END IF;

    IF NOT v_is_dev THEN
      IF v_src IS NULL THEN
        IF v_prop.user_id IS DISTINCT FROM v_uid THEN
          RAISE EXCEPTION 'Only the person who added this property can put it into a company' USING ERRCODE = 'insufficient_privilege';
        END IF;
      ELSIF NOT coalesce(public.user_is_company_admin(v_src) AND public.has_company_write(v_src), false) THEN
        RAISE EXCEPTION 'You need to be an owner or admin of the property''s current company to move it' USING ERRCODE = 'insufficient_privilege';
      END IF;
      IF NOT coalesce(public.user_is_company_admin(p_target_company_id) AND public.has_company_write(p_target_company_id), false) THEN
        RAISE EXCEPTION 'You need to be an owner or admin of the company you are moving the property to' USING ERRCODE = 'insufficient_privilege';
      END IF;
    END IF;
  END LOOP;

  -- ── Cheap invariants, on locked rows ──────────────────────────────────────
  SELECT id, name, company_type, legal_owner, owner_id, deleted_at
    INTO v_target
    FROM public.companies
   WHERE id = p_target_company_id;
  IF NOT FOUND OR v_target.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'The company you are moving the property to no longer exists' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF v_prop.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'This property is in Trash. Restore it before moving it' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF v_target.company_type = 'holding' THEN
    RAISE EXCEPTION 'A holding company cannot hold properties directly' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF NOT coalesce(public.company_is_live(p_target_company_id), false) THEN
    RAISE EXCEPTION 'The company you are moving the property to has no active subscription' USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- Source company facts (both stay NULL when the property has no company).
  SELECT c.legal_owner, c.owner_id
    INTO v_src_legal, v_src_owner
    FROM public.companies c
   WHERE c.id = v_src;

  v_mortgaged := coalesce(v_prop.mortgage_amount, 0) > 0
              OR coalesce(v_prop.mortgage_rate, 0) > 0
              OR coalesce(v_prop.mortgage_monthly_payment, 0) > 0;

  -- ── Refusals: collect every reason, change nothing ───────────────────────
  -- Xero. Any sync-map row of another company whose local_id is this
  -- property or one of its records. Mortgage-interest rows carry a derived
  -- id (first 16 bytes of SHA-256('<property_id>:<YYYY-MM>')); those are
  -- matched month by month, and any mortgage-interest sync in the source
  -- company also blocks a property that has a mortgage now.
  SELECT count(*) INTO v_n
    FROM public.xero_sync_map m
   WHERE m.company_id IS DISTINCT FROM p_target_company_id
     AND (   m.local_id = p_property_id
          OR m.local_id IN (SELECT id FROM public.rent_payments     WHERE property_id = p_property_id)
          OR m.local_id IN (SELECT id FROM public.rent_receipts     WHERE property_id = p_property_id)
          OR m.local_id IN (SELECT id FROM public.property_expenses WHERE property_id = p_property_id)
          OR m.local_id IN (SELECT id FROM public.tenancy_details   WHERE property_id = p_property_id)
          OR m.local_id IN (SELECT id FROM public.tenancies         WHERE property_id = p_property_id)
          OR m.local_id IN (SELECT id FROM public.tenant_profiles   WHERE property_id = p_property_id)
          OR m.local_id IN (SELECT id FROM public.refurb_costs      WHERE property_id = p_property_id)
          OR (m.entity_type = 'mortgage_interest'
              AND m.local_id IN (
                    SELECT substr(encode(sha256(convert_to(
                             p_property_id::text || ':' || to_char(g.d, 'YYYY-MM'), 'UTF8')), 'hex'), 1, 32)::uuid
                      FROM generate_series(timestamp '2020-01-01',
                                           (current_date + 62)::timestamp,
                                           interval '1 month') AS g(d)))
          OR (m.entity_type = 'mortgage_interest'
              AND m.company_id = v_src
              AND v_mortgaged));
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

  -- MTD ITSA. The MTD page counts a property toward the personal return of
  -- the owner of its company (companies.owner_id), or of its creator when
  -- it has no company, unless the company is a limited company. The move
  -- matters when that person changes.
  v_src_taxed := CASE
                   WHEN v_src IS NULL THEN v_prop.user_id
                   WHEN v_src_legal = 'limited_company' THEN NULL
                   ELSE v_src_owner
                 END;
  v_tgt_taxed := CASE
                   WHEN v_target.legal_owner = 'limited_company' THEN NULL
                   ELSE v_target.owner_id
                 END;
  IF v_src_taxed IS DISTINCT FROM v_tgt_taxed THEN
    -- Everyone who could have filed with this property in their figures:
    -- mtd_submissions is per user, and a team member can file too.
    SELECT array_agg(DISTINCT x.u) INTO v_mtd_users
      FROM (
        SELECT v_uid::text AS u
        UNION SELECT v_prop.user_id::text
        UNION SELECT c.owner_id::text FROM public.companies c WHERE c.id IN (v_src, p_target_company_id)
        UNION SELECT c.user_id::text  FROM public.companies c WHERE c.id IN (v_src, p_target_company_id)
        UNION SELECT a.user_id FROM public.user_company_access a WHERE a.company_id IN (v_src, p_target_company_id)
        UNION SELECT up.user_id::text
                FROM public.user_company_access a
                JOIN public.user_profiles up ON lower(up.email) = lower(a.email)
               WHERE a.company_id IN (v_src, p_target_company_id)
        UNION SELECT rp.user_id::text FROM public.rent_payments rp     WHERE rp.property_id = p_property_id
        UNION SELECT pe.user_id::text FROM public.property_expenses pe WHERE pe.property_id = p_property_id
        UNION SELECT rr.user_id::text FROM public.rent_receipts rr     WHERE rr.property_id = p_property_id
      ) x
     WHERE x.u IS NOT NULL;

    -- Mortgage interest is accrued from the property's mortgage figures for
    -- the whole quarter, with no row to date-match: for a mortgaged property
    -- any filed quarter since it was bought / added is in scope.
    v_first_day := least(v_prop.purchase_date, (v_prop.created_at)::date);

    SELECT count(*) INTO v_n
      FROM public.mtd_submissions s
     WHERE (s.submitted_at IS NOT NULL OR s.hmrc_reference IS NOT NULL OR s.status IN ('submitted', 'accepted'))
       AND s.user_id::text = ANY (v_mtd_users)
       AND (   EXISTS (SELECT 1 FROM public.rent_payments rp
                        WHERE rp.property_id = p_property_id
                          AND (rp.period_start IS NULL OR rp.period_start BETWEEN s.period_from AND s.period_to))
            OR EXISTS (SELECT 1 FROM public.rent_receipts rr
                        WHERE rr.property_id = p_property_id
                          AND rr.received_date BETWEEN s.period_from AND s.period_to)
            OR EXISTS (SELECT 1 FROM public.property_expenses pe
                        WHERE pe.property_id = p_property_id
                          AND pe.date BETWEEN s.period_from AND s.period_to)
            OR (v_mortgaged AND (v_first_day IS NULL OR s.period_to >= v_first_day)));
    IF v_n > 0 THEN
      v_codes := array_append(v_codes, 'mtd'::text);
      v_reasons := array_append(v_reasons, ('a quarter covering its rent, receipts, expenses or mortgage interest has already been submitted to HMRC, and the move changes whose personal tax return it counts toward')::text);
    END IF;
  END IF;

  -- Bank feed. A match is safe only when the account is assigned to the
  -- target company; an unassigned account, or a bank-sourced receipt (which
  -- cannot be tied to an account), refuses.
  SELECT count(*) INTO v_n
    FROM public.bank_transactions bt
    JOIN public.bank_accounts ba ON ba.id = bt.account_id
   WHERE bt.matched_rent_payment_id IN (SELECT id FROM public.rent_payments WHERE property_id = p_property_id)
     AND ba.company_id IS DISTINCT FROM p_target_company_id;
  SELECT count(*) INTO v_m FROM public.rent_receipts
   WHERE property_id = p_property_id AND source = 'bank';
  v_n := v_n + v_m;
  IF v_n > 0 THEN
    v_codes := array_append(v_codes, 'bank_feed'::text);
    v_reasons := array_append(v_reasons, (format('%s bank-feed match(es) or bank receipt(s) tie its rent to a bank account that is not the target company''s', v_n))::text);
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

  -- Rent collection. rent_collection_attempts is an append-only log with no
  -- status; the only events written today are the three listed. Anything
  -- else in the last 30 days is treated as a collection in flight.
  SELECT count(*) INTO v_n FROM public.rent_collection_mandates
   WHERE property_id = p_property_id AND status IN ('active', 'pending_consent');
  SELECT count(*) INTO v_m FROM public.rent_collection_attempts
   WHERE property_id = p_property_id
     AND event NOT IN ('initiate_blocked', 'mandate_created', 'mandate_cancelled')
     AND created_at > now() - interval '30 days';
  IF v_n + v_m > 0 THEN
    v_codes := array_append(v_codes, 'rent_collection'::text);
    v_reasons := array_append(v_reasons, ('it has an active or pending rent collection mandate, or recent rent collection activity')::text);
  END IF;

  -- E-sign: out for signature, linked to the property or (company-level
  -- envelope) to one of its documents.
  SELECT count(*) INTO v_n FROM public.esign_envelopes e
   WHERE e.status = 'sent'
     AND (   e.property_id = p_property_id
          OR (e.property_id IS NULL
              AND e.document_id IN (SELECT id FROM public.property_documents WHERE property_id = p_property_id)));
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

  -- Renters' Rights: unique on (company_id, property_id). With two or more
  -- rows for this property (whichever companies hold them) the move would
  -- either collide with the target's row or put two rows on the target.
  SELECT count(*) INTO v_n FROM public.rra_compliance
   WHERE property_id = p_property_id;
  IF v_n > 1 THEN
    v_codes := array_append(v_codes, 'rra_conflict'::text);
    v_reasons := array_append(v_reasons, (format('it has %s Renters'' Rights records in different companies; keep one and remove the rest first', v_n))::text);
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

  -- Fixed, literal list: every table that has both property_id and company_id
  -- (external_loans also has both; a live one refuses above and one in Trash
  -- is left with the source company).
  FOREACH v_tbl IN ARRAY ARRAY[
    'tenancies', 'rent_receipts', 'payment_plans', 'stl_adjustments',
    'hmo_rooms', 'hmo_licences', 'epc_assessments', 'epc_certificates',
    'letting_enquiries', 'lettings_progressions', 'referencing_checks',
    'refurb_projects', 'rent_collection_mandates', 'esign_envelopes',
    'autopilot_actions', 'rra_compliance'
  ]::text[] LOOP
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
    'rows_moved', v_counts,
    'no_op', false);
END;
$$;

COMMENT ON FUNCTION public.move_property_to_company(uuid, uuid) IS
  'Moves one property and every dependent row that carries company_id to another company, in one transaction. Caller must be owner/admin of both companies (or the creator of a property with no company). Moving to the company it is already in is a no-op. Refuses (changing nothing) when Xero, HMRC MTD, bank-feed, loan, insurance, refurb-invoice, deal, rent-collection, e-sign, referencing, bookkeeping-rule, STL-manager, channel-manager or duplicate Renters'' Rights records tie the property to the source company.';

REVOKE ALL ON FUNCTION public.move_property_to_company(uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.move_property_to_company(uuid, uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.move_property_to_company(uuid, uuid) TO authenticated;
