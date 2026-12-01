-- undo_bridging_phase2_setup.sql  (BRIDGING project only)
-- Removes everything Phase 2 added: the administrator functions, the question bank, quest and test schedules, announcements and the action log.
-- THIS ERASES every question, schedule, announcement and log entry. Student and teacher accounts, schools and privacy settings are kept.
-- Pictures already uploaded stay in Storage > bridging-question-images; delete that bucket there if you want them gone.
-- Administrator sign-in accounts (staff-...@bridging.cedo.local) stay under Authentication > Users; delete them there.
begin;

do $$ begin
  if to_regclass('public.scholars') is not null then raise exception 'STOPPED, nothing changed: this is your MAIN CEDO database.'; end if;
  if to_regclass('public.bridging_quiz_attempts') is not null then raise exception 'STOPPED, nothing changed: run undo_bridging_phase3_setup.sql first.'; end if;
end $$;

-- put the Phase 1 version of bridging_me back (without "must change password")
create or replace function public.bridging_me()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v public.bridging_profiles%rowtype;
begin
  select * into v from public.bridging_profiles p where p.user_id = auth.uid();
  if not found then return null; end if;
  return jsonb_build_object(
    'role', v.role, 'status', v.status, 'username', v.username,
    'lastName', v.last_name, 'firstName', v.first_name, 'middleName', v.middle_name,
    'schoolId', v.school_id, 'schoolName', coalesce((select s.name from public.bridging_schools s where s.id = v.school_id), v.requested_school_name),
    'schoolListed', v.school_id is not null, 'level', v.level, 'contactEmail', v.contact_email,
    'levels', (select coalesce(jsonb_agg(l.level order by l.level), '[]'::jsonb) from public.bridging_teacher_levels l where l.teacher_id = v.user_id),
    'subjects', (select coalesce(jsonb_agg(s.subject_key order by s.subject_key), '[]'::jsonb) from public.bridging_teacher_subjects s where s.teacher_id = v.user_id),
    'teacher', (select jsonb_build_object('id', k.teacher_id, 'status', k.status,
                  'name', coalesce(k.teacher_name, (select t.last_name || ', ' || t.first_name from public.bridging_profiles t where t.user_id = k.teacher_id)))
                from public.bridging_links k where k.student_id = v.user_id),
    'openRequests', (select coalesce(jsonb_agg(r.kind), '[]'::jsonb) from public.bridging_requests r where r.user_id = v.user_id and r.status = 'open'),
    'needsConsent', not exists (select 1 from public.bridging_consents c where c.user_id = v.user_id and c.notice_version = public._bridging_latest_notice()));
end; $$;

drop policy if exists "bridging admins add question pictures" on storage.objects;
drop policy if exists "bridging admins replace question pictures" on storage.objects;

do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and (p.proname like 'bridging\_admin%' or p.proname in ('_bridging_require_admin', '_bridging_log', '_bridging_person_label', '_bridging_level_ok', '_bridging_topic',
      '_bridging_question_problem', '_bridging_store_question', 'bridging_is_admin', 'bridging_password_changed', 'bridging_my_announcements'))
  loop
    execute format('drop function %s', f.sig);
  end loop;
end $$;

drop table if exists public.bridging_set_items, public.bridging_sets, public.bridging_question_versions, public.bridging_questions, public.bridging_topics,
  public.bridging_announcements, public.bridging_audit_log, public.bridging_admins;

alter table public.bridging_profiles drop column if exists must_change_password;

notify pgrst, 'reload schema';
commit;
