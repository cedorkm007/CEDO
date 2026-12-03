-- UNDO of supabase_migration_sdp_checklist_owed_per_page.sql: removes the one function it added. Nothing else is touched. Safe to run twice.
-- (The screen falls back to the earlier function, which shows the added credits only for the first 1,000 scholars.)
begin;
drop function if exists public.scholars_sdp_extra_required_for(text, text, text[]);
notify pgrst, 'reload schema';
commit;
