// ─────────────────────────────────────────────────────────────
// src/sead/appointmentsApi.ts
// Consultation staff's side of the appointment system (the "Appointments" subtab of the Scholar Consultation Tool, the pre-filled
// Daily Record, and the renewal info in Probationary Monitoring). Who may do what is decided by the database (the
// "scholar_counseling" tag); these calls just ask. See supabase_migration_renewal_p3_appointments.sql.
// ─────────────────────────────────────────────────────────────
import { supabase } from "@/lib/supabase";
import type { RenewalStage } from "@/lib/renewal";
import type { Half, SummaryRow } from "@/lib/calendarDayView";

export type Done = { ok: true } | { ok: false; error: string };
type Row = Record<string, unknown>;
const str = (v: unknown) => (v == null ? "" : String(v));
const strOrNull = (v: unknown) => (v == null ? null : String(v));
const num = (v: unknown) => (v == null ? 0 : Number(v));

/** One availability range: its minutes and how many of them are booked. (Before the database update the old slot counts are turned into minutes.) */
export interface AvailabilityRange { id: string; startsAt: string; endsAt: string; minutes: number; bookedMinutes: number; staffId?: string; staffName?: string }
const rangeFrom = (r: Row): AvailabilityRange => ({
  id: str(r.id), startsAt: str(r.starts_at), endsAt: str(r.ends_at),
  minutes: r.minutes != null ? num(r.minutes) : num(r.slot_count) * 10, bookedMinutes: r.booked_minutes != null ? num(r.booked_minutes) : num(r.booked_count) * 10,
  ...(r.staff_id != null ? { staffId: str(r.staff_id), staffName: str(r.staff_name) } : {}),
});

export async function fetchMyAvailability(fromIso: string, toIso: string): Promise<{ ok: true; rows: AvailabilityRange[] } | { ok: false; error: string }> {
  const { data, error } = await supabase.rpc("counseling_my_availability", { p_from: fromIso, p_to: toIso });
  if (error) return { ok: false, error: error.message };
  return { ok: true, rows: ((data ?? []) as Row[]).map(rangeFrom) };
}

export type SlotState = "open" | "booked" | "attended" | "no_show";
export interface CalendarSlot {
  slotId: string; availabilityId: string; startsAt: string; endsAt: string; state: SlotState; scholarIdNumber: string | null; scholarName: string | null;
  recordId: string | null; termLabel: string | null; stage: RenewalStage | null; caseSummary: string | null; noShowCount: number; isSummer: boolean; hardCopy: boolean; dailyRecordId: string | null;
  /** The consultation type and its minutes (empty on a booking made before types existed: it counts as 10 minutes). */
  typeLabel: string | null; minutes: number | null;
  staffId?: string; staffName?: string;
}

export async function fetchMySlots(fromIso: string, toIso: string): Promise<{ ok: true; rows: CalendarSlot[] } | { ok: false; error: string }> {
  const { data, error } = await supabase.rpc("counseling_my_slots", { p_from: fromIso, p_to: toIso });
  if (error) return { ok: false, error: error.message };
  return {
    ok: true,
    rows: ((data ?? []) as Row[]).map(r => ({
      slotId: str(r.slot_id), availabilityId: str(r.availability_id), startsAt: str(r.starts_at), endsAt: str(r.ends_at), state: r.state as SlotState,
      scholarIdNumber: strOrNull(r.scholar_id_number), scholarName: strOrNull(r.scholar_name), recordId: strOrNull(r.record_id), termLabel: strOrNull(r.term_label),
      stage: (r.stage ?? null) as RenewalStage | null, caseSummary: strOrNull(r.case_summary), noShowCount: num(r.no_show_count), isSummer: !!r.is_summer, hardCopy: !!r.hard_copy, dailyRecordId: strOrNull(r.daily_record_id),
      typeLabel: strOrNull(r.type_label), minutes: r.minutes == null ? null : num(r.minutes),
    })),
  };
}

// ── The evaluator's READ-ONLY view of every consultation staff member's calendar ──
export interface CalendarStaff { staffId: string; staffName: string }

