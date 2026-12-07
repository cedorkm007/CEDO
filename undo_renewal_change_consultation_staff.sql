-- ─────────────────────────────────────────────────────────────
-- undo_renewal_change_consultation_staff.sql
-- Undoes supabase_migration_renewal_change_consultation_staff.sql: the evaluator can no longer change the consultation staff of a booked consultation.
-- Appointments that were already moved STAY with the new staff member, and their history lines stay (so the log table keeps allowing the word "staff_changed").
-- Safe to run twice.
-- ─────────────────────────────────────────────────────────────
begin;

drop function if exists public.renewal_consult_change_staff(uuid, uuid, boolean);
drop function if exists public.renewal_consult_staff_options(uuid);

notify pgrst, 'reload schema';
commit;
