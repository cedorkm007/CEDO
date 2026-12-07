-- ─────────────────────────────────────────────────────────────
-- supabase_migration_consultation_auto_no_show.sql
-- CONSULTATION: NO-SHOW IS MARKED BY ITSELF.   Safe to run twice.   Undo (turns the automation off): undo_consultation_auto_no_show.sql
--
--   * A booking that is not marked Attended when its schedule ends becomes No-show: morning bookings at 12:00 noon, afternoon bookings at 5:00 PM
--     (Philippine time; a booking made for late in the day gets at least 1 hour after its start). A job checks every 5 minutes.
--   * It does the same as pressing "No-show": the scholar can book again, is notified, and the history says it was marked automatically.
--   * A booking is LEFT ALONE when the scholar evidently came that day: they have a Daily Record dated that day, or another appointment that day is marked Attended
--     (for example two bookings for the same visit). Staff mark such a booking by hand.
--   * A wrong automatic No-show can be corrected: the consultation staff member presses "They did attend", which marks it Attended.
--   * OLD BOOKINGS: running this file marks the past bookings nobody marked as No-show WITHOUT notifying anyone. See them first with
--     check_consultation_auto_no_show_readonly.sql.
-- Adds one column (counseling_slots.auto_no_show), two functions and one scheduled job; replaces counseling_mark_slot. Deletes nothing.
-- ─────────────────────────────────────────────────────────────
set lock_timeout = '5s';      -- gives up rather than waits if the site is busy: just run it again

begin;

do $$ begin
  if to_regprocedure('public.counseling_mark_slot(uuid,text)') is null or to_regprocedure('public._counseling_prefill(uuid)') is null or to_regprocedure('public._consult_half(timestamptz)') is null then
    raise exception 'STOPPED, nothing changed: run the consultation types and referral-by-reason files first.';
  end if;
end $$;

-- true = the No-show on this appointment was set by the system, so it may still be corrected to Attended.
alter table public.counseling_slots add column if not exists auto_no_show boolean not null default false;

-- When an unmarked booking counts as missed.
create or replace function public._consult_no_show_due(p_starts timestamptz)
returns timestamptz
language sql
stable
as $$
  select greatest(
    (((p_starts at time zone 'Asia/Manila')::date)::timestamp + case when public._consult_half(p_starts) = 'AM' then interval '12 hours' else interval '17 hours' end) at time zone 'Asia/Manila',
    p_starts + interval '1 hour');
$$;
revoke all on function public._consult_no_show_due(timestamptz) from public, anon, authenticated;

-- Marks every booking whose schedule has ended. Called by the scheduled job only (nobody signed in can call it).
create or replace function public.consultation_auto_no_show(p_notify boolean default true)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  s record;
  r public.renewal_records%rowtype;
  v_count integer := 0;
  v_when text;
begin
  for s in
    select x.id, x.record_id, x.referral_id, x.scholar_id_number, x.staff_id, x.starts_at
    from public.counseling_slots x
    where x.state = 'booked' and x.scholar_id_number is not null and x.starts_at < now() and public._consult_no_show_due(x.starts_at) <= now()
      and not exists (select 1 from public.scholar_counseling_records c
                      where c.scholar_id_number = x.scholar_id_number and c.date_visited = (x.starts_at at time zone 'Asia/Manila')::date)
      and not exists (select 1 from public.counseling_slots o
                      where o.scholar_id_number = x.scholar_id_number and o.state = 'attended' and (o.starts_at at time zone 'Asia/Manila')::date = (x.starts_at at time zone 'Asia/Manila')::date)
    order by x.starts_at
    for update of x skip locked
  loop
    v_when := public._manila_slot_text(s.starts_at);
    update public.counseling_slots set state = 'no_show', auto_no_show = true, marked_by = null, marked_at = now() where id = s.id;
    perform public._booking_log(s.record_id, s.scholar_id_number, s.starts_at, s.staff_id, 'no_show', 'Marked automatically: not marked Attended when the schedule ended');

    if s.record_id is not null then
      update public.renewal_records
        set no_show_flag = case when consultation_done_at is null then true else no_show_flag end, no_show_count = no_show_count + 1, updated_at = now()
        where id = s.record_id
        returning * into r;
      if found then
        perform public._renewal_log(r.id, r.stage, r.stage, 'No-show for the consultation on ' || v_when || ' (marked automatically).');
      end if;
    elsif s.referral_id is not null then
      update public.scholar_counseling_referrals set status = 'awaiting_booking', referred_to = null, updated_at = now() where id = s.referral_id and status = 'booked';
    end if;

    if p_notify then
      perform public._notify_scholar(s.scholar_id_number, 'no_show', 'You missed your consultation',
        'Our record shows you did not come to your consultation on ' || v_when || '. Please choose a new time from your '
          || case when s.record_id is not null then 'Renewal' else 'Consultation' end || ' tile. If you did come, please tell the CEDO office.', s.record_id);
    end if;
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;
revoke all on function public.consultation_auto_no_show(boolean) from public, anon, authenticated;

