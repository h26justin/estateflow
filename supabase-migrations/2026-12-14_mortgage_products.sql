-- ============================================================================
-- Mortgage product tracker: one row per loan, linked to one or more units.
--
-- Why: until now a mortgage was a handful of columns on each property. That
-- can't hold a fixed-rate end date with its reversion rate, fees added to the
-- loan, an ERC schedule or a product history, and it can't express one loan
-- covering several units (the building editor split such a loan into made-up
-- per-unit loans).
--
-- Tables (all additive; no existing table loses anything):
--   mortgage_products            the loan and its current product
--   mortgage_product_properties  which units the loan covers, optional % split
--   mortgage_product_history     earlier products / rate switches on the loan
--   mortgage_product_documents   offers and statements: an upload (company
--                                document) or an external link
--   mortgage_rate_indices        hand-kept index rates (Bank Rate, lender SVRs)
--                                used to estimate the rate after a fix ends
--
-- Units of measure (match properties.mortgage_rate):
--   initial_rate, reversion_margin, mortgage_rate_indices.rate are DECIMALS
--   (0.0459 = 4.59%). erc_schedule[].percent is a PERCENT (5 = 5%).
--
-- Write-through: whenever a product or its unit links change, a trigger
-- copies the product's figures onto each linked property's legacy mortgage
-- columns, split by apportionment (equal split when no % is given). Every
-- existing report and card that reads properties.mortgage_* then shows the
-- current balance and the real payment. Runs as the calling user, so RLS on
-- properties still applies.
--
-- Account numbers are stored in full (company-scoped by RLS like every other
-- record); the app masks them everywhere except an explicit "show" on the
-- mortgage detail page.
--
-- Backfill: one product per property that has mortgage_amount > 0 and is not
-- yet linked to a product. original_advance and current_balance both start as
-- the current mortgage_amount, so the write-through changes no amounts. Two
-- side effects, both corrections: a rate stored as a percent (>= 1) becomes a
-- decimal, and a null mortgage_type becomes 'repayment' (what the app
-- already assumed).
--
-- Needs has_company_access / has_company_write / company_is_live /
-- is_developer / update_updated_at (live in production).
-- ============================================================================

create table if not exists public.mortgage_products (
  id                  uuid primary key default gen_random_uuid(),
  company_id          uuid not null references public.companies(id) on delete cascade,
  user_id             uuid not null default auth.uid() references auth.users(id) on delete cascade,
  lender              text,
  account_number      text,
  status              text not null default 'active' check (status in ('active', 'redeemed')),
  original_advance    numeric check (original_advance is null or original_advance >= 0),
  fees_added_to_loan  numeric not null default 0 check (fees_added_to_loan >= 0),
  fees_added_detail   text,
  fees_paid_upfront   numeric not null default 0 check (fees_paid_upfront >= 0),
  broker_name         text,
  broker_fee          numeric not null default 0 check (broker_fee >= 0),
  current_balance     numeric check (current_balance is null or current_balance >= 0),
  balance_as_of       date,
  repayment_type      text not null default 'repayment' check (repayment_type in ('interest_only', 'repayment')),
  rate_type           text not null default 'fixed' check (rate_type in ('fixed', 'tracker', 'discounted_variable', 'svr')),
  initial_rate        numeric check (initial_rate is null or (initial_rate >= 0 and initial_rate < 1)),
  fixed_until         date,
  reversion_basis     text,
  reversion_index     text,
  reversion_margin    numeric check (reversion_margin is null or (reversion_margin > -1 and reversion_margin < 1)),
  erc_schedule        jsonb not null default '[]'::jsonb check (jsonb_typeof(erc_schedule) = 'array'),
  term_start          date,
  term_end            date,
  monthly_payment     numeric check (monthly_payment is null or monthly_payment >= 0),
  unconfirmed_fields  text[] not null default '{}',
  source              text,
  notes               text,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  deleted_at          timestamptz,
  deleted_by          uuid,
  constraint mortgage_products_term check (term_end is null or term_start is null or term_end > term_start)
);

