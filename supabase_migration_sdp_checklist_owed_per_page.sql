-- ─────────────────────────────────────────────────────────────
-- supabase_migration_sdp_checklist_owed_per_page.sql
-- SDP CHECKLIST: SHOW THE ADDED CREDITS OF EVERY SCHOLAR, NOT ONLY THE FIRST 1,000.   Safe to run twice.   Undo: undo_sdp_checklist_owed_per_page.sql
--
--   * Problem: after the big renewal, about 2,400 scholars have credits added to their 2nd Semester requirement (an approved SDP reconsideration). The Checklist asked the database for
--     all of them at once, and the database gives back at most 1,000 rows per answer, so everyone else (for example Shyree Dela Peña) showed 0/3 instead of 0/6.
--   * Fix: ONE new function that only READS: it gives the added credits of just the scholars on the page being shown (50 at a time). The screen is updated to use it.
--   * The credits, the requirement rules, the Complied / Not complied results and the saved credits themselves are NOT touched. No table is changed. Nothing is deleted.
--   * The earlier function stays as it is (the old screen can still use it).
-- ─────────────────────────────────────────────────────────────

begin;

do $$ begin
  if to_regclass('public.sdp_reconsideration_debts') is null or to_regprocedure('public.scholars_sdp_extra_required(text,text)') is null then
    raise exception 'STOPPED, nothing changed: this is not the main CEDO database, or the SDP reconsideration files have not been run. Run this file in the main CEDO project.';
  end if;
end $$;

create or replace function public.scholars_sdp_extra_required_for(p_school_year text, p_semester text, p_ids text[])
returns table(scholar_id_number text, community_service integer, community_volunteerism integer, formation_program integer)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not (public.has_staff_tag('sdp_monitoring') or public.can_view_renewals() or public.can_decide_sdp_reconsideration()) then raise exception 'Not authorized to view the SDP checklist.'; end if;
  return query
  with ids as (select distinct x as sid from unnest(coalesce(p_ids, '{}'::text[])) x),
       adv as (select a.scholar_id_number as sid from public._sdp_advanced_ids(p_school_year, p_semester) a),
       nx as (select n.school_year as y, n.semester as s from public._sdp_next_semester(p_school_year, p_semester) n)
  select d.scholar_id_number,
         coalesce(sum(d.amount) filter (where d.category = 'community_service'), 0)::integer,
         coalesce(sum(d.amount) filter (where d.category = 'community_volunteerism'), 0)::integer,
         coalesce(sum(d.amount) filter (where d.category = 'formation_program'), 0)::integer
  from public.sdp_reconsideration_debts d
  where d.scholar_id_number in (select sid from ids)
    and ((d.apply_school_year = p_school_year and d.apply_semester = p_semester and d.scholar_id_number not in (select sid from adv))
      or (d.scholar_id_number in (select sid from adv) and d.apply_school_year = (select y from nx) and d.apply_semester = (select s from nx)))
  group by d.scholar_id_number;
end;
$$;
revoke all on function public.scholars_sdp_extra_required_for(text, text, text[]) from public, anon;
grant execute on function public.scholars_sdp_extra_required_for(text, text, text[]) to authenticated;

notify pgrst, 'reload schema';

commit;
