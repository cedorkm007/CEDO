-- ─────────────────────────────────────────────────────────────
-- supabase_migration_renewal_resubmission_renewed.sql
-- SCHOLAR RENEWAL > RENEWED: "ALLOW RESUBMISSION" ON A RENEWED SCHOLAR'S SUBMITTED DOCUMENTS (study plan, letter from the dean, clearance).   Safe to run twice.   Undo: undo_renewal_resubmission_renewed.sql
-- Needs supabase_migration_renewal_allow_resubmission.sql.
--
--   * A renewed scholar's application is finished, so until now its documents could not be reopened. Now, for a RENEWED application, the Scholar Renewal evaluator or the consultation staff can open
--     a submitted or approved study plan / letter from the dean / clearance for resubmission. The document counts as returned, the scholar is told and can upload a new file;
--     the old file is deleted when the scholar uploads the new one (as in the earlier "Allow resubmission").
--   * THE APPLICATION IS NOT REVERTED: it stays "Renewed" with the same result, status, history and certificate. Nothing is re-checked or re-decided (the re-check skips finished applications).
--   * The new file waits for approval like any other: the consultation staff or the evaluator approve or return it (for a renewed application only a file that is waiting can be reviewed).
--   * Only for a renewed application and only for those three kinds. For open applications nothing changes: only the consultation staff, only for an approved document.
-- Replaces three functions (the originals are in the undo file). No table is changed. Nothing is deleted here.
-- ─────────────────────────────────────────────────────────────

begin;

do $$ begin
  if to_regprocedure('public.renewal_allow_resubmission(uuid)') is null or to_regprocedure('public.is_renewal_evaluator()') is null then
    raise exception 'STOPPED, nothing changed: run supabase_migration_renewal_allow_resubmission.sql first (in the main CEDO project).';
  end if;
end $$;

