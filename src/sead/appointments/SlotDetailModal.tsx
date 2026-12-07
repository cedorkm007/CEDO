import { useEffect, useState } from "react";
import { CheckCircle2, Loader2, UserX } from "lucide-react";
import { RenewalStageBadge } from "@/app/components/RenewalStageBadge";
import { consultHalf, formatSlot } from "@/lib/renewal";
import { fetchSlotAutoNoShow, fetchSlotPrefill, fetchSlotReferrer, fetchSlotScholarInfo, markSlot,setHardCopyReceived, type AttendedPrefill, type CalendarSlot, type SlotScholarInfo } from "../appointmentsApi";
import { gwaLine, infoText } from "@/lib/bookingInfo";
import { ModalShell } from "../components/SeadUiShell";
import { AddDailyRecordModal } from "../components/AddDailyRecordModal";
import { ConsultationTypeEditor } from "./ConsultationTypeEditor";

/** One booked appointment: who, what case, and the actions — Attended (opens the pre-filled Daily Record) or No-show. */
export function SlotDetailModal({ slot, onClose, onChanged }: { slot: CalendarSlot; onClose: () => void; onChanged: () => Promise<void> }) {
  const [busy, setBusy] = useState<"attended" | "no_show" | "form" | "hard" | null>(null);
  const [error, setError] = useState("");
  const [prefill, setPrefill] = useState<AttendedPrefill | null>(null);
  const started = new Date(slot.startsAt).getTime() <= Date.now();
  // about the scholar: course, year level, barangay, school and GWA (read when the pop-up opens; the pop-up works without it)
  const [info, setInfo] = useState<SlotScholarInfo | null>(null);
  const [infoState, setInfoState] = useState<"loading" | "ok" | "missing" | "error">("loading");
  useEffect(() => {
    let off = false;
    setInfo(null); setInfoState("loading");
    void fetchSlotScholarInfo(slot.slotId).then(r => { if (off) return; if (r.ok) { setInfo(r.info); setInfoState("ok"); } else setInfoState(r.missing ? "missing" : "error"); });
    return () => { off = true; };
  }, [slot.slotId]);
  // who referred the scholar for this appointment (only an appointment that came from a referral has one)
  const [referrer, setReferrer] = useState<string | null>(null);
  useEffect(() => {
    let off = false;
    setReferrer(null);
    void fetchSlotReferrer(slot.slotId).then(r => { if (!off) setReferrer(r.referredBy); });
    return () => { off = true; };
  }, [slot.slotId]);
  const gwa = info ? gwaLine(info.gwa, info.scale, info.gwaYear, info.gwaTerm) : null;
  // automatic No-show: null until known, and stays null when the database update that adds it has not been run
  const [autoNoShow, setAutoNoShow] = useState<boolean | null>(null);
  useEffect(() => {
    let off = false;
    setAutoNoShow(null);
    void fetchSlotAutoNoShow(slot.slotId).then(v => { if (!off) setAutoNoShow(v); });
    return () => { off = true; };
  }, [slot.slotId]);
  const missedAt = consultHalf(slot.startsAt) === "AM" ? "12:00 noon" : "5:00 PM";

  async function mark(outcome: "attended" | "no_show") {
    if (outcome === "no_show" && !window.confirm(`Mark ${slot.scholarName} as a no-show? They will be told to book a new time.`)) return;
    if (outcome === "attended" && slot.state === "no_show" && !window.confirm(`Mark ${slot.scholarName} as Attended instead? The automatic no-show is removed and they are told.`)) return;
    setBusy(outcome); setError("");
    const r = await markSlot(slot.slotId, outcome);
    setBusy(null);
    if (!r.ok) { setError(r.error); return; }
    if (r.nextBooking) window.alert(`Corrected. ${slot.scholarName} had already booked another time (${formatSlot(r.nextBooking)}). That booking is still on the calendar.`);
    if (outcome === "attended" && r.prefill) { setPrefill(r.prefill); return; }
    await onChanged();
  }
  async function openRecord() {
    setBusy("form"); setError("");
    const r = await fetchSlotPrefill(slot.slotId);
    setBusy(null);
    if (!r.ok) { setError(r.error); return; }
    setPrefill(r.prefill);
  }
  async function tickHardCopy() {
    if (!slot.recordId) return;
    setBusy("hard"); setError("");
    const r = await setHardCopyReceived(slot.recordId, true);
    setBusy(null);
    if (!r.ok) { setError(r.error); return; }
    await onChanged();
  }

  if (prefill) {
    return <AddDailyRecordModal prefill={prefill} onClose={() => { setPrefill(null); void onChanged(); }} onCreated={() => { void onChanged(); }} />;
  }

  return (
    <ModalShell title="Consultation appointment" onClose={onClose} wide>
      <div className="space-y-1 text-[14px] text-slate-800">
        <p className="text-[16px] font-bold text-[#062444]">{slot.scholarName}</p>
        <p>{slot.scholarIdNumber} · {formatSlot(slot.startsAt)}</p>
        <p>{slot.typeLabel ?? "Consultation"} · {slot.minutes ?? 10} minutes</p>
        <p>{slot.termLabel ? `Renewal for ${slot.termLabel}` : !slot.recordId ? "Referred for a consultation" : ""}{slot.caseSummary ? ` · ${slot.caseSummary}` : ""}</p>
        {referrer && <p>Referred by: <strong className="text-slate-900">{referrer}</strong></p>}
        {slot.stage && <div className="pt-1"><RenewalStageBadge stage={slot.stage} full /></div>}
        {infoState !== "missing" && (
          <dl aria-label="About the scholar" aria-busy={infoState === "loading"} className="mt-2 grid grid-cols-[7rem_1fr] gap-x-3 gap-y-1.5 rounded-lg bg-[#f7f9fc] px-3 py-2.5 text-[14px]">
            {([["Course", info ? infoText(info.course) : null], ["Year level", info ? infoText(info.yearLevel) : null], ["Barangay", info ? infoText(info.barangay) : null], ["School", info ? infoText(info.school) : null]] as const).map(([label, value]) => (
              <div key={label} className="contents">
                <dt className="text-slate-600">{label}</dt>
                <dd className="font-medium text-slate-900 break-words">{value ?? (infoState === "error" ? "—" : <span className="inline-block h-4 w-32 animate-pulse rounded bg-slate-200 align-middle" aria-hidden="true" />)}</dd>
              </div>
            ))}
            <dt className="text-slate-600">GWA</dt>
            <dd className="text-slate-900">
              {gwa ? <><span className="font-bold">{gwa.value}</span>{gwa.note && <span className="block text-[13px] font-normal text-slate-700">{gwa.note}</span>}</> : infoState === "error" ? "—" : <span className="inline-block h-4 w-20 animate-pulse rounded bg-slate-200 align-middle" aria-hidden="true" />}
            </dd>
            {infoState === "error" && <div role="status" className="col-span-2 text-[13px] text-amber-900">Couldn't load the scholar's information. The appointment still works.</div>}
          </dl>
        )}
        {slot.noShowCount > 0 && <p className="text-red-800 font-semibold">Missed {slot.noShowCount} earlier consultation{slot.noShowCount === 1 ? "" : "s"} for this renewal.</p>}
        {slot.isSummer && <p>Summer renewal: the prospectus hard copy should be brought. Hard copy received: <strong>{slot.hardCopy ? "yes" : "not yet"}</strong>.</p>}
      </div>

      {slot.state === "booked" && (
        <div className="pt-3">
          <div className="mb-3"><ConsultationTypeEditor slotId={slot.slotId} onChanged={() => void onChanged()} /></div>
          <div className="flex flex-wrap gap-2">
            <button onClick={() => void mark("attended")} disabled={busy !== null} className="inline-flex items-center gap-1.5 rounded-lg bg-green-800 px-4 py-2 text-[14px] font-bold text-white hover:bg-green-900 disabled:opacity-60">
              {busy === "attended" ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <CheckCircle2 size={15} aria-hidden="true" />} Attended
            </button>
            <button onClick={() => void mark("no_show")} disabled={busy !== null || !started} className="inline-flex items-center gap-1.5 rounded-lg border border-red-700 px-4 py-2 text-[14px] font-bold text-red-800 hover:bg-red-50 disabled:opacity-50">
              {busy === "no_show" ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <UserX size={15} aria-hidden="true" />} No-show
            </button>
          </div>
          {!started && <p className="mt-1.5 text-[13.5px] text-slate-700">No-show can be marked once the booked morning or afternoon has started.</p>}
          <p className="mt-1.5 text-[13.5px] text-slate-700">“Attended” opens the Daily Record, already filled in from the scholar's grades.</p>
          {autoNoShow !== null && <p className="mt-1.5 text-[13.5px] font-semibold text-amber-900">If this is not marked Attended by {missedAt} on the booked day, it is marked No-show automatically.</p>}
        </div>
      )}
      {slot.state === "attended" && (
        <div className="pt-3 space-y-2">
          <p className="text-[14px] text-green-900 font-semibold">Attended.</p>
          {!slot.dailyRecordId && <button onClick={() => void openRecord()} disabled={busy !== null} className="rounded-lg bg-[#062444] px-4 py-2 text-[14px] font-bold text-white hover:bg-[#0a3a6e] disabled:opacity-60">Fill in the Daily Record</button>}
          {slot.dailyRecordId && <p className="text-[14px] text-slate-800">The Daily Record was saved (see Daily Records).</p>}
          {slot.isSummer && !slot.hardCopy && <button onClick={() => void tickHardCopy()} disabled={busy !== null} className="rounded-lg border border-[#062444]/40 px-4 py-2 text-[14px] font-bold text-[#062444] hover:bg-[#f7f9fc] disabled:opacity-60">Prospectus hard copy received</button>}
        </div>
      )}
      {slot.state === "no_show" && !autoNoShow && <p className="pt-3 text-[14px] text-red-800 font-semibold">Marked as a no-show. The scholar was told to book a new time.</p>}
      {slot.state === "no_show" && autoNoShow && (
        <div className="pt-3 space-y-2">
          <p className="text-[14px] text-red-800 font-semibold">Marked as a no-show automatically: it was not marked Attended when the schedule ended.</p>
          <button type="button" onClick={() => void mark("attended")} disabled={busy !== null} className="inline-flex items-center gap-1.5 rounded-lg bg-green-800 px-4 py-2 text-[14px] font-bold text-white hover:bg-green-900 disabled:opacity-60">
            {busy === "attended" ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <CheckCircle2 size={15} aria-hidden="true" />} They did attend
          </button>
          <p className="text-[13.5px] text-slate-700">This marks the appointment Attended, tells the scholar, and opens the Daily Record.</p>
        </div>
      )}
      {error && <p role="alert" className="pt-2 text-[14px] text-red-700">{error}</p>}
    </ModalShell>
  );
}
