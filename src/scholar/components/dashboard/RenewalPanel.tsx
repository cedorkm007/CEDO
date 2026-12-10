import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CalendarClock, CheckCircle2, ChevronDown, ChevronUp, FileUp, Flag, Loader2, Paperclip, RotateCw, Trash2, XCircle } from "lucide-react";
import { RenewalStageBadge } from "@/app/components/RenewalStageBadge";
import { PushSettings } from "@/app/components/PushSettings";
import { NOTIFICATIONS_CHANGED } from "./NotificationBell";
import { ConsultationSection } from "./ConsultationSection";
import { CsrDownload } from "./CsrDownload";
import { RenewalProgressBar } from "./RenewalProgressBar";
import { SelfGradesSection } from "./SelfGradesSection";
import { RemovalFormCard } from "./RemovalFormCard";
import { SelfGradesForm, emptyGradeRow, gradeFormProblem, type GradeFormRow } from "./SelfGradesForm";
import { useMyGradeRules } from "../../useMyGradeRules";
import { localGradeOutcome, needsDocuments } from "@/lib/gradeCheck";
import { useLiveReload } from "@/lib/liveUpdates";
import { loadDraft, savedAtText, useDraftAutosave } from "@/lib/formDraft";
import { applyDraftHasContent, applyDraftKey, sanitizeApplyDraft, type ApplyDraft } from "../../renewalDraft";
import { StudyPlanFormLink } from "./StudyPlanFormLink";
import { reservedMark } from "@/lib/subjectOutcome";
import { buildNextSteps } from "../../renewalSummary";
import {
  DOC_ACCEPT, DOC_LABEL, DOC_NEEDS_APPROVAL, INC_FORM_DOCS, docsForCase, validateRenewalFile, daysLeftText, daysUntil, formatDateTime, formatDay, renewalBasis, renewalNextGate, renewalProgress, sdpLackingText, sdpLackingTotal, sdpReconsiderationImplication, termLabelOf,
  type DocKind, type RenewalEvaluation, type WindowState,
} from "@/lib/renewal";
import {
  applyForRenewal, deleteRenewalDocument, fetchMyRenewals, flagRenewalProblem, getRenewalDocumentUrl,
  previewMyRenewal, resubmitRenewal, uploadRenewalDocument,
  type MyRenewalOverview, type MyRenewalWindow, type RenewalDocument,
} from "../../renewalApi";

const WINDOW_NOTE: Record<WindowState, string> = {
  upcoming: "Not open yet",
  open: "Open — apply now",
  late: "Closed — you can still apply, but the evaluator has to accept a late application",
  closed: "Closed",
};

/**
 * The scholar's Renewal tile: the renewal windows, an application in three short steps (confirm details, see what the system has,
 * submit), and then a status tracker with exactly what to do next, the documents the case needs, and the history.
 * Every decision is made by the database; this screen only shows it in plain language.
 */
export function RenewalPanel() {
  const [overview, setOverview] = useState<MyRenewalOverview | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const r = await fetchMyRenewals();
    if (r.ok) { setOverview(r.overview); setError(""); } else setError(r.error);
    window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED));
  }, []);
  useEffect(() => { void load(); }, [load]);
  useLiveReload(load);      // the evaluator, the school or the office changed something: show it without refreshing

  if (error) return <div className="space-y-4"><StudyPlanCard /><p role="alert" className="text-[14px] text-red-700">Couldn't load your renewal: {error}</p></div>;
  if (!overview) return <div className="space-y-4"><StudyPlanCard /><p className="text-[14px] text-slate-600 flex items-center gap-2"><Loader2 size={15} className="animate-spin" aria-hidden="true" /> Loading your renewal…</p></div>;
  if (overview.windows.length === 0) {
    return (
      <div className="space-y-4">
        <RemovalFormCard />
        <StudyPlanCard />
        <div className="rounded-xl border border-[#e6ecf5] bg-[#f7f9fc] px-4 py-5 text-[14px] text-slate-700">
          <p className="font-bold text-[#062444] mb-1">No renewal is open right now</p>
          <p>When the CEDO office opens renewal for a term, it will appear here and you will get a notification.</p>
        </div>
      </div>
    );
  }
  return (
    <div className="space-y-4">
      <RemovalFormCard />
      <StudyPlanCard />
      <p className="text-[14px] text-slate-700">Renew your scholarship for each term, online. We check your SDP credits and grades for you.</p>
      <PushSettings variant="banner" />
      {overview.windows.map(w => <WindowCard key={w.window.id} data={w} overview={overview} onChanged={load} />)}
    </div>
  );
}

/** The blank study plan form (one generic form for every scholar): always on the Renewal tile, so it can be downloaded at any time, even before applying. */
function StudyPlanCard() {
  return (
    <section className="rounded-xl border border-[#e6ecf5] bg-white px-4 py-3.5" aria-label="Study plan form">
      <p className="text-[15px] font-bold text-[#062444]">Study plan form</p>
      <p className="mt-0.5 text-[14px] text-slate-700">The blank study plan form is the same for every scholar. You can download it at any time, even before you apply for renewal.</p>
      <StudyPlanFormLink />
    </section>
  );
}

