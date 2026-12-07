-- ─────────────────────────────────────────────────────────────
-- supabase_migration_consultation_change_type.sql
-- CHANGE THE TYPE OF A CONSULTATION APPOINTMENT OR REFERRAL (staff side).   Safe to run twice.   Undo: undo_consultation_change_type.sql
--
--   * Consultation staff and the Scholar Renewal evaluator can change the type of a booked appointment that has not been marked yet,
--     and the reason of a referral that is still waiting for, or has, its booking.
--   * The appointment keeps its day, morning/afternoon and staff member; only the type and its minutes change.
--     If the new type needs more minutes than are left, the person is asked to confirm first.
--   * The scholar is notified, and the change is noted in the booking history.
--   * No appointment is created or deleted. One log table gets one more allowed word ("type_changed").
-- Needs the consultation type files and the referral-by-reason files.
-- ─────────────────────────────────────────────────────────────
set lock_timeout = '5s';      -- gives up rather than waits if the site is busy: just run it again

begin;

do $$ begin
  if to_regclass('public.consultation_types') is null or to_regprocedure('public.consultation_referral_enabled()') is null then
    raise exception 'STOPPED, nothing changed: run the consultation types and referral-by-reason files first.';
  end if;
end $$;

alter table public.counseling_booking_history drop constraint if exists counseling_booking_history_action_check;
alter table public.counseling_booking_history add constraint counseling_booking_history_action_check
  check (action in ('booked', 'rescheduled', 'cancelled', 'no_show', 'attended', 'removed_by_staff', 'type_changed', 'staff_changed'));      -- 'staff_changed' belongs to the change-consultation-staff file; listed here too so running this file again never fails

create or replace function public._consult_can_change_type()
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_scholar_counseling_staff() or public.is_renewal_evaluator();
$$;
revoke all on function public._consult_can_change_type() from public, anon, authenticated;

-- What can be changed, for one appointment, one referral, or one renewal application (its booking and the scholar's open referral).
create or replace function public.consultation_type_info(p_record_id uuid default null, p_slot_id uuid default null, p_referral_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_scholar text; v_items jsonb;
begin
  if not public._consult_can_change_type() then raise exception 'Not authorized.'; end if;
  if p_record_id is not null then select r.scholar_id_number into v_scholar from public.renewal_records r where r.id = p_record_id; end if;

  with slots as (
    select s.id as slot_id, s.referral_id, s.consult_type as type_key, s.minutes, s.starts_at, s.staff_id
    from public.counseling_slots s
    where s.state = 'booked' and (
      (p_slot_id is not null and s.id = p_slot_id)
      or (p_referral_id is not null and s.referral_id = p_referral_id)
      or (p_record_id is not null and s.record_id = p_record_id)
      or (p_record_id is not null and s.referral_id in (select f.id from public.scholar_counseling_referrals f where f.scholar_id_number = v_scholar and f.status in ('awaiting_booking', 'booked'))))
  ), waiting as (
    -- a referral the scholar has not booked yet
    select null::uuid as slot_id, f.id as referral_id, f.reason as type_key, null::integer as minutes, null::timestamptz as starts_at, null::uuid as staff_id
    from public.scholar_counseling_referrals f
    where f.reason is not null and f.status = 'awaiting_booking' and p_slot_id is null and (
      (p_referral_id is not null and f.id = p_referral_id) or (p_record_id is not null and f.scholar_id_number = v_scholar))
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'slotId', x.slot_id, 'referralId', x.referral_id, 'typeKey', x.type_key,
    'typeLabel', coalesce((select t.label from public.consultation_types t where t.key = x.type_key), 'Consultation'),
    'minutes', coalesce(x.minutes, (select t.minutes from public.consultation_types t where t.key = x.type_key)),
    'startsAt', x.starts_at, 'staffName', case when x.staff_id is null then null else public._staff_display_name(x.staff_id) end
  ) order by x.starts_at nulls last), '[]'::jsonb)
  into v_items
  from (select * from slots union all select * from waiting) x;

  return jsonb_build_object('items', v_items, 'types',
    (select coalesce(jsonb_agg(jsonb_build_object('key', t.key, 'label', t.label, 'minutes', t.minutes) order by t.sort), '[]'::jsonb) from public.consultation_types t where t.active));
end; $$;
revoke all on function public.consultation_type_info(uuid, uuid, uuid) from public, anon;
grant execute on function public.consultation_type_info(uuid, uuid, uuid) to authenticated;

