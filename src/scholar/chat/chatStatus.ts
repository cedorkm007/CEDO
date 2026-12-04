// The "My status" buttons: each one reads the scholar's OWN data with the portal's existing functions (so it is always up to date and nothing about it is typed into the chat)
// and turns it into a few short lines. The wording is built from the pure helpers below, which are tested without a browser or a database.
import { fetchMyAppointments, fetchMyReferrals, fetchMyRenewals, type MyAppointment, type MyReferral } from "../renewalApi";
import { renewalAttention } from "../renewalSummary";
import { SDP_CATEGORIES, fetchScholarSDPProgress, fetchScholarSDPRequirements, type SDPCreditCounts } from "../sdpApi";
import { fetchSubjectsAndGrades } from "../scholarApi";
import { formatSlotShort, termLabelOf } from "@/lib/renewal";
import type { SubjectGrade } from "../types";
import type { Lang, StatusKind } from "./chatApi";
import { t } from "./chatText";

export interface StatusCard { title: string; lines: string[]; page: string | null; failed: boolean }

const MAX_GRADES = 8;

/** SDP: "Institutional Volunteerism: 2 of 3 credits — 1 to go". */
export function sdpLines(credits: SDPCreditCounts, required: SDPCreditCounts, lang: Lang): string[] {
  return SDP_CATEGORIES.map(c => {
    const have = credits[c.key] ?? 0, need = required[c.key] ?? 0;
    const tail = have >= need ? t(lang, "statusSdpDone") : t(lang, "statusSdpLeft", { n: need - have });
    return `${t(lang, "statusSdpLine", { label: c.label, have, need })} — ${tail}`;
  });
}

/** Grades of the newest period the scholar has, a few lines, and how many more there are. */
export function gradeLines(grades: SubjectGrade[], lang: Lang): string[] {
  if (!grades.length) return [t(lang, "statusNoGrades")];
  const key = (g: SubjectGrade) => `${g.schoolYear}|${g.semester}`;
  const periods = [...new Set(grades.map(key))].sort();
  const latest = periods[periods.length - 1];
  const rows = grades.filter(g => key(g) === latest);
  const [sy, sem] = latest.split("|");
  const lines = [t(lang, "statusGradesFor", { term: termLabelOf(sy, sem) })];
  rows.slice(0, MAX_GRADES).forEach(g => lines.push(`${g.subject || g.subjectCode}: ${g.grade || "—"}${g.remarks ? ` (${g.remarks})` : ""}`));
  if (rows.length > MAX_GRADES) lines.push(t(lang, "statusGradesMore", { n: rows.length - MAX_GRADES }));
  return lines;
}

const STATE_KEY: Record<MyAppointment["state"], string> = { attended: "stateAttended", no_show: "stateNoShow", booked: "stateBooked" };

/** Consultation: the next booked appointment, referrals waiting to be booked, and the latest past one. `now` is passed in so a test can fix the time. */
export function consultationLines(appointments: MyAppointment[], referrals: MyReferral[], lang: Lang, now = Date.now()): string[] {
  const lines: string[] = [];
  const upcoming = appointments.filter(a => a.state === "booked" && Date.parse(a.startsAt) >= now - 60 * 60 * 1000).sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
  for (const a of upcoming.slice(0, 2)) lines.push(t(lang, "statusUpcoming", { when: formatSlotShort(a.startsAt), who: a.staffName }));
  for (const r of referrals.filter(r => r.status === "awaiting_booking").slice(0, 2)) lines.push(t(lang, "statusAwaiting", { reason: r.reasonLabel }));
  for (const r of referrals.filter(r => r.status === "booked" && r.startsAt && !upcoming.some(a => a.startsAt === r.startsAt)).slice(0, 1)) lines.push(t(lang, "statusUpcoming", { when: formatSlotShort(r.startsAt), who: r.staffName ?? "" }));
  const past = appointments.filter(a => a.state !== "booked" || Date.parse(a.startsAt) < now - 60 * 60 * 1000).sort((a, b) => Date.parse(b.startsAt) - Date.parse(a.startsAt))[0];
  if (past) lines.push(t(lang, "statusLast", { when: formatSlotShort(past.startsAt), state: t(lang, STATE_KEY[past.state]) }));
  return lines.length ? lines : [t(lang, "statusNoConsult")];
}

/** Reads one status. A failure becomes a polite line, never an error screen. */
export async function loadStatus(kind: StatusKind, scholarIdNumber: string, lang: Lang): Promise<StatusCard> {
  try {
    if (kind === "renewal") {
      const r = await fetchMyRenewals();
      if (!r.ok) throw new Error(r.error);
      const a = renewalAttention(r.overview.windows);
      return { title: t(lang, "statusTitleRenewal"), lines: [a ? `${a.termLabel}: ${a.headline}` : t(lang, "statusNoRenewal")], page: "renewal", failed: false };
    }
    if (kind === "sdp") {
      const [progress, required] = await Promise.all([fetchScholarSDPProgress(), fetchScholarSDPRequirements()]);
      return { title: t(lang, "statusTitleSdp"), lines: sdpLines(progress.credits, required, lang), page: "sdp", failed: false };
    }
    if (kind === "grades") {
      const grades = await fetchSubjectsAndGrades(scholarIdNumber);
      return { title: t(lang, "statusTitleGrades"), lines: gradeLines(grades, lang), page: "grades", failed: false };
    }
    const [appts, refs] = await Promise.all([fetchMyAppointments(), fetchMyReferrals()]);
    if (!appts.ok) throw new Error(appts.error);
    return { title: t(lang, "statusTitleConsultation"), lines: consultationLines(appts.rows, refs.ok ? refs.rows : [], lang), page: "consultation", failed: false };
  } catch {
    return { title: "", lines: [t(lang, "statusLoadFail")], page: null, failed: true };
  }
}
