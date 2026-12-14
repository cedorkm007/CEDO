-- ─────────────────────────────────────────────────────────────
-- supabase_migration_renewal_direct_renew.sql
-- Scholar Renewal > Scholar tagging: RENEW NOW, without the renewal process. it.admin1 and the accounts it appoints (the same ones who may tag) type Scholar IDs, choose the renewal term and renew them
-- at once: no application, no grades check, no SDP check, no consultation, no documents. The scholarship STATUS STAYS what it is.
--   • First a CHECK (nothing is changed): who will be renewed, who is already renewed, who is not found and who is skipped, and why.
--   • A scholar with an application in progress has that application finished as Renewed: its open INC items are closed, entered grades and an SDP request that wait for approval are closed, a booked
--     consultation that has not happened yet is cancelled (the consultation staff are told), and a temporary INC probation is lifted.
--   • SKIPPED: Removed or On leave scholars; a case where a status was already endorsed or decided (finish it from the application, so the decision is not lost); a scholar who is not part of the
--     term's renewal window.
-- A mistake can be reverted by the Scholar Renewal Evaluator with "Revert application" on the renewal.
-- Needs the renewal files already run (including scholar tagging). Nothing existing is changed by running this file. Safe to run twice.   Undo: undo_renewal_direct_renew.sql
-- ─────────────────────────────────────────────────────────────

begin;

do $$
begin
  if to_regprocedure('public.can_tag_renewed_scholars()') is null or to_regprocedure('public._renewal_window_has_scholar(uuid,text)') is null or to_regprocedure('public._booking_log(uuid,text,timestamptz,uuid,text,text)') is null then
    raise exception 'STOPPED, nothing changed: run the scholar tagging and the several-windows renewal files first (supabase_migration_renewal_tagged_scholars.sql, supabase_migration_renewal_multi_windows_*.sql).';
  end if;
end $$;

-- p_check_only = true (the default): only says what would happen. Returns {scholars: [{id, name, school, status, application}], already: [{id, name}], not_found: [text], skipped: [{id, name, reason}]};
-- "scholars" are the ones that will be (check) or were (real run) renewed; "application" is the step of an application that was in progress, or null.
create or replace function public.renewal_direct_renew(p_school_year text, p_term text, p_ids text[], p_remarks text default '', p_check_only boolean default true)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_label text;
  v_term_label text;
  v_note text;
  v_remarks text := left(btrim(coalesce(p_remarks, '')), 500);
  v_check boolean := coalesce(p_check_only, true);
  v_id text;
  v_s public.scholars%rowtype;
  v_rec public.renewal_records%rowtype;
  v_found boolean;
  v_window uuid;
  v_basis record;
  v_status text;
  v_name text;
  v_old_stage text;
  v_slot record;
  v_slots integer;
  v_done jsonb := '[]'::jsonb;
  v_already jsonb := '[]'::jsonb;
  v_not_found jsonb := '[]'::jsonb;
  v_skipped jsonb := '[]'::jsonb;