create or replace function public.consultation_change_type(p_type text, p_slot_id uuid default null, p_referral_id uuid default null, p_force boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_type public.consultation_types%rowtype;
  s public.counseling_slots%rowtype;
  f public.scholar_counseling_referrals%rowtype;
  v_old_key text; v_old_label text; v_day date; v_half text; v_left integer; v_over integer; v_who text; v_scholar text;
begin
  if not public._consult_can_change_type() then raise exception 'Not authorized.'; end if;
  select * into v_type from public.consultation_types t where t.key = p_type and t.active;
  if not found then raise exception 'Choose the type of consultation.'; end if;
  if p_slot_id is null and p_referral_id is null then raise exception 'Choose the appointment or referral to change.'; end if;
  perform pg_advisory_xact_lock(731001);      -- the same lock booking uses, so the minutes cannot be taken in between

  if p_slot_id is not null then
    select * into s from public.counseling_slots x where x.id = p_slot_id for update;
    if not found or s.state <> 'booked' then raise exception 'Only an appointment that is still booked (not yet marked) can be changed.'; end if;
    if s.referral_id is not null then select * into f from public.scholar_counseling_referrals x where x.id = s.referral_id for update; end if;
  else
    select * into f from public.scholar_counseling_referrals x where x.id = p_referral_id for update;
    if not found or f.status not in ('awaiting_booking', 'booked') then raise exception 'This referral can no longer be changed.'; end if;
    select * into s from public.counseling_slots x where x.referral_id = f.id and x.state = 'booked' order by x.booked_at desc limit 1 for update;
  end if;

  v_old_key := coalesce(s.consult_type, f.reason);
  if v_old_key is not distinct from v_type.key then return jsonb_build_object('ok', true, 'unchanged', true); end if;
  v_old_label := coalesce((select t.label from public.consultation_types t where t.key = v_old_key), 'Consultation');

  if s.id is not null then
    -- minutes left for this staff member in that morning or afternoon, counting this appointment's own minutes as free
    v_day := (s.starts_at at time zone 'Asia/Manila')::date;
    v_half := public._consult_half(s.starts_at);
    select b.capacity - b.booked + coalesce(s.minutes, 10) into v_left
    from public._consult_blocks(v_day::timestamp at time zone 'Asia/Manila' - interval '1 day', v_day::timestamp at time zone 'Asia/Manila' + interval '2 days') b
    where b.staff_id = s.staff_id and b.day = v_day and b.half = v_half;
    v_over := v_type.minutes - coalesce(v_left, coalesce(s.minutes, 10));
    if v_over > 0 and v_type.minutes > coalesce(s.minutes, 10) and not coalesce(p_force, false) then
      return jsonb_build_object('ok', false, 'needsConfirm', true, 'over', v_over);
    end if;
    update public.counseling_slots set consult_type = v_type.key, minutes = v_type.minutes, ends_at = starts_at + make_interval(mins => v_type.minutes) where id = s.id;
  end if;
  if f.id is not null then update public.scholar_counseling_referrals set reason = v_type.key, updated_at = now() where id = f.id; end if;

  v_scholar := coalesce(s.scholar_id_number, f.scholar_id_number);
  v_who := public._actor_name();
  if s.id is not null then
    perform public._booking_log(s.record_id, v_scholar, s.starts_at, s.staff_id, 'type_changed', 'From ' || v_old_label || ' to ' || v_type.label);
    if s.record_id is not null then
      perform public._renewal_log(s.record_id, r.stage, r.stage, v_who || ' changed the consultation type from ' || v_old_label || ' to ' || v_type.label || '.', v_who)
      from public.renewal_records r where r.id = s.record_id;
    end if;
  end if;
  if v_scholar is not null then
    perform public._notify_scholar(v_scholar, case when s.id is not null then 'booking_confirmed' else 'progress' end, 'Your consultation type was changed',
      case when s.id is not null then 'Your consultation on ' || public._manila_slot_text(s.starts_at) || ' is now for: ' || v_type.label || ' (it was ' || v_old_label || '). The day and time of day stay the same.'
           else 'The reason for your consultation referral is now: ' || v_type.label || ' (it was ' || v_old_label || ').' end, s.record_id);
  end if;
  return jsonb_build_object('ok', true);
end; $$;
revoke all on function public.consultation_change_type(text, uuid, uuid, boolean) from public, anon;
grant execute on function public.consultation_change_type(text, uuid, uuid, boolean) to authenticated;

notify pgrst, 'reload schema';
commit;
