-- ─────────────────────────────────────────────────────────────
-- supabase_migration_renewal_change_consultation_staff.sql
-- SCHOLAR RENEWAL: CHANGE THE CONSULTATION STAFF OF A BOOKED CONSULTATION, without returning (reverting) the application.
--
--   * The renewal evaluator picks another consultation staff member for the scholar's booked renewal consultation.
--   * The day, the time, the consultation type and the application's stage stay exactly as they are. Only the staff member changes, so the appointment moves to the
--     new staff member's calendar (they mark Attended / No-show as usual) and leaves the old one's.
--   * If the new staff member has no open time, or not enough minutes left, in that morning or afternoon, the evaluator is asked to confirm first.
--   * The scholar is notified, and the change is written in the booking history and the renewal history.
--   * No appointment is created or deleted. One log table gets one more allowed word ("staff_changed").
--
-- NEEDS: the renewal and consultation files already in use (appointments, consultation types, same day, change type). Safe to run twice.
-- Undo: undo_renewal_change_consultation_staff.sql
-- ─────────────────────────────────────────────────────────────
set lock_timeout = '5s';      -- gives up rather than waits if the site is busy: just run it again

begin;

do $$ begin
  if to_regprocedure('public._renewal_require_evaluator()') is null or to_regprocedure('public._consult_blocks(timestamptz, timestamptz)') is null
     or to_regprocedure('public._consult_half(timestamptz)') is null or to_regclass('public.counseling_booking_history') is null then
    raise exception 'STOPPED, nothing changed: run the renewal appointment and consultation type files first.';
  end if;
end $$;

alter table public.counseling_booking_history drop constraint if exists counseling_booking_history_action_check;
alter table public.counseling_booking_history add constraint counseling_booking_history_action_check
  check (action in ('booked', 'rescheduled', 'cancelled', 'no_show', 'attended', 'removed_by_staff', 'type_changed', 'staff_changed'));

-- The booked consultation of an application and the consultation staff it could be moved to (null when nothing is booked).
-- freeMinutes = minutes that staff member still has in that morning or afternoon; null = they have no open time there.
create or replace function public.renewal_consult_staff_options(p_record_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  s public.counseling_slots%rowtype;
  v_day date;
  v_half text;
begin
  perform public._renewal_require_evaluator();
  select * into s from public.counseling_slots x where x.record_id = p_record_id and x.state = 'booked' limit 1;
  if not found then return null; end if;
  v_day := (s.starts_at at time zone 'Asia/Manila')::date;
  v_half := public._consult_half(s.starts_at);
  return jsonb_build_object(
    'startsAt', s.starts_at, 'staffId', s.staff_id, 'staffName', public._staff_display_name(s.staff_id), 'minutes', coalesce(s.minutes, 10),
    'typeLabel', coalesce((select t.label from public.consultation_types t where t.key = s.consult_type), 'Consultation'),
    'staff', coalesce((
      select jsonb_agg(jsonb_build_object('staffId', c.staff_id, 'name', c.name, 'freeMinutes', c.free) order by c.free desc nulls last, c.name)
      from (
        select t.staff_id, public._staff_display_name(t.staff_id) as name,
               (select (b.capacity - b.booked)::integer
                from public._consult_blocks(v_day::timestamp at time zone 'Asia/Manila' - interval '1 day', v_day::timestamp at time zone 'Asia/Manila' + interval '2 days') b
                where b.staff_id = t.staff_id and b.day = v_day and b.half = v_half) as free
        from (select distinct a.staff_id from public.staff_account_tags a join public.users u on u.id = a.staff_id where a.tag_key = 'scholar_counseling') t
        where t.staff_id is distinct from s.staff_id
      ) c), '[]'::jsonb));
end;
$$;
revoke all on function public.renewal_consult_staff_options(uuid) from public, anon;
grant execute on function public.renewal_consult_staff_options(uuid) to authenticated;

-- Moves the booked consultation of an application to another consultation staff member.
create or replace function public.renewal_consult_change_staff(p_record_id uuid, p_staff uuid, p_force boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.renewal_records%rowtype;
  s public.counseling_slots%rowtype;
  v_day date;
  v_half text;
  v_free integer;
  v_min integer;
  v_old text;
  v_new text;
  v_who text;
begin
  perform public._renewal_require_evaluator();
  perform pg_advisory_xact_lock(731001);      -- the same lock booking uses, so the minutes cannot be taken in between
  select * into r from public.renewal_records where id = p_record_id for update;
  if not found then raise exception 'That application was not found.'; end if;
  select * into s from public.counseling_slots x where x.record_id = r.id and x.state = 'booked' limit 1 for update;
  if not found then raise exception 'There is no booked consultation to change (it may have been marked or cancelled).'; end if;
  if p_staff is null or not exists (select 1 from public.staff_account_tags a join public.users u on u.id = a.staff_id where a.staff_id = p_staff and a.tag_key = 'scholar_counseling') then
    raise exception 'Choose a consultation staff member.';
  end if;
  if p_staff = s.staff_id then return jsonb_build_object('ok', true, 'unchanged', true); end if;

  v_day := (s.starts_at at time zone 'Asia/Manila')::date;
  v_half := public._consult_half(s.starts_at);
  v_min := coalesce(s.minutes, 10);
  select (b.capacity - b.booked)::integer into v_free
  from public._consult_blocks(v_day::timestamp at time zone 'Asia/Manila' - interval '1 day', v_day::timestamp at time zone 'Asia/Manila' + interval '2 days') b
  where b.staff_id = p_staff and b.day = v_day and b.half = v_half;
  if (v_free is null or v_free < v_min) and not coalesce(p_force, false) then
    return jsonb_build_object('ok', false, 'needsConfirm', true, 'freeMinutes', v_free, 'minutes', v_min);
  end if;

  v_old := public._staff_display_name(s.staff_id);
  v_new := public._staff_display_name(p_staff);
  v_who := public._actor_name();
  -- availability_id (older bookings only) belonged to the old staff member's time, so it is cleared
  update public.counseling_slots set staff_id = p_staff, availability_id = null where id = s.id;
  perform public._booking_log(r.id, r.scholar_id_number, s.starts_at, p_staff, 'staff_changed', 'From ' || v_old || ' to ' || v_new);
  perform public._renewal_log(r.id, r.stage, r.stage, v_who || ' changed the consultation staff for ' || public._manila_slot_text(s.starts_at) || ' from ' || v_old || ' to ' || v_new || '.', v_who);
  perform public._notify_scholar(r.scholar_id_number, 'booking_confirmed', 'Your consultation staff was changed',
    'Your consultation on ' || public._manila_slot_text(s.starts_at) || ' is now with ' || v_new || ' (it was ' || v_old || '). The day and time stay the same.', r.id);
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.renewal_consult_change_staff(uuid, uuid, boolean) from public, anon;
grant execute on function public.renewal_consult_change_staff(uuid, uuid, boolean) to authenticated;

notify pgrst, 'reload schema';
commit;