export async function fetchCalendarStaff(): Promise<{ ok: true; rows: CalendarStaff[] } | { ok: false; error: string }> {
  const { data, error } = await supabase.rpc("renewal_calendar_staff");
  if (error) return { ok: false, error: error.message };
  return { ok: true, rows: ((data ?? []) as Row[]).map(r => ({ staffId: str(r.staff_id), staffName: str(r.staff_name) })) };
}
export async function fetchCalendarAvailability(fromIso: string, toIso: string, staffId: string | null): Promise<{ ok: true; rows: AvailabilityRange[] } | { ok: false; error: string }> {
  const { data, error } = await supabase.rpc("renewal_calendar_availability", { p_from: fromIso, p_to: toIso, p_staff: staffId });
  if (error) return { ok: false, error: error.message };
  return { ok: true, rows: ((data ?? []) as Row[]).map(rangeFrom) };
}
export async function fetchCalendarSlots(fromIso: string, toIso: string, staffId: string | null): Promise<{ ok: true; rows: CalendarSlot[] } | { ok: false; error: string }> {
  const { data, error } = await supabase.rpc("renewal_calendar_slots", { p_from: fromIso, p_to: toIso, p_staff: staffId });
  if (error) return { ok: false, error: error.message };
  return {
    ok: true,
    rows: ((data ?? []) as Row[]).map(r => ({
      slotId: str(r.slot_id), availabilityId: str(r.availability_id), startsAt: str(r.starts_at), endsAt: str(r.ends_at), state: r.state as SlotState,
      scholarIdNumber: strOrNull(r.scholar_id_number), scholarName: strOrNull(r.scholar_name), recordId: strOrNull(r.record_id), termLabel: strOrNull(r.term_label),
      stage: (r.stage ?? null) as RenewalStage | null, caseSummary: strOrNull(r.case_summary), noShowCount: num(r.no_show_count), isSummer: false, hardCopy: false, dailyRecordId: null,
      typeLabel: strOrNull(r.type_label), minutes: r.minutes == null ? null : num(r.minutes),
      staffId: str(r.staff_id), staffName: str(r.staff_name),
    })),
  };
}

type CalFailed = { ok: false; error: string; missing: boolean };
const isMissingFn = (e: { code?: string; message?: string }) => e.code === "PGRST202" || /could not find the function|does not exist/i.test(e.message ?? "");

/** Only the NUMBERS of each morning and afternoon (booked / attended / no-show / minutes used), for the all-staff calendar. `missing: true` = the database update has not been run yet. */
export async function fetchCalendarSummary(fromIso: string, toIso: string, staffId: string | null): Promise<{ ok: true; rows: SummaryRow[] } | CalFailed> {
  const { data, error } = await supabase.rpc("renewal_calendar_summary", { p_from: fromIso, p_to: toIso, p_staff: staffId });
  if (error) return { ok: false, error: error.message, missing: isMissingFn(error) };
  return {
    ok: true,
    rows: ((data ?? []) as Row[]).map(r => ({ day: str(r.day).slice(0, 10), half: (str(r.half) === "PM" ? "PM" : "AM") as Half, total: num(r.total), booked: num(r.booked), attended: num(r.attended), noShow: num(r.no_show), usedMinutes: num(r.used_minutes) })),
  };
}
export const CALENDAR_BOOKINGS_PAGE_SIZE = 50;
/** ONE PAGE of the booking list of one morning or afternoon, with the true total. */
export async function fetchCalendarBookingsPage(day: string, half: Half, staffId: string | null, page: number, pageSize = CALENDAR_BOOKINGS_PAGE_SIZE): Promise<{ ok: true; rows: CalendarSlot[]; total: number } | CalFailed> {
  const { data, error } = await supabase.rpc("renewal_calendar_bookings_page", { p_day: day, p_half: half, p_staff: staffId, p_limit: pageSize, p_offset: (Math.max(1, page) - 1) * pageSize });
  if (error) return { ok: false, error: error.message, missing: isMissingFn(error) };
  const rows = (data ?? []) as Row[];
  return {
    ok: true, total: rows.length ? num(rows[0].total_count) : 0,
    rows: rows.map(r => ({
      slotId: str(r.slot_id), availabilityId: str(r.availability_id), startsAt: str(r.starts_at), endsAt: str(r.ends_at), state: r.state as SlotState,
      scholarIdNumber: strOrNull(r.scholar_id_number), scholarName: strOrNull(r.scholar_name), recordId: strOrNull(r.record_id), termLabel: strOrNull(r.term_label),
      stage: (r.stage ?? null) as RenewalStage | null, caseSummary: strOrNull(r.case_summary), noShowCount: num(r.no_show_count), isSummer: false, hardCopy: false, dailyRecordId: null,
      typeLabel: strOrNull(r.type_label), minutes: r.minutes == null ? null : num(r.minutes),
      staffId: str(r.staff_id), staffName: str(r.staff_name),
    })),
  };
}
/** The availability ranges of the all-staff calendar (at most `limit`), with the true total so the screen can say when some are not shown. */
export async function fetchCalendarRanges(fromIso: string, toIso: string, staffId: string | null, limit = 300): Promise<{ ok: true; rows: AvailabilityRange[]; total: number } | CalFailed> {
  const { data, error } = await supabase.rpc("renewal_calendar_ranges", { p_from: fromIso, p_to: toIso, p_staff: staffId, p_limit: limit });
  if (error) return { ok: false, error: error.message, missing: isMissingFn(error) };
  const rows = (data ?? []) as Row[];
  return { ok: true, rows: rows.map(rangeFrom), total: rows.length ? num(rows[0].total_count) : 0 };
}

