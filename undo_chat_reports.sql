-- ─────────────────────────────────────────────────────────────
-- undo_chat_reports.sql
-- Undoes supabase_migration_chat_reports.sql (scholar chat Phase 4): the reports and "Turn into FAQ" are removed.
-- IT ERASES the requests in faq_draft_requests (the ones the Helpdesk sent to the FAQ Manager). FAQs that were already made from a request stay as they are.
-- No chat, no FAQ, no setting and no Phase 1, 2 or 3 function is touched.
-- Safe to run twice.
-- ─────────────────────────────────────────────────────────────
begin;

drop function if exists public.hd_report_staff(date, date);
drop function if exists public.hd_report(date, date);
drop function if exists public.faq_admin_report(date, date);
drop function if exists public.faq_admin_draft_dismiss(uuid);
drop function if exists public.faq_admin_draft_use(uuid);
drop function if exists public.faq_admin_drafts(text);
drop function if exists public.hd_draft_faq(uuid, text, text);
drop function if exists public._hd_redact(text, text);
drop function if exists public._report_range(date, date);
drop function if exists public._hd_need_reports();

drop table if exists public.faq_draft_requests;

notify pgrst, 'reload schema';
commit;