begin
  if not public.can_tag_renewed_scholars() then raise exception 'Only it.admin1 and the accounts it.admin1 appoints can renew scholars directly.'; end if;
  if coalesce(btrim(p_school_year), '') = '' or coalesce(btrim(p_term), '') = '' then raise exception 'Choose the renewal term first.'; end if;
  if not exists (select 1 from public.renewal_windows w where w.school_year = p_school_year and w.term = p_term) then raise exception 'There is no renewal window for that term.'; end if;
  if p_ids is null or coalesce(array_length(p_ids, 1), 0) = 0 then raise exception 'Enter at least one Scholar ID.'; end if;
  if array_length(p_ids, 1) > 500 then raise exception 'At most 500 Scholar IDs at a time for direct renewal.'; end if;
  v_label := coalesce(public._actor_name(), 'Staff');
  v_term_label := public._renewal_term_label(p_school_year, p_term);
  v_note := 'Renewed directly (without the renewal process) by ' || v_label || '.' || case when v_remarks <> '' then ' ' || v_remarks else '' end;
  select * into v_basis from public._renewal_basis(p_school_year, p_term);

  for v_id in select distinct on (upper(btrim(x))) btrim(x) from unnest(p_ids) x where btrim(coalesce(x, '')) <> '' loop
    select * into v_s from public.scholars where upper(scholar_id_number) = upper(v_id);
    if not found then v_not_found := v_not_found || to_jsonb(v_id); continue; end if;
    v_name := btrim(v_s.last_name || ', ' || v_s.first_name || ' ' || coalesce(v_s.middle_name, ''));
    begin      -- one scholar that cannot be renewed never stops the others
      if v_s.status in ('Removed', 'On leave') then
        v_skipped := v_skipped || jsonb_build_object('id', v_s.scholar_id_number, 'name', v_name, 'reason', 'the scholar is ' || v_s.status); continue;
      end if;
      select * into v_rec from public.renewal_records where scholar_id_number = v_s.scholar_id_number and school_year = p_school_year and term = p_term for update;
      v_found := found;
      v_window := null;
      if v_found then
        if v_rec.stage = 'renewed' then v_already := v_already || jsonb_build_object('id', v_s.scholar_id_number, 'name', v_name); continue; end if;
        if v_rec.stage = 'removed' then v_skipped := v_skipped || jsonb_build_object('id', v_s.scholar_id_number, 'name', v_name, 'reason', 'this renewal ended as Removed'); continue; end if;
        if v_rec.division_head_decision is not null or v_rec.stage in ('reconsidered', 'division_head_approved', 'awaiting_documents', 'endorsed_for_approval', 'endorsed_division_head')
           or exists (select 1 from public.scholar_counseling_referrals f where f.renewal_record_id = v_rec.id and f.status = 'forwarded_to_division_head') then
          v_skipped := v_skipped || jsonb_build_object('id', v_s.scholar_id_number, 'name', v_name, 'reason', 'a status was already endorsed or decided: finish it from the application'); continue;
        end if;
      else
        select w.id into v_window from public.renewal_windows w
          where w.school_year = p_school_year and w.term = p_term and public._renewal_window_has_scholar(w.id, v_s.scholar_id_number)
          order by (w.testers is not null) desc limit 1;
        if v_window is null then v_skipped := v_skipped || jsonb_build_object('id', v_s.scholar_id_number, 'name', v_name, 'reason', 'not part of this term''s renewal window'); continue; end if;
      end if;

      if not v_check then
        v_slots := 0;
        if not v_found then
          v_old_stage := null;
          insert into public.renewal_records (scholar_id_number, school_year, term, window_id, stage, basis_school_year, basis_term, confirmed_school, confirmed_program, confirmed_year_level, rule_code, rule_text)
          values (v_s.scholar_id_number, p_school_year, p_term, v_window, 'submitted', v_basis.basis_school_year, v_basis.basis_term, v_s.school, v_s.course, v_s.year_level,
                  'DIRECT', 'Renewed directly: grades, SDP and consultation were not checked.')
          returning * into v_rec;
        else
          v_old_stage := v_rec.stage;
          -- a temporary INC probation that this application placed would never be followed up once it is renewed, so it is lifted
          if v_rec.temp_probation then
            if v_s.status = 'Probationary' then
              perform public._renewal_set_status(v_s.scholar_id_number, coalesce(v_rec.temp_previous_status, 'Regular'), false, 'Temporary INC probation lifted: renewed directly for ' || v_term_label || '.');
            end if;
            update public.renewal_records set temp_probation = false where id = v_rec.id;
          end if;
          update public.renewal_inc_items set state = 'decided', decision = 'renewed_directly', decision_reason = v_note, decided_by = auth.uid(), decided_at = now(), updated_at = now()
            where record_id = v_rec.id and state = 'open';
          update public.renewal_self_grade_submissions set status = 'superseded' where record_id = v_rec.id and status in ('pending', 'returned');
          update public.sdp_reconsideration_requests set status = 'not_needed', decided_by = auth.uid(), decided_by_label = v_label, decided_at = now(), decision_note = v_note
            where record_id = v_rec.id and status = 'pending';
          for v_slot in select id, starts_at, staff_id from public.counseling_slots where record_id = v_rec.id and state = 'booked' and starts_at > now() for update loop
            update public.counseling_slots set state = 'open', record_id = null, scholar_id_number = null, booked_at = null where id = v_slot.id;
            perform public._booking_log(v_rec.id, v_s.scholar_id_number, v_slot.starts_at, v_slot.staff_id, 'cancelled', 'Cancelled: the scholar was renewed directly.');
            v_slots := v_slots + 1;
          end loop;
        end if;

        select s.status into v_status from public.scholars s where s.scholar_id_number = v_s.scholar_id_number;
        update public.renewal_records set stage = 'renewed',
          result = case v_status when 'Probationary' then 'renewed_probationary' when 'Reconsidered' then 'reconsidered' else 'renewed' end,
          consultation_required = false, late_decision = case when late_decision = 'pending' then 'accepted' else late_decision end, confirmed_at = now(), confirmed_by = auth.uid(), evaluator_comment = v_note, updated_at = now()
        where id = v_rec.id;
        perform public._renewal_log(v_rec.id, coalesce(v_old_stage, 'submitted'), 'renewed', v_note, v_label);
        perform public._notify_scholar(v_s.scholar_id_number, 'renewal_confirmed', 'Your renewal is confirmed',
          'You are renewed for ' || v_term_label || '. Your Certificate of Scholarship Renewal will be available here once certificates are switched on.'
          || case when v_slots > 0 then ' The consultation you booked for this renewal is cancelled.' else '' end, v_rec.id);
        perform public._renewal_scholar_list_refresh_one(v_s.scholar_id_number, p_school_year, p_term);
      end if;

      -- (for an application that was in progress, v_rec still holds the row as it was, so "application" says which step it was at)
      v_done := v_done || jsonb_build_object('id', v_s.scholar_id_number, 'name', v_name, 'school', v_s.school, 'status', v_s.status,
        'application', case when v_found then public._renewal_stage_title(v_rec.stage) end);
    exception when others then
      v_skipped := v_skipped || jsonb_build_object('id', v_s.scholar_id_number, 'name', v_name, 'reason', sqlerrm);
    end;
  end loop;
  return jsonb_build_object('scholars', v_done, 'already', v_already, 'not_found', v_not_found, 'skipped', v_skipped);
end;
$$;
revoke all on function public.renewal_direct_renew(text, text, text[], text, boolean) from public, anon;
grant execute on function public.renewal_direct_renew(text, text, text[], text, boolean) to authenticated;

notify pgrst, 'reload schema';

commit;