export interface AffectedBooking { slotId: string; startsAt: string; scholarIdNumber: string; name: string }
export type SaveRangeResult = { ok: true } | { ok: false; needsConfirm: true; booked: AffectedBooking[] } | { ok: false; needsConfirm?: false; error: string };

function toAffected(rows: Row[] | undefined): AffectedBooking[] {
  return (rows ?? []).map(b => ({ slotId: str(b.slot_id), startsAt: str(b.starts_at), scholarIdNumber: str(b.scholar_id_number), name: str(b.name) }));
}

/** Create (id null) or edit a range. If scholars have booked slots that the change would remove, the answer says so and nothing changes until `confirm` is true. */
export async function saveAvailability(id: string | null, startsAtIso: string, endsAtIso: string, confirm = false): Promise<SaveRangeResult> {
  const { data, error } = await supabase.rpc("counseling_availability_save", { p_id: id, p_starts: startsAtIso, p_ends: endsAtIso, p_confirm: confirm });
  if (error) return { ok: false, error: error.message };
  const d = (data ?? {}) as Row;
  if (d.ok === false && d.needs_confirm) return { ok: false, needsConfirm: true, booked: toAffected(d.booked as Row[]) };
  return { ok: true };
}

export async function deleteAvailability(id: string, confirm = false): Promise<SaveRangeResult> {
  const { data, error } = await supabase.rpc("counseling_availability_delete", { p_id: id, p_confirm: confirm });
  if (error) return { ok: false, error: error.message };
  const d = (data ?? {}) as Row;
  if (d.ok === false && d.needs_confirm) return { ok: false, needsConfirm: true, booked: toAffected(d.booked as Row[]) };
  return { ok: true };
}

export interface AttendedPrefill {
  slotId: string; recordId: string; scholarIdNumber: string; scholarName: string; status: string; failedSubjects: string;
  incItems: { itemId: string; subject: string; deadline: string | null }[]; isSummer: boolean; termLabel: string; dateVisited: string;
}

/**
 * Whether this appointment's No-show was set automatically (so it may be corrected to Attended). null = the database update that adds
 * automatic No-show has not been run (supabase_migration_consultation_auto_no_show.sql), or it could not be read.
 */
export async function fetchSlotAutoNoShow(slotId: string): Promise<boolean | null> {
  const { data, error } = await supabase.from("counseling_slots").select("auto_no_show").eq("id", slotId).maybeSingle();
  return error || !data ? null : !!(data as Row).auto_no_show;
}

export async function markSlot(slotId: string, outcome: "attended" | "no_show"): Promise<{ ok: true; prefill: AttendedPrefill | null; nextBooking?: string | null } | { ok: false; error: string }> {
  const { data, error } = await supabase.rpc("counseling_mark_slot", { p_slot_id: slotId, p_outcome: outcome });
  if (error) return { ok: false, error: error.message };
  const d = (data ?? {}) as Row;
  if (outcome === "no_show") return { ok: true, prefill: null };
  return {
    ok: true,
    nextBooking: strOrNull(d.next_booking),
    prefill: {
      slotId: str(d.slot_id), recordId: str(d.record_id), scholarIdNumber: str(d.scholar_id_number), scholarName: str(d.scholar_name), status: str(d.status), failedSubjects: str(d.failed_subjects),
      incItems: ((d.inc_items ?? []) as Row[]).map(i => ({ itemId: str(i.item_id), subject: str(i.subject), deadline: strOrNull(i.deadline) })),
      isSummer: !!d.is_summer, termLabel: str(d.term_label), dateVisited: str(d.date_visited),
    },
  };
}