create table if not exists public.mortgage_product_properties (
  product_id        uuid not null references public.mortgage_products(id) on delete cascade,
  property_id       uuid not null references public.properties(id) on delete cascade,
  apportionment_pct numeric check (apportionment_pct is null or (apportionment_pct > 0 and apportionment_pct <= 100)),
  created_at        timestamptz not null default now(),
  primary key (product_id, property_id)
);

create table if not exists public.mortgage_product_history (
  id               uuid primary key default gen_random_uuid(),
  product_id       uuid not null references public.mortgage_products(id) on delete cascade,
  user_id          uuid not null default auth.uid() references auth.users(id) on delete cascade,
  lender           text,
  rate_type        text,
  rate             numeric,
  repayment_type   text,
  started_on       date,
  ended_on         date,
  fixed_until      date,
  reversion_basis  text,
  erc_schedule     jsonb,
  monthly_payment  numeric,
  balance          numeric,
  notes            text,
  created_at       timestamptz not null default now()
);

create table if not exists public.mortgage_product_documents (
  id                   uuid primary key default gen_random_uuid(),
  product_id           uuid not null references public.mortgage_products(id) on delete cascade,
  user_id              uuid not null default auth.uid() references auth.users(id) on delete cascade,
  kind                 text not null default 'other' check (kind in ('offer', 'statement', 'redemption', 'other')),
  label                text,
  document_date        date,
  company_document_id  uuid references public.company_documents(id) on delete set null,
  url                  text check (url is null or url ~* '^https://'),
  created_at           timestamptz not null default now(),
  deleted_at           timestamptz,
  deleted_by           uuid,
  constraint mortgage_product_documents_target check (company_document_id is not null or url is not null)
);

