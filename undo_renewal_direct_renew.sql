-- undo_renewal_direct_renew.sql — removes "Renew now" (direct renewal) from Scholar tagging.
-- Renewals already made this way STAY (they are real renewals); revert one from its application with "Revert application". Deletes no data.
begin;
drop function if exists public.renewal_direct_renew(text, text, text[], text, boolean);
notify pgrst, 'reload schema';
commit;