/** The pre-filled Daily Record of an appointment. For INC the deadline (a date after the consultation date) is required; for Summer the hard copy can be ticked. */
export async function saveConsultationRecord(input: {
  slotId: string; scholarIdNumber: string; status: string; dateVisited: string; failedSubjects: string; findings: string; staffRecommendations: string; visitType: string;
  incDeadline: string | null; hardCopy: boolean | null;
}): Promise<Done> {
  const base = {
    p_slot_id: input.slotId, p_scholar_id_number: input.scholarIdNumber, p_status: input.status, p_date_visited: input.dateVisited, p_failed_subjects: input.failedSubjects,
    p_findings: input.findings, p_staff_recommendations: input.staffRecommendations, p_visit_type: input.visitType, p_hard_copy: input.hardCopy,
  };
  let { error } = await supabase.rpc("counseling_save_daily_record", { ...base, p_days_given: null, p_inc_deadline: input.incDeadline });
  if (error && /p_inc_deadline|Could not find the function/i.test(error.message) && input.incDeadline) {
    // the database update with the deadline date is not installed yet: send the days between the consultation date and the deadline instead
    const days = Math.round((Date.parse(`${input.incDeadline}T00:00:00Z`) - Date.parse(`${input.dateVisited}T00:00:00Z`)) / 86400000);
    ({ error } = await supabase.rpc("counseling_save_daily_record", { ...base, p_days_given: days }));
  }
  return error ? { ok: false, error: error.message } : { ok: true };
}

export async function setHardCopyReceived(recordId: string, received: boolean): Promise<Done> {
  const { error } = await supabase.rpc("counseling_set_hard_copy", { p_record_id: recordId, p_received: received });
  return error ? { ok: false, error: error.message } : { ok: true };
}

export async function extendIncDeadline(itemId: string, newDeadline: string, reason: string): Promise<Done> {
  const { error } = await supabase.rpc("renewal_extend_inc_deadline", { p_item_id: itemId, p_new_deadline: newDeadline, p_reason: reason });
  return error ? { ok: false, error: error.message } : { ok: true };
}

export interface ProbationRenewalInfo {
  scholarIdNumber: string; recordId: string; termLabel: string; stage: RenewalStage; temporaryInc: boolean;
  incItems: { itemId: string; subject: string; deadline: string | null; daysLeft: number | null }[];
  studyPlans: { fileName: string; storagePath: string; uploadedAt: string }[];
}

export async function fetchProbationRenewalInfo(): Promise<{ ok: true; byScholar: Map<string, ProbationRenewalInfo[]> } | { ok: false; error: string }> {
  const { data, error } = await supabase.rpc("counseling_probation_renewal_info");
  if (error) return { ok: false, error: error.message };
  const map = new Map<string, ProbationRenewalInfo[]>();
  for (const r of (data ?? []) as Row[]) {
    const info: ProbationRenewalInfo = {
      scholarIdNumber: str(r.scholar_id_number), recordId: str(r.record_id), termLabel: str(r.term_label), stage: r.stage as RenewalStage, temporaryInc: !!r.temp_probation || !!r.temporary_inc,
      incItems: ((r.inc_items ?? []) as Row[]).map(i => ({ itemId: str(i.item_id), subject: str(i.subject), deadline: strOrNull(i.deadline), daysLeft: i.days_left == null ? null : Number(i.days_left) })),
      studyPlans: ((r.study_plans ?? []) as Row[]).map(d => ({ fileName: str(d.file_name), storagePath: str(d.storage_path), uploadedAt: str(d.uploaded_at) })),
    };
    if (!map.has(info.scholarIdNumber)) map.set(info.scholarIdNumber, []);
    map.get(info.scholarIdNumber)!.push(info);
  }
  return { ok: true, byScholar: map };
}

function rowToProbationRenewalInfo(r: Row): ProbationRenewalInfo {
  return {
    scholarIdNumber: str(r.scholar_id_number), recordId: str(r.record_id), termLabel: str(r.term_label), stage: r.stage as RenewalStage, temporaryInc: !!r.temp_probation || !!r.temporary_inc,
    incItems: ((r.inc_items ?? []) as Row[]).map(i => ({ itemId: str(i.item_id), subject: str(i.subject), deadline: strOrNull(i.deadline), daysLeft: i.days_left == null ? null : Number(i.days_left) })),
    studyPlans: ((r.study_plans ?? []) as Row[]).map(d => ({ fileName: str(d.file_name), storagePath: str(d.storage_path), uploadedAt: str(d.uploaded_at) })),
  };
}