function WindowCard({ data, overview, onChanged }: { data: MyRenewalWindow; overview: MyRenewalOverview; onChanged: () => Promise<void> }) {
  const { window: w, record } = data;
  const [applying, setApplying] = useState(false);
  const basis = renewalBasis(w.schoolYear, w.term);
  // A scholar who left in the middle of an application (went to another tile, reloaded, the phone closed the browser) finds the form open again with what they typed.
  const canResume = !record && data.state !== "upcoming" && data.state !== "closed";
  useEffect(() => {
    if (!canResume) return;
    let off = false;
    void loadDraft<unknown>(applyDraftKey(overview.scholar.scholarIdNumber, w.id)).then(r => {
      const d = r ? sanitizeApplyDraft(r.value, INC_FORM_DOCS.map(x => x.kind)) : null;
      if (!off && d && applyDraftHasContent(d, { school: overview.scholar.school, program: overview.scholar.program, yearLevel: overview.scholar.yearLevel })) setApplying(true);
    });
    return () => { off = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [w.id, canResume]);

  return (
    <section className="rounded-xl border border-[#e6ecf5] bg-white shadow-[0_2px_10px_rgba(6,36,68,0.05)]" aria-label={`Renewal for ${termLabelOf(w.schoolYear, w.term)}`}>
      <header className="flex flex-wrap items-start justify-between gap-3 px-4 py-3.5 border-b border-[#e6ecf5]">
        <div>
          <h3 className="text-[16px] font-bold text-[#062444]">Renewal for {termLabelOf(w.schoolYear, w.term)}</h3>
          <p className="text-[13.5px] text-slate-600 mt-0.5 flex items-center gap-1.5">
            <CalendarClock size={14} aria-hidden="true" /> {formatDay(w.opensOn)} to {formatDay(w.closesOn)} · {WINDOW_NOTE[data.state]}
          </p>
          {basis && <p className="text-[13.5px] text-slate-600 mt-0.5">We check your SDP and grades for {termLabelOf(basis.schoolYear, basis.term)}.</p>}
        </div>
        {record && <RenewalStageBadge stage={record.stage} full />}
      </header>

      <div className="px-4 py-4">
        {!record && !applying && (
          <div>
            {w.note && <p className="text-[14px] text-slate-700 mb-3">{w.note}</p>}
            <button
              onClick={() => setApplying(true)} disabled={data.state === "upcoming" || data.state === "closed"}
              className="inline-flex items-center gap-2 rounded-lg bg-[#062444] px-4 py-2.5 text-[14px] font-bold text-white hover:bg-[#0a3a6e] disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <RotateCw size={15} aria-hidden="true" /> {data.state === "late" ? "Apply late" : "Apply for renewal"}
            </button>
            {data.state === "upcoming" && <p className="text-[13.5px] text-slate-600 mt-2">This window opens on {formatDay(w.opensOn)}.</p>}
          </div>
        )}
        {!record && applying && <ApplyFlow data={data} overview={overview} onCancel={() => setApplying(false)} onDone={async () => { setApplying(false); await onChanged(); }} />}
        {record && <Tracker data={data} overview={overview} onChanged={onChanged} />}
      </div>
    </section>
  );
}

// ── Applying: three short steps ──────────────────────────────
type ApplyFlowProps = { data: MyRenewalWindow; overview: MyRenewalOverview; onCancel: () => void; onDone: () => Promise<void> };

/**
 * The application is saved on this device as the scholar types and picks (the grades, the screenshots, the INC documents, the note), so nothing is lost when they go to
 * another tile, reload the page, cancel, or the phone closes the browser. This part only fetches the saved draft; the form itself is ApplyFlowForm.
 */
function ApplyFlow(props: ApplyFlowProps) {
  const key = applyDraftKey(props.overview.scholar.scholarIdNumber, props.data.window.id);
  const [loaded, setLoaded] = useState<{ draft: ApplyDraft | null; savedAt: number | null } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const defaults = { school: props.overview.scholar.school, program: props.overview.scholar.program, yearLevel: props.overview.scholar.yearLevel };
  useEffect(() => {
    let off = false;
    void loadDraft<unknown>(key).then(r => {
      if (off) return;
      const d = r ? sanitizeApplyDraft(r.value, INC_FORM_DOCS.map(x => x.kind)) : null;
      setLoaded(d && applyDraftHasContent(d, defaults) ? { draft: d, savedAt: r!.savedAt } : { draft: null, savedAt: null });
    });
    return () => { off = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  if (!loaded) return <p className="text-[14px] text-slate-600 flex items-center gap-2"><Loader2 size={15} className="animate-spin" aria-hidden="true" /> Opening your application…</p>;
  return <ApplyFlowForm key={attempt} {...props} draftKey={key} initial={loaded.draft} restoredAt={loaded.savedAt} onStartOver={() => { setLoaded({ draft: null, savedAt: null }); setAttempt(a => a + 1); }} />;
}

function ApplyFlowForm({ data, overview, onCancel, onDone, draftKey, initial, restoredAt, onStartOver }: ApplyFlowProps & { draftKey: string; initial: ApplyDraft | null; restoredAt: number | null; onStartOver: () => void }) {
  const { window: w } = data;
  const [step, setStep] = useState<1 | 2 | 3>(initial?.step ?? 1);
  const [school, setSchool] = useState(initial?.school ?? overview.scholar.school);
  const [program, setProgram] = useState(initial?.program ?? overview.scholar.program);
  const [yearLevel, setYearLevel] = useState(initial?.yearLevel ?? overview.scholar.yearLevel);
  const [note, setNote] = useState(initial?.note ?? "");
  const [askReconsideration, setAskReconsideration] = useState(initial?.askReconsideration ?? false);
  const [gRows, setGRows] = useState<GradeFormRow[]>(initial?.gRows ?? [emptyGradeRow()]);
  const [gFiles, setGFiles] = useState<File[]>(initial?.gFiles ?? []);
  const [gAck, setGAck] = useState(initial?.gAck ?? false);
  const [gError, setGError] = useState("");
  const [incFiles, setIncFiles] = useState<Record<string, File[]>>(initial?.incFiles ?? { inc_letter: [], study_plan: [], clearance: [] });
  const [serverNeedsInc, setServerNeedsInc] = useState(false);
  const gradeRules = useMyGradeRules();      // the school's scale and marks: a grade that is not allowed stops Next, and shows why as it is typed
  const [incNote, setIncNote] = useState("");
  const [preview, setPreview] = useState<RenewalEvaluation | null>(null);
  const [previewError, setPreviewError] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  // Auto-save: every change is kept on this device a moment later (and at once when the page is hidden or closed).
  const snapshot = useMemo<ApplyDraft>(() => ({ step, school, program, yearLevel, note, askReconsideration, gRows, gFiles, gAck, incFiles }),
    [step, school, program, yearLevel, note, askReconsideration, gRows, gFiles, gAck, incFiles]);
  const hasContent = applyDraftHasContent(snapshot, { school: overview.scholar.school, program: overview.scholar.program, yearLevel: overview.scholar.yearLevel });
  const draft = useDraftAutosave<ApplyDraft>(draftKey, snapshot);
  const [wasRestored, setWasRestored] = useState(initial !== null);

  useEffect(() => {
    if (step !== 2 || preview) return;
    let cancelled = false;
    void previewMyRenewal(w.id).then(r => { if (cancelled) return; if (r.ok) setPreview(r.evaluation); else setPreviewError(r.error); });
    return () => { cancelled = true; };
  }, [step, preview, w.id]);

  async function submit() {
    setBusy(true); setError("");
    const r = await applyForRenewal({
      windowId: w.id, school, program, yearLevel, note, requestSdpReconsideration: wantsReconsideration, scholarIdNumber: overview.scholar.scholarIdNumber,
      grades: enterGrades ? { lines: gRows, newFiles: gFiles, acknowledged: gAck } : undefined,
      incDocuments: incDocsNeeded ? INC_FORM_DOCS.map(d => ({ kind: d.kind, files: incFiles[d.kind] })) : undefined,
    });
    setBusy(false);
    if (!r.ok) {
      // the database found an INC the form did not: go back and ask for the three documents
      if (/You have an INC|You have a failed subject/.test(r.error)) { setServerNeedsInc(true); setIncNote(r.error); setStep(2); return; }
      setError(r.error); return;
    }
    await draft.discard();      // sent: the saved draft is no longer needed
    await onDone();
  }
  async function startOver() {
    if (!window.confirm("Start over? What you typed and the pictures you picked will be removed.")) return;
    await draft.discard();
    onStartOver();
  }

  // A scholar who lacks SDP credits is told what is lacking and may ask for an SDP reconsideration together with the application.
  const canAskReconsideration = !!preview?.sdp?.applicable && preview.sdp.complied === false && !!preview.sdp.lacking && sdpLackingTotal(preview.sdp.lacking) > 0 && !preview.sdp.reconsideration;
  // Grades first: the form can carry the scholar's own grades (when the school has not uploaded them), and an SDP reconsideration is offered only once the grades are entered or the school's are in.
  const gradesInForm = !!preview?.grades_in_form;
  const schoolGrades = !!preview?.grades?.school_submitted;
  const offerGrades = gradesInForm && !schoolGrades && preview?.grades?.self_status !== "approved";
  const enterGrades = offerGrades;      // the grades are a must: the application is not taken without them (uploaded by the school, or entered here)
  const gradeProblem = enterGrades ? gradeFormProblem(gRows, gFiles.length, gAck, gradeRules) : null;
  const gradesReady = !gradesInForm || schoolGrades || preview?.grades?.self_status === "approved" || (enterGrades && !gradeProblem);
  const wantsReconsideration = canAskReconsideration && askReconsideration;      // the choice is offered at once; the application itself is only sent once the grades are in (the Next button waits for them)
  // A scholar with an INC or a failed subject (in the school's grades, or among the grades entered here) sends the letter from the dean, the study plan and the clearance with the application; each has its own upload button.
  const enteredInc = enterGrades && (gRows.some(r => reservedMark(r.grade) === "INC") || needsDocuments(gRows, gradeRules));      // an INC, a DRP or a FAILED grade typed here shows the three upload buttons at once (read the way the database reads it)
  const docsComing = !!preview && ((preview.grades?.counts?.inc ?? 0) > 0 || (preview.grades?.counts?.failed ?? 0) > 0 || (preview.failed_effective ?? 0) > 0 || enteredInc || serverNeedsInc);      // a failed grade typed here is found by the database when the application is sent (serverNeedsInc)
  // The letter from the dean, the study plan and the clearance are NOT asked for with the application any more: they are required AFTER the grades are in (the Grades Approver approves the entered grades), from the Renewal tile.
  const incDocsNeeded = false, incDocsReady = true;
  // which of the three documents this case sends: one failed subject = study plan and clearance only; two or more failed subjects or an INC = all three
  const typedCounts = enterGrades ? gRows.reduce((c, r) => { const o = reservedMark(r.grade) === "INC" ? "inc" : localGradeOutcome(r.grade, gradeRules); return { failed: c.failed + (o === "failed" || o === "drp" ? 1 : 0), inc: c.inc + (o === "inc" ? 1 : 0) }; }, { failed: 0, inc: 0 }) : null;
  const caseCounts = typedCounts && (typedCounts.failed > 0 || typedCounts.inc > 0) ? typedCounts : { failed: Math.max((preview?.grades?.counts?.failed ?? 0) + (preview?.grades?.counts?.drp ?? 0), preview?.failed_effective ?? 0), inc: Math.max(preview?.grades?.counts?.inc ?? 0, preview?.open_inc ?? 0) };
  const docsToSend = docsForCase(caseCounts).length > 0 ? INC_FORM_DOCS.filter(d => docsForCase(caseCounts).includes(d.kind)) : INC_FORM_DOCS;
  // Next opens only when the grades are settled (the school's, or entered here) and the SDP is complied or a reconsideration is asked for.
  const gate = renewalNextGate(preview, { gradesEntered: enterGrades && !gradeProblem, reconsiderationAsked: wantsReconsideration, incDocsNeeded, incDocsReady });
  const inputCls = "w-full rounded-lg border border-[#062444]/25 px-3 py-2 text-[14px] outline-none focus:border-[#062444] bg-white";
  return (
    <div>
      <ol className="flex items-center gap-2 text-[13.5px] font-bold text-slate-700 mb-4" aria-label="Application steps">
        {["Confirm your details", "Check your SDP and grades", "Submit"].map((label, i) => (
          <li key={label} aria-current={step === i + 1 ? "step" : undefined} className={`flex items-center gap-1.5 ${step === i + 1 ? "text-[#062444]" : ""}`}>
            <span className={`flex h-6 w-6 items-center justify-center rounded-full text-[13px] ${step === i + 1 ? "bg-[#062444] text-white" : step > i + 1 ? "bg-green-700 text-white" : "bg-slate-200 text-slate-700"}`}>{step > i + 1 ? "✓" : i + 1}</span>
            <span className="hidden sm:inline">{label}</span>
          </li>
        ))}
      </ol>
      {wasRestored && (
        <p role="status" className="mb-3 flex flex-wrap items-center gap-x-2 rounded-lg border border-sky-200 bg-sky-50 px-3.5 py-2.5 text-[14px] text-sky-900">
          <span>We brought back what you had already typed{restoredAt ? ` (saved ${new Date(restoredAt).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })})` : ""}.</span>
          <button type="button" onClick={() => setWasRestored(false)} className="font-semibold underline">OK</button>
        </p>
      )}
      <p data-testid="draft-status" className="mb-3 flex flex-wrap items-center gap-x-3 text-[13px] text-slate-600" aria-live="polite">
        <span>Your progress is saved on this device as you go.{hasContent && draft.savedAt ? ` ${savedAtText(draft.savedAt)}.` : ""}</span>
        {hasContent && <button type="button" onClick={() => void startOver()} disabled={busy} className="font-semibold text-red-800 underline">Start over</button>}
      </p>

      {step === 1 && (
        <div className="space-y-3">
          <p className="text-[14px] text-slate-700">Please check that these are right. If something is wrong, correct it here — and tell us in the note on the next step.</p>
          <label className="block text-[14px] font-semibold text-[#062444]">School<input value={school} onChange={e => setSchool(e.target.value)} className={`${inputCls} mt-1 font-normal`} /></label>
          <label className="block text-[14px] font-semibold text-[#062444]">Program<input value={program} onChange={e => setProgram(e.target.value)} className={`${inputCls} mt-1 font-normal`} /></label>
          <label className="block text-[14px] font-semibold text-[#062444]">Year level<input value={yearLevel} onChange={e => setYearLevel(e.target.value)} className={`${inputCls} mt-1 font-normal`} /></label>
          <p className="text-[14px] text-slate-700">Term you are renewing for: <strong>{termLabelOf(w.schoolYear, w.term)}</strong></p>
          <div className="flex gap-2 pt-1">
            <button onClick={() => setStep(2)} disabled={!school.trim() || !program.trim() || !yearLevel.trim()} className="rounded-lg bg-[#062444] px-4 py-2 text-[14px] font-bold text-white disabled:opacity-50">Next</button>
            <button onClick={onCancel} className="rounded-lg border border-[#062444]/25 px-4 py-2 text-[14px] font-semibold text-[#062444]">{hasContent ? "Close for now (your draft is kept)" : "Cancel"}</button>
          </div>
        </div>
      )}

      {step === 2 && (
        <div className="space-y-3">
          {previewError && <p role="alert" className="text-[14px] text-red-700">{previewError}</p>}
          {!preview && !previewError && <p className="text-[14px] text-slate-600 flex items-center gap-2"><Loader2 size={15} className="animate-spin" aria-hidden="true" /> Loading what we have for you…</p>}
          {preview && <EvaluationSummary ev={preview} />}
          {preview && preview.sdp?.applicable && (preview.sdp.reconsideration?.status === "approved" || preview.sdp.by_reconsideration) && (
            <p role="status" data-testid="sdp-already-approved" className="rounded-lg border border-green-300 bg-green-50 px-3.5 py-2.5 text-[14px] text-green-950">
              <strong>Your SDP is settled.</strong> Your SDP reconsideration was already approved, so you are treated as complied and there is nothing to tick or ask for.
              {gate.blocker === "grades" ? " Only your grades are still needed before you can go on." : ""}
            </p>
          )}
          {preview && offerGrades && (
            <div className="rounded-lg border border-[#e6ecf5] bg-[#f7f9fc] px-3.5 py-3 text-[14px] text-slate-900">
              <p className="font-bold text-[#062444]">Your grades</p>
              <p className="mt-1">Your school has not uploaded your grades yet, so please enter them here, with a screenshot. You cannot apply for renewal without your grades. The Grades Approver checks them, and when your school uploads its grades they replace the ones you entered.</p>
              <div className="mt-2 space-y-2">
                <SelfGradesForm basis={preview.basis_school_year && preview.basis_term ? termLabelOf(preview.basis_school_year, preview.basis_term) : "the previous semester"} rows={gRows} setRows={setGRows} keep={[]} setKeep={() => undefined} newFiles={gFiles} setNewFiles={setGFiles} ack={gAck} setAck={setGAck} onError={setGError} />
                {gError && <p role="alert" className="text-red-700">{gError}</p>}
                {gradeProblem && <p className="text-amber-900">Still needed before you can go on: {gradeProblem}</p>}
              </div>
            </div>
          )}
          {preview && gradesInForm && schoolGrades && (
            <p className="rounded-lg border border-green-300 bg-green-50 px-3.5 py-2.5 text-[14px] text-green-950">Your school has already uploaded your grades, so you do not need to enter them.</p>
          )}
          {preview && canAskReconsideration && (
            <div className="rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-3 text-[14px] text-amber-950">
              <p className="font-bold mb-1">Your SDP is not complete</p>
              <p>Lacking: <strong>{sdpLackingText(preview.sdp!.lacking)}</strong>. Until the credits are recorded, your renewal waits on hold.</p>
              <p className="mt-1.5">You can ask for an <strong>SDP reconsideration</strong> together with this application. It is decided by the SDP reconsideration approver.</p>
              {!gradesReady && <p className="mt-1.5 font-semibold" data-testid="sdp-tick-grades-note">You can tick it now. Your application, with this request, is sent only after your grades are entered above (or your school has uploaded them).</p>}
              <p className="mt-1.5">{sdpReconsiderationImplication(preview)}</p>
              <label className="mt-2.5 flex cursor-pointer items-start gap-2 font-semibold">
                <input type="checkbox" checked={askReconsideration} onChange={e => setAskReconsideration(e.target.checked)} className="mt-1 h-4 w-4 shrink-0" />
                <span>Yes, I want to ask for an SDP reconsideration. I understand that if it is approved, the lacking credits are added to my SDP requirement for the next semester.</span>
              </label>
            </div>
          )}
          {preview && docsComing && (
            <div className="rounded-lg border border-sky-200 bg-sky-50 px-3.5 py-3 text-[14px] text-sky-950">
              <p className="font-bold">Documents you will send after your grades are approved</p>
              <p className="mt-1">You have an INC or a failed subject. You do not send any document now. {offerGrades ? "Enter your grades and submit; the Grades Approver checks them." : "Submit your application."} <strong>After your grades are approved</strong> you will be asked, in your Renewal tile, to upload {docsToSend.length === 3 ? "these three documents" : "these two documents"}; you can book your consultation first, and the consultation staff approve each document before your new scholarship status is endorsed:</p>
              <ul className="mt-1.5 list-disc pl-5">{docsToSend.map(d => <li key={d.kind}><strong>{d.label}</strong>: {d.hint}</li>)}</ul>
            </div>
          )}
          {preview && (preview.required_documents ?? []).filter(d => !(incDocsNeeded && INC_FORM_DOCS.some(x => x.kind === d.kind))).length > 0 && (
            <div className="rounded-lg border border-sky-200 bg-sky-50 px-3.5 py-3 text-[14px] text-sky-900">
              <p className="font-bold mb-1">Documents you will need</p>
              <ul className="list-disc pl-5">{preview.required_documents!.filter(d => !(incDocsNeeded && INC_FORM_DOCS.some(x => x.kind === d.kind))).map(d => <li key={d.kind}>{d.label}</li>)}</ul>
              <p className="mt-1.5">You can upload them right after you submit.</p>
            </div>
          )}
          <label className="block text-[14px] font-semibold text-[#062444]">
            Something wrong? Tell the evaluator (optional)
            <textarea value={note} onChange={e => setNote(e.target.value)} rows={3} maxLength={1000} placeholder="For example: my Science grade should be 1.5, not 2.0." className={`${inputCls} mt-1 font-normal`} />
          </label>
          {preview && !gate.open && gate.blocker === "sdp" && (
            <p role="status" className="rounded-lg border border-red-300 bg-red-50 px-3.5 py-2.5 text-[14px] text-red-900">
              You cannot go on yet: your SDP is not complete. {canAskReconsideration ? "Tick the box above to ask for an SDP reconsideration, and you can go on." : "Complete your SDP credits before you apply."}
            </p>
          )}
          {preview && !gate.open && gate.blocker === "documents" && (
            <p role="status" className="rounded-lg border border-red-300 bg-red-50 px-3.5 py-2.5 text-[14px] text-red-900">
              You cannot go on yet: upload the letter from your dean, the study plan and the clearance (each has its own button above).
            </p>
          )}
          {preview && gate.open && gate.waitsFor.length > 0 && (
            <p role="status" className="rounded-lg border border-sky-200 bg-sky-50 px-3.5 py-2.5 text-[14px] text-sky-900">
              You can go on and submit. Your renewal then waits for {gate.waitsFor.map(w => (w === "grades" ? "the Grades Approver" : "the SDP reconsideration approver")).join(" and ")} before the next step.
            </p>
          )}
          <div className="flex gap-2 pt-1">
            <button onClick={() => setStep(3)} disabled={!preview || !gate.open} className="rounded-lg bg-[#062444] px-4 py-2 text-[14px] font-bold text-white disabled:opacity-50">Next</button>
            <button onClick={() => setStep(1)} className="rounded-lg border border-[#062444]/25 px-4 py-2 text-[14px] font-semibold text-[#062444]">Back</button>
          </div>
        </div>
      )}

      {step === 3 && (
        <div className="space-y-3">
          <p className="text-[14px] text-slate-700">You are applying for renewal for <strong>{termLabelOf(w.schoolYear, w.term)}</strong>{data.state === "late" ? ". The window has closed, so the evaluator has to accept your application first." : "."}</p>
          <ul className="text-[14px] text-slate-700 list-disc pl-5">
            <li>School: {school}</li><li>Program: {program}</li><li>Year level: {yearLevel}</li>
            {note.trim() && <li>Your note: {note.trim()}</li>}
            {enterGrades && <li>Your grades: <strong>{gRows.length} subject{gRows.length === 1 ? "" : "s" } entered</strong> with {gFiles.length} image{gFiles.length === 1 ? "" : "s"}, sent with your application for the Grades Approver to check</li>}
            {incDocsNeeded && <li>Documents: <strong>{INC_FORM_DOCS.map(d => `${d.label} (${incFiles[d.kind].length})`).join(", ")}</strong>, sent with your application for the evaluator to approve</li>}
            {wantsReconsideration && <li>SDP reconsideration: <strong>requested</strong> (lacking {sdpLackingText(preview?.sdp?.lacking)})</li>}
          </ul>
          {error && <p role="alert" className="text-[14px] text-red-700">{error}</p>}
          <div className="flex gap-2 pt-1">
            <button onClick={() => void submit()} disabled={busy} className="inline-flex items-center gap-2 rounded-lg bg-[#062444] px-4 py-2 text-[14px] font-bold text-white disabled:opacity-60">
              {busy && <Loader2 size={15} className="animate-spin" aria-hidden="true" />} Submit my application
            </button>
            <button onClick={() => setStep(2)} disabled={busy} className="rounded-lg border border-[#062444]/25 px-4 py-2 text-[14px] font-semibold text-[#062444]">Back</button>
          </div>
        </div>
      )}
    </div>
  );
}

/** One upload button of the INC documents in the application form: choose a file (more can be added, up to 3), see it listed, remove it. */
function IncDocPicker({ kind, label, hint, files, setFiles }: { kind: DocKind; label: string; hint: string; files: File[]; setFiles: (f: File[]) => void }) {
  const [problem, setProblem] = useState("");
  const input = useRef<HTMLInputElement | null>(null);
  function pick(file: File | undefined) {
    if (!file) return;
    const p = validateRenewalFile(file, files.length);
    if (input.current) input.current.value = "";
    if (p) { setProblem(p); return; }
    setProblem(""); setFiles([...files, file]);
  }
  return (
    <li className="rounded-lg border border-amber-200 bg-white px-3 py-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="font-semibold text-[#062444]">{label} {files.length > 0 ? <span className="font-bold text-green-800">— added ✓</span> : <span className="font-bold text-amber-900">— needed</span>}</p>
          <p className="text-[13.5px] text-slate-700">{hint}</p>
        </div>
        <input ref={input} type="file" accept={DOC_ACCEPT} className="sr-only" id={`inc-up-${kind}`} aria-label={`Upload ${label}`} onChange={e => pick(e.target.files?.[0])} />
        <label htmlFor={`inc-up-${kind}`} className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#062444]/25 bg-white px-3 py-1.5 text-[14px] font-semibold text-[#062444] hover:bg-[#f7f9fc]">
          <FileUp size={14} aria-hidden="true" /> {files.length ? "Add another file" : "Upload file"}
        </label>
      </div>
      {files.length > 0 && (
        <ul className="mt-1.5 space-y-1">
          {files.map((f, i) => (
            <li key={`${f.name}-${i}`} className="flex flex-wrap items-center gap-2 text-[14px] text-slate-700">
              <Paperclip size={14} aria-hidden="true" /> <span className="font-semibold">{f.name}</span>
              <button type="button" onClick={() => setFiles(files.filter((_, j) => j !== i))} aria-label={`Remove ${f.name}`} className="ml-auto inline-flex items-center gap-1 text-red-700 hover:underline"><Trash2 size={13} aria-hidden="true" /> Remove</button>
            </li>
          ))}
        </ul>
      )}
      {problem && <p role="alert" className="mt-1 text-red-700">{problem}</p>}
    </li>
  );
}

/** The SDP result and the grades "as the system has them". Shared by the apply step and the tracker. */
function EvaluationSummary({ ev }: { ev: RenewalEvaluation }) {
  const sdp = ev.sdp, g = ev.grades;
  const basis = ev.basis_school_year && ev.basis_term ? termLabelOf(ev.basis_school_year, ev.basis_term) : "the previous semester";
  // An approved SDP reconsideration means "complied" for the semester: once it is approved nothing says the SDP is lacking any more (even when the credit check on its own would not say complied)
  const rcApproved = !!sdp?.applicable && (sdp.reconsideration?.status === "approved" || !!sdp.by_reconsideration);
  return (
    <div className="space-y-3">
      <div className="rounded-lg border border-[#e6ecf5] bg-[#f7f9fc] px-3.5 py-3">
        <p className="text-[14px] font-bold text-[#062444] mb-1">SDP for {basis}</p>
        {sdp && !sdp.applicable && <p className="text-[14px] text-slate-700">Summer renewal has no SDP requirement.</p>}
        {sdp?.applicable && sdp.complied && !rcApproved && <p className="text-[14px] text-green-800 flex items-center gap-1.5"><CheckCircle2 size={15} aria-hidden="true" /> Complied — you have the credits needed in each category.</p>}
        {rcApproved && <p className="text-[14px] text-green-800 flex items-center gap-1.5"><CheckCircle2 size={15} aria-hidden="true" /> Complied through your approved SDP reconsideration.</p>}
        {sdp?.applicable && !sdp.complied && !rcApproved && <p className="text-[14px] text-amber-900 flex items-center gap-1.5"><XCircle size={15} aria-hidden="true" /> Not complied yet — {sdp.missing ?? "some credits are missing"}.</p>}
        {sdp?.applicable && (
          <p className="text-[13.5px] text-slate-600 mt-1">Institutional Volunteerism {sdp.community_service ?? 0}/{sdp.required?.community_service ?? 3} · Community Volunteerism {sdp.community_volunteerism ?? 0}/{sdp.required?.community_volunteerism ?? 3} · Formation Program {sdp.formation_program ?? 0}/{sdp.required?.formation_program ?? 3}</p>
        )}
        {sdp?.applicable && sdp.reconsideration?.status === "pending" && (
          <p className="mt-2 rounded-md border border-amber-300 bg-amber-50 px-2.5 py-2 text-[14px] text-amber-950"><strong>SDP reconsideration: waiting for a decision.</strong> {sdpReconsiderationImplication(ev)}</p>
        )}
        {sdp?.applicable && sdp.reconsideration?.status === "approved" && (
          <p className="mt-2 rounded-md border border-green-300 bg-green-50 px-2.5 py-2 text-[14px] text-green-950"><strong>SDP reconsideration approved{sdp.reconsideration.decided_at ? ` on ${formatDay(sdp.reconsideration.decided_at)}` : ""}.</strong> The credits that were lacking ({sdpLackingText(sdp.reconsideration.lacking)}) are added to your SDP requirement for {sdp.next_school_year && sdp.next_semester ? termLabelOf(sdp.next_school_year, sdp.next_semester) : "the next semester"}.{sdp.reconsideration.note ? ` Note: ${sdp.reconsideration.note}` : ""}</p>
        )}
        {sdp?.applicable && sdp.reconsideration?.status === "denied" && (
          <p className="mt-2 rounded-md border border-red-300 bg-red-50 px-2.5 py-2 text-[14px] text-red-950"><strong>SDP reconsideration was not approved.</strong>{sdp.reconsideration.note ? ` Reason: ${sdp.reconsideration.note}` : ""} Your renewal stays on hold until the missing credits are recorded.</p>
        )}
      </div>
      <div className="rounded-lg border border-[#e6ecf5] bg-[#f7f9fc] px-3.5 py-3">
        <p className="text-[14px] font-bold text-[#062444] mb-1">Grades for {basis}</p>
        {g?.self_reported && <p className="text-[14px] text-green-900 mb-1">These are the grades you entered, approved by the Grades Approver. They count until your school uploads its own.</p>}
        {g && g.state !== "ready" && <p className="text-[14px] text-slate-700">{g.reason}</p>}
        {g && g.state === "ready" && (
          <>
            <p className="text-[14px] text-slate-700">{g.counts.total} subject{g.counts.total === 1 ? "" : "s"}: {g.counts.passed} passed{g.counts.failed ? `, ${g.counts.failed} failed` : ""}{g.counts.inc ? `, ${g.counts.inc} INC` : ""}{g.counts.review ? `, ${g.counts.review} to review` : ""}.</p>
            {[...g.failed_subjects.map(s => ({ ...s, tag: s.outcome === "drp" ? "DRP (counts as failed)" : "Failed" })), ...g.inc_subjects.map(s => ({ ...s, tag: "INC" }))].length > 0 && (
              <ul className="mt-1 text-[14px] text-slate-700">
                {[...g.failed_subjects.map(s => ({ ...s, tag: s.outcome === "drp" ? "DRP (counts as failed)" : "Failed" })), ...g.inc_subjects.map(s => ({ ...s, tag: "INC" }))].map(s => (
                  <li key={s.code + s.tag}><strong>{s.subject}</strong> — {s.grade} <span className="font-bold text-red-800">({s.tag})</span></li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>
    </div>
  );
}

// ── After applying: the tracker ──────────────────────────────
function Tracker({ data, overview, onChanged }: { data: MyRenewalWindow; overview: MyRenewalOverview; onChanged: () => Promise<void> }) {
  const record = data.record!;
  const ev = record.evaluation;
  const [showHistory, setShowHistory] = useState(false);
  const [note, setNote] = useState("");
  const [flagging, setFlagging] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const openInc = data.incItems.filter(i => i.state === "open");
  const progress = useMemo(() => renewalProgress(record.stage, ev, { consultState: data.consultState, hasBooking: data.booking !== null, incOpen: openInc.length > 0 }),
    [record.stage, ev, data.consultState, data.booking, openInc.length]);
  const steps = useMemo(() => buildNextSteps(data), [data]);

  async function flag() {
    setBusy(true); setMessage(null);
    const r = await flagRenewalProblem(record.id, note);
    setBusy(false);
    if (!r.ok) { setMessage({ ok: false, text: r.error }); return; }
    setMessage({ ok: true, text: "Thank you — the evaluator will see your note." }); setNote(""); setFlagging(false); await onChanged();
  }
  async function resubmit() {
    setBusy(true); setMessage(null);
    const r = await resubmitRenewal(record.id, note);
    setBusy(false);
    if (!r.ok) { setMessage({ ok: false, text: r.error }); return; }
    setNote(""); await onChanged();
  }

  const canFlag = !["renewed", "removed", "reconsidered", "division_head_approved", "late_declined", "not_required"].includes(record.stage);
  return (
    <div className="space-y-4">
      <RenewalProgressBar steps={progress} />
      <div className="rounded-xl border-2 border-[#062444] bg-white px-4 py-4" aria-label="Your next step">
        <p className="text-[13px] font-bold uppercase tracking-wide text-[#006aa3]">Your next step</p>
        <p className="mt-1 text-[17px] font-bold leading-snug text-[#062444]">{steps[0]}</p>
        {steps.length > 1 && (
          <>
            <p className="mt-3 text-[14px] font-semibold text-slate-800">Then:</p>
            <ul className="mt-1 list-disc pl-5 text-[14px] text-slate-800 space-y-1">{steps.slice(1).map((s, i) => <li key={i}>{s}</li>)}</ul>
          </>
        )}
        {record.stage === "returned" && (
          <div className="mt-3">
            <label className="block text-[14px] font-semibold text-[#062444]">A note for the evaluator (optional)
              <textarea value={note} onChange={e => setNote(e.target.value)} rows={2} maxLength={1000} className="mt-1 w-full rounded-lg border border-[#062444]/25 px-3 py-2 text-[14px] font-normal outline-none focus:border-[#062444] bg-white" />
            </label>
            <button onClick={() => void resubmit()} disabled={busy} className="mt-2 inline-flex items-center gap-2 rounded-lg bg-[#062444] px-4 py-2 text-[14px] font-bold text-white disabled:opacity-60">
              {busy && <Loader2 size={15} className="animate-spin" aria-hidden="true" />} Submit again
            </button>
          </div>
        )}
      </div>

      {record.stage === "renewed" && <CsrDownload recordId={record.id} />}

      <ConsultationSection data={data} onChanged={onChanged} />

      {record.isLate && record.stage !== "late_pending" && record.lateReason && <p className="text-[14px] text-slate-700">Late application: {record.lateReason}</p>}
      {ev.grades && ev.sdp && record.stage !== "late_pending" && <EvaluationSummary ev={ev} />}
      {ev.grades && record.stage !== "late_pending" && canFlag && <SelfGradesSection record={record} ev={ev} scholarIdNumber={overview.scholar.scholarIdNumber} onChanged={onChanged} />}
      {record.ruleText && !["late_pending", "waiting_grades", "sdp_on_hold"].includes(record.stage) && (
        <p className="text-[14px] text-slate-700"><strong className="text-[#062444]">How your case is handled:</strong> {record.ruleText}</p>
      )}

      {openInc.length > 0 && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-3 text-[14px] text-amber-950">
          <p className="font-bold mb-1">Your INC subject{openInc.length > 1 ? "s" : ""} (temporary probation)</p>
          <ul>{openInc.map(i => <li key={i.id}><strong>{i.subject}</strong> — {i.deadline ? `deadline ${formatDay(i.deadline)} (${daysLeftText(daysUntil(i.deadline))})` : "Deadline: to be set at consultation"}</li>)}</ul>
        </div>
      )}

      <DocumentsSection data={data} overview={overview} onChanged={onChanged} />

      {canFlag && (
        <div>
          {!flagging ? (
            <button onClick={() => setFlagging(true)} className="inline-flex items-center gap-1.5 text-[14px] font-semibold text-[#00709f] hover:underline"><Flag size={14} aria-hidden="true" /> Something doesn't look right? Tell the evaluator</button>
          ) : (
            <div>
              <label className="block text-[14px] font-semibold text-[#062444]">Describe the problem
                <textarea value={note} onChange={e => setNote(e.target.value)} rows={3} maxLength={1000} className="mt-1 w-full rounded-lg border border-[#062444]/25 px-3 py-2 text-[14px] font-normal outline-none focus:border-[#062444] bg-white" />
              </label>
              <div className="mt-2 flex gap-2">
                <button onClick={() => void flag()} disabled={busy || note.trim().length < 5} className="rounded-lg bg-[#062444] px-4 py-2 text-[14px] font-bold text-white disabled:opacity-50">Send note</button>
                <button onClick={() => { setFlagging(false); setNote(""); }} className="rounded-lg border border-[#062444]/25 px-4 py-2 text-[14px] font-semibold text-[#062444]">Cancel</button>
              </div>
            </div>
          )}
          {record.scholarNote && !flagging && <p className="text-[14px] text-slate-700 mt-2">Your note to the evaluator: “{record.scholarNote}”</p>}
        </div>
      )}
      {message && <p role={message.ok ? "status" : "alert"} className={`text-[14px] ${message.ok ? "text-green-800" : "text-red-700"}`}>{message.text}</p>}

      <div>
        <button onClick={() => setShowHistory(v => !v)} aria-expanded={showHistory} className="inline-flex items-center gap-1 text-[14px] font-semibold text-[#00709f] hover:underline">
          {showHistory ? <ChevronUp size={15} aria-hidden="true" /> : <ChevronDown size={15} aria-hidden="true" />} {showHistory ? "Hide" : "Show"} history
        </button>
        {showHistory && (
          <ol className="mt-2 space-y-2 border-l-2 border-[#e6ecf5] pl-4">
            {data.history.map((h, i) => (
              <li key={i} className="text-[14px] text-slate-700"><span className="font-bold text-[#062444]">{formatDateTime(h.at)}</span> — {h.actor}{h.note ? `: ${h.note}` : ""}</li>
            ))}
          </ol>
        )}
      </div>
    </div>
  );
}

// ── Documents ────────────────────────────────────────────────
function DocumentsSection({ data, overview, onChanged }: { data: MyRenewalWindow; overview: MyRenewalOverview; onChanged: () => Promise<void> }) {
  const record = data.record!;
  const required = record.evaluation.required_documents ?? [];
  const [busyKind, setBusyKind] = useState<DocKind | null>(null);
  const [error, setError] = useState("");
  const refs = useRef<Partial<Record<DocKind, HTMLInputElement | null>>>({});
  const editableStage = !["renewed", "removed", "reconsidered", "division_head_approved", "late_declined", "not_required", "late_pending"].includes(record.stage);
  // A RENEWED application is finished, except for a document the staff opened for resubmission (it shows as returned): the scholar can upload a new file for that one only.
  const reopened = (kind: DocKind) => record.stage === "renewed" && data.documents.some(d => d.kind === kind && d.status === "returned");
  const editable = editableStage;

  // the documents to show: the required ones, plus (for a renewed application) any document that was opened for resubmission
  const shownDocs = [...required, ...(record.stage === "renewed" ? DOC_NEEDS_APPROVAL.filter(k => !required.some(q => q.kind === k) && data.documents.some(d => d.kind === k)).map(k => ({ kind: k, label: DOC_LABEL[k], satisfied: true, approved: data.documents.some(d => d.kind === k && d.status === "accepted") })) : [])];

  if (shownDocs.length === 0 && data.documents.length === 0) return null;

  async function onPick(kind: DocKind, file: File | undefined) {
    if (!file || (DOC_NEEDS_APPROVAL.includes(kind) && data.documents.some(d => d.kind === kind && d.status === "accepted"))) return;      // an approved document is final
    setBusyKind(kind); setError("");
    const r = await uploadRenewalDocument({ file, scholarIdNumber: overview.scholar.scholarIdNumber, recordId: record.id, kind, existingOfKind: data.documents.filter(d => d.kind === kind).length });
    setBusyKind(null);
    if (refs.current[kind]) refs.current[kind]!.value = "";
    if (!r.ok) { setError(r.error); return; }
    await onChanged();
  }
  async function remove(doc: RenewalDocument) {
    setError("");
    const r = await deleteRenewalDocument(doc);
    if (!r.ok) { setError(r.error); return; }
    await onChanged();
  }
  async function open(doc: RenewalDocument) {
    const r = await getRenewalDocumentUrl(doc.storagePath);
    if (r.ok) window.open(r.url, "_blank", "noopener"); else setError(r.error);
  }

  return (
    <div>
      <h4 className="text-[14px] font-bold text-[#062444] mb-2">Your documents</h4>
      <ul className="space-y-3">
        {shownDocs.map(shown => {
          const files = data.documents.filter(d => d.kind === shown.kind);
          // A RENEWED application is not checked again, so the "satisfied / approved" it saved when it was last checked can be out of date (the staff may have opened the document for
          // resubmission since). For it the files themselves tell: an approved file locks the document, a returned one does not.
          const req = record.stage === "renewed" ? { ...shown, satisfied: files.some(d => d.status !== "returned"), approved: files.some(d => d.status === "accepted") } : shown;
          const locked = DOC_NEEDS_APPROVAL.includes(req.kind) && (req.approved || files.some(d => d.status === "accepted"));      // approved = final: no other file can be added
          return (
            <li key={req.kind} className="rounded-lg border border-[#e6ecf5] px-3.5 py-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-[14px] font-semibold text-[#062444]">{req.label} {!req.satisfied ? <span className="text-amber-900 font-bold">— needed</span> : DOC_NEEDS_APPROVAL.includes(req.kind) && !req.approved ? <span className="text-sky-900 font-bold">— uploaded, waiting for approval</span> : <span className="text-green-800 font-bold">— {DOC_NEEDS_APPROVAL.includes(req.kind) ? "approved" : "uploaded"} ✓</span>}</p>
                {locked && <span className="inline-flex items-center gap-1.5 rounded-lg bg-green-50 border border-green-300 px-3 py-1.5 text-[14px] font-bold text-green-900"><CheckCircle2 size={14} aria-hidden="true" /> Approved</span>}
                {(editable || reopened(req.kind)) && !locked && (
                  <>
                    <input ref={el => { refs.current[req.kind] = el; }} type="file" accept={DOC_ACCEPT} className="sr-only" id={`up-${req.kind}`} aria-label={`Upload ${DOC_LABEL[req.kind]}`} onChange={e => void onPick(req.kind, e.target.files?.[0])} />
                    <label htmlFor={`up-${req.kind}`} className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#062444]/25 px-3 py-1.5 text-[14px] font-semibold text-[#062444] hover:bg-[#f7f9fc]">
                      {busyKind === req.kind ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <FileUp size={14} aria-hidden="true" />} {files.length ? "Add another file" : "Upload file"}
                    </label>
                  </>
                )}
              </div>
              {req.kind === "study_plan" && <StudyPlanFormLink />}
              {files.length > 0 && (
                <ul className="mt-2 space-y-1">
                  {files.map(f => (
                    <li key={f.id} className="flex flex-wrap items-center gap-2 text-[14px] text-slate-700">
                      <Paperclip size={14} aria-hidden="true" />
                      <button onClick={() => void open(f)} className="font-semibold text-[#00709f] hover:underline">{f.fileName}</button>
                      <span>· {f.status === "accepted" ? "approved" : f.status === "returned" ? "returned — please upload a new one" : "received"}</span>
                      {f.reviewerComment && <span>· “{f.reviewerComment}”</span>}
                      {(editable || reopened(req.kind)) && f.status !== "accepted" && <button onClick={() => void remove(f)} aria-label={`Remove ${f.fileName}`} className="ml-auto inline-flex items-center gap-1 text-red-700 hover:underline"><Trash2 size={13} aria-hidden="true" /> Remove</button>}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
      {error && <p role="alert" className="mt-2 text-[14px] text-red-700">{error}</p>}
      <p className="mt-2 text-[13.5px] text-slate-600">PDF, Word, JPG, PNG or WebP · up to 10 MB each · up to 3 files per document.</p>
    </div>
  );
}
