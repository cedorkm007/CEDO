-- ─────────────────────────────────────────────────────────────
-- supabase_migration_financial_assistance_contact_remarks.sql
-- FINANCIAL ASSISTANCE > APPLICANTS: a CONTACT NUMBER and an editable REMARKS for each applicant.
-- Adds two empty columns to financial_assistance_applicants. Changes and deletes no record. Only Financial Assistance staff can read or change them
-- (the same rules as the rest of the applicant), and the public status page (QR code) does not show them. Safe to run twice.
-- Undo: undo_financial_assistance_contact_remarks.sql
-- ─────────────────────────────────────────────────────────────

begin;

alter table public.financial_assistance_applicants
  add column if not exists contact_number text,
  add column if not exists remarks text;

notify pgrst, 'reload schema';
commit;
