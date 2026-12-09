-- Agent weekly report: week-on-week comparison.
--
-- Each time the agent-weekly-report edge function sends a report it stores
-- that report's figures as a report_snapshots row of a new kind,
-- 'agent_weekly' (headline totals and, per property, the amount owed, the
-- rent received this year and whether it is let: no tenant names, no notes).
-- The next report reads the latest one to say what changed since: rent
-- received, arrears cleared, new arrears, the move in rent owed.
--
-- This only widens the kind check to allow that value. Nothing else about
-- the table changes: rows stay insert-and-select only, and the existing
-- select policies already let the owner (created_by) and anyone with access
-- to the agent's properties read them. The edge function writes with the
-- service role and sets created_by to the schedule owner.
--
-- Until this is applied the function's insert is refused by the old check;
-- it logs that and the report goes out without the comparison.

alter table public.report_snapshots drop constraint if exists report_snapshots_kind_check;
alter table public.report_snapshots add constraint report_snapshots_kind_check
  check (kind in ('agent_rent_report', 'month_end_rent', 'deals', 'agent_weekly'));

create index if not exists report_snapshots_agent_weekly_idx
  on public.report_snapshots (agent_id, as_of desc) where kind = 'agent_weekly';

-- Verification:
-- select pg_get_constraintdef(oid) from pg_constraint where conname = 'report_snapshots_kind_check';
-- select indexname from pg_indexes where tablename = 'report_snapshots';
