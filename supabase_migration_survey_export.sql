-- ─────────────────────────────────────────────────────────────
-- supabase_migration_survey_export.sql
-- RESEARCH MONITORING > SURVEY RESULTS: EXPORT THE RESPONSES (spreadsheet / PDF).   Safe to run twice.   Undo: undo_survey_export.sql
--
--   * One new read-only function for research staff: the finished responses of a Survey Tools survey, one per row, a page at a time.
--   * For each response: when it was submitted, the scholar's contact email (when one is on file) and their answers.
--   * Not included: unfinished or declined responses, and responses staff deleted.
--   * The same "activity" and "how it was asked" choices as the Survey Results screen can be applied.
--   * Nothing is changed. No table is touched.
-- Needs the survey update files up to "delete a response".
-- ─────────────────────────────────────────────────────────────

begin;

do $$ begin
  if to_regprocedure('public.survey_delete_response(uuid,text,uuid,text)') is null then
    raise exception 'STOPPED, nothing changed: run supabase_migration_survey_delete_response.sql first.';
  end if;
  if exists (select 1 from pg_proc where proname = 'research_survey_export' and prosrc like '%scholarId%') then
    raise exception 'STOPPED, nothing changed: a newer version is installed (supabase_migration_survey_export_scholar.sql).';
  end if;
end $$;

create or replace function public.research_survey_export(
  p_survey_id uuid, p_activity_id uuid default null, p_trigger text default null, p_offset integer default 0, p_limit integer default 500)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_survey public.research_surveys%rowtype; v_total integer; v_responses jsonb; v_questions jsonb;
begin
  perform public._survey_require_staff(p_survey_id);
  select * into v_survey from public.research_surveys where id = p_survey_id;

  -- questions in the order of the survey (by section); a removed question stays while it has answers
  select coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'text', q.question_text, 'type', q.question_type, 'version', q.version, 'removed', q.removed_at is not null)
                            order by q.removed_at is not null, s.sort_order nulls first, q.sort_order, q.created_at), '[]'::jsonb)
  into v_questions
  from public.research_survey_questions q
  left join public.research_survey_sections s on s.id = q.section_id
  where q.survey_id = p_survey_id
    and (q.removed_at is null or exists (select 1 from public.research_survey_answers a join public.research_survey_responses r on r.id = a.response_id
                                         where a.question_id = q.id and r.status = 'completed' and r.deleted_at is null));

  with picked as (
    select r.id, r.scholar_id_number, coalesce(r.submitted_at, r.updated_at) as at
    from public.research_survey_responses r
    where r.survey_id = p_survey_id and r.status = 'completed' and r.deleted_at is null
      and (p_activity_id is null or r.activity_id = p_activity_id)
      and (p_trigger is null or coalesce(r.ask_trigger, 'none') = p_trigger)
  ),
  page as (
    select * from picked order by at, id
    offset greatest(coalesce(p_offset, 0), 0) limit least(greatest(coalesce(p_limit, 500), 1), 1000)
  )
  select (select count(*) from picked),
         (select coalesce(jsonb_agg(jsonb_build_object(
            'submittedAt', p.at,
            'email', coalesce(s.contact_email, ''),
            'answers', (select coalesce(jsonb_object_agg(a.question_id, case
                                  when a.likert_value is not null then to_jsonb(a.likert_value)
                                  when a.choice_id is not null then to_jsonb(c.choice_text)
                                  else to_jsonb(coalesce(a.text_value, '')) end), '{}'::jsonb)
                        from public.research_survey_answers a left join public.research_survey_choices c on c.id = a.choice_id
                        where a.response_id = p.id)
          ) order by p.at, p.id), '[]'::jsonb)
          from page p left join public.scholars s on s.scholar_id_number = p.scholar_id_number)
  into v_total, v_responses;

  return jsonb_build_object(
    'survey', jsonb_build_object('title', v_survey.title, 'requiresConsent', v_survey.requires_consent, 'consentText', coalesce(v_survey.consent_text, '')),
    'total', v_total, 'questions', v_questions, 'responses', v_responses);
end; $$;
revoke all on function public.research_survey_export(uuid, uuid, text, integer, integer) from public, anon;
grant execute on function public.research_survey_export(uuid, uuid, text, integer, integer) to authenticated;

notify pgrst, 'reload schema';
commit;
