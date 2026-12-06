-- ----------------------------------------------------------------------------
-- companies.vat_registered
-- 5 Dec 2026. APPLIED to production (hqrhqbkqxzllmzhcofrh) on 5 Dec 2026
-- after the owner confirmed. Checked on the live schema afterwards: boolean,
-- not null, default false; all 18 existing companies read false.
--
-- WHY
--   Most property companies are not VAT registered: VAT on solicitors' fees
--   and other purchase costs cannot be reclaimed, so it is part of what a
--   property cost. A VAT-registered company can reclaim it. Converting a
--   deal to a property (src/lib/dealConvert.js) uses this flag to decide
--   whether the VAT lines from a completion statement go into the
--   property's purchase costs.
--
-- WHAT
--   One boolean, default false (not registered), so every existing company
--   keeps today's behaviour: VAT counted as a cost. Additive; no data
--   rewritten. RLS is unchanged: the existing companies_update policy
--   governs who may set it, as for legal_owner and ct_passive.
--
-- ROLLBACK
--   alter table public.companies drop column if exists vat_registered;
-- ----------------------------------------------------------------------------

alter table public.companies
  add column if not exists vat_registered boolean not null default false;

comment on column public.companies.vat_registered is
  'True when the company is VAT registered and can reclaim VAT on purchase costs. Default false: VAT is a cost.';
