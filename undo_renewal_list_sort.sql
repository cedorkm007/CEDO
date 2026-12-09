-- Undo of supabase_migration_renewal_list_sort.sql: removes the one function it added. The lists go back to name order only (the column headings then show a note when clicked).
-- Nothing else is touched. Safe to run twice.
drop function if exists public.renewal_tab_list_sorted(text, text, text, text, text, uuid[], text[], text[], text[], text, text, integer, integer, text, text);
