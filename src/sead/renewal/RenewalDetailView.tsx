import { useCallback, useEffect, useState } from "react";
import { EnteredGwaLine } from "@/app/components/EnteredGwaLine";
import { useLiveReload } from "@/lib/liveUpdates";
import { ArrowLeft, CheckCircle2, Loader2, Paperclip, ShieldCheck, XCircle } from "lucide-react";
import { RenewalStageBadge } from "@/app/components/RenewalStageBadge";
import { DIVISION_HEAD_DECISION_LABEL, DOC_LABEL, DOC_NEEDS_APPROVAL, daysLeftText, daysUntil, formatDateTime, formatDay, formatSlot, sdpLackingText, sdpReconsiderationStatusText, termLabelOf, type DivisionHeadDecision, approveEndorsementLabel } from "@/lib/renewal";
import {
  confirmRenewal, decideLateApplication, endorseRenewal, fetchRenewalConsultationSummary, fetchRenewalDetail, fetchRenewalSdpAfter, type RenewalConsultationNote, getStaffRenewalDocumentUrl, returnRenewal, revertRenewalApplication, reviewDocument, type DetailDocument, type RenewalDetail,
} from "../renewalApi";
import { ReasonDialog } from "./ReasonDialog";
import { tagSummaryText } from "@/lib/tempProbation";
import { Thumb } from "./RenewalEnteredGradesTab";
import { fetchRecordEnteredGrades, type RecordEnteredGrades } from "../enteredGradesApi";
import { RenewalCsrSection } from "./RenewalCsrSection";
import { confirmDivisionHeadDecision, fetchDivisionHeadStatus, sendToDivisionHead, type DivisionHeadStatus } from "../divisionHeadApi";
import { allowResubmission, approveEndorsement, fetchTerminationSignatories, returnEndorsement, type TerminationSignatory } from "../consultRenewalApi";
import { ConsultationTypeEditor } from "../appointments/ConsultationTypeEditor";
import { ConsultationStaffEditor } from "../appointments/ConsultationStaffEditor";
import { downloadRenewalRemovalForm } from "@/lib/removalFormApi";
import { statusLine } from "@/lib/academicScreen";
import { fetchStatusOf, type ScholarStatusInfo } from "../academicScreenApi";

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border border-[#e6ecf5] bg-white">
      <h3 className="border-b border-[#e6ecf5] px-4 py-2.5 text-[15px] font-bold text-[#062444]">{title}</h3>
      <div className="px-4 py-3 text-[14px] text-slate-800">{children}</div>
    </section>
  );
}