/** The INC items and uploaded study plans of ONE probationary scholar (current and previous term), read only when that scholar's row is opened. */
export async function fetchProbationRenewalDetail(scholarIdNumber: string): Promise<{ ok: true; infos: ProbationRenewalInfo[] } | { ok: false; error: string }> {
  const { data, error } = await supabase.rpc("scholar_probation_renewal_detail", { p_scholar_id: scholarIdNumber });
  if (error) return { ok: false, error: error.message };
  return { ok: true, infos: ((data ?? []) as Row[]).map(rowToProbationRenewalInfo) };
}

/** About the scholar of a booked appointment, for the pop-up (supabase_migration_consultation_booking_details.sql). Empty values are null. */
export interface SlotScholarInfo {
  course: string | null; yearLevel: string | null; barangay: string | null; school: string | null;
  /** The GWA of the semester the renewal looks at, on the school's own scale; null when there are no grades (or the school has no grading setup). */
  gwa: number | null; gwaYear: string | null; gwaTerm: string | null;
  scale: { min: number; max: number; direction: "lower_is_better" | "higher_is_better"; kind: string } | null;
}

/** `missing: true` = the database update has not been run yet (the pop-up then simply leaves these lines out). */
export async function fetchSlotScholarInfo(slotId: string): Promise<{ ok: true; info: SlotScholarInfo } | { ok: false; error: string; missing: boolean }> {
  const { data, error } = await supabase.rpc("counseling_slot_scholar_info", { p_slot_id: slotId });
  if (error || !data) return { ok: false, error: error?.message ?? "Couldn't load the scholar's information.", missing: !!error && (error.code === "PGRST202" || /could not find the function|does not exist/i.test(error.message ?? "")) };
  const d = data as Row;
  const numOrNull = (v: unknown) => (v == null ? null : Number(v));
  return {
    ok: true,
    info: {
      course: strOrNull(d.course), yearLevel: strOrNull(d.year_level), barangay: strOrNull(d.barangay), school: strOrNull(d.school),
      gwa: numOrNull(d.gwa), gwaYear: strOrNull(d.gwa_year), gwaTerm: strOrNull(d.gwa_term),
      scale: d.scale_min != null && d.scale_max != null ? { min: Number(d.scale_min), max: Number(d.scale_max), direction: str(d.scale_direction) === "higher_is_better" ? "higher_is_better" : "lower_is_better", kind: str(d.scale_kind) } : null,
    },
  };
}

/**
 * Who referred the scholar for this appointment (the Scholar Renewal evaluator or Scholar Management staff refer a scholar for a consultation; the scholar then books the time).
 * `referredBy` is null for an appointment the scholar booked for their own renewal. Before the database update (supabase_migration_consultation_booking_referred_by.sql) the answer is simply "nobody": the pop-up shows no line.
 */
export async function fetchSlotReferrer(slotId: string): Promise<{ referredBy: string | null }> {
  const { data, error } = await supabase.rpc("counseling_slot_referrer", { p_slot_id: slotId });
  if (error || !data) return { referredBy: null };
  const name = strOrNull((data as Row).referred_by);
  return { referredBy: name && name.trim() ? name.trim() : null };
}

/** The pre-filled Daily Record of an appointment already marked Attended (for when the form was closed before it was saved). */
export async function fetchSlotPrefill(slotId: string): Promise<{ ok: true; prefill: AttendedPrefill } | { ok: false; error: string }> {
  const { data, error } = await supabase.rpc("counseling_slot_prefill", { p_slot_id: slotId });
  if (error || !data) return { ok: false, error: error?.message ?? "Couldn't load the appointment." };
  const d = data as Row;
  return {
    ok: true,
    prefill: {
      slotId: str(d.slot_id), recordId: str(d.record_id), scholarIdNumber: str(d.scholar_id_number), scholarName: str(d.scholar_name), status: str(d.status), failedSubjects: str(d.failed_subjects),
      incItems: ((d.inc_items ?? []) as Row[]).map(i => ({ itemId: str(i.item_id), subject: str(i.subject), deadline: strOrNull(i.deadline) })),
      isSummer: !!d.is_summer, termLabel: str(d.term_label), dateVisited: str(d.date_visited),
    },
  };
}
