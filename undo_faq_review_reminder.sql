-- ─────────────────────────────────────────────────────────────
-- undo_faq_review_reminder.sql
-- Undoes supabase_migration_faq_review_reminder.sql: the "FAQs need a review" bell reminder stops.
-- It also removes the reminder notices that are already in staff bells (type faq_review). Nothing else is touched.
-- Safe to run twice.
-- ─────────────────────────────────────────────────────────────
begin;

drop function if exists public.faq_review_remind();
delete from public.notifications where type = 'faq_review';

notify pgrst, 'reload schema';
commit;
