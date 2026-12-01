-- undo_survey_export.sql: removes the survey export function. Nothing else was changed, so nothing else needs undoing.
begin;
drop function if exists public.research_survey_export(uuid, uuid, text, integer, integer);
notify pgrst, 'reload schema';
commit;