-- Attended / No-show by hand, as before, plus: an AUTOMATIC No-show can be corrected to Attended.
create or replace function public.counseling_mark_slot(p_slot_id uuid, p_outcome text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  s public.counseling_slots%rowtype;
  r public.renewal_records%rowtype;
  v_fix boolean := false;
  v_note text := '';
  v_next timestamptz;
  v_extra jsonb;
begin
  perform public._require_counseling_staff();
  if p_outcome not in ('attended', 'no_show') then raise exception 'Choose Attended or No-show.'; end if;
  select * into s from public.counseling_slots where id = p_slot_id and staff_id = auth.uid() for update;
  if not found then raise exception 'That appointment was not found.'; end if;
  if s.state = 'no_show' and s.auto_no_show and p_outcome = 'attended' then
    v_fix := true; v_note := 'Corrected: the automatic No-show was wrong';
  elsif s.state <> 'booked' then
    raise exception 'This slot is not booked (it is %).', s.state;
  end if;
  if p_outcome = 'no_show' and s.starts_at > now() then raise exception 'A no-show can only be marked after the slot has started.'; end if;

  -- a corrected scholar may already have booked another time: it stays, and the staff member is told about it
  if v_fix then
    select min(x.starts_at) into v_next from public.counseling_slots x
    where x.scholar_id_number = s.scholar_id_number and x.state = 'booked' and x.record_id is not distinct from s.record_id and x.referral_id is not distinct from s.referral_id;
  end if;
  v_extra := jsonb_build_object('ok', true, 'corrected', v_fix, 'next_booking', v_next);

  update public.counseling_slots set state = p_outcome, auto_no_show = false, marked_by = auth.uid(), marked_at = now() where id = s.id;
  perform public._booking_log(s.record_id, s.scholar_id_number, s.starts_at, s.staff_id, p_outcome, v_note);

  if s.record_id is null then
    -- a consultation that came from a referral, or one the scholar booked on their own
    if p_outcome = 'no_show' then
      update public.scholar_counseling_referrals set status = 'awaiting_booking', referred_to = null, updated_at = now() where id = s.referral_id and status = 'booked';
      perform public._notify_scholar(s.scholar_id_number, 'no_show', 'You missed your consultation',
        'You did not come to your consultation on ' || public._manila_slot_text(s.starts_at) || '. Please choose a new day and morning or afternoon in your Consultation tile.', null);
      return jsonb_build_object('ok', true, 'outcome', 'no_show');
    end if;
    update public.scholar_counseling_referrals set status = 'pending', referred_to = s.staff_id, updated_at = now()
    where id = s.referral_id and (status = 'booked' or (v_fix and status = 'awaiting_booking'));
  else
    select * into r from public.renewal_records where id = s.record_id for update;
    if p_outcome = 'no_show' then
      update public.renewal_records set no_show_flag = true, no_show_count = no_show_count + 1, updated_at = now() where id = r.id;
      perform public._renewal_log(r.id, r.stage, r.stage, 'No-show for the consultation on ' || public._manila_slot_text(s.starts_at) || '. The scholar must book a new slot.');
      perform public._notify_scholar(s.scholar_id_number, 'no_show', 'You missed your consultation',
        'You did not come to your consultation on ' || public._manila_slot_text(s.starts_at) || '. Please book a new time from your Renewal tile.', r.id);
      return jsonb_build_object('ok', true, 'outcome', 'no_show');
    end if;
    update public.renewal_records
      set consultation_done_at = coalesce(consultation_done_at, now()), no_show_flag = false,
          no_show_count = case when v_fix then greatest(0, no_show_count - 1) else no_show_count end, updated_at = now()
      where id = r.id;
    perform public._renewal_log(r.id, r.stage, r.stage, 'Consultation attended on ' || public._manila_slot_text(s.starts_at) || case when v_fix then ' (the automatic No-show was corrected).' else '.' end);
    perform public._renewal_recheck(r.id);
  end if;

  if v_fix then
    perform public._notify_scholar(s.scholar_id_number, 'no_show_corrected', 'Your consultation record was corrected',
      'You are now recorded as having attended your consultation on ' || public._manila_slot_text(s.starts_at) || '.', s.record_id);
  end if;
  return public._counseling_prefill(s.id) || v_extra || jsonb_build_object('outcome', 'attended');
end;
$$;
revoke all on function public.counseling_mark_slot(uuid, text) from public, anon;
grant execute on function public.counseling_mark_slot(uuid, text) to authenticated;

-- Old bookings nobody marked: No-show, with no message to anyone.
select public.consultation_auto_no_show(false);

-- From now on: every 5 minutes.
do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('consultation-auto-no-show', '*/5 * * * *', 'select public.consultation_auto_no_show()');
  end if;
end $$;

commit;

notify pgrst, 'reload schema';

-- The result shown after running:
select case when exists (select 1 from pg_extension where extname = 'pg_cron')
            then 'Done. Automatic No-show is ON (checked every 5 minutes).'
            else 'Saved, but automatic No-show is OFF: the scheduler (pg_cron) is not enabled. Enable pg_cron under Database > Extensions, then run this file again.' end as result,
       (select count(*) from public.counseling_slots where auto_no_show) as marked_automatically_so_far;