create or replace function public.renewal_allow_resubmission(p_document_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  d public.renewal_documents%rowtype;
  r public.renewal_records%rowtype;
  v_label text;
  v_renewed boolean;
begin
  if not (public.is_scholar_counseling_staff() or public.is_renewal_evaluator()) then raise exception 'Only the consultation staff can allow a resubmission.'; end if;
  select * into d from public.renewal_documents where id = p_document_id for update;
  if not found then raise exception 'That document was not found.'; end if;
  if d.kind not in ('study_plan', 'inc_letter', 'clearance') then raise exception 'A resubmission can only be allowed for the study plan, the letter from the dean or the clearance.'; end if;
  select * into r from public.renewal_records where id = d.record_id for update;
  v_renewed := r.stage = 'renewed';
  -- the evaluator may do it only for a renewed scholar; for an open application it stays with the consultation staff
  if not public.is_scholar_counseling_staff() and not v_renewed then raise exception 'Only the consultation staff can allow a resubmission.'; end if;
  if d.status <> 'accepted' and not (v_renewed and d.status = 'submitted') then raise exception 'Only an approved document can be opened for resubmission.'; end if;
  if not (public._renewal_is_active_stage(r.stage) or r.stage in ('returned', 'awaiting_documents', 'renewed')) then raise exception 'This application is closed, so its documents can no longer be changed.'; end if;
  v_label := case d.kind when 'study_plan' then 'study plan' when 'inc_letter' then 'letter from the dean' else 'clearance' end;
  update public.renewal_documents set status = 'returned',
    reviewer_comment = case when v_renewed then 'Resubmission allowed by the staff: please upload a new file. The old one is deleted when you upload it. Your renewal is not affected.'
                            else 'Resubmission allowed by the consultation staff: please upload a new file. The old one is deleted when you upload it.' end,
    reviewed_by = auth.uid(), reviewed_at = now(), resubmission_allowed_at = now(), resubmission_allowed_by = auth.uid() where id = d.id;
  perform public._renewal_log(r.id, r.stage, r.stage, 'Allowed the scholar to send the ' || v_label || ' again (' || d.file_name || ').' || case when v_renewed then ' The renewal stays as it is.' else '' end);
  perform public._notify_scholar(d.scholar_id_number, 'document_returned', 'You can send a new ' || v_label,
    case when v_renewed then 'Your ' || v_label || ' was opened for resubmission. Please upload a new file in your Renewal tile; the old one is deleted when you do. Your renewal is not affected.'
         else 'The consultation staff opened your ' || v_label || ' for resubmission. Please upload a new file in your Renewal tile; the old one is deleted when you do.' end, r.id);
  perform public._renewal_recheck(r.id);      -- does nothing for a finished (renewed) application
end;
$$;
revoke all on function public.renewal_allow_resubmission(uuid) from public, anon;
grant execute on function public.renewal_allow_resubmission(uuid) to authenticated;

-- The check made when a scholar adds a document: a renewed application accepts only the file that replaces a document opened for resubmission.
create or replace function public._renewal_documents_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_rec public.renewal_records%rowtype;
  v_required boolean;
  v_slot boolean;
begin
  select * into v_rec from public.renewal_records where id = new.record_id;
  if not found or v_rec.scholar_id_number <> new.scholar_id_number then
    raise exception 'That renewal application was not found.';
  end if;
  if new.scholar_id_number is distinct from public.current_scholar_id_number() and public.current_scholar_id_number() is not null then
    raise exception 'You can only add documents to your own application.';
  end if;
  v_slot := v_rec.stage = 'renewed' and new.kind in ('study_plan', 'inc_letter', 'clearance')
            and exists (select 1 from public.renewal_documents d where d.record_id = new.record_id and d.kind = new.kind and d.resubmission_allowed_at is not null);
  if not public._renewal_is_active_stage(v_rec.stage) and v_rec.stage not in ('returned', 'awaiting_documents') and not v_slot then
    raise exception 'This application is closed, so documents can no longer be added.';
  end if;
  -- a study plan, INC letter or clearance the evaluator has approved is final: no other file of that kind can be added
  if new.kind in ('study_plan', 'inc_letter', 'clearance')
     and exists (select 1 from public.renewal_documents d where d.record_id = new.record_id and d.kind = new.kind and d.status = 'accepted') then
    raise exception 'This document has already been approved, so no other file can be added.';
  end if;
  if new.mime_type not in ('application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'application/msword',
                           'application/vnd.openxmlformats-officedocument.wordprocessingml.document') then
    raise exception 'Only PDF, Word, JPG, PNG or WebP files can be uploaded.';
  end if;
  if new.size_bytes > 10485760 then raise exception 'Files can be at most 10 MB.'; end if;
  -- (the INC documents sent together with the application are stored under the window, before the application exists: renewal_apply with the documents sets the flag for its own transaction)
  if new.storage_path not like (new.scholar_id_number || '/' || new.record_id::text || '/' || new.kind || '/%')
     and not (coalesce(current_setting('cedo.apply_docs_ok', true), '') = 'on' and new.storage_path like (new.scholar_id_number || '/' || v_rec.window_id::text || '/inc-docs/' || new.kind || '/%')) then
    raise exception 'The file is not stored in your folder for this application.';
  end if;
  select exists (select 1 from jsonb_array_elements(coalesce(v_rec.evaluation -> 'required_documents', '[]'::jsonb)) d where d ->> 'kind' = new.kind) into v_required;
  if not v_required and not v_slot and coalesce(current_setting('cedo.apply_docs_ok', true), '') <> 'on' then
    raise exception 'That document is not needed for your case right now.';
  end if;
  -- the staff allowed a resubmission of this kind: the old file is replaced by this one (the old document is deleted; the website removes its stored file)
  delete from public.renewal_documents d where d.record_id = new.record_id and d.kind = new.kind and d.resubmission_allowed_at is not null;
  if (select count(*) from public.renewal_documents d where d.record_id = new.record_id and d.kind = new.kind) >= 3 then
    raise exception 'You can upload at most 3 files of each kind. Remove one first.';
  end if;
  return new;
end;
$$;

-- Approve or return a document. For a RENEWED application only a file that is waiting (the new one after a resubmission) can be reviewed, by the consultation staff or the evaluator.
create or replace function public.renewal_review_document(p_document_id uuid, p_approve boolean, p_comment text default '')
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  d public.renewal_documents%rowtype;
  r public.renewal_records%rowtype;
  v_label text;
begin
  select * into d from public.renewal_documents where id = p_document_id for update;
  if not found then raise exception 'That document was not found.'; end if;
  select * into r from public.renewal_records where id = d.record_id;
  -- the letter from the dean, the study plan and the clearance: the consultation staff only (and the evaluator for a renewed scholar); the prospectus (it gates nothing) stays with the evaluator
  if d.kind in ('study_plan', 'inc_letter', 'clearance') then
    if not (public.is_scholar_counseling_staff() or (r.stage = 'renewed' and public.is_renewal_evaluator())) then raise exception 'Only the consultation staff can approve or return this document.'; end if;
  elsif not public.is_renewal_evaluator() then
    raise exception 'Only the Scholar Renewal Evaluator can do this.';
  end if;
  select * into r from public.renewal_records where id = d.record_id for update;
  if not (public._renewal_is_active_stage(r.stage) or r.stage in ('returned', 'awaiting_documents')
          or (r.stage = 'renewed' and d.status = 'submitted' and d.kind in ('study_plan', 'inc_letter', 'clearance'))) then
    raise exception 'This application is closed, so its documents can no longer be reviewed.';
  end if;
  if not p_approve and char_length(btrim(coalesce(p_comment, ''))) < 5 then raise exception 'Please tell the scholar what to fix (at least 5 characters).'; end if;
  v_label := case d.kind when 'study_plan' then 'study plan' when 'inc_letter' then 'letter from the dean' when 'clearance' then 'clearance' else 'prospectus' end;
  update public.renewal_documents set status = case when p_approve then 'accepted' else 'returned' end,
    reviewer_comment = nullif(btrim(coalesce(p_comment, '')), ''), reviewed_by = auth.uid(), reviewed_at = now() where id = d.id;
  perform public._renewal_log(r.id, r.stage, r.stage, case when p_approve then 'Approved the ' else 'Returned the ' end || v_label || ' (' || d.file_name || ')'
    || case when btrim(coalesce(p_comment, '')) <> '' then ': ' || btrim(p_comment) else '.' end);
  if p_approve then
    perform public._notify_scholar(d.scholar_id_number, case when d.kind = 'study_plan' then 'study_plan_approved' when d.kind = 'inc_letter' then 'inc_letter_approved' else 'document_approved' end,
      'Your ' || v_label || ' was approved',
      'Thank you.', r.id);
  else
    perform public._notify_scholar(d.scholar_id_number, case when d.kind = 'study_plan' then 'study_plan_returned' else 'document_returned' end,
      'Your ' || v_label || ' was returned', 'The consultation staff wrote: ' || btrim(p_comment) || ' Please upload a new one. Your consultation is not affected.', r.id);
  end if;
  perform public._renewal_recheck(r.id);
  -- an approved case that was waiting for its documents is renewed when the last one is approved
  if p_approve and r.stage = 'awaiting_documents' then perform public._renewal_finish_endorsed(r.id); end if;
end;
$$;
revoke all on function public.renewal_review_document(uuid, boolean, text) from public, anon;
grant execute on function public.renewal_review_document(uuid, boolean, text) to authenticated;

notify pgrst, 'reload schema';
commit;