/** One scholar's renewal for one term: the application, the documents, the SDP result, the grades with failed/INC subjects, probation history, and the rule that was applied. The evaluator's actions are at the top. */
export function RenewalDetailView({ recordId, canAct, canReviewDocuments = false, onBack, onChanged }: { recordId: string; canAct: boolean; /** The Renewal Documents Approver: only the approver approves or returns the study plan, INC letter and clearance. */ canReviewDocuments?: boolean; onBack: () => void; onChanged: () => void }) {
  const [detail, setDetail] = useState<RenewalDetail | null>(null);
  const [sdpAfter, setSdpAfter] = useState<Awaited<ReturnType<typeof fetchRenewalSdpAfter>>>(null);
  const [consults, setConsults] = useState<RenewalConsultationNote[]>([]);      // what the consultation staff recorded after each consultation of this renewal
  const [entered, setEntered] = useState<RecordEnteredGrades | null>(null);      // the approved grades the scholar entered, with their screenshots (only while those are the grades that count)
  const [error, setError] = useState("");
  const [dialog, setDialog] = useState<"confirm" | "confirmReconsidered" | "sendDivisionHead" | "endorse" | "approveEndorsement" | "returnEndorsement" | "return" | "revert" | "accept" | "decline" | null>(null);
  const [dh, setDh] = useState<DivisionHeadStatus | null>(null);
  const [acad, setAcad] = useState<ScholarStatusInfo | null>(null);      // the scholar's academic status and the passing GWA used for it
  const [fileError, setFileError] = useState("");
  const [busyDoc, setBusyDoc] = useState("");
  const [reviewing, setReviewing] = useState<{ doc: DetailDocument; approve: boolean } | null>(null);
  const [signatories, setSignatories] = useState<TerminationSignatory[] | null>(null);      // who can sign the termination form of a removal (the list the evaluator chooses from)
  const [chosenSignatory, setChosenSignatory] = useState("");
  const [formBusy, setFormBusy] = useState(false);
  const [chosenStatus, setChosenStatus] = useState<"Regular" | "Probationary" | null>(null);      // the status the evaluator picks when approving a one-failed-subject endorsement

  const load = useCallback(async () => {
    const r = await fetchRenewalDetail(recordId);
    setSdpAfter(r.ok && r.detail.record.stage === "renewed" ? await fetchRenewalSdpAfter(recordId) : null);
    if (r.ok) {
      setDetail(r.detail); setError("");
      void fetchRenewalConsultationSummary(recordId).then(setConsults);
      void fetchStatusOf([r.detail.scholar.scholarIdNumber]).then(m => setAcad(m.get(r.detail.scholar.scholarIdNumber) ?? null));
      setEntered(r.detail.evaluation?.grades?.self_reported ? await fetchRecordEnteredGrades(recordId) : null);
      setDh(["endorsed_division_head", "needs_consultation_division_head", "ready_to_endorse", "reconsidered", "removed", "renewed"].includes(r.detail.record.stage) ? await fetchDivisionHeadStatus(recordId) : null);
    } else setError(r.error);
  }, [recordId]);
  useEffect(() => { setDetail(null); void load(); }, [load]);
  const endorsedRemoval = detail?.record.endorsedStatus === "Removed";
  useEffect(() => {      // approving a Removed endorsement: read the list of who can sign the termination form
    if (dialog !== "approveEndorsement" || !endorsedRemoval) return;
    let live = true; setSignatories(null); setChosenSignatory("");
    void fetchTerminationSignatories().then(x => { if (live) setSignatories(x.ok ? x.options : []); });
    return () => { live = false; };
  }, [dialog, endorsedRemoval]);
  useLiveReload(load);

  async function openFile(path: string) {
    const r = await getStaffRenewalDocumentUrl(path);
    if (r.ok) { setFileError(""); window.open(r.url, "_blank", "noopener"); } else setFileError(r.error);
  }
  async function after() { onChanged(); await load(); }
  /** A RENEWED scholar's submitted document is opened for resubmission: the scholar can upload a new file, and the renewal itself is not changed. */
  async function reopen(d: DetailDocument) {
    if (!window.confirm(`Allow ${detail?.scholar.name ?? "the scholar"} to send a new ${DOC_LABEL[d.kind].toLowerCase()}? The scholar is told and can upload a new file; the old one is deleted when the new one is uploaded. The renewal stays as it is (it is NOT reverted).`)) return;
    setBusyDoc(d.id); setFileError("");
    const x = await allowResubmission(d.id);
    setBusyDoc("");
    if (!x.ok) setFileError(x.error);
    await after();
  }

  if (error) return <div><button onClick={onBack} className="mb-3 inline-flex items-center gap-1 text-[14px] font-semibold text-[#00709f] hover:underline"><ArrowLeft size={15} aria-hidden="true" /> Back</button><p role="alert" className="text-[14px] text-red-700">{error}</p></div>;
  if (!detail) return <p className="text-[14px] text-slate-700 flex items-center gap-2"><Loader2 size={15} className="animate-spin" aria-hidden="true" /> Loading…</p>;

  const { record: r, scholar: s, evaluation: ev } = detail;
  const g = ev.grades;
  const basis = r.basisSchoolYear && r.basisTerm ? termLabelOf(r.basisSchoolYear, r.basisTerm) : "—";
  const flagged = [
    ...(g?.failed_subjects ?? []).map(x => ({ ...x, tag: x.outcome === "drp" ? "DRP (counts as failed)" : "Failed" })),
    ...(g?.inc_subjects ?? []).map(x => ({ ...x, tag: x.state === "counted_failed" ? "INC (counted as failed)" : x.state === "decided" ? "INC (decided)" : "INC" })),
    ...(g?.review_subjects ?? []).map(x => ({ ...x, tag: "Needs review" })),
  ];
  const active = !["renewed", "removed", "reconsidered", "division_head_approved", "late_declined", "not_required", "returned", "late_pending", "endorsed_division_head", "endorsed_for_approval", "awaiting_documents"].includes(r.stage);
  const sentBack = dh?.status === "reconsideration_requested";
  const withDivisionHead = dh?.status === "forwarded_to_division_head";
  const renewedDone = r.stage === "renewed";
  const reviewable = canReviewDocuments || (canAct && renewedDone);      // for a renewed scholar the evaluator approves or returns the NEW file after a resubmission
  const canReopen = canAct && renewedDone;
  const awaitingFinal = dh?.status === "division_head_approved";      // approved and signed; the consulting staff member makes the final decision

  return (
    <div className="space-y-4">
      <button onClick={onBack} className="inline-flex items-center gap-1 text-[14px] font-semibold text-[#00709f] hover:underline"><ArrowLeft size={15} aria-hidden="true" /> Back to the list</button>

      <div className="rounded-xl border border-[#e6ecf5] bg-white px-4 py-4 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-[18px] font-bold text-[#062444]">{s.name}</h2>
          <p className="text-[14px] text-slate-700">{s.scholarIdNumber} · {s.school} · {r.confirmedProgram ?? s.program} · {r.confirmedYearLevel ?? s.yearLevel}</p>
          <p className="text-[14px] text-slate-700 mt-0.5">Renewal for <strong>{termLabelOf(r.schoolYear, r.term)}</strong> · scholar status now: <strong>{s.status}</strong>{r.tempProbation ? " (temporary — INC)" : ""}</p>
          <div className="mt-2"><RenewalStageBadge stage={r.stage} full /></div>
        </div>
        {canAct && (
          <div className="flex flex-wrap gap-2">
            {r.stage === "late_pending" && <>
              <button onClick={() => setDialog("accept")} className="rounded-lg bg-[#062444] px-4 py-2 text-[14px] font-bold text-white hover:bg-[#0a3a6e]">Accept late application</button>
              <button onClick={() => setDialog("decline")} className="rounded-lg border border-red-700 px-4 py-2 text-[14px] font-bold text-red-800 hover:bg-red-50">Decline</button>
            </>}
            {r.stage === "ready_for_confirmation" && <button onClick={() => setDialog("confirm")} className="inline-flex items-center gap-1.5 rounded-lg bg-green-800 px-4 py-2 text-[14px] font-bold text-white hover:bg-green-900"><CheckCircle2 size={15} aria-hidden="true" /> Confirm renewal</button>}
            {r.stage === "endorsed_for_approval" && <>
              <button onClick={() => { setChosenStatus(null); setDialog("approveEndorsement"); }} className="inline-flex items-center gap-1.5 rounded-lg bg-green-800 px-4 py-2 text-[14px] font-bold text-white hover:bg-green-900"><CheckCircle2 size={15} aria-hidden="true" /> Approve the endorsement</button>
              <button onClick={() => setDialog("returnEndorsement")} className="rounded-lg border border-[#062444]/40 px-4 py-2 text-[14px] font-bold text-[#062444] hover:bg-[#f7f9fc]">Send back to the consultation staff</button>
            </>}
            {r.stage === "ready_to_endorse" && <button onClick={() => setDialog("endorse")} className="inline-flex items-center gap-1.5 rounded-lg bg-green-800 px-4 py-2 text-[14px] font-bold text-white hover:bg-green-900"><CheckCircle2 size={15} aria-hidden="true" /> Endorse to Division Head</button>}
            {r.stage === "needs_consultation_division_head" && !withDivisionHead && !awaitingFinal && <button onClick={() => setDialog("sendDivisionHead")} className="inline-flex items-center gap-1.5 rounded-lg bg-[#062444] px-4 py-2 text-[14px] font-bold text-white hover:bg-[#0a3a6e]"><ShieldCheck size={15} aria-hidden="true" /> {sentBack ? "Send to the Division Head again" : "Send to the Division Head"}</button>}
            {(r.stage === "reconsidered" || r.stage === "division_head_approved") && <button onClick={() => setDialog("confirmReconsidered")} className="inline-flex items-center gap-1.5 rounded-lg bg-green-800 px-4 py-2 text-[14px] font-bold text-white hover:bg-green-900"><CheckCircle2 size={15} aria-hidden="true" /> Confirm renewal</button>}
            {(active || r.stage === "ready_for_confirmation") && <button onClick={() => setDialog("return")} className="rounded-lg border border-[#062444]/40 px-4 py-2 text-[14px] font-bold text-[#062444] hover:bg-[#f7f9fc]">Return with comments</button>}
            {r.stage !== "removed" && <button onClick={() => setDialog("revert")} className="rounded-lg border border-red-700 px-4 py-2 text-[14px] font-bold text-red-800 hover:bg-red-50">Revert application</button>}
          </div>
        )}
      </div>
      {!canAct && <p className="text-[13.5px] text-slate-600">You can view this renewal, but only the Scholar Renewal Evaluator can confirm or return it.</p>}

      {(consults.length > 0 || (r.consultationRequired && r.consultationDoneAt)) && (
        <Section title="Consultation summary">
          {consults.length === 0 ? <p>The consultation was done on {formatDay(r.consultationDoneAt)}, but no findings were recorded for it.</p> : (
            <ol className="space-y-3">
              {consults.map(c => (
                <li key={c.id} data-testid="consultation-note" className="rounded-lg border border-[#e6ecf5] bg-[#f7f9fc] px-3.5 py-3">
                  <p className="font-bold text-[#062444]">{formatDay(c.dateVisited)}<span className="font-normal text-slate-600"> · {c.visitType} · consulted by {c.staff || "—"} · status recorded: {c.status}</span></p>
                  <dl className="mt-1.5 grid gap-x-3 gap-y-1 sm:grid-cols-[11rem_1fr]">
                    <dt className="font-semibold text-slate-700">Failed subjects / INC</dt><dd className="whitespace-pre-wrap">{c.failedSubjects.trim() || "None written"}</dd>
                    {c.daysGiven != null && <><dt className="font-semibold text-slate-700">Days given to comply</dt><dd>{c.daysGiven} days</dd></>}
                    <dt className="font-semibold text-slate-700">Findings</dt><dd className="whitespace-pre-wrap">{c.findings.trim() || "None written"}</dd>
                    <dt className="font-semibold text-slate-700">Remarks of the staff</dt><dd className="whitespace-pre-wrap">{c.remarks.trim() || "None written"}</dd>
                  </dl>
                </li>
              ))}
            </ol>
          )}
        </Section>
      )}
      {r.scholarNote && <Section title="Note from the scholar"><p>“{r.scholarNote}”</p><p className="text-[13.5px] text-slate-600 mt-1">{formatDateTime(r.scholarNoteAt)}</p></Section>}
      {r.evaluatorComment && <Section title={r.stage === "returned" ? "Why it was returned" : "Evaluator's note"}><p>{r.evaluatorComment}</p></Section>}
      {r.isLate && <Section title="Late application"><p>Applied {formatDateTime(r.appliedAt)}, after the window closed. {r.lateDecision === "accepted" ? "Accepted" : r.lateDecision === "declined" ? "Declined" : "Waiting for your decision"}{r.lateReason ? `: ${r.lateReason}` : "."}</p></Section>}

      {(dh?.sent || r.divisionHeadDecision || r.stage === "needs_consultation_division_head" || r.stage === "endorsed_division_head") && (
        <Section title="Division Head">
          {r.divisionHeadDecision ? (
            <p><strong className="text-green-800">{DIVISION_HEAD_DECISION_LABEL[r.divisionHeadDecision as DivisionHeadDecision] ?? r.divisionHeadDecision}</strong>{r.divisionHeadDecidedAt ? ` on ${formatDay(r.divisionHeadDecidedAt)}` : ""}{dh?.signatoryName ? ` · signed as ${dh.signatoryName}` : ""}{r.divisionHeadNote ? ` — ${r.divisionHeadNote}` : ""}</p>
          ) : awaitingFinal ? (
            <p><strong className="text-sky-900">Approved and signed by the Division Head — waiting for the final decision.</strong> The consulting staff member who consulted the scholar makes the final decision, and only then does the scholar&apos;s status change.</p>
          ) : sentBack ? (
            <p><strong className="text-amber-900">Sent back to you:</strong> {dh?.sentBackReason}{r.stage === "needs_consultation_division_head" ? " Send the case again when you are ready." : " Endorse again (or return the application) when you are ready."}</p>
          ) : withDivisionHead ? (
            <p><strong className="text-sky-900">With the Division Head</strong>{dh?.sentAt ? ` since ${formatDay(dh.sentAt)}` : ""}. The scholar is waiting for the decision.</p>
          ) : (
            <p>{r.consultationDoneAt ? "The consultation is done, so this case goes to the Division Head automatically." : "Not sent yet. It goes to the Division Head automatically once the consultation is attended. If the scholar cannot attend (for example after missed consultations), you can send it yourself."}</p>
          )}
        </Section>
      )}

      {r.tempTagAt && (
        <Section title="Temporary probation (tagged by the Grades Approver)">
          <p>{tagSummaryText(r.tempTagDays, r.tempTagRemarks)}</p>
          <p className="text-[13.5px] text-slate-600 mt-1">{r.stage === "renewed" ? (r.tempProbation ? "The scholar is renewed as Probationary (temporary). The INC / missing grade is followed up automatically: passed = back to Regular; failed or not complied in time = stays Probationary." : "The follow-up is finished (see the history).") : "No documents and no consultation are needed. Confirming the renewal puts the scholar on temporary probation and starts the days."}</p>
        </Section>
      )}
      {(r.stage === "endorsed_for_approval" || r.stage === "ready_for_endorsement" || r.stage === "awaiting_documents" || r.endorsedStatus) && (
        <Section title="Consultation staff's endorsement">
          {r.stage === "endorsed_for_approval"
            ? <p><strong className="text-sky-900">Endorsed: {(r.endorsedStatus ?? "")}.</strong> {endorsedRemoval
                ? "The consultation staff endorsed removal after the consultation. Approving it ends the scholarship at once: the scholar is removed and is not renewed. Or send it back."
                : "The consultation staff endorsed this status after the consultation. Approve it, or send it back. Regular renews the scholar at once, except for a scholar with one failed subject (you can then choose Regular or Probationary). For Probationary, Reconsidered, or one failed subject, the scholar first sends the study plan and the clearance (and the letter from the dean when there is an INC) and is renewed when the consultation staff approve them."}</p>
            : r.stage === "awaiting_documents" ? <p><strong className="text-sky-900">Approved: {(r.endorsedStatus ?? "")}.</strong> The scholar is sending the documents (see “Documents” below). When the consultation staff have approved them, the scholar is renewed with this status automatically.</p>
            : r.stage === "ready_for_endorsement" ? <p>The consultation is done. The consultation staff will endorse the new scholarship status; you approve it afterwards. No document is asked for before that.</p>
            : <p>Endorsed by the consultation staff: <strong>{(r.endorsedStatus ?? "")}</strong>.</p>}
        </Section>
      )}

      {r.stage === "removed" && r.endorsedStatus === "Removed" && canAct && (
        <Section title="Scholarship termination form">
          <p className="text-[14px] text-slate-800">The termination form of this removal is ready to print. The scholar and the parent or guardian sign it, then it is handed to the CEDO office.</p>
          <button type="button" disabled={formBusy} onClick={async () => { setFormBusy(true); setFileError(""); const x = await downloadRenewalRemovalForm(r.id); setFormBusy(false); if (!x.ok) setFileError(x.error); }}
            className="mt-2 inline-flex items-center gap-2 rounded-lg bg-[#062444] px-4 py-2 text-[14px] font-bold text-white hover:bg-[#0a3a6b] disabled:opacity-60">{formBusy ? "Preparing the form…" : "Download the termination form"}</button>
        </Section>
      )}
      {r.stage === "renewed" && <RenewalCsrSection recordId={r.id} scholarName={s.name} canAct={canAct} />}

      <Section title="The rule that was applied">
        <p><strong>{ev.rule_code ?? r.ruleCode ?? "—"}</strong> — {ev.rule_text ?? r.ruleText ?? "Not decided yet."}</p>
        {acad && <p className="mt-1" data-testid="academic-status-line"><strong>Academic status:</strong> {statusLine(acad.status, acad.isSet, ev.passing_gwa ?? acad.passingGwa, ev.gwa, ev.low_gwa)}{ev.passing_gwa != null && acad.passingGwa != null && Number(ev.passing_gwa) !== Number(acad.passingGwa) ? " (the status or the passing GWA changed after this check: the renewal is checked again in the background)" : ""}</p>}
        <p className="text-[13.5px] text-slate-600 mt-1">Checked against {basis}. Previous (regular) probation: <strong>{ev.previous_probation ? "Yes" : "No"}</strong>.{r.consultationRequired ? " A face-to-face consultation is required." : ""}</p>
        {(r.consultationRequired || r.consultationDoneAt) && <p className="text-[13.5px] text-slate-600">Consultation done: {r.consultationDoneAt ? formatDay(r.consultationDoneAt) : "not yet"}{r.term === "Summer" ? ` · Prospectus hard copy received: ${r.hardCopyReceivedAt ? formatDay(r.hardCopyReceivedAt) : "not yet"}` : ""}{r.noShow ? " · Flagged: no-show" : ""}</p>}
      </Section>

      {(detail.nextConsultation || detail.appointments.length > 0 || r.consultationRequired) && (
        <Section title="Consultation appointments">
          <div className="mb-2"><ConsultationTypeEditor key={`type-${detail.nextConsultation?.staff ?? ""}`} recordId={recordId} /></div>
          {canAct && <div className="mb-2"><ConsultationStaffEditor recordId={recordId} onChanged={() => void load()} /></div>}
          {detail.nextConsultation ? <p><strong>Booked:</strong> {formatSlot(detail.nextConsultation.startsAt)} with {detail.nextConsultation.staff}.</p>
            : <p>{r.consultationDoneAt ? <>Consultation done on {formatDay(r.consultationDoneAt)}.</> : <>No consultation is booked yet{r.noShow ? " (the scholar missed the last one)" : ""}.</>}</p>}
          {detail.appointments.length > 0 && (
            <ul className="mt-2 space-y-1">
              {detail.appointments.map((a, i) => <li key={i}>{formatDateTime(a.at)} — {a.action.replace(/_/g, " ")}{a.startsAt ? ` (slot ${formatSlot(a.startsAt)})` : ""}{a.note ? ` — ${a.note}` : ""} · {a.actor}</li>)}
            </ul>
          )}
        </Section>
      )}

      <Section title="SDP result">
        {ev.sdp && !ev.sdp.applicable && <p>Not checked — Summer has no SDP requirement.</p>}
        {ev.sdp?.applicable && (
          <>
            <p className="flex items-center gap-1.5 font-semibold">{ev.sdp.complied ? <><CheckCircle2 size={15} className="text-green-700" aria-hidden="true" /> {ev.sdp.by_reconsideration ? "Complied by SDP reconsideration" : "Complied"}</> : <><XCircle size={15} className="text-red-700" aria-hidden="true" /> Not complied — {ev.sdp.missing}</>}</p>
            <p className="text-[13.5px] text-slate-600 mt-1">Institutional Volunteerism {ev.sdp.community_service ?? 0} · Community Volunteerism {ev.sdp.community_volunteerism ?? 0} · Formation Program {ev.sdp.formation_program ?? 0} (needed: {ev.sdp.required?.community_service ?? 3} / {ev.sdp.required?.community_volunteerism ?? 3} / {ev.sdp.required?.formation_program ?? 3}; credit above the requirement carries over)</p>
            {ev.sdp.reconsideration && (
              <p className="mt-1.5 rounded-md border border-[#e6ecf5] bg-white px-2.5 py-2 text-[14px] text-slate-900">
                <strong>SDP reconsideration: {sdpReconsiderationStatusText(ev.sdp.reconsideration.status).text}.</strong>{" "}
                Lacking when asked: {sdpLackingText(ev.sdp.reconsideration.lacking)}.
                {ev.sdp.reconsideration.decided_at ? ` Decided ${formatDateTime(ev.sdp.reconsideration.decided_at)}.` : " Waiting for it.admin1 or an appointed approver."}
                {ev.sdp.reconsideration.note ? ` Note: ${ev.sdp.reconsideration.note}` : ""}
              </p>
            )}
          </>
        )}
        {sdpAfter && (
          <p className="mt-1.5 rounded-md border border-[#0077b6]/40 bg-[#eef6fc] px-2.5 py-2 text-[14px] text-slate-900" aria-label="SDP after the renewal">
            <strong>After the renewal — {termLabelOf(sdpAfter.schoolYear, sdpAfter.semester)}:</strong>{" "}
            Institutional Volunteerism {sdpAfter.communityService} / {sdpAfter.requiredCommunityService} · Community Volunteerism {sdpAfter.communityVolunteerism} / {sdpAfter.requiredCommunityVolunteerism} · Formation Program {sdpAfter.formationProgram} / {sdpAfter.requiredFormationProgram}.
            <span className="block text-[13.5px] text-slate-700">3 credits per category were used for the semester that was renewed; credits above that carry on, and credits that were lacking (SDP reconsideration) are added to the requirement.</span>
          </p>
        )}
      </Section>

      <Section title={`Grades — ${basis}`}>
        {g?.self_reported && <p className="rounded-md border border-amber-300 bg-amber-50 px-2.5 py-2 text-amber-950"><strong>These are the grades the scholar entered</strong> (approved by the Grades Approver) because the school has not uploaded its grades yet. They are replaced when the school uploads, and any differences are shown in the Entered grades tab.</p>}
        {g?.self_reported && entered && (
          <div className="mt-2 rounded-lg border border-[#e6ecf5] bg-[#f7f9fc] px-3 py-2.5" aria-label="Grades the scholar entered">
            <p className="font-bold text-[#062444]">Grades entered by the scholar ({entered.lines.length} subject{entered.lines.length === 1 ? "" : "s"})</p>
            <p className="text-[13.5px] text-slate-700">Approved{entered.decidedAt ? ` on ${formatDateTime(entered.decidedAt)}` : ""}{entered.decidedByLabel ? ` by ${entered.decidedByLabel}` : ""}. Sent {formatDateTime(entered.submittedAt)}.</p>
            <div className="mt-2 grid grid-cols-1 gap-4 md:grid-cols-2">
              <table className="w-full self-start text-left">
                <thead className="text-[#062444]"><tr><th scope="col" className="py-1 pr-2 font-bold">Code</th><th scope="col" className="py-1 pr-2 font-bold">Subject</th><th scope="col" className="py-1 pr-2 text-right font-bold">Units</th><th scope="col" className="py-1 text-right font-bold">Grade</th></tr></thead>
                <tbody>{entered.lines.map(l => <tr key={l.code} className="border-t border-[#eef3fb]"><td className="py-1 pr-2">{l.code}</td><td className="py-1 pr-2 break-words">{l.subject}</td><td className="py-1 pr-2 text-right">{l.units}</td><td className="py-1 text-right font-semibold">{l.grade}</td></tr>)}</tbody>
              </table>
              <EnteredGwaLine lines={entered.lines} />
              <section aria-label="Screenshots the scholar uploaded" className="min-w-0">
                <p className="mb-1 font-semibold text-[#062444]">Screenshots ({entered.files.length})</p>
                <div className="space-y-2">{entered.files.map(f => <Thumb key={f.path} path={f.path} name={f.name} />)}</div>
              </section>
            </div>
          </div>
        )}
        {g && !g.self_reported && g.self_status === "approved" && g.school_submitted && <p className="rounded-md border border-[#e6ecf5] bg-[#f7f9fc] px-2.5 py-2">The scholar had entered grades that were approved; the school's own grades replaced them. See the Entered grades tab for any differences.</p>}
        {g && g.state !== "ready" && <p>{g.reason}</p>}
        {g && g.state === "ready" && (
          <>
            <p>{g.counts.total} subjects: {g.counts.passed} passed · {g.counts.failed} failed (DRP counts as failed){g.counts.inc ? ` · ${g.counts.inc} INC` : ""}{g.counts.review ? ` · ${g.counts.review} to review` : ""}.</p>
            {flagged.length > 0 && (
              <ul className="mt-2 space-y-1">{flagged.map(f => <li key={f.code + f.tag}><strong>{f.subject}</strong> ({f.code}) — grade {f.grade} · <span className="font-bold text-red-800">{f.tag}</span></li>)}</ul>
            )}
          </>
        )}
      </Section>

      {detail.incItems.length > 0 && (
        <Section title="INC subjects and deadlines">
          <ul className="space-y-3">
            {detail.incItems.map(i => (
              <li key={i.id}>
                <p><strong>{i.subject}</strong> — {i.state === "open" ? (i.deadline ? `deadline ${formatDay(i.deadline)} (${daysLeftText(daysUntil(i.deadline))})` : "Deadline: to be set at consultation") : i.state.replace(/_/g, " ")}</p>
                {i.consultationDate && <p className="text-[13.5px] text-slate-600">Consultation {formatDay(i.consultationDate)} · {i.daysGiven} days given</p>}
                {i.decisionReason && <p className="text-[13.5px] text-slate-700">Decision ({i.decision}): {i.decisionReason}</p>}
                {i.extensions.map((e, k) => <p key={k} className="text-[13.5px] text-slate-700">Deadline changed {e.oldDeadline ? `from ${formatDay(e.oldDeadline)} ` : ""}to {formatDay(e.newDeadline)} by {e.by || "staff"} on {formatDay(e.at)}: {e.reason}</p>)}
              </li>
            ))}
          </ul>
        </Section>
      )}

      <Section title="Documents">
        {(ev.required_documents ?? []).length === 0 && detail.documents.length === 0 && <p>No documents are needed for this case.</p>}
        {(ev.required_documents ?? []).map(d => (
          <p key={d.kind}>{d.label}: {!d.satisfied ? <strong className="text-amber-900">still needed</strong>
            : DOC_NEEDS_APPROVAL.includes(d.kind) ? (d.approved ? <strong className="text-green-800">approved</strong> : <strong className="text-sky-900">uploaded — waiting for the consultation staff to approve it</strong>)
            : <strong className="text-green-800">uploaded</strong>}</p>
        ))}
        {detail.documents.length > 0 && (
          <ul className="mt-2 space-y-1">
            {detail.documents.map(d => (
              <li key={d.id} className="flex flex-wrap items-center gap-2">
                <Paperclip size={14} aria-hidden="true" /> <span className="text-slate-700">{DOC_LABEL[d.kind]}:</span>
                <button onClick={() => void openFile(d.storagePath)} className="font-semibold text-[#00709f] hover:underline">{d.fileName}</button>
                <span className="text-slate-600">· {formatDay(d.uploadedAt)} · {d.status === "accepted" ? "approved" : d.status === "returned" ? "returned" : "waiting for review"}</span>
                {canReopen && DOC_NEEDS_APPROVAL.includes(d.kind) && (d.status === "accepted" || d.status === "submitted") && (
                  <button type="button" onClick={() => void reopen(d)} disabled={busyDoc === d.id} className="rounded-md border border-[#062444]/40 bg-white px-2.5 py-1 text-[13px] font-bold text-[#062444] hover:bg-[#f7f9fc] disabled:opacity-60">Allow resubmission</button>
                )}
                {reviewable && d.status === "submitted" && (
                  <span className="flex gap-2">
                    <button onClick={() => setReviewing({ doc: d, approve: true })} className="rounded-md bg-green-800 px-2.5 py-1 text-[13px] font-bold text-white hover:bg-green-900">Approve</button>
                    <button onClick={() => setReviewing({ doc: d, approve: false })} className="rounded-md border border-red-700 px-2.5 py-1 text-[13px] font-bold text-red-800 hover:bg-red-50">Return</button>
                  </span>
                )}
                {!reviewable && d.status === "submitted" && DOC_NEEDS_APPROVAL.includes(d.kind) && <span className="text-[13.5px] text-slate-700">Waiting for the consultation staff</span>}
              </li>
            ))}
          </ul>
        )}
        {canReopen && detail.documents.some(d => DOC_NEEDS_APPROVAL.includes(d.kind)) && <p className="mt-2 text-[13.5px] text-slate-600">“Allow resubmission” lets the scholar send a new file. The renewal is not reverted: it stays Renewed, with the same status and certificate.</p>}
        {fileError && <p role="alert" className="mt-2 text-red-700">{fileError}</p>}
      </Section>

      <Section title="Scholarship status history (probation history)">
        {detail.statusHistory.length === 0 ? <p>No status changes recorded yet.</p> : (
          <ul className="space-y-1">
            {detail.statusHistory.map((h, i) => (
              <li key={i}>{formatDay(h.changedAt)} — <strong>{h.status}{h.isTemporary ? " (temporary — INC)" : ""}</strong>{h.previousStatus ? ` (from ${h.previousStatus})` : ""}{h.note ? ` — ${h.note}` : ""}</li>
            ))}
          </ul>
        )}
      </Section>

      <Section title="History of this application">
        <ol className="space-y-1.5">
          {detail.history.map((h, i) => <li key={i}><span className="font-bold text-[#062444]">{formatDateTime(h.at)}</span> — {h.actor}: {h.note || h.toStage}</li>)}
        </ol>
      </Section>

      {reviewing && (
        <ReasonDialog
          title={reviewing.approve ? `Approve the ${DOC_LABEL[reviewing.doc.kind].toLowerCase()}` : `Return the ${DOC_LABEL[reviewing.doc.kind].toLowerCase()}`}
          intro={reviewing.approve
            ? (renewedDone ? <>{s.name} will be told the {DOC_LABEL[reviewing.doc.kind].toLowerCase()} is approved. The renewal is not affected.</> : reviewing.doc.kind !== "prospectus" ? <>{s.name} will be told the {DOC_LABEL[reviewing.doc.kind].toLowerCase()} is approved and can then book a consultation.</> : <>{s.name} will be told the document was approved.</>)
            : <>{s.name} will see your comment and must upload a new file.{reviewing.doc.kind !== "prospectus" && detail.nextConsultation ? " Their booked consultation will be CANCELLED until the new one is approved." : ""}</>}
          label={reviewing.approve ? "Note (optional)" : "What should the scholar fix?"} required={!reviewing.approve} minLength={5}
          confirmLabel={reviewing.approve ? "Approve" : "Return to the scholar"} danger={!reviewing.approve} onCancel={() => setReviewing(null)}
          onConfirm={async c => { const x = await reviewDocument(reviewing.doc.id, reviewing.approve, c); if (!x.ok) return x.error; setReviewing(null); await after(); return null; }} />
      )}
      {dialog === "endorse" && (
        <ReasonDialog title="Endorse to the Division Head" intro={<>You are endorsing {s.name} for <strong>Probationary</strong> status for {termLabelOf(r.schoolYear, r.term)} (one failed subject; study plan and consultation done). The Division Head decides; the scholar is told it was sent.</>}
          label="Note for the Division Head" required={false} confirmLabel="Endorse" onCancel={() => setDialog(null)}
          onConfirm={async note => { const x = await endorseRenewal(r.id, note); if (!x.ok) return x.error; setDialog(null); await after(); return null; }} />
      )}
      {dialog === "sendDivisionHead" && (
        <ReasonDialog title={sentBack ? "Send to the Division Head again" : "Send to the Division Head"}
          intro={<>{s.name}'s case goes to the Division Head, who decides <strong>Removed</strong> or <strong>Reconsidered</strong>.{!r.consultationDoneAt ? <> <strong>The consultation has not taken place</strong>, so please say why it is sent now.</> : null}</>}
          label={r.consultationDoneAt ? "Note for the Division Head" : "Why is it sent now?"} required={!r.consultationDoneAt} minLength={5} confirmLabel="Send to the Division Head" onCancel={() => setDialog(null)}
          onConfirm={async note => { const x = await sendToDivisionHead(r.id, note); if (!x.ok) return x.error; setDialog(null); await after(); return null; }} />
      )}
      {dialog === "approveEndorsement" && (() => {
        const oneFailure = /^B(\+|$)/.test(r.ruleCode ?? ev?.rule_code ?? "");      // ONE failed subject, no earlier probation
        const canChoose = oneFailure && (r.endorsedStatus === "Regular" || r.endorsedStatus === "Probationary");
        const final = chosenStatus ?? r.endorsedStatus ?? "";
        const needsDocs = final === "Probationary" || final === "Reconsidered" || (final === "Regular" && oneFailure);
        return (
          <ReasonDialog title="Approve the endorsement" intro={<>The consultation staff endorsed <strong>{(r.endorsedStatus ?? "")}</strong> for {s.name}, for the renewal of {termLabelOf(r.schoolYear, r.term)}. Approving
            {final === "Removed" ? <> <strong>ends the scholarship</strong>: the scholar is Removed and the login is switched off. The scholar is <strong>not renewed</strong>.</>
              : needsDocs ? <> approves the status <strong>{final}</strong>, but the scholar is <strong>not renewed yet</strong>: the scholar first sends the <strong>study plan and the clearance</strong>{(ev?.open_inc ?? 0) > 0 ? <> (and the letter from the dean)</> : null}, and is renewed with this status when the consultation staff approve them.</>
              : <> makes the scholar <strong>Renewed</strong> with the status <strong>{final}</strong>, and the scholar is notified.</>}</>}
            label="Note (kept in the history)" required={false} confirmLabel={approveEndorsementLabel(final, needsDocs)} danger={final === "Removed"} onCancel={() => setDialog(null)}
            extraValid={final !== "Removed" || !!chosenSignatory}
            onConfirm={async note => { const x = await approveEndorsement(r.id, note, canChoose && chosenStatus && chosenStatus !== r.endorsedStatus ? chosenStatus : undefined, final === "Removed" ? chosenSignatory : undefined); if (!x.ok) return x.error; setDialog(null); await after(); return null; }}>
            {final === "Removed" && (
              <label className="mb-3 block text-[14px] font-semibold text-[#062444]">Who signs the scholarship termination form?
                <select value={chosenSignatory} onChange={e => setChosenSignatory(e.target.value)} disabled={signatories === null} className="mt-1 w-full rounded-lg border border-[#062444]/25 bg-white px-3 py-2 text-[14px] font-normal text-slate-900">
                  <option value="">{signatories === null ? "Loading the list…" : "Choose who signs…"}</option>
                  {(signatories ?? []).map(o => <option key={o.key} value={o.key}>{o.label}</option>)}
                </select>
                <span className="mt-1 block text-[13px] font-normal text-slate-600">The person you choose is printed on the form. The scholar's login is switched off, so the consultation staff hand the printed form to the scholar.</span>
              </label>
            )}
            {canChoose && (
              <fieldset className="mb-3">
                <legend className="text-[14px] font-semibold text-[#062444]">Renew {s.name} as (one failed subject: you choose)</legend>
                <div className="mt-1 flex gap-4 text-[14px]">
                  {(["Regular", "Probationary"] as const).map(st => (
                    <label key={st} className="inline-flex items-center gap-1.5"><input type="radio" name="final-status" checked={final === st} onChange={() => setChosenStatus(st)} /> {st}{st === r.endorsedStatus ? " (endorsed)" : ""}</label>
                  ))}
                </div>
              </fieldset>
            )}
          </ReasonDialog>
        );
      })()}
      {dialog === "returnEndorsement" && (
        <ReasonDialog title="Send the endorsement back" intro="The consultation staff are told and endorse again." label="Why is it sent back?" confirmLabel="Send back" minLength={5} onCancel={() => setDialog(null)}
          onConfirm={async reason => { const x = await returnEndorsement(r.id, reason); if (!x.ok) return x.error; setDialog(null); await after(); return null; }} />
      )}
      {dialog === "confirmReconsidered" && (
        <ReasonDialog title="Confirm this renewal" intro={<>{r.stage === "reconsidered" ? <>The Division Head reconsidered {s.name}'s case (status: Reconsidered).</> : <>The Division Head approved Probationary for {s.name} (status: Probationary).</>} Confirming makes the renewal for {termLabelOf(r.schoolYear, r.term)} <strong>Renewed</strong>{r.stage === "reconsidered" ? "" : " as Probationary"} and notifies the scholar.</>}
          label="Note (kept in the history)" required={false} confirmLabel="Confirm renewal" onCancel={() => setDialog(null)}
          onConfirm={async note => { const x = await confirmDivisionHeadDecision(r.id, note); if (!x.ok) return x.error; setDialog(null); await after(); return null; }} />
      )}
      {dialog === "confirm" && (
        <ReasonDialog title="Confirm this renewal" intro={<>{s.name} will be <strong>Renewed</strong> for {termLabelOf(r.schoolYear, r.term)} and will be notified.</>}
          label="Note (kept in the history)" required={false} confirmLabel="Confirm renewal" onCancel={() => setDialog(null)}
          onConfirm={async note => { const x = await confirmRenewal(r.id, note); if (!x.ok) return x.error; setDialog(null); await after(); return null; }} />
      )}
      {dialog === "return" && (
        <ReasonDialog title="Return with comments" intro="The scholar will see your comment and can submit again." label="Comment for the scholar" confirmLabel="Return application" minLength={5} onCancel={() => setDialog(null)}
          onConfirm={async c => { const x = await returnRenewal(r.id, c); if (!x.ok) return x.error; setDialog(null); await after(); return null; }} />
      )}
      {dialog === "revert" && (
        <ReasonDialog title="Revert this application to the start" danger label="Why is it reverted? (kept in the log)" confirmLabel="Revert application" minLength={5} onCancel={() => setDialog(null)}
          intro={<>
            <p><strong>{s.name}</strong>'s application for {termLabelOf(r.schoolYear, r.term)} (now: <strong>{r.stage.replace(/_/g, " ")}</strong>) will be <strong>removed</strong>, so the scholar sees "Apply for renewal" again and applies from the beginning. {s.name} is told to apply again.</p>
            <p className="mt-2">Removed with it: its history, uploaded documents, grades the scholar entered, a waiting or denied SDP reconsideration request, certificate records and notices. An APPROVED SDP reconsideration is kept: it stays approved (with the credits it added to the next semester), so the scholar does not ask for it again. A booked consultation time is freed. <strong>No backup copy is kept, so this cannot be undone.</strong></p>
            <p className="mt-2">The scholar's SDP credits, the school's grades, the scholarship status and other terms are not touched. The database refuses (and tells you why) when the renewal already changed the scholar's status or the Division Head decided the case.</p>
          </>}
          onConfirm={async reason => { const x = await revertRenewalApplication(r.id, reason); if (!x.ok) return x.error; setDialog(null); onChanged(); onBack(); return null; }} />
      )}
      {(dialog === "accept" || dialog === "decline") && (
        <ReasonDialog title={dialog === "accept" ? "Accept the late application" : "Decline the late application"} intro="The scholar will be told your reason." label="Reason" confirmLabel={dialog === "accept" ? "Accept" : "Decline"} danger={dialog === "decline"} onCancel={() => setDialog(null)}
          onConfirm={async reason => { const x = await decideLateApplication(r.id, dialog === "accept", reason); if (!x.ok) return x.error; setDialog(null); await after(); return null; }} />
      )}
    </div>
  );
}