-- company_id null = a shared index everyone reads (kept by developers);
-- otherwise the company's own figure, which wins over the shared one.
create table if not exists public.mortgage_rate_indices (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid references public.companies(id) on delete cascade,
  user_id     uuid default auth.uid() references auth.users(id) on delete set null,
  key         text not null check (key ~ '^[a-z0-9_]+$'),
  label       text not null,
  rate        numeric not null check (rate >= 0 and rate < 1),
  as_of       date not null default current_date,
  notes       text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index if not exists idx_mortgage_products_company on public.mortgage_products(company_id) where deleted_at is null;
create index if not exists idx_mortgage_products_fixed_until on public.mortgage_products(fixed_until) where deleted_at is null and fixed_until is not null;
create index if not exists idx_mortgage_product_properties_property on public.mortgage_product_properties(property_id);
create index if not exists idx_mortgage_product_history_product on public.mortgage_product_history(product_id);
create index if not exists idx_mortgage_product_documents_product on public.mortgage_product_documents(product_id) where deleted_at is null;
create unique index if not exists uq_mortgage_rate_indices_shared on public.mortgage_rate_indices(key) where company_id is null;
create unique index if not exists uq_mortgage_rate_indices_company on public.mortgage_rate_indices(company_id, key) where company_id is not null;

drop trigger if exists mortgage_products_updated_at on public.mortgage_products;
create trigger mortgage_products_updated_at before update on public.mortgage_products
  for each row execute function public.update_updated_at();
drop trigger if exists mortgage_rate_indices_updated_at on public.mortgage_rate_indices;
create trigger mortgage_rate_indices_updated_at before update on public.mortgage_rate_indices
  for each row execute function public.update_updated_at();

-- ── Write-through to properties ──────────────────────────────────────────
-- Copies one product's figures onto its linked units. A unit's share is its
-- apportionment_pct; units without one split what is left equally. Redeemed
-- or deleted products clear nothing (the user edits the property instead).
create or replace function public.sync_mortgage_product_to_properties(p_product_id uuid)
returns void
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  mp public.mortgage_products%rowtype;
  v_fixed_pct numeric;
  v_unfixed int;
begin
  select * into mp from public.mortgage_products where id = p_product_id;
  if not found or mp.deleted_at is not null or mp.status <> 'active' then
    return;
  end if;

  select coalesce(sum(apportionment_pct), 0), count(*) filter (where apportionment_pct is null)
    into v_fixed_pct, v_unfixed
    from public.mortgage_product_properties where product_id = p_product_id;

  -- Each unit gets round(total × cumulative share) − round(total × previous
  -- cumulative share), so the units' pennies always add up to the loan.
  update public.properties p set
    mortgage_amount = case when mp.current_balance is null then p.mortgage_amount
                           else round(mp.current_balance * s.cum, 2) - round(mp.current_balance * s.prev, 2) end,
    mortgage_rate = coalesce(mp.initial_rate, p.mortgage_rate),
    mortgage_type = mp.repayment_type,
    mortgage_monthly_payment = case when mp.monthly_payment is null then null
                                    else round(mp.monthly_payment * s.cum, 2) - round(mp.monthly_payment * s.prev, 2) end,
    mortgage_fees = round(coalesce(mp.fees_added_to_loan, 0) * s.cum, 2) - round(coalesce(mp.fees_added_to_loan, 0) * s.prev, 2),
    mortgage_product_end_date = mp.fixed_until
  from (
    select property_id, cum, cum - share as prev from (
      select l.property_id, sh.share,
             sum(sh.share) over (order by l.property_id) as cum
        from public.mortgage_product_properties l
        cross join lateral (select case
               when l.apportionment_pct is not null then l.apportionment_pct / 100.0
               when v_unfixed > 0 then greatest(100 - v_fixed_pct, 0) / 100.0 / v_unfixed
               else 0 end as share) sh
       where l.product_id = p_product_id
    ) x
  ) s
  where p.id = s.property_id;
end;
$$;

create or replace function public.mortgage_products_sync_trigger()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
begin
  if tg_table_name = 'mortgage_products' then
    perform public.sync_mortgage_product_to_properties(new.id);
  elsif tg_op = 'DELETE' then
    perform public.sync_mortgage_product_to_properties(old.product_id);
  else
    perform public.sync_mortgage_product_to_properties(new.product_id);
  end if;
  return null;
end;
$$;

drop trigger if exists mortgage_products_sync on public.mortgage_products;
create trigger mortgage_products_sync after insert or update on public.mortgage_products
  for each row execute function public.mortgage_products_sync_trigger();
drop trigger if exists mortgage_product_properties_sync on public.mortgage_product_properties;
create trigger mortgage_product_properties_sync after insert or update or delete on public.mortgage_product_properties
  for each row execute function public.mortgage_products_sync_trigger();

revoke all on function public.sync_mortgage_product_to_properties(uuid) from public, anon;
grant execute on function public.sync_mortgage_product_to_properties(uuid) to authenticated;

-- ── Row-level security ───────────────────────────────────────────────────
alter table public.mortgage_products enable row level security;
alter table public.mortgage_product_properties enable row level security;
alter table public.mortgage_product_history enable row level security;
alter table public.mortgage_product_documents enable row level security;
alter table public.mortgage_rate_indices enable row level security;

drop policy if exists mortgage_products_select on public.mortgage_products;
create policy mortgage_products_select on public.mortgage_products for select
  using ((select public.is_developer()) or user_id = (select auth.uid()) or public.has_company_access(company_id));

drop policy if exists mortgage_products_insert on public.mortgage_products;
create policy mortgage_products_insert on public.mortgage_products for insert
  with check (public.has_company_write(company_id) and public.company_is_live(company_id));

drop policy if exists mortgage_products_update on public.mortgage_products;
create policy mortgage_products_update on public.mortgage_products for update
  using (public.has_company_write(company_id))
  with check (public.has_company_write(company_id) and public.company_is_live(company_id));

-- Links: the product and the property must belong to the same company.
drop policy if exists mortgage_product_properties_select on public.mortgage_product_properties;
create policy mortgage_product_properties_select on public.mortgage_product_properties for select
  using (exists (select 1 from public.mortgage_products m where m.id = product_id
                 and ((select public.is_developer()) or m.user_id = (select auth.uid()) or public.has_company_access(m.company_id))));

drop policy if exists mortgage_product_properties_insert on public.mortgage_product_properties;
create policy mortgage_product_properties_insert on public.mortgage_product_properties for insert
  with check (exists (select 1 from public.mortgage_products m join public.properties p on p.id = property_id
                      where m.id = product_id and m.deleted_at is null and p.company_id = m.company_id
                        and public.has_company_write(m.company_id) and public.company_is_live(m.company_id)));

drop policy if exists mortgage_product_properties_update on public.mortgage_product_properties;
create policy mortgage_product_properties_update on public.mortgage_product_properties for update
  using (exists (select 1 from public.mortgage_products m where m.id = product_id and public.has_company_write(m.company_id)))
  with check (exists (select 1 from public.mortgage_products m join public.properties p on p.id = property_id
                      where m.id = product_id and p.company_id = m.company_id and public.has_company_write(m.company_id)));

-- Unlinking a unit is a real delete (the link holds no history of its own).
drop policy if exists mortgage_product_properties_delete on public.mortgage_product_properties;
create policy mortgage_product_properties_delete on public.mortgage_product_properties for delete
  using (exists (select 1 from public.mortgage_products m where m.id = product_id and public.has_company_write(m.company_id)));

drop policy if exists mortgage_product_history_select on public.mortgage_product_history;
create policy mortgage_product_history_select on public.mortgage_product_history for select
  using (exists (select 1 from public.mortgage_products m where m.id = product_id
                 and ((select public.is_developer()) or m.user_id = (select auth.uid()) or public.has_company_access(m.company_id))));

-- History is append-only.
drop policy if exists mortgage_product_history_insert on public.mortgage_product_history;
create policy mortgage_product_history_insert on public.mortgage_product_history for insert
  with check (exists (select 1 from public.mortgage_products m where m.id = product_id
                      and public.has_company_write(m.company_id) and public.company_is_live(m.company_id)));

drop policy if exists mortgage_product_documents_select on public.mortgage_product_documents;
create policy mortgage_product_documents_select on public.mortgage_product_documents for select
  using (exists (select 1 from public.mortgage_products m where m.id = product_id
                 and ((select public.is_developer()) or m.user_id = (select auth.uid()) or public.has_company_access(m.company_id))));

-- An uploaded document must be one of the same company's documents.
drop policy if exists mortgage_product_documents_insert on public.mortgage_product_documents;
create policy mortgage_product_documents_insert on public.mortgage_product_documents for insert
  with check (exists (select 1 from public.mortgage_products m where m.id = product_id
                      and public.has_company_write(m.company_id) and public.company_is_live(m.company_id)
                      and (company_document_id is null or exists (select 1 from public.company_documents d
                             where d.id = company_document_id and d.company_id = m.company_id))));

drop policy if exists mortgage_product_documents_update on public.mortgage_product_documents;
create policy mortgage_product_documents_update on public.mortgage_product_documents for update
  using (exists (select 1 from public.mortgage_products m where m.id = product_id and public.has_company_write(m.company_id)))
  with check (exists (select 1 from public.mortgage_products m where m.id = product_id and public.has_company_write(m.company_id)
                      and (company_document_id is null or exists (select 1 from public.company_documents d
                             where d.id = company_document_id and d.company_id = m.company_id))));

drop policy if exists mortgage_rate_indices_select on public.mortgage_rate_indices;
create policy mortgage_rate_indices_select on public.mortgage_rate_indices for select
  using (company_id is null or (select public.is_developer()) or public.has_company_access(company_id));

drop policy if exists mortgage_rate_indices_insert on public.mortgage_rate_indices;
create policy mortgage_rate_indices_insert on public.mortgage_rate_indices for insert
  with check (case when company_id is null then (select public.is_developer())
                   else public.has_company_write(company_id) and public.company_is_live(company_id) end);

drop policy if exists mortgage_rate_indices_update on public.mortgage_rate_indices;
create policy mortgage_rate_indices_update on public.mortgage_rate_indices for update
  using (case when company_id is null then (select public.is_developer()) else public.has_company_write(company_id) end)
  with check (case when company_id is null then (select public.is_developer()) else public.has_company_write(company_id) end);

drop policy if exists mortgage_rate_indices_delete on public.mortgage_rate_indices;
create policy mortgage_rate_indices_delete on public.mortgage_rate_indices for delete
  using (case when company_id is null then (select public.is_developer()) else public.has_company_write(company_id) end);

revoke all on public.mortgage_products, public.mortgage_product_properties, public.mortgage_product_history,
              public.mortgage_product_documents, public.mortgage_rate_indices from anon;
grant select, insert, update on public.mortgage_products to authenticated;
grant select, insert, update, delete on public.mortgage_product_properties to authenticated;
grant select, insert on public.mortgage_product_history to authenticated;
grant select, insert, update on public.mortgage_product_documents to authenticated;
grant select, insert, update, delete on public.mortgage_rate_indices to authenticated;
-- Soft delete only on products and documents; history is append-only.
revoke delete, truncate, references, trigger on public.mortgage_products from authenticated;
revoke delete, truncate, references, trigger on public.mortgage_product_documents from authenticated;
revoke update, delete, truncate, references, trigger on public.mortgage_product_history from authenticated;
revoke truncate, references, trigger on public.mortgage_product_properties, public.mortgage_rate_indices from authenticated;

-- ── Backfill ─────────────────────────────────────────────────────────────
-- One product per mortgaged property not yet linked. Figures are unchanged
-- (original_advance = current_balance = mortgage_amount), and the end date,
-- type and recorded payment carry over. Marked as backfilled so the UI can
-- prompt for the real balance, lender and dates.
do $$
declare r record; v_id uuid;
begin
  for r in
    select p.* from public.properties p
     where p.deleted_at is null and coalesce(p.mortgage_amount, 0) > 0 and p.company_id is not null
       and not exists (select 1 from public.mortgage_product_properties l where l.property_id = p.id)
  loop
    insert into public.mortgage_products (company_id, user_id, original_advance, current_balance, repayment_type,
        rate_type, initial_rate, fixed_until, monthly_payment, fees_added_to_loan, term_start, term_end,
        unconfirmed_fields, source)
    values (r.company_id, r.user_id, r.mortgage_amount, r.mortgage_amount,
        case when r.mortgage_type = 'interest_only' then 'interest_only' else 'repayment' end,
        'fixed',
        -- 18 live rows (2026-12-14) hold the rate as a percent (4.5) rather
        -- than a decimal (0.045); normalise so the write-through fixes them.
        case when coalesce(r.mortgage_rate, 0) = 0 then null
             when r.mortgage_rate >= 1 then round(r.mortgage_rate / 100, 6) else r.mortgage_rate end,
        r.mortgage_product_end_date, r.mortgage_monthly_payment,
        coalesce(r.mortgage_fees, 0),
        r.purchase_date::date,
        case when r.purchase_date is not null and coalesce(r.mortgage_term, 0) > 0
             then (r.purchase_date::date + make_interval(years => r.mortgage_term))::date end,
        array['current_balance', 'lender', 'fixed_until'], 'Backfilled from the property record')
    returning id into v_id;
    insert into public.mortgage_product_properties (product_id, property_id) values (v_id, r.id);
  end loop;
end $$;

notify pgrst, 'reload schema';

-- Verification:
-- select relname, relrowsecurity from pg_class where relname like 'mortgage_product%' or relname = 'mortgage_rate_indices';
-- select tablename, policyname, cmd from pg_policies where tablename like 'mortgage_%' order by 1, 3;
-- select count(*) from public.properties where deleted_at is null and coalesce(mortgage_amount,0) > 0
--   and not exists (select 1 from public.mortgage_product_properties l where l.property_id = properties.id);  -- expect 0
