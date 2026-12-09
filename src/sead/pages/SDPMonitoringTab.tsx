import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { X, ClipboardList, Plus, Search, Check, CheckCircle2, XCircle, History, Trash2, QrCode, Download, ImagePlus, Image as ImageIcon, Camera, Lightbulb, SlidersHorizontal } from "lucide-react";
import { jsPDF } from "jspdf";
import QRCode from "qrcode";
import {
  fetchAllSDPActivities, updateSDPActivity, deleteSDPActivity, createApprovedActivity,
  fetchAttendanceForActivity, fetchCreditHistory, type CreditHistoryEntry,
  attachYearLevels, fetchSdpChecklistAll, fetchSdpExportExtras, fetchSdpExportContacts,fetchSdpReconsideredCount, fetchSdpCompliedRecon, type CompliedRecon, fetchSdpReconsidered, fetchAllScholarsSDPChecklist, fetchScholarsSdpCompliance, fetchSdpChecklistPage, fetchSdpAdvanced, fetchSdpChecklistRenewalPeriod, fetchSdpChecklistSummary, fetchSdpOwed, type SdpRenewalPeriod,
  fetchAttendanceSession, enableAttendanceForActivity, addAttendanceVouchers, fetchAttendanceRoster,
  isSubCategorySupported, isDayLabelsSupported, type ChecklistSummary, type ChecklistSortKey, type SDPActivity, type SDPCategory, type SDPSubCategory, type SDPActivityType, type AttendanceEntry, type ScholarSdpCompliance,
  type AttendanceType, type AttendanceSession, type AttendanceCode, type AttendanceRosterEntry,
} from "../sdpMonitorApi";
import { SDP_CATEGORIES, SDP_SUBCATEGORIES, subCategoryLabel, scheduleDays, daySubName, creditSession, sessionKey, type ScheduleDay } from "@/scholar/sdpApi";
import { FORMATION_YEAR_LEVELS } from "@/scholar/formationActivitiesApi";
import { uploadPubmat, pubmatUrl } from "../pubmatApi";
import { CreditedScholarsPanel } from "../components/CreditedScholarsPanel";
import { ActivitySurveyNote } from "../components/survey/ActivitySurveyNote";
import type { CreditedFilters } from "@/lib/sdpCreditedFilters";
import type { CreditedSide, NotCreditedFilter } from "@/lib/sdpCreditedView";
import { SDPHistoryModal } from "../components/SDPHistoryModal";
import { ListPagination } from "@/app/components/PaginatedList";
import { PeriodSelect } from "@/app/components/PeriodSelect";
import { fetchAcademicPeriods } from "@/lib/academicPeriodsApi";
import { fetchCurrentGradingPeriod, type GradingPeriod } from "../scholarsGradesMonitoringApi";
import { normalizeTerm, periodKey, periodOptions, termLabel, type AcademicPeriod } from "@/lib/academicPeriods";
import { useUrlState } from "@/app/useUrlState";
import { useSort, SortableTh } from "@/app/components/SortableTable";
import { shortYear } from "@/lib/renewalTableView";
import { compliedByReconsideration, RECONSIDERED_HINT, RECONSIDERED_NOTE } from "@/lib/sdpChecklistNote";
import { checklistColumns, checklistExportRows, checklistFilePrefix, checklistFilterSummary, checklistSheet, wantsEmails, wantsNumbers, type ChecklistContacts, type ScholarContact } from "@/lib/sdpChecklistExport";import { buildXlsx } from "@/lib/xlsxLite";
import { exportTableAsPdf } from "../pdfTableExport";
import { generateScholarsInformationReport } from "@/lib/docGenerator";
import { ExportButton } from "@/app/components/ExportButtons";
import { useRealtimeRefresh } from "@/app/useRealtimeRefresh";
import { ToolPage, ToolTabs, ToolHeaderTabs, ToolHeaderAction, ToolHeaderBesideViews, ToolHeaderByChosenView } from "@/app/components/ToolHeader";
import { AnnouncementDot } from "@/sead/components/AnnouncementDot";
import { MonitorsSection } from "../components/MonitorsSection";
import { BarangayClusterPicker } from "../components/BarangayClusterPicker";
import { SubCategorySelect } from "../components/SubCategorySelect";
import { ProgressMonitoringSection } from "../components/ProgressMonitoringSection";
import { RequiredCreditsSection } from "../components/RequiredCreditsSection";
import { ProgressAttachSection } from "../components/ProgressAttachSection";
import { fetchProgressEnabled, enableProgress, disableProgress, fetchHasQrAttendance } from "../progressMonitorApi";

const CONTACT_CHOICES: { value: ChecklistContacts; label: string }[] = [
  { value: "numbers", label: "Add contact numbers" },
  { value: "emails", label: "Add email addresses" },
  { value: "both", label: "Add both" },
  { value: "none", label: "List only (no contact details)" },
];

function sameSet(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every(x => b.includes(x));
}

/** "Oct 21" for a Philippine calendar day ("2026-10-21"). */
function shortDay(day: string): string {
  const d = new Date(`${day}T12:00:00+08:00`);
  return Number.isNaN(d.getTime()) ? day : d.toLocaleDateString("en-PH", { month: "short", day: "numeric", timeZone: "Asia/Manila" });
}
/** A day as shown next to a code or credit: "Oct 21 – Day 2 – Bonbon Shoreline", or just "Oct 21" when the day has no sub-name. */
function dayText(activity: SDPActivity, day: string | null | undefined, sid?: string | null): string {
  if (!day) return "";
  const sub = daySubName(activity, day, sid);
  return sub ? `${shortDay(day)} – ${sub}` : shortDay(day);
}
const clock = (iso: string) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? "" : d.toLocaleTimeString("en-PH", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Manila" }); };
/**
 * One SESSION (a row of "Dates and venues") as shown in a choice or on a printed code: "Nov 17 – Kita-Kita". When another session is on the same day, its time is added
 * ("Nov 17 – Kita-Kita · 9:00 AM – 5:00 PM") so two sessions of one day can always be told apart, even when a session has no sub-name.
 */
function sessionText(activity: SDPActivity, s: ScheduleDay): string {
  const sameDay = scheduleDays(activity).filter(x => x.day === s.day).length > 1;
  const base = s.subName ? `${shortDay(s.day)} – ${s.subName}` : shortDay(s.day);
  const when = sameDay && s.startIso ? ` · ${clock(s.startIso)}${s.endIso ? ` – ${clock(s.endIso)}` : ""}` : "";
  return base + when;
}
/** The label of a code or credit: its session when it has a session id (or, made for a day, the first session of that day). */
function sessionLabel(activity: SDPActivity, day: string | null | undefined, sid: string | null | undefined): string {
  if (!day && !sid) return "";
  const s = creditSession(activity, day, sid, null);
  return s ? sessionText(activity, s) : dayText(activity, day, sid);
}
function csvCell(value: string): string {
  return /[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

/** The semesters on record plus the current grading period, as dropdown options (newest first, the current one marked). */
function categoryLabel(category: SDPCategory | null): string {
  return SDP_CATEGORIES.find(c => c.key === category)?.label ?? "No category set";
}

const HISTORY_SOURCE_LABELS: Record<string, string> = {
  scholar_scan: "the scholar scanned the QR code",
  monitor_scan: "a monitor scanned the scholar's ID card",
  manual: "added by hand",
  credit_attended: "“Credit these scholars”",
  import: "imported from a file",
  progress_picture: "a picture was approved (Progress Monitoring)",
  removed: "removed by staff",
  category_edit: "category edited",
  semester_move: "semester changed",
  restore_survey_bug: "Restored – survey credit bug",
  survey_released: "held credit given when the survey was turned off",
  restore_survey_bug_undo: "Restore undone – survey credit bug",
  system: "by the system",
};

function historyLine(e: CreditHistoryEntry, activity: SDPActivity): string {
  const who = e.scholarName ? `${e.scholarName} (${e.scholarIdNumber})` : e.scholarIdNumber ?? "";
  const when = [e.schoolYear, e.semester].filter(Boolean).join(" · ");
  const savedDay = (e.details as { activity_day?: string } | null)?.activity_day ?? null;
  const day = savedDay ? `, ${dayText(activity, savedDay)}` : e.occurrenceNumber && e.occurrenceNumber > 1 ? `, day ${e.occurrenceNumber}` : "";
  if (e.eventType === "category_changed") {
    const d = (e.details ?? {}) as { field?: string; from?: string | null; to?: string | null };
    if (d.field === "sub_category") return `Sub-category changed: ${subCategoryLabel((d.from ?? null) as SDPSubCategory | null)} → ${subCategoryLabel((d.to ?? null) as SDPSubCategory | null)}`;
    return `Category changed: ${categoryLabel((d.from ?? null) as SDPCategory | null)} → ${categoryLabel((d.to ?? null) as SDPCategory | null)}`;
  }
  if (e.eventType === "credit_changed") {
    const d = (e.details ?? {}) as { from?: { semester?: string | null; school_year?: string | null }; to?: { semester?: string | null; school_year?: string | null } };
    return `Credit moved for ${who}: ${[d.from?.school_year, d.from?.semester].filter(Boolean).join(" · ") || "no semester"} → ${[d.to?.school_year, d.to?.semester].filter(Boolean).join(" · ") || "no semester"}`;
  }
  return `${e.eventType === "credit_added" ? "Credit added" : "Credit removed"} for ${who}${day}${when ? ` (${when})` : ""}`;
}

/** The activity's append-only record of credits and category changes. Hidden when the database update has not been run yet. */
function CreditHistorySection({ activity, refreshKey }: { activity: SDPActivity; refreshKey: number }) {
  const activityId = activity.id;
  const [entries, setEntries] = useState<CreditHistoryEntry[] | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let cancelled = false;
    void fetchCreditHistory(activityId).then(r => { if (!cancelled) setEntries(r); });
    return () => { cancelled = true; };
  }, [activityId, refreshKey]);
  if (entries === null) return null;
  return (
    <div className="mt-5">
      <button type="button" onClick={() => setOpen(o => !o)} aria-expanded={open}
        className="text-[12px] font-bold uppercase text-slate-700 hover:text-[#062444] underline-offset-2 hover:underline">
        {open ? "Hide" : "Show"} history ({entries.length})
      </button>
      {open && (
        entries.length === 0 ? (
          <p className="mt-2 text-[12.5px] text-slate-500 italic">Nothing recorded yet. Every credit added or removed and every category change from now on is listed here, and cannot be edited.</p>
        ) : (
          <ul className="mt-2 space-y-1.5">
            {entries.map(e => (
              <li key={e.id} className="rounded-lg bg-[#f8fafd] px-3 py-2 text-[12.5px] text-[#062444]">
                <p className="font-medium">{historyLine(e, activity)}</p>
                <p className="text-slate-600">
                  {new Date(e.occurredAt).toLocaleString("en-PH", { timeZone: "Asia/Manila", dateStyle: "medium", timeStyle: "short" })}
                  {e.actorName ? ` · by ${e.actorName}` : ""}
                  {HISTORY_SOURCE_LABELS[e.source] ? ` · ${HISTORY_SOURCE_LABELS[e.source]}` : ""}
                </p>
              </li>
            ))}
          </ul>
        )
      )}
    </div>
  );
}

function localDatePart(value: string): string {
  const date = new Date(value);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
function localTimePart(value: string): string {
  const date = new Date(value);
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

function CategorySelect({ value, onChange }: { value: SDPCategory | null; onChange: (v: SDPCategory) => void }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {SDP_CATEGORIES.map(c => (
        <button key={c.key} type="button" onClick={() => onChange(c.key)}
          className={`px-3 py-1.5 rounded-lg border text-[12px] font-bold transition-all ${
            value === c.key ? "border-[#062444] bg-[#062444] text-white" : "border-[#e6ecf5] text-slate-500 hover:bg-[#f8fafd]"
          }`}>
          {c.label}
        </button>
      ))}
    </div>
  );
}

function NewActivityModal({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) {
  const [name, setName] = useState("");
  const [category, setCategory] = useState<SDPCategory | null>(null);
  const [subCategory, setSubCategory] = useState<SDPSubCategory | null>(null);
  const subSupported = isSubCategorySupported();
  const [subName, setSubName] = useState("");
  const [organization, setOrganization] = useState("");
  const [date, setDate] = useState("");
  const [startTime, setStartTime] = useState("");
  const [endTime, setEndTime] = useState("");
  const [venue, setVenue] = useState("");
  const [activityType, setActivityType] = useState<SDPActivityType>("one_time");
  const [credits, setCredits] = useState("1");
  const [yearLevels, setYearLevels] = useState<string[]>([]);
  const [allYearLevels, setAllYearLevels] = useState(true);
  const [targetBarangays, setTargetBarangays] = useState<string[]>([]);
  const [targetClusters, setTargetClusters] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  function toggleYearLevel(level: string) {
    setYearLevels(levels => levels.includes(level) ? levels.filter(item => item !== level) : [...levels, level]);
  }

  const [attendanceEnabled, setAttendanceEnabled] = useState(false);
  // Progress Monitoring: scholars confirm their attendance with a picture taken with the phone's camera. An activity uses ONE way of confirming attendance, so this and the QR attendance exclude each other.
  const [progressEnabled, setProgressEnabled] = useState(false);
  const [attendanceType, setAttendanceType] = useState<AttendanceType>("time_in_time_out");
  const [attendanceCount, setAttendanceCount] = useState("");
  const [voucherHours, setVoucherHours] = useState(1);
  const [pubmatFile, setPubmatFile] = useState<File | null>(null);
  const [createdWithoutPubmat, setCreatedWithoutPubmat] = useState(false);

  async function handleCreate() {
    if (!name.trim()) { setError("Enter an activity name."); return; }
    if (!category) { setError("Choose which SDP category this activity counts toward."); return; }
    if (subSupported && !subCategory) { setError("Choose a sub-category: School-based, Community-based or CEDO Projects."); return; }
    const creditsValue = Number(credits);
    if (!credits.trim() || creditsValue < 1) { setError("Enter how many credits scholars earn per attendance."); return; }
    if (!allYearLevels && yearLevels.length === 0) { setError("Select at least one eligible year level, or choose all year levels."); return; }
    const count = Number(attendanceCount);
    if (attendanceEnabled && (!attendanceCount.trim() || count < 1)) {
      setError("Enter the expected number of participants.");
      return;
    }
    if ((date || startTime || endTime) && (!date || !startTime || !endTime)) {
      setError("Enter the date, From time, and To time together, or leave all three blank.");
      return;
    }
    const dateTime = date && startTime ? `${date}T${startTime}` : "";
    const activityEndTime = date && endTime ? `${date}T${endTime}` : "";
    if (dateTime && activityEndTime && new Date(activityEndTime).getTime() <= new Date(dateTime).getTime()) {
      setError("The To time must be later than the From time.");
      return;
    }
    setBusy(true);
    const result = await createApprovedActivity({ name: name.trim(), category, subCategory, subName: activityType === "recurring" ? subName : "", organization: organization.trim(), dateTime, endTime: activityEndTime, venue: venue.trim(), nature: [], activityType, credits: creditsValue, yearLevels, allYearLevels, targetBarangays, targetClusters });
    if (!result.ok || !result.id) { setBusy(false); setError(result.error || "Failed to create."); return; }

    if (attendanceEnabled) {
      const attResult = await enableAttendanceForActivity(result.id, attendanceType, count, voucherHours);
      if (!attResult.ok) { setBusy(false); setError(`Activity created, but attendance setup failed: ${attResult.error}`); return; }
    }
    if (progressEnabled) {
      const pr = await enableProgress(result.id);
      if (!pr.ok) {
        // The activity exists now: show it in the list, and do not let a second press of Create make a duplicate.
        setBusy(false); setCreatedWithoutPubmat(true); onCreated();
        setError(`The activity was created, but progress monitoring could not be attached: ${pr.error} You can attach it later: open the activity and use its Progress Monitoring tab.`);
        return;
      }
    }
    if (pubmatFile) {
      const pubmatResult = await uploadPubmat("sdp", result.id, pubmatFile, null);
      if (!pubmatResult.ok) {
        // The activity exists now: show it in the list, and do not let a second press of Create make a duplicate.
        setBusy(false); setCreatedWithoutPubmat(true); onCreated();
        setError(`The activity was created, but the pubmat could not be uploaded: ${pubmatResult.error} You can add the pubmat later by opening the activity.`);
        return;
      }
    }
    setBusy(false);
    onCreated();
    onClose();
  }

  return (
    <div className="fixed inset-0 z-[100] bg-black/40 flex items-center justify-center px-4 py-8" onClick={onClose}>
      <div className="w-full max-w-md bg-white rounded-2xl shadow-2xl max-h-[90vh] overflow-y-auto" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between bg-gradient-to-br from-[#062444] to-[#0a3a6b] px-6 py-4 rounded-t-2xl">
          <h3 className="text-white font-bold text-[15px]">New Approved Activity</h3>
          <button onClick={onClose} className="text-white/70 hover:text-white"><X size={18} /></button>
        </div>
        <div className="p-6 space-y-3">
          <p className="text-[12.5px] text-slate-500 mb-1">Visible to scholars immediately once created, limited by the year level, barangay, and cluster choices below.</p>
          <input value={name} onChange={e => setName(e.target.value)} placeholder="Activity name"
            className="w-full border border-[#062444]/15 rounded-lg px-3 py-2.5 text-sm outline-none focus:border-[#0088cc]" />
          <div>
            <label className="block text-[11px] font-semibold text-slate-500 mb-1.5">SDP Category</label>
            <CategorySelect value={category} onChange={setCategory} />
          </div>
          {subSupported && (
            <div>
              <label className="block text-[11px] font-semibold text-slate-500 mb-1.5">SDP Sub-category</label>
              <SubCategorySelect value={subCategory} onChange={setSubCategory} hasCategory={!!category} />
            </div>
          )}
          <div>
            <label className="block text-[11px] font-semibold text-slate-500 mb-1.5">Type of Activity</label>
            <div className="flex gap-2">
              <button type="button" onClick={() => setActivityType("one_time")}
                className={`flex-1 px-3 py-2 rounded-lg border text-[12px] font-bold ${activityType === "one_time" ? "border-[#062444] bg-[#062444] text-white" : "border-[#e6ecf5] text-slate-500"}`}>
                One-time
              </button>
              <button type="button" onClick={() => setActivityType("recurring")}
                className={`flex-1 px-3 py-2 rounded-lg border text-[12px] font-bold ${activityType === "recurring" ? "border-[#062444] bg-[#062444] text-white" : "border-[#e6ecf5] text-slate-500"}`}>
                Recurring
              </button>
            </div>
            {activityType === "recurring" && (
              <p className="mt-1.5 text-[11px] text-slate-400">Additional occurrence dates can be added later from the activity's details.</p>
            )}
            {activityType === "recurring" && isDayLabelsSupported() && (
              <div className="mt-2">
                <label className="block text-[11px] font-semibold text-slate-500 mb-1.5">Sub-name of this first day (optional)</label>
                <input value={subName} onChange={e => setSubName(e.target.value)} placeholder="e.g. Day 1 – Macabalan Beach"
                  className="w-full border border-[#062444]/15 rounded-lg px-3 py-2.5 text-sm outline-none focus:border-[#0088cc]" />
                <p className="mt-1 text-[11px] text-slate-500">A label only. It is shown as “{name.trim() || "Activity name"} – {subName.trim() || "Sub-name"}” and never changes how days or credits are counted.</p>
              </div>
            )}
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-500 mb-1.5">Credits per Attendance</label>
            <input type="number" min={1} value={credits} onChange={e => setCredits(e.target.value)}
              className="w-full border border-[#062444]/15 rounded-lg px-3 py-2.5 text-sm outline-none focus:border-[#0088cc]" />
            <p className="mt-1.5 text-[11px] text-slate-400">Scholars need 3 credits total in a category to complete it — a bigger activity can be worth more than one credit.</p>
          </div>
          <fieldset className="border-t border-[#f0f3f8] pt-3">
            <legend className="mb-2 text-[12.5px] font-bold text-[#062444]">Activity for scholars with year level</legend>
            <div className="grid grid-cols-2 gap-2">
              {FORMATION_YEAR_LEVELS.map(level => <label key={level} className="flex items-center gap-2 text-[12px] text-slate-600"><input type="checkbox" checked={yearLevels.includes(level)} disabled={allYearLevels} onChange={() => toggleYearLevel(level)} className="h-4 w-4 accent-[#062444]" />{level}</label>)}
              <label className="col-span-2 flex items-center gap-2 text-[12px] font-bold text-[#062444]"><input type="checkbox" checked={allYearLevels} onChange={e => setAllYearLevels(e.target.checked)} className="h-4 w-4 accent-[#062444]" />All year levels</label>
            </div>
          </fieldset>
          <BarangayClusterPicker barangays={targetBarangays} clusters={targetClusters} onBarangaysChange={setTargetBarangays} onClustersChange={setTargetClusters} />
          <input value={organization} onChange={e => setOrganization(e.target.value)} placeholder="Organization"
            className="w-full border border-[#062444]/15 rounded-lg px-3 py-2.5 text-sm outline-none focus:border-[#0088cc]" />
          <input type="date" value={date} onChange={e => setDate(e.target.value)} aria-label="Activity date"
            className="w-full border border-[#062444]/15 rounded-lg px-3 py-2.5 text-sm outline-none focus:border-[#0088cc]" />
          <div className="grid grid-cols-2 gap-3">
            <label className="text-[12px] font-semibold text-[#062444]">From
              <input type="time" value={startTime} onChange={e => setStartTime(e.target.value)} aria-label="From time"
                className="mt-1 w-full border border-[#062444]/15 rounded-lg px-3 py-2.5 text-sm font-normal outline-none focus:border-[#0088cc]" />
            </label>
            <label className="text-[12px] font-semibold text-[#062444]">To
              <input type="time" value={endTime} onChange={e => setEndTime(e.target.value)} aria-label="To time"
                className="mt-1 w-full border border-[#062444]/15 rounded-lg px-3 py-2.5 text-sm font-normal outline-none focus:border-[#0088cc]" />
            </label>
          </div>
          <input value={venue} onChange={e => setVenue(e.target.value)} placeholder="Venue"
            className="w-full border border-[#062444]/15 rounded-lg px-3 py-2.5 text-sm outline-none focus:border-[#0088cc]" />

          <label className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#062444]/15 px-3 py-2 text-[12px] font-semibold text-[#062444] hover:bg-[#f8fafd]">
            <ImagePlus size={13} /> {pubmatFile ? pubmatFile.name : "Upload Pubmat (optional)"}
            <input type="file" accept="image/*" className="hidden"
              onChange={e => { const file = e.target.files?.[0]; if (file) setPubmatFile(file); }} />
          </label>

          <div className="border-t border-[#f0f3f8] pt-3">
            <label className="flex items-center gap-2 text-[12.5px] font-semibold text-[#062444] cursor-pointer">
              <input type="checkbox" checked={attendanceEnabled} onChange={e => { setAttendanceEnabled(e.target.checked); if (e.target.checked) setProgressEnabled(false); }}
                className="w-4 h-4 accent-[#062444]" />
              <QrCode size={14} /> Include attendance monitoring (QR / code)
            </label>
            <label className="mt-2 flex items-center gap-2 text-[12.5px] font-semibold text-[#062444] cursor-pointer">
              <input type="checkbox" checked={progressEnabled} onChange={e => { setProgressEnabled(e.target.checked); if (e.target.checked) setAttendanceEnabled(false); }}
                className="w-4 h-4 accent-[#062444]" />
              <Camera size={14} /> Include Progress Monitoring (attendance by picture)
            </label>
            {progressEnabled && (
              <p className="mt-2 pl-1 text-[11px] text-slate-500">
                Scholars open the activity in the Scholar Portal and press <strong>Capture a Picture</strong>: the camera opens with the place, the date and the time printed on the picture. You approve or reject each picture in
                SDP Monitoring &gt; Progress Monitoring, and an approved picture gives the attendance and the SDP credit. An activity uses one way of confirming attendance, so this replaces the QR attendance.
              </p>
            )}

            {attendanceEnabled && (
              <div className="mt-3 space-y-2.5 pl-1">
                <div className="flex gap-2">
                  <button type="button" onClick={() => setAttendanceType("time_in_time_out")}
                    className={`flex-1 px-2.5 py-2 rounded-lg border text-[11.5px] font-bold ${attendanceType === "time_in_time_out" ? "border-[#062444] bg-[#062444] text-white" : "border-[#e6ecf5] text-slate-500"}`}>
                    Time-in / Time-out
                  </button>
                  <button type="button" onClick={() => setAttendanceType("voucher")}
                    className={`flex-1 px-2.5 py-2 rounded-lg border text-[11.5px] font-bold ${attendanceType === "voucher" ? "border-[#062444] bg-[#062444] text-white" : "border-[#e6ecf5] text-slate-500"}`}>
                    Voucher (hourly)
                  </button>
                </div>
                <div>
                  <label className="block text-[10.5px] font-semibold text-slate-400 mb-1">
                    Number of participants
                  </label>
                  <input type="number" min={1} value={attendanceCount} onChange={e => setAttendanceCount(e.target.value)}
                    placeholder="e.g. 50"
                    className="w-full border border-[#062444]/15 rounded-lg px-3 py-2 text-sm outline-none focus:border-[#0088cc]" />
                </div>
                {attendanceType === "voucher" && (
                  <div>
                    <label className="block text-[10.5px] font-semibold text-slate-400 mb-1">Hour equivalent per voucher</label>
                    <select value={voucherHours} onChange={e => setVoucherHours(Number(e.target.value))} className="w-full border border-[#062444]/15 rounded-lg px-3 py-2 text-sm outline-none focus:border-[#0088cc]">
                      {[1, 2, 4, 8].map(hours => <option key={hours} value={hours}>{hours} hour{hours > 1 ? "s" : ""}</option>)}
                    </select>
                  </div>
                )}
                <p className="text-[11px] text-slate-400">
                  {attendanceType === "time_in_time_out"
                    ? "Generates a time-in code and a time-out code for each expected attendee. A scholar counts as present once they've redeemed one of each."
                    : "Generates one voucher QR/code for each participant. Each redeemed voucher credits the selected number of hours."}
                </p>
              </div>
            )}
          </div>

          {error && <p className="text-[13px] text-red-600">{error}</p>}
          <button onClick={createdWithoutPubmat ? onClose : handleCreate} disabled={busy}
            className="w-full bg-[#062444] text-white text-sm font-semibold rounded-lg py-2.5 disabled:opacity-50">
            {busy ? "Creating…" : createdWithoutPubmat ? "Close" : "Create Activity"}
          </button>
        </div>
      </div>
    </div>
  );
}

function QRAttendanceSection({ activity }: { activity: SDPActivity }) {
  const [loading, setLoading] = useState(true);
  const [session, setSession] = useState<AttendanceSession | null>(null);
  const [codes, setCodes] = useState<AttendanceCode[]>([]);
  const [roster, setRoster] = useState<AttendanceRosterEntry[]>([]);
  const [showCodes, setShowCodes] = useState(false);

  const [enabling, setEnabling] = useState(false);
  const [type, setType] = useState<AttendanceType>("time_in_time_out");
  const [count, setCount] = useState("");
  const [voucherHours, setVoucherHours] = useState(1);
  const [extraVoucherCount, setExtraVoucherCount] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [showPdfMenu, setShowPdfMenu] = useState(false);
  const [credits, setCredits] = useState<AttendanceEntry[]>([]);
  const [progressOn, setProgressOn] = useState(false);       // progress monitoring (attendance by picture) is attached: QR attendance cannot be
  useEffect(() => { void fetchProgressEnabled(activity.id).then(v => setProgressOn(!!v)); }, [activity.id]);
  // Recurring activities: codes are made for ONE day, so each printed code says which day it is for.
  // Every SESSION (row of "Dates and venues") has its own codes, even when several sessions are on the same day.
  const dayOptions = useMemo(() => scheduleDays(activity).filter(d => d.day), [activity]);
  const showDays = activity.activityType === "recurring" && isDayLabelsSupported() && dayOptions.length > 0;
  const todayDay = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Manila" });
  const [dayChoice, setDayChoice] = useState(() => { const d = dayOptions.find(x => x.day === todayDay) ?? dayOptions[0]; return d ? sessionKey(d) : ""; });
  const chosenSession = dayOptions.find(d => sessionKey(d) === dayChoice) ?? dayOptions[0];
  const dayChooser = (id: string) => (
    <div>
      <label htmlFor={id} className="block text-[10.5px] font-semibold text-slate-500 mb-1">Codes for which session</label>
      <select id={id} value={dayChoice} onChange={e => setDayChoice(e.target.value)} className="w-full border border-[#062444]/15 rounded-lg px-3 py-2 text-[12.5px] outline-none focus:border-[#0088cc]">
        {dayOptions.map(d => <option key={sessionKey(d)} value={sessionKey(d)}>{sessionText(activity, d)}</option>)}
      </select>
      <p className="mt-1 text-[11px] text-slate-500">Each code is printed with this session, and a scholar can use only one code of the same session. Sessions on the same day each have their own codes.</p>
    </div>
  );

  async function load(silent = false) {
    if (!silent) setLoading(true);
    const result = await fetchAttendanceSession(activity.id);
    if (result) {
      setSession(result.session);
      setCodes(result.codes);
      setRoster(await fetchAttendanceRoster(result.session.id));
      if (activity.activityType === "recurring") setCredits(await fetchAttendanceForActivity(activity.id));
    }
    if (!silent) setLoading(false);
  }
  useEffect(() => { load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [activity.id]);

  // Live-refresh the present count when a QR scan writes a new
  // attendance_records row anywhere — this section used to only reflect
  // attendance as of whenever it mounted, so a scan made while staff had it
  // open needed a manual reload to show up.
  useRealtimeRefresh("attendance_records", () => void load(true));

  async function handleEnable() {
    const n = Number(count);
    if (!count.trim() || n < 1) { setError("Enter the expected number of participants."); return; }
    setBusy(true);
    const result = await enableAttendanceForActivity(activity.id, type, n, voucherHours, showDays ? chosenSession?.day ?? null : null, showDays ? chosenSession?.sid || null : null);
    setBusy(false);
    if (!result.ok) { setError(result.error || "Failed to enable attendance."); return; }
    setEnabling(false);
    load();
  }

  async function handleAddVouchers() {
    const n = Number(extraVoucherCount);
    if (!extraVoucherCount.trim() || n < 1 || !session) { setError("Enter how many additional vouchers to generate."); return; }
    setBusy(true);
    const result = await addAttendanceVouchers(session.id, n, showDays ? chosenSession?.day ?? null : null, showDays ? chosenSession?.sid || null : null);
    setBusy(false);
    if (!result.ok) { setError(result.error || "Failed to generate additional vouchers."); return; }
    setExtraVoucherCount("");
    load();
  }

  function downloadCodesCSV() {
    // The third column says which day a code is for ("Oct 21 – Day 2 – Bonbon Shoreline"), so printed codes of different days are easy to tell apart.
    const lines = ["kind,code,day"];
    for (const c of codes) lines.push(`${c.kind},${c.code},${csvCell(sessionLabel(activity, c.dayDate, c.sessionSid))}`);
    const blob = new Blob([lines.join("\n")], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = `${activity.name.replace(/[^a-z0-9]+/gi, "_")}_attendance_codes.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function downloadCodesPDF(batchNumber: number, batchCodes: AttendanceCode[]) {
    if (!batchCodes.length || exportingPdf) return;
    setExportingPdf(true);
    try {
      const margin = 8;
      const columns = 4;
      const rows = 5;
      const gap = 2;
      const cellWidth = (210 - margin * 2 - gap * (columns - 1)) / columns;
      const cellHeight = (297 - margin * 2 - gap * (rows - 1)) / rows;

      const codesPerFile = 200;
      const fileCount = Math.ceil(batchCodes.length / codesPerFile);
      for (let fileIndex = 0; fileIndex < fileCount; fileIndex++) {
        const pdf = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
        const fileCodes = batchCodes.slice(fileIndex * codesPerFile, (fileIndex + 1) * codesPerFile);
        for (let index = 0; index < fileCodes.length; index++) {
          if (index > 0 && index % (columns * rows) === 0) pdf.addPage();
          const position = index % (columns * rows);
          const column = position % columns;
          const row = Math.floor(position / columns);
          const x = margin + column * (cellWidth + gap);
          const y = margin + row * (cellHeight + gap);
          const code = fileCodes[index];
          const qrDataUrl = await QRCode.toDataURL(code.code, { errorCorrectionLevel: "M", margin: 1, width: 240 });

          pdf.setDrawColor(148, 163, 184);
          pdf.rect(x, y, cellWidth, cellHeight);
          pdf.setFont("helvetica", "bold");
          pdf.setFontSize(7);
          pdf.setTextColor(6, 36, 68);
          const activityLines = pdf.splitTextToSize(activity.name, cellWidth - 5).slice(0, 2);
          pdf.text(activityLines, x + cellWidth / 2, y + 4, { align: "center", baseline: "top" });
          const dayLine = sessionLabel(activity, code.dayDate, code.sessionSid);
          if (dayLine) {
            pdf.setFontSize(6);
            pdf.setTextColor(0, 112, 159);
            pdf.text(pdf.splitTextToSize(dayLine, cellWidth - 5).slice(0, 1), x + cellWidth / 2, y + 10.2, { align: "center", baseline: "top" });
            pdf.setFontSize(7);
            pdf.setTextColor(6, 36, 68);
          }
          const qrSize = 31;
          pdf.addImage(qrDataUrl, "PNG", x + (cellWidth - qrSize) / 2, y + 13, qrSize, qrSize);
          pdf.setFont("courier", "bold");
          pdf.setFontSize(9);
          pdf.text(code.code, x + cellWidth / 2, y + 47, { align: "center" });
          pdf.setFont("helvetica", "normal");
          pdf.setFontSize(6.5);
          pdf.setTextColor(100, 116, 139);
          pdf.text(code.kind.replace("_", " ").toUpperCase(), x + cellWidth / 2, y + 51, { align: "center" });
          if (index % 10 === 9) await new Promise<void>(resolve => window.setTimeout(resolve, 0));
        }
        const name = batchNumber === 0 ? "unclaimed_qr_codes" : `attendance_qr_codes_batch_${batchNumber}`;
        const partSuffix = fileCount === 1 ? "" : `_part_${fileIndex + 1}_of_${fileCount}`;
        pdf.save(`${activity.name.replace(/[^a-z0-9]+/gi, "_")}_${name}${partSuffix}.pdf`);
        await new Promise<void>(resolve => window.setTimeout(resolve, 0));
      }
    } catch {
      setError("Could not create the QR code PDF. Please try again.");
    } finally {
      setExportingPdf(false);
    }
  }

  if (loading) return <div><p className="text-[12.5px] text-slate-400">Loading attendance…</p></div>;

  if (!session) {
    return (
      <div>
        <p className="text-[11px] font-semibold text-slate-500 uppercase mb-2 flex items-center gap-1.5"><QrCode size={13} /> QR / Code Attendance</p>
        {progressOn ? (
          <p className="rounded-lg border border-[#062444]/15 bg-[#f7f9fc] px-3 py-2 text-[13px] text-slate-800">Progress Monitoring (attendance confirmed with a picture) is attached to this activity, so QR attendance cannot be enabled too. An activity uses one way of confirming attendance. To use QR codes instead, turn progress monitoring off in the Progress Monitoring tab.</p>
        ) : !enabling ? (
          <button onClick={() => setEnabling(true)} className="text-[12.5px] font-semibold text-[#0088cc] hover:underline">
            + Enable attendance monitoring for this activity
          </button>
        ) : (
          <div className="space-y-2.5">
            <div className="flex gap-2">
              <button type="button" onClick={() => setType("time_in_time_out")}
                className={`flex-1 px-2.5 py-2 rounded-lg border text-[11.5px] font-bold ${type === "time_in_time_out" ? "border-[#062444] bg-[#062444] text-white" : "border-[#e6ecf5] text-slate-500"}`}>
                Time-in / Time-out
              </button>
              <button type="button" onClick={() => setType("voucher")}
                className={`flex-1 px-2.5 py-2 rounded-lg border text-[11.5px] font-bold ${type === "voucher" ? "border-[#062444] bg-[#062444] text-white" : "border-[#e6ecf5] text-slate-500"}`}>
                Voucher (hourly)
              </button>
            </div>
            <input type="number" min={1} value={count} onChange={e => setCount(e.target.value)}
              placeholder="Number of participants, e.g. 50"
              className="w-full border border-[#062444]/15 rounded-lg px-3 py-2 text-sm outline-none focus:border-[#0088cc]" />
            {showDays && dayChooser("codes-day-first")}
            {activity.activityType === "recurring" && (
              <p className="text-[12px] text-slate-700">This is a recurring activity: a scholar can scan once per day, and each scan uses its own code. Make codes for the participants of one day now; you can add more codes for the next days afterwards.</p>
            )}
            {type === "voucher" && (
              <div>
                <label className="block text-[10.5px] font-semibold text-slate-400 mb-1">Hour equivalent per voucher</label>
                <select value={voucherHours} onChange={e => setVoucherHours(Number(e.target.value))} className="w-full border border-[#062444]/15 rounded-lg px-3 py-2 text-sm outline-none focus:border-[#0088cc]">
                  {[1, 2, 4, 8].map(hours => <option key={hours} value={hours}>{hours} hour{hours > 1 ? "s" : ""}</option>)}
                </select>
              </div>
            )}
            {error && <p className="text-[12px] text-red-600">{error}</p>}
            <div className="flex gap-2">
              <button onClick={handleEnable} disabled={busy}
                className="bg-[#062444] text-white text-[12.5px] font-semibold rounded-lg px-4 py-2 disabled:opacity-50">
                {busy ? "Generating…" : "Generate Codes"}
              </button>
              <button onClick={() => setEnabling(false)} className="text-[12.5px] font-semibold text-slate-500">Cancel</button>
            </div>
          </div>
        )}
      </div>
    );
  }

  const presentCount = roster.filter(r => r.status === "present").length;
  const batches = Array.from(new Set(codes.map(code => code.batchNumber))).sort((a, b) => a - b).map(number => ({ number, codes: codes.filter(code => code.batchNumber === number) }));

  return (
    <div>
      <div className="flex items-center justify-between mb-2">
        <p className="text-[11px] font-semibold text-slate-500 uppercase flex items-center gap-1.5"><QrCode size={13} /> QR / Code Attendance</p>
        <span className="text-[11px] text-slate-400">
          {session.type === "time_in_time_out" ? `${session.expectedAttendees} expected` : `${session.expectedAttendees} vouchers - ${session.voucherHours}h each`}
        </span>
      </div>

      <p className="text-[12.5px] text-[#062444] font-semibold mb-2">{presentCount} of {roster.length || "0"} scholars present</p>

      {activity.activityType === "recurring" && (
        <p className="mb-3 rounded-lg bg-sky-50 px-3 py-2 text-[12.5px] text-sky-950">
          This is a recurring activity: each scholar can scan once for every day of the activity, and every scan needs its own code. A scholar can scan only ONE code from each batch, so make a new batch (below) for each day, with that day chosen.
          {session.type === "time_in_time_out" ? " Each scholar needs one time-in and one time-out code per day; a day counts when both were scanned." : ""}
        </p>
      )}

      <div className="mb-3 rounded-lg bg-[#f8fafd] p-3">
        <p className="text-[11px] font-semibold text-slate-500 mb-2">{activity.activityType === "recurring" ? "Need more codes (more participants, or the next day)?" : "More participants than expected?"}</p>
        {showDays && <div className="mb-2 max-w-sm">{dayChooser("codes-day-more")}</div>}
        <div className="flex items-center gap-2">
          <input type="number" min={1} value={extraVoucherCount} onChange={e => setExtraVoucherCount(e.target.value)} placeholder="Additional participants" className="w-44 border border-[#062444]/15 rounded-lg px-2.5 py-1.5 text-[12.5px] outline-none focus:border-[#0088cc]" />
          <button onClick={handleAddVouchers} disabled={busy} className="bg-[#062444] text-white text-[12px] font-semibold rounded-lg px-3 py-1.5 disabled:opacity-50">{session.type === "voucher" ? "Add vouchers" : "Add time-in / time-out codes"}</button>
        </div>
      </div>

      {roster.length > 0 && (
        <div className="space-y-1 mb-3 max-h-40 overflow-y-auto">
          {roster.map(r => (
            <div key={r.scholarIdNumber} className="flex items-center justify-between bg-[#f8fafd] rounded-lg px-3 py-1.5 text-[12px]">
              <span className="text-[#062444] font-medium">{r.scholarName} <span className="text-slate-400">({r.scholarIdNumber})</span>
                {activity.activityType === "recurring" && (() => {
                  const labels = credits.filter(c => c.scholarIdNumber === r.scholarIdNumber).map(c => { const s = creditSession(activity, c.activityDay, c.activitySid, c.attendedDate); return s ? sessionText(activity, s) : ""; }).filter(Boolean).sort();
                  return labels.length > 0 ? <span className="block text-[11px] font-normal text-slate-600">{labels.join(" · ")}</span> : null;
                })()}
              </span>
              {session.type === "time_in_time_out" ? (
                <span className={r.status === "present" ? "text-green-600 font-semibold" : "text-orange-500 font-semibold"}>
                  {r.status === "present" ? `Present${(r.completedDays ?? 0) > 1 ? ` · ${r.completedDays} days` : ""}`
                    : r.status === "pending_survey" ? "Waiting for survey" : r.timeInAt ? "Timed in only" : "Incomplete"}
                </span>
              ) : (
                <span className="text-[#062444] font-semibold">{r.hoursEarned}h{r.status === "pending_survey" ? " · waiting for survey" : ""}</span>
              )}
            </div>
          ))}
        </div>
      )}

      <div className="flex items-center gap-3">
        <button onClick={() => setShowCodes(s => !s)} className="text-[12.5px] font-semibold text-[#0088cc] hover:underline">
          {showCodes ? "Hide codes" : `View codes (${codes.length})`}
        </button>
        <ExportButton format="csv" onClick={downloadCodesCSV} label="Export CSV" />
        <div className="relative"><button onClick={() => setShowPdfMenu(value => !value)} disabled={exportingPdf} className="flex items-center gap-1 text-[12.5px] font-semibold text-[#0088cc] hover:underline disabled:opacity-50"><Download size={13} /> {exportingPdf ? "Creating PDF..." : "Download QR PDF"}</button>{showPdfMenu && <div className="absolute right-0 z-20 mt-1 w-52 rounded-lg border border-[#e6ecf5] bg-white p-1 shadow-lg">{batches.map(batch => <button key={batch.number} onClick={() => { setShowPdfMenu(false); void downloadCodesPDF(batch.number, batch.codes); }} className="block w-full rounded px-3 py-2 text-left text-[12px] hover:bg-[#f8fafd]">Batch {batch.number} QR PDF</button>)}<button onClick={() => { setShowPdfMenu(false); void downloadCodesPDF(0, codes.filter(code => !code.redeemedByScholarId)); }} className="block w-full rounded px-3 py-2 text-left text-[12px] font-semibold text-[#0088cc] hover:bg-[#f8fafd]">Unclaimed QR codes PDF</button></div>}</div>
      </div>

      {showCodes && (
        <div className="mt-3 max-h-72 space-y-4 overflow-y-auto p-1">
          {batches.map(batch => <div key={batch.number}><p className="mb-2 text-[11px] font-bold uppercase text-slate-500">Batch {batch.number}{batch.codes[0]?.dayDate ? ` · ${sessionLabel(activity, batch.codes[0].dayDate, batch.codes[0].sessionSid)}` : ""}</p><div className="grid grid-cols-3 gap-2">{batch.codes.map(c => (
            <div key={c.id} className={`border rounded-lg p-2 text-center ${c.redeemedByScholarId ? "border-green-300 bg-green-50" : "border-[#e6ecf5]"}`}>
              <img src={`https://api.qrserver.com/v1/create-qr-code/?size=100x100&data=${encodeURIComponent(c.code)}`} alt={c.code} className="mx-auto mb-1" width={80} height={80} />
              <p className="text-[11px] font-mono font-bold text-[#062444]">{c.code}</p>
              <p className="text-[9.5px] text-slate-400 uppercase">{c.kind.replace("_", " ")}</p>
              {c.dayDate && <p className="text-[9.5px] font-semibold text-[#0077b6]">{sessionLabel(activity, c.dayDate, c.sessionSid)}</p>}
              {c.redeemedByScholarId && <p className="text-[9px] text-green-600 font-semibold mt-0.5">Redeemed</p>}
            </div>
          ))}</div></div>)}
        </div>
      )}
    </div>
  );
}

interface OccurrenceRow { date: string; startTime: string; endTime: string; venue: string; subName: string; /** The session id of an existing row (kept when the row is saved again); a new row has none and the database gives it one. */ sid?: string; }

function DetailModal({ activity, onClose, onChanged }: { activity: SDPActivity; onClose: () => void; onChanged: () => void }) {
  const isRecurring = activity.activityType === "recurring";
  const [tab, setTab] = useState<"details" | "credited" | "qr" | "progress">("details");
  // Credited Scholars: which side was last open (kept while the pop-up is open), and the bar at the bottom where the paging controls are shown
  const [creditedSide, setCreditedSide] = useState<CreditedSide>("credited");
  const [notCreditedFilter, setNotCreditedFilter] = useState<NotCreditedFilter>("attended");
  const [creditedFilters, setCreditedFilters] = useState<CreditedFilters>({});      // the filters that combine: kept while this pop-up is open, gone when it is closed
  const [pagerSlot, setPagerSlot] = useState<HTMLElement | null>(null);
  // the page behind the pop-up does not scroll while it is open
  useEffect(() => {
    const before = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = before; };
  }, []);
  const [name, setName] = useState(activity.name);
  const [organization, setOrganization] = useState(activity.organization);
  // One-time activities only — recurring activities use `occurrences` below instead.
  const [date, setDate] = useState(activity.dateTime ? localDatePart(activity.dateTime) : "");
  const [startTime, setStartTime] = useState(activity.dateTime ? localTimePart(activity.dateTime) : "");
  const [endTime, setEndTime] = useState(activity.endTime ? localTimePart(activity.endTime) : "");
  const [venue, setVenue] = useState(activity.venue);
  const [projectHead, setProjectHead] = useState(activity.projectHead);
  const [headCluster, setHeadCluster] = useState(activity.headCluster);
  const [category, setCategory] = useState<SDPCategory | null>(activity.category);
  const [subCategory, setSubCategory] = useState<SDPSubCategory | null>(activity.subCategory);
  const subSupported = isSubCategorySupported();
  const [yearLevels, setYearLevels] = useState<string[]>(activity.yearLevels);
  const [allYearLevels, setAllYearLevels] = useState(activity.allYearLevels);
  const [targetBarangays, setTargetBarangays] = useState<string[]>(activity.targetBarangays);
  const [targetClusters, setTargetClusters] = useState<string[]>(activity.targetClusters);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [pubmatPath, setPubmatPath] = useState(activity.pubmatPath);
  const [pubmatBusy, setPubmatBusy] = useState(false);
  // Recurring activities only — the first row IS the activity's own dateTime/endTime/venue
  // (there's no separate "base occurrence"), every later row is one of activity.recurringDates.
  // Splitting/merging happens only at load (here) and save (handleSave) time.
  const [occurrences, setOccurrences] = useState<OccurrenceRow[]>(() => {
    if (!isRecurring) return [];
    const base: OccurrenceRow = {
      date: activity.dateTime ? localDatePart(activity.dateTime) : "",
      startTime: activity.dateTime ? localTimePart(activity.dateTime) : "",
      endTime: activity.endTime ? localTimePart(activity.endTime) : "",
      venue: activity.venue,
      subName: activity.subName,
      sid: activity.mainSid || undefined,
    };
    const extra: OccurrenceRow[] = activity.recurringDates.map(occ => ({
      date: localDatePart(occ.date),
      startTime: localTimePart(occ.date),
      endTime: occ.endTime ? localTimePart(occ.endTime) : "",
      venue: occ.venue,
      subName: occ.subName ?? "",
      sid: occ.sid,
    }));
    return [base, ...extra];
  });
  const [credits, setCredits] = useState(String(activity.credits));
  // Progress Monitoring (attendance by picture) can be attached to / taken off an EXISTING activity from the edit form too (undefined = loading, null = the database update has not been run)
  const [progressSaved, setProgressSaved] = useState<boolean | null | undefined>(undefined);
  const [progressWant, setProgressWant] = useState(false);
  const [hasQr, setHasQr] = useState(false);
  useEffect(() => {
    let live = true;
    void (async () => { const e = await fetchProgressEnabled(activity.id); const q = await fetchHasQrAttendance(activity.id); if (!live) return; setProgressSaved(e); setProgressWant(!!e); setHasQr(q); })();
    return () => { live = false; };
  }, [activity.id]);

  async function handlePubmatFile(file: File) {
    setPubmatBusy(true);
    const result = await uploadPubmat("sdp", activity.id, file, pubmatPath);
    setPubmatBusy(false);
    if (!result.ok) { setError(result.error); return; }
    setPubmatPath(result.path);
    onChanged();
  }

  function toggleYearLevel(level: string) {
    setYearLevels(levels => levels.includes(level) ? levels.filter(item => item !== level) : [...levels, level]);
  }

  function addOccurrenceRow() {
    setOccurrences(rows => [...rows, { date: "", startTime: "", endTime: "", venue: rows[rows.length - 1]?.venue ?? "", subName: "" }]);
  }
  function removeOccurrenceRow(index: number) {
    setOccurrences(rows => rows.filter((_, i) => i !== index));
  }
  function updateOccurrenceRow(index: number, patch: Partial<OccurrenceRow>) {
    setOccurrences(rows => rows.map((r, i) => i === index ? { ...r, ...patch } : r));
  }

  async function handleSave() {
    setError("");
    if (!name.trim()) { setError("Enter an activity name."); return; }
    if (!category) { setError("Choose which SDP category this activity counts toward."); return; }
    if (subSupported && !subCategory) { setError("Choose a sub-category: School-based, Community-based or CEDO Projects."); return; }
    const creditsValue = Number(credits);
    if (!credits.trim() || creditsValue < 1) { setError("Enter how many credits scholars earn per attendance."); return; }
    if (!allYearLevels && yearLevels.length === 0) { setError("Select at least one eligible year level, or choose all year levels."); return; }

    let dateTimeIso = "";
    let endTimeIso = "";
    let venueToSave = venue.trim();
    let recurringDatesToSave = activity.recurringDates;
    let firstSubName = activity.subName;
    let firstSid: string | undefined;

    if (isRecurring) {
      const rows = occurrences.filter(o => o.date || o.startTime || o.endTime || o.venue.trim());
      if (rows.length === 0) { setError("Add at least one date, time, and venue."); return; }
      for (const row of rows) {
        if (!row.date || !row.startTime || !row.endTime || !row.venue.trim()) {
          setError("Every row needs a date, From time, To time, and venue.");
          return;
        }
        if (new Date(`${row.date}T${row.endTime}`).getTime() <= new Date(`${row.date}T${row.startTime}`).getTime()) {
          setError("Each row's To time must be later than its From time.");
          return;
        }
      }
      const [first, ...rest] = rows;
      dateTimeIso = new Date(`${first.date}T${first.startTime}`).toISOString();
      endTimeIso = new Date(`${first.date}T${first.endTime}`).toISOString();
      venueToSave = first.venue.trim();
      firstSubName = first.subName.trim();
      recurringDatesToSave = rest.map(r => ({
        date: new Date(`${r.date}T${r.startTime}`).toISOString(),
        endTime: new Date(`${r.date}T${r.endTime}`).toISOString(),
        venue: r.venue.trim(),
        ...(r.subName.trim() ? { subName: r.subName.trim() } : {}),
        ...(r.sid ? { sid: r.sid } : {}),
      }));
      firstSid = first.sid ?? "";
    } else {
      if ((date || startTime || endTime) && (!date || !startTime || !endTime)) {
        setError("Enter the date, From time, and To time together, or leave all three blank.");
        return;
      }
      dateTimeIso = date && startTime ? new Date(`${date}T${startTime}`).toISOString() : "";
      endTimeIso = date && endTime ? new Date(`${date}T${endTime}`).toISOString() : "";
      if (dateTimeIso && endTimeIso && new Date(endTimeIso).getTime() <= new Date(dateTimeIso).getTime()) {
        setError("The To time must be later than the From time.");
        return;
      }
      recurringDatesToSave = [];
    }

    setBusy(true);
    const result = await updateSDPActivity(activity.id, {
      projectHead, headCluster, category, ...(subSupported ? { subCategory } : {}), ...(isRecurring && isDayLabelsSupported() ? { subName: firstSubName } : {}), recurringDates: recurringDatesToSave, ...(isRecurring && isDayLabelsSupported() ? { mainSid: firstSid ?? "" } : {}), credits: creditsValue,
      name: name.trim(), organization: organization.trim(), venue: venueToSave,
      dateTime: dateTimeIso || null,
      endTime: endTimeIso || null,
      yearLevels, allYearLevels,
      // Only when changed, so saving an unrelated edit never touches these columns.
      ...(!sameSet(targetBarangays, activity.targetBarangays) ? { targetBarangays } : {}),
      ...(!sameSet(targetClusters, activity.targetClusters) ? { targetClusters } : {}),
    });
    if (!result.ok) { setBusy(false); setError(result.error || "Failed to save."); return; }
    // the Progress Monitoring tick box (only when it was changed): attach it to, or take it off, this activity
    if (progressSaved !== null && progressSaved !== undefined && progressWant !== progressSaved) {
      const pr = progressWant ? await enableProgress(activity.id) : await disableProgress(activity.id);
      if (!pr.ok) { setBusy(false); onChanged(); setError(`The activity was saved, but progress monitoring could not be ${progressWant ? "attached" : "turned off"}: ${pr.error}`); return; }
      setProgressSaved(progressWant);
    }
    setBusy(false);
    onChanged();
    onClose();
  }

  async function handleDelete() {
    if (!window.confirm(`Delete "${activity.name}" permanently? This also removes its attendance session, codes, and records. This cannot be undone.`)) return;
    setError("");
    setBusy(true);
    const result = await deleteSDPActivity(activity.id);
    setBusy(false);
    if (!result.ok) { setError(result.error || "Failed to delete the activity."); return; }
    onChanged();
    onClose();
  }

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/40 p-0 sm:p-3 lg:p-0" onClick={onClose}>
      <div className="flex h-[100dvh] w-screen flex-col overflow-hidden bg-white shadow-2xl sm:h-[calc(100dvh-1.5rem)] sm:w-[calc(100vw-1.5rem)] sm:rounded-2xl lg:h-[92dvh] lg:w-[min(92vw,1400px)]" onClick={e => e.stopPropagation()}>
        <div className="flex shrink-0 items-start justify-between gap-3 bg-gradient-to-br from-[#062444] to-[#0a3a6b] px-4 py-2.5 sm:px-6">
          <div className="min-w-0">
            <p className="text-[#F3BC00] text-[10.5px] font-bold uppercase tracking-wide">SDP Activity</p>
            <h3 className="truncate text-white font-bold text-base leading-tight sm:text-lg" title={name}>{name}</h3>
            <p className="truncate text-white/80 text-[12px]">
              {activity.category ? categoryLabel(activity.category) : "No category"}
              {subSupported ? ` · ${activity.category ? subCategoryLabel(activity.subCategory) : "No sub-category"}` : ""}
              <span className="text-white/50">{` · ${activity.submittedByScholarId ? `Submitted by Scholar ID ${activity.submittedByScholarId}` : "Staff-created (open to all)"}`}</span>
            </p>
            <ActivitySurveyNote activityId={activity.id} />
          </div>
          <button onClick={onClose} aria-label="Close" className="shrink-0 rounded-lg p-1 text-white/80 hover:bg-white/10 hover:text-white"><X size={20} /></button>
        </div>

        <div className="shrink-0 px-4 pt-2 sm:px-6">
          <div className="flex gap-1 overflow-x-auto border-b border-[#e6ecf5] whitespace-nowrap">
            <button type="button" onClick={() => setTab("details")} className={`shrink-0 px-3 py-2 text-[12.5px] font-bold border-b-2 ${tab === "details" ? "border-[#062444] text-[#062444]" : "border-transparent text-slate-400 hover:text-slate-600"}`}>Activity Details</button>
            <button type="button" onClick={() => setTab("credited")} className={`shrink-0 px-3 py-2 text-[12.5px] font-bold border-b-2 ${tab === "credited" ? "border-[#062444] text-[#062444]" : "border-transparent text-slate-400 hover:text-slate-600"}`}>Credited Scholars</button>
            <button type="button" onClick={() => setTab("qr")} className={`shrink-0 px-3 py-2 text-[12.5px] font-bold border-b-2 ${tab === "qr" ? "border-[#062444] text-[#062444]" : "border-transparent text-slate-400 hover:text-slate-600"}`}>QR Attendance</button>
            <button type="button" onClick={() => setTab("progress")} className={`shrink-0 px-3 py-2 text-[12.5px] font-bold border-b-2 ${tab === "progress" ? "border-[#062444] text-[#062444]" : "border-transparent text-slate-400 hover:text-slate-600"}`}>Progress Monitoring</button>
          </div>
        </div>

        <div className={`min-h-0 flex-1 px-4 py-4 sm:px-6 ${tab === "credited" ? "flex flex-col overflow-y-auto md:overflow-hidden" : "space-y-4 overflow-y-auto"}`}>
          {tab === "details" && <>
          <div className="space-y-3">
            <div>
              <label className="block text-[11px] font-semibold text-slate-400 uppercase mb-1">Activity Name</label>
              <input value={name} onChange={e => setName(e.target.value)}
                className="w-full border border-[#062444]/15 rounded-lg px-3 py-2 text-[13px] outline-none focus:border-[#0088cc]" />
            </div>

            {isRecurring ? (
              <>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-400 uppercase mb-1">Organization</label>
                  <input value={organization} onChange={e => setOrganization(e.target.value)}
                    className="w-full border border-[#062444]/15 rounded-lg px-3 py-2 text-[13px] outline-none focus:border-[#0088cc]" />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-400 uppercase mb-1">Dates and Venues</label>
                  <div className={`grid ${isDayLabelsSupported() ? "grid-cols-[1fr_92px_92px_1.2fr_1.2fr_24px]" : "grid-cols-[1fr_100px_100px_1.4fr_24px]"} gap-x-3 gap-y-2 items-center`}>
                    <span className="text-[10.5px] font-bold uppercase tracking-wide text-slate-400">Date</span>
                    <span className="text-[10.5px] font-bold uppercase tracking-wide text-slate-400">From</span>
                    <span className="text-[10.5px] font-bold uppercase tracking-wide text-slate-400">To</span>
                    <span className="text-[10.5px] font-bold uppercase tracking-wide text-slate-400">Venue</span>
                    {isDayLabelsSupported() && <span className="text-[10.5px] font-bold uppercase tracking-wide text-slate-400">Sub-name (optional)</span>}
                    <span />
                    {occurrences.map((occ, i) => (
                      <div key={i} className="contents">
                        <input type="date" value={occ.date} onChange={e => updateOccurrenceRow(i, { date: e.target.value })} aria-label="Occurrence date"
                          className="w-full border-0 border-b border-[#e6ecf5] bg-transparent px-1 py-1.5 text-[13px] outline-none focus:border-[#0088cc]" />
                        <input type="time" value={occ.startTime} onChange={e => updateOccurrenceRow(i, { startTime: e.target.value })} aria-label="From time"
                          className="w-full border-0 border-b border-[#e6ecf5] bg-transparent px-1 py-1.5 text-[13px] outline-none focus:border-[#0088cc]" />
                        <input type="time" value={occ.endTime} onChange={e => updateOccurrenceRow(i, { endTime: e.target.value })} aria-label="To time"
                          className="w-full border-0 border-b border-[#e6ecf5] bg-transparent px-1 py-1.5 text-[13px] outline-none focus:border-[#0088cc]" />
                        <input value={occ.venue} onChange={e => updateOccurrenceRow(i, { venue: e.target.value })} placeholder="Venue"
                          className="w-full border-0 border-b border-[#e6ecf5] bg-transparent px-1 py-1.5 text-[13px] outline-none focus:border-[#0088cc]" />
                        {isDayLabelsSupported() && (
                          <input value={occ.subName} onChange={e => updateOccurrenceRow(i, { subName: e.target.value })} placeholder="e.g. Day 2 – Bonbon Shoreline" aria-label="Sub-name of this day"
                            className="w-full border-0 border-b border-[#e6ecf5] bg-transparent px-1 py-1.5 text-[13px] outline-none focus:border-[#0088cc]" />
                        )}
                        <button type="button" onClick={() => removeOccurrenceRow(i)} className="shrink-0 text-slate-400 hover:text-red-600"><Trash2 size={13} /></button>
                      </div>
                    ))}
                  </div>
                  {occurrences.length === 0 && <p className="mt-2 text-[12px] text-slate-400 italic">No dates added yet.</p>}
                  <button type="button" onClick={addOccurrenceRow} className="mt-2 rounded-lg bg-[#eef7fc] px-3 py-2 text-[12px] font-bold text-[#0088cc] hover:bg-[#e0f0fa]">
                    <Plus size={13} className="mr-1 inline" />Add Date
                  </button>
                </div>
              </>
            ) : (
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-400 uppercase mb-1">Organization</label>
                  <input value={organization} onChange={e => setOrganization(e.target.value)}
                    className="w-full border border-[#062444]/15 rounded-lg px-3 py-2 text-[13px] outline-none focus:border-[#0088cc]" />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-400 uppercase mb-1">Date</label>
                  <input type="date" value={date} onChange={e => setDate(e.target.value)} aria-label="Activity date"
                    className="w-full border border-[#062444]/15 rounded-lg px-3 py-2 text-[13px] outline-none focus:border-[#0088cc]" />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-400 uppercase mb-1">From</label>
                  <input type="time" value={startTime} onChange={e => setStartTime(e.target.value)} aria-label="From time"
                    className="w-full border border-[#062444]/15 rounded-lg px-3 py-2 text-[13px] outline-none focus:border-[#0088cc]" />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-400 uppercase mb-1">To</label>
                  <input type="time" value={endTime} onChange={e => setEndTime(e.target.value)} aria-label="To time"
                    className="w-full border border-[#062444]/15 rounded-lg px-3 py-2 text-[13px] outline-none focus:border-[#0088cc]" />
                </div>
                <div className="col-span-2">
                  <label className="block text-[11px] font-semibold text-slate-400 uppercase mb-1">Venue</label>
                  <input value={venue} onChange={e => setVenue(e.target.value)}
                    className="w-full border border-[#062444]/15 rounded-lg px-3 py-2 text-[13px] outline-none focus:border-[#0088cc]" />
                </div>
              </div>
            )}
          </div>

          <Field label="Type of Activity" value={isRecurring ? "Recurring" : "One-time"} />

          <fieldset className="border-t border-[#f0f3f8] pt-3">
            <legend className="mb-2 text-[12.5px] font-bold text-[#062444]">Activity for scholars with year level</legend>
            <div className="grid grid-cols-2 gap-2">
              {FORMATION_YEAR_LEVELS.map(level => <label key={level} className="flex items-center gap-2 text-[12px] text-slate-600"><input type="checkbox" checked={yearLevels.includes(level)} disabled={allYearLevels} onChange={() => toggleYearLevel(level)} className="h-4 w-4 accent-[#062444]" />{level}</label>)}
              <label className="col-span-2 flex items-center gap-2 text-[12px] font-bold text-[#062444]"><input type="checkbox" checked={allYearLevels} onChange={e => setAllYearLevels(e.target.checked)} className="h-4 w-4 accent-[#062444]" />All year levels</label>
            </div>
          </fieldset>

          <BarangayClusterPicker barangays={targetBarangays} clusters={targetClusters} onBarangaysChange={setTargetBarangays} onClustersChange={setTargetClusters} />

          {activity.rationale && (
            <div>
              <p className="text-[11px] font-semibold text-slate-400 uppercase mb-1">Rationale</p>
              <p className="text-[13px] text-slate-700 whitespace-pre-wrap">{activity.rationale}</p>
            </div>
          )}

          {activity.objectives.length > 0 && activity.objectives.some(o => o.objective) && (
            <div>
              <p className="text-[11px] font-semibold text-slate-400 uppercase mb-1">Objectives</p>
              <ul className="space-y-1">
                {activity.objectives.filter(o => o.objective).map((o, i) => (
                  <li key={i} className="text-[13px] text-slate-700">• {o.objective} <span className="text-slate-400">— {o.deliverable}</span></li>
                ))}
              </ul>
            </div>
          )}

          <div className="border-t border-[#f0f3f8] pt-4 space-y-3">
            <div>
              <label className="block text-[11px] font-semibold text-slate-500 mb-1.5">SDP Category</label>
              <CategorySelect value={category} onChange={setCategory} />
            </div>
            {subSupported && (
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1.5">SDP Sub-category</label>
                <SubCategorySelect value={subCategory} onChange={setSubCategory} hasCategory={!!category} />
                {activity.subCategory === null && <p className="mt-1 text-[11px] text-slate-500">No sub-category yet: choose one and save.</p>}
                <p className="mt-1 text-[11px] text-slate-500">Changing the category or sub-category never adds or removes credits. It is written to the history.</p>
              </div>
            )}
            <div>
              <label className="block text-[11px] font-semibold text-slate-500 mb-1.5">Credits per Attendance</label>
              <input type="number" min={1} value={credits} onChange={e => setCredits(e.target.value)}
                className="w-32 border border-[#062444]/15 rounded-lg px-3 py-2 text-[13px] outline-none focus:border-[#0088cc]" />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">Project Head</label>
                <input value={projectHead} onChange={e => setProjectHead(e.target.value)}
                  className="w-full border border-[#062444]/15 rounded-lg px-3 py-2 text-[13px] outline-none focus:border-[#0088cc]" />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">Head, Cluster</label>
                <input value={headCluster} onChange={e => setHeadCluster(e.target.value)}
                  className="w-full border border-[#062444]/15 rounded-lg px-3 py-2 text-[13px] outline-none focus:border-[#0088cc]" />
              </div>
            </div>
            <div className="flex items-center gap-3">
              {pubmatPath && <img src={pubmatUrl(pubmatPath) ?? ""} alt="Pubmat" className="h-14 w-14 shrink-0 rounded-lg object-cover" />}
              <label className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#062444]/15 px-3 py-2 text-[12px] font-semibold text-[#062444] hover:bg-[#f8fafd]">
                <ImagePlus size={13} /> {pubmatBusy ? "Uploading…" : pubmatPath ? "Replace Pubmat" : "Upload Pubmat"}
                <input type="file" accept="image/*" className="hidden" disabled={pubmatBusy}
                  onChange={e => { const file = e.target.files?.[0]; if (file) void handlePubmatFile(file); }} />
              </label>
            </div>
          </div>

          {progressSaved !== undefined && progressSaved !== null && (
            <div className="border-t border-[#f0f3f8] pt-3">
              <label className={`flex items-center gap-2 text-[12.5px] font-semibold text-[#062444] ${hasQr && !progressSaved ? "opacity-60" : "cursor-pointer"}`}>
                <input type="checkbox" checked={progressWant} disabled={hasQr && !progressSaved} onChange={e => setProgressWant(e.target.checked)} className="w-4 h-4 accent-[#062444]" />
                <Camera size={14} /> Include Progress Monitoring (attendance by picture)
              </label>
              {hasQr && !progressSaved
                ? <p className="mt-1.5 pl-1 text-[12px] text-amber-900">QR attendance is already attached to this activity, so progress monitoring cannot be attached too: an activity uses one way of confirming attendance.</p>
                : <p className="mt-1.5 pl-1 text-[11px] text-slate-500">Scholars press <strong>Capture a Picture</strong> in the Scholar Portal (the place, the date and the time are printed on the picture) and you approve each one in SDP Monitoring &gt; Progress Monitoring. It is attached when you press Save Changes.{progressSaved && !progressWant ? " Pictures that are still waiting must be approved or rejected before it can be turned off." : ""}</p>}
            </div>
          )}

          <MonitorsSection activityType="sdp" activityId={activity.id} />

          {error && <p className="text-[13px] text-red-600">{error}</p>}
          </>}
          {tab === "credited" && (
            <CreditedScholarsPanel activity={activity} side={creditedSide} onSideChange={setCreditedSide} notFilter={notCreditedFilter} onNotFilterChange={setNotCreditedFilter} filters={creditedFilters} onFiltersChange={setCreditedFilters} footerSlot={pagerSlot} categoryLabelText={categoryLabel(activity.category)}
              sessionLabelOf={d => sessionText(activity, d)} renderHistory={key => <CreditHistorySection activity={activity} refreshKey={key} />} />
          )}
          {tab === "qr" && <QRAttendanceSection activity={activity} />}
          {tab === "progress" && <ProgressAttachSection activity={activity} />}
        </div>

        {/* the bar at the bottom stays in place: the paging controls of the Credited Scholars list (or Delete Activity) on the left, Close / Save on the right; nothing sits on top of the list */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-[#e6ecf5] bg-white px-4 py-2 sm:px-6">
          {tab === "details" ? <button onClick={handleDelete} disabled={busy} className="text-[13px] font-semibold text-red-600 hover:text-red-700 disabled:opacity-50">Delete Activity</button> : null}
          <div ref={setPagerSlot} className={tab === "credited" ? "min-w-0 flex-1" : "hidden"} />
          <div className="ml-auto flex shrink-0 justify-end gap-3">
          <button onClick={onClose} className="rounded-lg px-2 py-1.5 text-[13px] font-semibold text-slate-600 hover:bg-[#f7f9fc]">{tab === "details" ? "Cancel" : "Close"}</button>
          {tab === "details" && <button onClick={handleSave} disabled={busy}
            className="bg-[#062444] text-white text-sm font-semibold rounded-lg px-5 py-2.5 disabled:opacity-50">
            {busy ? "Saving…" : "Save Changes"}
          </button>}
          </div>
        </div>
      </div>
    </div>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-[10.5px] font-semibold text-slate-400 uppercase">{label}</p>
      <p className="text-[13px] text-[#062444] font-medium">{value || "—"}</p>
    </div>
  );
}

/** One activity row — pubmat thumbnail (or a placeholder icon), name, org/submitter. */
function ActivityRow({ activity, onSelect }: { activity: SDPActivity; onSelect: (a: SDPActivity) => void }) {
  const pubmat = pubmatUrl(activity.pubmatPath);
  return (
    <button onClick={() => onSelect(activity)}
      className="w-full flex items-center justify-between gap-3 px-5 py-3.5 text-left hover:bg-[#f8fafd] transition-colors">
      <div className="flex items-center gap-3 min-w-0">
        {pubmat ? (
          <img src={pubmat} alt="" className="w-11 h-11 rounded-lg object-cover shrink-0" />
        ) : (
          <span className="w-11 h-11 rounded-lg bg-[#eef3fb] flex items-center justify-center shrink-0 text-[#0088cc]">
            <ImageIcon size={18} />
          </span>
        )}
        <div className="min-w-0">
          <p className="text-sm font-semibold text-[#062444] truncate">{activity.name}</p>
          <p className="text-[12px] text-slate-400 truncate">
            {activity.organization || "—"} {activity.submittedByScholarId ? `· Scholar ID ${activity.submittedByScholarId}` : "· Staff-created"}
          </p>
        </div>
      </div>
      {activity.activityType === "recurring" && (
        <span className="shrink-0 rounded-full bg-[#0088cc]/10 px-2 py-0.5 text-[10.5px] font-bold text-[#0088cc]">Recurring</span>
      )}
    </button>
  );
}

/** One column of a category card: a sub-category's heading and its activities, or "No activities". */
function SubCategoryColumn({ label, activities, onSelect }: { label: string; activities: SDPActivity[]; onSelect: (a: SDPActivity) => void }) {
  return (
    <section aria-label={label} className="min-w-0">
      <div className="flex items-center justify-between gap-2 px-4 py-2 bg-[#f8fafd] border-y border-[#e6ecf5]">
        <h4 className="text-[12px] font-bold text-[#062444]">{label}</h4>
        <span className="text-[11px] font-semibold text-slate-600">{activities.length}</span>
      </div>
      {activities.length === 0 ? (
        <p className="text-center text-slate-600 py-6 text-[12.5px]">No activities</p>
      ) : (
        <div className="divide-y divide-[#f0f3f8]">
          {activities.map(a => <ActivityRow key={a.id} activity={a} onSelect={onSelect} />)}
        </div>
      )}
    </section>
  );
}

/**
 * One SDP-category card: header (label + count), then one column per sub-category (School-based, Community-based, CEDO Projects), side by side on a wide
 * screen and stacked on a phone. A fourth "No sub-category" column appears only while some activity here has none. `columns` false = the old single list
 * (the database update for sub-categories has not been run yet, and the "Uncategorized" card).
 */
function CategoryGroup({ label, activities, onSelect, columns }: { label: string; activities: SDPActivity[]; onSelect: (a: SDPActivity) => void; columns: boolean }) {
  const withoutSub = columns ? activities.filter(a => !a.subCategory) : [];
  return (
    <div className="bg-white rounded-2xl border border-[#e6ecf5] overflow-hidden">
      <div className="flex items-center justify-between px-5 py-3 bg-[#f8fafd] border-b border-[#e6ecf5]">
        <p className="text-[12.5px] font-bold text-[#062444]">{label}</p>
        <span className="text-[11px] font-semibold text-slate-600">{activities.length} activit{activities.length === 1 ? "y" : "ies"}</span>
      </div>
      {!columns ? (
        activities.length === 0 ? (
          <p className="text-center text-slate-600 py-8 text-[13px]">No activities in this category yet.</p>
        ) : (
          <div className="divide-y divide-[#f0f3f8]">
            {activities.map(a => <ActivityRow key={a.id} activity={a} onSelect={onSelect} />)}
          </div>
        )
      ) : (
        <div className={`grid grid-cols-1 ${withoutSub.length > 0 ? "md:grid-cols-4" : "md:grid-cols-3"} md:divide-x md:divide-[#e6ecf5]`}>
          {SDP_SUBCATEGORIES.map(sc => <SubCategoryColumn key={sc.key} label={sc.label} activities={activities.filter(a => a.subCategory === sc.key)} onSelect={onSelect} />)}
          {withoutSub.length > 0 && <SubCategoryColumn label="No sub-category" activities={withoutSub} onSelect={onSelect} />}
        </div>
      )}
    </div>
  );
}

function ActivitiesSection() {
  const [activities, setActivities] = useState<SDPActivity[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<SDPActivity | null>(null);
  const [showNew, setShowNew] = useState(false);
  const [subFilter, setSubFilter] = useState<"all" | SDPSubCategory>("all");

  async function load() {
    setLoading(true);
    setActivities(await fetchAllSDPActivities());
    setLoading(false);
  }
  useEffect(() => { load(); }, []);

  const subSupported = isSubCategorySupported();
  const filtered = activities.filter(a => {
    if (subSupported && subFilter !== "all" && a.subCategory !== subFilter) return false;
    if (!search.trim()) return true;
    const q = search.trim().toLowerCase();
    return a.name.toLowerCase().includes(q) || a.organization.toLowerCase().includes(q);
  });

  const uncategorized = filtered.filter(a => !a.category);

  // "All" always says how many; another tab says it while it is the one being viewed (as on the SDP Checklist).
  const howMany = (n: number) => (loading ? "…" : n.toLocaleString());
  const subTabs = [
    { key: "all" as "all" | SDPSubCategory, label: `All (${howMany(activities.length)})` },
    ...SDP_SUBCATEGORIES.map(sc => ({ key: sc.key as "all" | SDPSubCategory, label: subFilter === sc.key ? `${sc.label} (${howMany(activities.filter(a => a.subCategory === sc.key).length)})` : sc.label })),
  ];
  const searchBox = (
    <div className="flex min-w-0 flex-1 items-center gap-2 rounded-lg border border-[#e6ecf5] bg-white px-3 py-2">
      <Search size={15} className="shrink-0 text-slate-500" aria-hidden="true" />
      <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search by name or organization…" aria-label="Search activities by name or organization"
        className="w-full min-w-0 text-sm outline-none" />
    </div>
  );

  return (
    <div>
      <ToolHeaderAction>
        <button onClick={() => setShowNew(true)}
          className="flex items-center gap-2 bg-gradient-to-br from-[#062444] to-[#0a3a6b] text-white text-[13px] font-semibold rounded-lg px-4 py-2 shrink-0">
          <Plus size={15} /> New Approved Activity
        </button>
      </ToolHeaderAction>

      {/* The space under the line is part of the frozen top, so the first category's name does not move when scrolling starts. */}
      <ToolHeaderTabs>
        <div className="pb-3">
          {subSupported ? (
            <ToolTabs<"all" | SDPSubCategory> label="Filter by sub-category" value={subFilter} onChange={setSubFilter} tabs={subTabs}>
              <div className="flex min-w-[min(18rem,100%)] flex-1 items-center py-1.5">{searchBox}</div>
            </ToolTabs>
          ) : <div className="flex border-b border-border py-1.5">{searchBox}</div>}
        </div>
      </ToolHeaderTabs>

      {loading ? (
        <p className="text-center text-slate-400 py-10 text-sm">Loading…</p>
      ) : filtered.length === 0 ? (
        <div className="text-center py-14 text-slate-400 bg-white rounded-2xl border border-[#e6ecf5]">
          <ClipboardList className="w-12 h-12 mx-auto mb-3 opacity-30" />
          <p className="text-sm">No activities match your search.</p>
        </div>
      ) : (
        <div className="space-y-4">
          {SDP_CATEGORIES.map(c => (
            <CategoryGroup key={c.key} label={c.label} activities={filtered.filter(a => a.category === c.key)} onSelect={setSelected} columns={subSupported} />
          ))}
          {uncategorized.length > 0 && (
            <CategoryGroup label="Uncategorized" activities={uncategorized} onSelect={setSelected} columns={false} />
          )}
        </div>
      )}

      {selected && <DetailModal activity={selected} onClose={() => setSelected(null)} onChanged={load} />}
      {showNew && <NewActivityModal onClose={() => setShowNew(false)} onCreated={load} />}
    </div>
  );
}

/** SDP category completion requires 3 credits (see redeem_attendance_code's category-cap check and recompute_sdp_category_status()) — shown alongside the actual count so staff see both the number and whether it's met. */
const SDP_CATEGORY_CREDIT_GOAL = 3;

/** Credit above the requirement is not capped or banked — it shows as the real total (6 / 3, 4 / 3). See supabase_migration_sdp_show_total_credits_over_required.sql. */
function CreditCell({ credits, owed = 0, compact = false }: { credits: number; owed?: number; compact?: boolean }) {
  // owed = extra credits this scholar owes for the semester (an approved SDP reconsideration of the semester before): the requirement is 3 + owed
  const goal = SDP_CATEGORY_CREDIT_GOAL + owed;
  const complete = credits >= goal;
  const size = compact ? "text-[11px]" : "text-[13.5px]";   // compact = the table (the same small sizes as Progress Monitoring)
  // below the goal: quiet gray "0/3"; at or above it: bold green "✓ 3/3" (also "✓ 6/3")
  return complete
    ? <span className={`inline-flex items-center justify-center gap-1 whitespace-nowrap ${size} font-bold tabular-nums text-green-700`}><Check size={compact ? 12 : 14} strokeWidth={3} aria-hidden="true" /><span className="sr-only">Complete: </span>{credits}/{goal}</span>
    : <span className={`whitespace-nowrap ${size} font-medium tabular-nums text-slate-500`}>{credits}/{goal}</span>;
}

type ComplianceFilter = "all" | "complied" | "not_complied" | "reconsidered" | "complied_no_recon";
/** "Complied", with or without the SDP-reconsidered scholars. */
const isCompliedFilter = (f: ComplianceFilter) => f === "complied" || f === "complied_no_recon";
/** The year levels a scholar can be in (as saved on the scholar's record) for the Year level choice. */
const CHECKLIST_YEAR_LEVELS = ["1st Year", "2nd Year", "3rd Year", "4th Year", "5th Year"] as const;
/** "3rd Year" -> 3 (for sorting; no year level goes last). */
const yearNumber = (y: string): number => { const m = /\d+/.exec(y); return m ? Number(m[0]) : 99; };

/** Complied / Not complied for the chosen semester. Words and an icon, never colour alone; Summer has no requirement. */
function ComplianceBadge({ row, compact = false }: { row: ScholarSdpCompliance; compact?: boolean }) {
  const size = compact ? "text-[11px]" : "text-[12.5px]", icon = compact ? 12 : 13;
  const base = `inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 ${size} font-bold`;
  if (!row.applicable) return <span className={`whitespace-nowrap ${size} font-semibold text-slate-700`}>Not required (Summer)</span>;
  if (row.complied) return <span className={`${base} border-green-300 bg-green-50 text-green-800`}><CheckCircle2 size={icon} aria-hidden="true" /> Complied</span>;
  return <span className={`${base} border-red-300 bg-red-50 text-red-800`}><XCircle size={icon} aria-hidden="true" /> Not complied</span>;
}

/** The small circle beside the Complied chip of such a row. Pointing at it or tapping it says why. */
function ReconsideredDot({ hint = RECONSIDERED_HINT, bubble = "left", compact = false }: { hint?: string; bubble?: "left" | "right"; compact?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <span className="relative ml-1.5 inline-flex align-middle">
      <button type="button" data-testid="sdp-reconsidered-dot" aria-label={RECONSIDERED_NOTE} title={`${RECONSIDERED_NOTE}. ${hint}`} aria-expanded={open}
        onClick={() => setOpen(o => !o)} onBlur={() => setOpen(false)} onKeyDown={e => { if (e.key === "Escape") setOpen(false); }}
        className={`inline-flex items-center justify-center rounded-full border border-sky-500 bg-sky-50 font-bold leading-none ${compact ? "h-[18px] w-[18px] text-[10px]" : "h-5 w-5 text-[11px]"} text-sky-800 hover:bg-sky-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#0077b6]`}>R</button>
      {open && <span role="status" className={`absolute top-1/2 z-[5] -translate-y-1/2 whitespace-nowrap rounded-lg border border-sky-200 bg-white px-2 py-1 text-[12px] font-medium text-slate-800 shadow-md ${bubble === "left" ? "right-full mr-1" : "left-full ml-1"}`}>{RECONSIDERED_NOTE}</span>}
    </span>
  );
}

const CHECKLIST_PAGE_SIZE = 50;
// [&>button]: the sort button of a heading has its own text size, so it is set here too (otherwise the sortable headings come out bigger than History)
const CHK_TH = "whitespace-nowrap px-2.5 py-2.5 text-left text-[14px] font-medium text-slate-600 [&>button]:text-[14px]";
const CHK_TD = "px-2.5 py-2.5 align-middle";
// The three credit columns read as one soft panel. The tint is see-through, so the row's hover colour still shows.
const CHK_CREDIT = "bg-[#0077b6]/[0.045]";
// A short, pale divider between two of them. Drawn this way (not a table border) so it stays with the frozen header.
const CHK_DIVIDER = "relative before:pointer-events-none before:absolute before:top-2.5 before:bottom-2.5 before:left-0 before:w-px before:rounded-full before:bg-[#cfdcec] before:content-['']";
// A wide list: the spare room goes around the credit columns, not beside the names.
const CHK_AFTER_CREDITS = "@min-[1080px]:pl-20";
const CHK_MONO = { fontFamily: "'DM Mono', ui-monospace, monospace" } as const;

/** The small icon button of a row that opens the scholar's SDP history window. */
function HistoryButton({ name, onClick, compact = false }: { name: string; onClick: () => void; compact?: boolean }) {
  return (
    <button type="button" onClick={onClick} title="View SDP history" aria-label={`View SDP history of ${name}`}
      className={`inline-flex items-center justify-center rounded-lg text-[#0077b6] hover:bg-[#e8f3fa] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#0077b6] ${compact ? "h-7 w-7" : "h-8 w-8"}`}>
      <History size={compact ? 15 : 17} aria-hidden="true" />
    </button>
  );
}
const EMPTY_ROWS: ScholarSdpCompliance[] = [];

function ChecklistSection() {
  // With the database update (supabase_migration_sdp_update_p2_checklist_paging.sql) the database searches, filters, sorts and cuts ONE page, and `rows`
  // is just that page. Without it the screen falls back to the earlier way: load everyone, then search, filter, sort and page here.
  const [rows, setRows] = useState<ScholarSdpCompliance[]>([]);
  const [total, setTotal] = useState(0);
  const [summary, setSummary] = useState<ChecklistSummary | null>(null);
  const [serverPaging, setServerPaging] = useState(true);
  const [legacy, setLegacy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<ComplianceFilter>("all");
  const [yearLevel, setYearLevel] = useState("");      // "" = every year level; the counts and the list follow it
  const [viewingScholar, setViewingScholar] = useState<{ scholarIdNumber: string; name: string } | null>(null);
  const [periods, setPeriods] = useState<AcademicPeriod[]>([]);
  const [current, setCurrent] = useState<GradingPeriod>({ schoolYear: "", semester: "" });
  const [viewKey, setViewKey] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [renewal, setRenewal] = useState<SdpRenewalPeriod | null>(null);      // the semester being renewed, offered as its own view
  const requestId = useRef(0);

  useEffect(() => {
    void Promise.all([fetchAcademicPeriods(), fetchCurrentGradingPeriod(), fetchSdpChecklistRenewalPeriod()]).then(([p, cur, ren]) => {
      if (p.ok) setPeriods(p.periods);
      setCurrent(cur);
      setRenewal(ren);
    });
  }, []);

  // Wait a moment after typing before asking the database.
  useEffect(() => {
    const t = window.setTimeout(() => setSearch(searchInput), 300);
    return () => window.clearTimeout(t);
  }, [searchInput]);

  // The semesters on record, plus the Current Grading Period if it is not listed yet. Summer is a normal option (no SDP requirement).
  const allPeriods = useMemo(() => {
    const list = [...periods];
    const term = normalizeTerm(current.semester);
    if (current.schoolYear && term && !list.some(x => periodKey(x.schoolYear, x.term) === periodKey(current.schoolYear, term))) {
      list.push({ id: periodKey(current.schoolYear, term), schoolYear: current.schoolYear, term, status: "open", deadline: null });
    }
    // the semester being renewed is a view of its own, even before CEDO adds it as an academic period
    const renewalTerm = renewal ? normalizeTerm(renewal.semester) : null;
    if (renewal && renewalTerm && !list.some(x => periodKey(x.schoolYear, x.term) === periodKey(renewal.schoolYear, renewalTerm))) {
      list.push({ id: periodKey(renewal.schoolYear, renewalTerm), schoolYear: renewal.schoolYear, term: renewalTerm, status: "open", deadline: null });
    }
    return list;
  }, [periods, current, renewal]);
  const renewalKey = renewal ? periodKey(renewal.schoolYear, renewal.semester) : "";
  const options = useMemo(() => periodOptions(allPeriods, current).map(o => (o.key === renewalKey ? { ...o, label: `${o.label} — renewed scholars` } : o)), [allPeriods, current, renewalKey]);
  const currentKey = current.schoolYear ? periodKey(current.schoolYear, current.semester) : "";
  const effectiveKey = viewKey && options.some(o => o.key === viewKey) ? viewKey : currentKey;
  const chosen = allPeriods.find(x => periodKey(x.schoolYear, x.term) === effectiveKey) ?? null;

  // Sorting: the header arrows. In the earlier way the rows are sorted here; with the database update the choice is sent to the database.
  const [fallbackRows, setFallbackRows] = useState<ScholarSdpCompliance[]>([]);
  const clientFiltered = useMemo(() => fallbackRows.filter(s => {
    if (yearLevel && s.yearLevel.trim().toLowerCase() !== yearLevel.toLowerCase()) return false;
    if (filter === "complied" && s.complied !== true) return false;
    if (filter === "not_complied" && s.complied !== false) return false;
    if (!search.trim()) return true;
    const q = search.trim().toLowerCase();
    return s.name.toLowerCase().includes(q) || s.scholarIdNumber.toLowerCase().includes(q);
  }), [fallbackRows, filter, search, yearLevel]);
  const { sorted: clientSorted, sortState, toggleSort } = useSort<ScholarSdpCompliance>(serverPaging ? EMPTY_ROWS : clientFiltered, {
    scholarIdNumber: s => s.scholarIdNumber,
    name: s => s.name,
    year: s => yearNumber(s.yearLevel),
    communityService: s => s.communityService,
    communityVolunteerism: s => s.communityVolunteerism,
    formationProgram: s => s.formationProgram,
    result: s => (s.complied === null ? 2 : s.complied ? 1 : 0),
  });

  // With the database update: one page.
  const loadPage = useCallback(async () => {
    if (!chosen) { if (current.schoolYear === "") return; setRows([]); setTotal(0); setLoading(false); return; }
    const id = ++requestId.current;
    setLoading(true);
    setError("");
    const result = await fetchSdpChecklistPage({
      schoolYear: chosen.schoolYear, semester: chosen.term, search, filter, sortKey: sortState.key as ChecklistSortKey | null, sortDir: sortState.direction, page, pageSize: CHECKLIST_PAGE_SIZE, yearLevel,
    });
    if (id !== requestId.current) return;   // a newer question was asked meanwhile
    if (result.ok) { setLegacy(false); setRows(result.rows); setTotal(result.total); setLoading(false); return; }
    if (result.missing) { setServerPaging(false); return; }   // the database update has not been run yet: use the earlier way
    setError(result.error); setRows([]); setTotal(0); setLoading(false);
  }, [chosen, current.schoolYear, search, filter, yearLevel, sortState.key, sortState.direction, page]);
  useEffect(() => { if (serverPaging) void loadPage(); }, [serverPaging, loadPage]);

  // Scholars renewed for the current semester are shown with the NEXT semester's numbers (3 credits per category used, the rest carried on).
  const [advanced, setAdvanced] = useState<Awaited<ReturnType<typeof fetchSdpAdvanced>>>(() => new Map());
  useEffect(() => {
    if (!chosen) return;
    let cancelled = false;
    void fetchSdpAdvanced(chosen.schoolYear, chosen.term).then(m => { if (!cancelled) setAdvanced(m); });
    return () => { cancelled = true; };
  }, [chosen]);

  // The three counts load separately, so the page does not wait for them.
  useEffect(() => {
    if (!serverPaging || !chosen) return;
    let cancelled = false;
    setSummary(null);
    void fetchSdpChecklistSummary({ schoolYear: chosen.schoolYear, semester: chosen.term, yearLevel }).then(r => { if (!cancelled && r.ok) setSummary(r.summary); });
    return () => { cancelled = true; };
  }, [serverPaging, chosen, yearLevel]);

  // The number on the "Reconsideration approved" filter. The filter is offered only when the database can answer (its database update has been run).
  const [reconCount, setReconCount] = useState<number | null>(null);
  const [reconOffered, setReconOffered] = useState(false);
  useEffect(() => {
    if (!serverPaging || !chosen) return;
    let cancelled = false;
    setReconCount(null);
    void fetchSdpReconsideredCount({ schoolYear: chosen.schoolYear, semester: chosen.term, yearLevel }).then(n => {
      if (cancelled) return;
      setReconCount(n);
      if (n !== null) setReconOffered(true);
    });
    return () => { cancelled = true; };
  }, [serverPaging, chosen, yearLevel]);

  // Under "Complied": how many of them have an approved reconsideration for this semester (they can be left out).
  const [recon, setRecon] = useState<CompliedRecon | null>(null);
  useEffect(() => {
    if (!serverPaging || !chosen) return;
    let cancelled = false;
    setRecon(null);
    void fetchSdpCompliedRecon({ schoolYear: chosen.schoolYear, semester: chosen.term, yearLevel }).then(r => {
      if (cancelled) return;
      setRecon(r);
      if (!r) setFilter(f => (f === "complied_no_recon" ? "complied" : f));
    });
    return () => { cancelled = true; };
  }, [serverPaging, chosen, yearLevel]);

  // The earlier way (before the database update): everyone at once.
  const loadAll = useCallback(async () => {
    if (!chosen) { if (current.schoolYear === "") return; setFallbackRows([]); setLoading(false); return; }
    setLoading(true);
    setError("");
    const result = await fetchScholarsSdpCompliance({ schoolYear: chosen.schoolYear, semester: chosen.term });
    if (result.ok) {
      setLegacy(false);
      setFallbackRows(result.rows);
    } else {
      // The compliance function comes with a database update. Until it is applied, still show the credits (current period only), without the result.
      setLegacy(true);
      setError(result.error);
      const old = await fetchAllScholarsSDPChecklist();
      const oldRows: ScholarSdpCompliance[] = old.map(o => ({ scholarIdNumber: o.scholarIdNumber, name: o.name, communityService: o.communityService, communityVolunteerism: o.communityVolunteerism, formationProgram: o.formationProgram, applicable: true, complied: null, missing: "", yearLevel: "" }));
      await attachYearLevels(oldRows);
      setFallbackRows(oldRows);
    }
    setLoading(false);
  }, [chosen, current.schoolYear]);
  useEffect(() => { if (!serverPaging) void loadAll(); }, [serverPaging, loadAll]);

  const counts = useMemo(() => serverPaging
    ? { all: summary?.total ?? null, complied: summary?.complied ?? null, notComplied: summary?.notComplied ?? null }
    : (() => { const ys = yearLevel ? fallbackRows.filter(r => r.yearLevel.trim().toLowerCase() === yearLevel.toLowerCase()) : fallbackRows; return { all: ys.length, complied: ys.filter(r => r.applicable && r.complied === true).length, notComplied: ys.filter(r => r.applicable && r.complied === false).length }; })(),
  [serverPaging, summary, fallbackRows, yearLevel]);
  const shown = (n: number | null) => (n === null ? "…" : n.toLocaleString());
  const summer = serverPaging ? /summer/i.test(chosen?.term ?? "") : fallbackRows.length > 0 && fallbackRows.every(r => !r.applicable);

  const matchCount = serverPaging ? total : clientFiltered.length;
  const totalPages = Math.max(1, Math.ceil(matchCount / CHECKLIST_PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paged = serverPaging ? rows : clientSorted.slice((safePage - 1) * CHECKLIST_PAGE_SIZE, safePage * CHECKLIST_PAGE_SIZE);
  useEffect(() => { setPage(1); }, [search, filter, yearLevel, effectiveKey, sortState.key, sortState.direction]);

  // Who on this page counts as Complied because of an approved SDP reconsideration (a small note is written under their chip)
  const [reconsidered, setReconsidered] = useState<ReadonlySet<string>>(() => new Set());
  const pagedIds = useMemo(() => paged.map(s => s.scholarIdNumber), [paged]);
  // Who on this page owes extra credits for the chosen semester (the credit columns then show "0 / 5"). Asked for the scholars of the page only: a big renewal gives thousands of scholars added credits.
  const [owed, setOwed] = useState<Awaited<ReturnType<typeof fetchSdpOwed>>>(() => new Map());
  useEffect(() => {
    if (!chosen || pagedIds.length === 0) { setOwed(new Map()); return; }
    let cancelled = false;
    void fetchSdpOwed(chosen.schoolYear, chosen.term, pagedIds).then(m => { if (!cancelled) setOwed(m); });
    return () => { cancelled = true; };
  }, [chosen, pagedIds]);
  useEffect(() => {
    if (!chosen || pagedIds.length === 0) { setReconsidered(new Set()); return; }
    let cancelled = false;
    void fetchSdpReconsidered(chosen.schoolYear, chosen.term, pagedIds).then(set => { if (!cancelled) setReconsidered(set); });
    return () => { cancelled = true; };
  }, [chosen, pagedIds]);

  // Download the whole filtered list (not only the page shown), in the order on screen.
  const [exporting, setExporting] = useState<"csv" | "pdf" | "word" | null>(null);
  const [exportNote, setExportNote] = useState("");
  const [exportError, setExportError] = useState("");
  // Each download button first asks which contact details to put in the file.
  const [askContacts, setAskContacts] = useState<"csv" | "pdf" | "word" | null>(null);
  async function download(format: "csv" | "pdf" | "word", include: ChecklistContacts) {
    if (!chosen || exporting) return;
    setExporting(format); setExportError(""); setExportNote("Reading the list…");
    try {
      let all = clientSorted;
      if (serverPaging) {
        const r = await fetchSdpChecklistAll(
          { schoolYear: chosen.schoolYear, semester: chosen.term, search, filter, yearLevel, sortKey: sortState.key as ChecklistSortKey | null, sortDir: sortState.direction },
          (done, count) => setExportNote(`Reading the list… ${done.toLocaleString()} of ${count.toLocaleString()}`));
        if (!r.ok) throw new Error(r.error);
        all = r.rows;
      }
      if (all.length === 0) throw new Error("There are no scholars in this list.");
      const extras = await fetchSdpExportExtras(chosen.schoolYear, chosen.term, all.map(s => s.scholarIdNumber));
      if (!extras.ok) throw new Error(extras.error);
      if (include !== "none") setExportNote("Reading the contact details…");
      const contacts = await fetchSdpExportContacts(all.map(s => s.scholarIdNumber), include);
      if (!contacts.ok) throw new Error(contacts.error);
      setExportNote("Making the file…");
      const rows = checklistExportRows(all, {
        contacts: { include, byId: contacts.contacts },
        reconsidered: extras.reconsidered, owed: extras.owed, hasResult: !legacy,
        advanced: new Map([...advanced].map(([id, p]) => [id, `${termLabel(p.semester)} ${p.schoolYear}`])),
      });
      const semester = `${termLabel(chosen.term)} ${chosen.schoolYear}`;
      const contents = checklistFilterSummary({ semester, filter, yearLevel, search, contacts: include });
      const columns = checklistColumns(include);
      const prefix = checklistFilePrefix(chosen.schoolYear, chosen.term, filter);
      const generatedAt = new Date().toLocaleString();
      if (format === "csv") {
        const bytes = await buildXlsx(checklistSheet(rows, contents, generatedAt, include));
        const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
        const a = document.createElement("a");
        a.href = url; a.download = `${prefix}_${new Date().toISOString().slice(0, 10)}.xlsx`;
        document.body.appendChild(a); a.click(); a.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      } else if (format === "pdf") {
        await exportTableAsPdf<string[]>({
          title: "SDP Checklist", rows, filtersSummary: contents, filenamePrefix: prefix,
          columns: columns.map((c, i) => ({ label: c.label, weight: c.weight, whole: c.whole, value: (r: string[]) => r[i] })),
        });
      } else {
        await generateScholarsInformationReport({
          title: "SDP CHECKLIST", filePrefix: prefix, columns: columns.map(c => c.label), columnWeights: columns.map(c => c.weight), rows, generatedAt, filtersSummary: contents,
        });
      }
      const without = (get: (c: ScholarContact) => string) => all.filter(s => !get(contacts.contacts.get(s.scholarIdNumber)!)).length;
      const noNumber = wantsNumbers(include) ? without(c => c.contactNo) : 0;
      const noEmail = wantsEmails(include) ? without(c => c.contactEmail) : 0;
      setExportNote([
        `Downloaded ${rows.length.toLocaleString()} scholar${rows.length === 1 ? "" : "s"}.`,
        noNumber > 0 ? `No contact number on record: ${noNumber.toLocaleString()}.` : "",
        noEmail > 0 ? `No email address on record: ${noEmail.toLocaleString()}.` : "",
      ].filter(Boolean).join(" "));
    } catch (e) {
      setExportNote("");
      setExportError(e instanceof Error ? e.message : String(e));
    } finally {
      setExporting(null);
    }
  }
  useEffect(() => { setExportNote(""); setExportError(""); }, [search, filter, yearLevel, effectiveKey]);

  // "All" always says how many; another tab says it while it is the one being viewed.
  const selectedTab: ComplianceFilter = isCompliedFilter(filter) ? "complied" : filter;
  const tabLabel = (name: string, key: ComplianceFilter, n: number | null) => (selectedTab === key ? `${name} (${shown(n)})` : name);
  const searchBox = (
    <div className="flex min-w-0 flex-1 items-center gap-2 rounded-lg border border-[#e6ecf5] bg-white px-3 py-2">
      <Search size={15} className="shrink-0 text-slate-500" aria-hidden="true" />
      <input value={searchInput} onChange={e => setSearchInput(e.target.value)} placeholder="Search by name or Scholar ID…" aria-label="Search by name or Scholar ID"
        className="w-full min-w-0 text-sm outline-none" />
    </div>
  );
  const downloadBar = (
    <div className="flex flex-wrap items-center gap-1 text-left" data-testid="sdp-checklist-export">
      <span className="text-[12px] font-semibold text-slate-700">Download<span className="@max-[939px]:hidden"> this list</span></span>
      <ExportButton format="csv" label="Spreadsheet" className="@max-[939px]:px-1.5" busyLabel="Preparing…" busy={exporting === "csv"} disabled={exporting !== null || loading || matchCount === 0} onClick={() => setAskContacts("csv")} />
      <ExportButton format="word" className="@max-[939px]:px-1.5" busyLabel="Preparing…" busy={exporting === "word"} disabled={exporting !== null || loading || matchCount === 0} onClick={() => setAskContacts("word")} />
      <ExportButton format="pdf" className="@max-[939px]:px-1.5" busyLabel="Preparing…" busy={exporting === "pdf"} disabled={exporting !== null || loading || matchCount === 0} onClick={() => setAskContacts("pdf")} />
      {exportNote && <span role="status" className="text-[12.5px] font-normal text-slate-600">{exportNote}</span>}
      {exportError && <span role="alert" className="text-[12.5px] font-normal text-red-700">Could not download: {exportError}</span>}
    </div>
  );

  return (
    <div>
      <ToolHeaderBesideViews>
        <PeriodSelect label="Semester" options={options} value={effectiveKey} onChange={setViewKey} className="min-w-[21rem] flex-1 justify-end" />
      </ToolHeaderBesideViews>
      {/* The space under the line is part of the frozen top, so the table header below it does not move when scrolling starts. */}
      <ToolHeaderTabs>
        <div className="pb-3">
          {!summer && !legacy ? (
            <ToolTabs<ComplianceFilter> label="Filter by SDP result" value={selectedTab} onChange={setFilter} tabs={[
              { key: "all", label: `All (${shown(counts.all)})` },
              { key: "complied", label: tabLabel("Complied", "complied", counts.complied) },
              { key: "not_complied", label: tabLabel("Not complied", "not_complied", counts.notComplied) },
              ...(serverPaging && reconOffered ? [{ key: "reconsidered" as const, label: tabLabel("Reconsideration approved", "reconsidered", reconCount) }] : []),
            ]}>
              <div className="flex min-w-[min(22rem,100%)] flex-1 items-center gap-4 py-1.5">
                <label className="flex shrink-0 items-center gap-2 text-[13px] font-semibold text-slate-700">
                  Year level
                  <select value={yearLevel} onChange={e => setYearLevel(e.target.value)} aria-label="Filter by year level" className="rounded-lg border border-[#e6ecf5] bg-white px-2.5 py-1.5 text-[13px] font-normal text-[#062444]">
                    <option value="">All</option>
                    {CHECKLIST_YEAR_LEVELS.map(y => <option key={y} value={y}>{shortYear(y)}</option>)}
                  </select>
                </label>
                {searchBox}
              </div>
            </ToolTabs>
          ) : <div className="flex border-b border-border py-1.5">{searchBox}</div>}
        </div>
      </ToolHeaderTabs>

      {/* The notices about the renewal wait behind a circle beside the "SDP Checklist" button, which shines every 30 seconds. */}
      {renewal && (renewal.ongoing || effectiveKey === renewalKey || effectiveKey === currentKey) && (
        <ToolHeaderByChosenView>
          <AnnouncementDot label="Announcements about this checklist">
            {renewal?.ongoing && (
              <p role="status" data-testid="sdp-renewal-ongoing-note" className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-[13.5px] text-amber-950">
                <strong>A renewal is ongoing.</strong> The SDP numbers of the renewed scholars are subject to change until the renewal closes.
              </p>
            )}
            {renewal && effectiveKey === renewalKey && (
              <p role="status" data-testid="sdp-renewal-semester-note" className="rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-[13.5px] text-sky-900">
                This is <strong>{termLabel(renewal.semester)} {renewal.schoolYear}</strong>, the semester being renewed. It lists only the scholars renewed so far ({(summary?.total ?? renewal.renewed).toLocaleString()}), with their SDP after the renewal:
                3 credits per category were used for the semester before, credits above that carry on, and credits that were lacking (an approved SDP reconsideration) are added to the requirement.
                It fills in as renewals are confirmed, so the numbers are subject to change.
              </p>
            )}
            {renewal && effectiveKey === currentKey && (
              <p role="status" data-testid="sdp-before-renewal-note" className="rounded-lg border border-[#e6ecf5] bg-[#f7f9fc] px-3 py-2 text-[13.5px] text-slate-800">
                This is everyone's SDP in <strong>{termLabel(current.semester)} {current.schoolYear}</strong> as it stands before the renewal. The scholars renewed for <strong>{termLabel(renewal.semester)} {renewal.schoolYear}</strong> are in
                that semester's view (see the Semester choice above).
              </p>
            )}
          </AnnouncementDot>
        </ToolHeaderByChosenView>
      )}
      {chosen && currentKey && effectiveKey !== currentKey && effectiveKey !== renewalKey && (
        <p role="status" className="mb-4 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-[13.5px] text-amber-950">
          You are viewing <strong>{termLabel(chosen.term)} {chosen.schoolYear}</strong>. The current period is <strong>{termLabel(current.semester)} {current.schoolYear}</strong>.{" "}
          <button type="button" onClick={() => setViewKey(currentKey)} className="font-bold underline underline-offset-2">Show the current period</button>
        </p>
      )}

      {!summer && !legacy && recon && isCompliedFilter(filter) && (
        <div className="mb-4" data-testid="sdp-exclude-reconsidered">
          <label className="inline-flex items-center gap-2 text-[13px] font-semibold text-slate-700">
            <input type="checkbox" checked={filter === "complied_no_recon"} onChange={e => setFilter(e.target.checked ? "complied_no_recon" : "complied")} className="h-4 w-4 accent-[#062444]" />
            Exclude SDP-reconsidered scholars ({recon.reconsidered.toLocaleString()})
          </label>
          <p className="mt-0.5 text-[12.5px] text-slate-600">
            Those whose SDP reconsideration for this semester was approved.
            {filter === "complied_no_recon" && <> Showing <strong>{recon.others.toLocaleString()}</strong> of {shown(counts.complied)} complied.</>}
          </p>
        </div>
      )}
      {askContacts && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true" aria-labelledby="checklist-contacts-title" onKeyDown={e => { if (e.key === "Escape") setAskContacts(null); }}>
          <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl">
            <h3 id="checklist-contacts-title" className="mb-2 text-[15px] font-bold text-[#062444]">Include the scholars' contact details?</h3>
            <p className="mb-3 text-[13.5px] text-slate-800">Choose what to add to the {askContacts === "csv" ? "spreadsheet" : askContacts === "word" ? "Word file" : "PDF"}. It starts downloading right away.</p>
            <div className="mb-3 grid gap-2">
              {CONTACT_CHOICES.map(c => (
                <button key={c.value} type="button" autoFocus={c.value === "none"} data-testid={`contacts-${c.value}`}
                  onClick={() => { const format = askContacts; setAskContacts(null); void download(format, c.value); }}
                  className="rounded-lg border border-slate-300 px-3 py-2 text-left text-[13.5px] font-semibold text-[#062444] hover:border-[#062444] hover:bg-[#f7f9fc]">{c.label}</button>
              ))}
            </div>
            <p className="mb-3 text-[13px] text-slate-600">Contact numbers and email addresses are personal information. Share a file that has them only with people who need it.</p>
            <div className="flex justify-end">
              <button type="button" onClick={() => setAskContacts(null)} className="rounded-lg px-3 py-2 text-[13px] font-semibold text-slate-600 hover:bg-[#f7f9fc]">Cancel</button>
            </div>
          </div>
        </div>
      )}
      {legacy && (
        <p role="status" className="text-[13.5px] text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 mb-4">
          Showing credits only, for the current period. The Complied / Not complied result needs the latest database update{error ? ` (${error})` : ""}.
        </p>
      )}

      {/* The room the list has (the container's width, not the screen's): a table from a medium width up (the Scholar ID joins it when there is room for it), one card per scholar below that. */}
      <div className="@container">
      <div className="hidden @min-[800px]:block rounded-2xl border border-[#e6ecf5] bg-white overflow-clip">
        <table className="w-full table-fixed border-collapse text-left text-[11px] text-slate-900" aria-busy={loading}>
          <caption className="sr-only">Scholars' SDP credits and result for the chosen semester</caption>
          <colgroup>
            <col className="hidden @min-[940px]:table-column" style={{ width: 112 }} />
            <col />
            <col className="w-[76px] @min-[1080px]:w-[118px]" />
            <col style={{ width: 118 }} />
            <col style={{ width: 118 }} />
            <col style={{ width: 118 }} />
            {!legacy && <col className="w-[150px] @min-[1080px]:w-[210px]" />}
            <col style={{ width: 72 }} />
          </colgroup>
          <thead className="z-10 bg-[#f8fafd] md:sticky [&>tr:last-child>th]:shadow-[inset_0_-1px_0_#dbe3ee]" style={{ top: "var(--tool-frozen-bottom, 0px)" }}>
            <tr className="bg-[#f8fafd]">
              {/* the download buttons sit over the first columns; one cell fewer when the Scholar ID column is not shown */}
              <td colSpan={3} className="hidden px-2.5 pt-2 align-middle @min-[940px]:table-cell">{downloadBar}</td>
              <td colSpan={2} className="px-2.5 pt-2 align-middle @min-[940px]:hidden">{downloadBar}</td>
              <th scope="colgroup" colSpan={3} className="h-full p-0 pt-2 align-bottom text-center text-[11.5px] font-semibold uppercase tracking-wide text-slate-500">
                <span className={`flex h-full min-h-7 items-end justify-center whitespace-nowrap rounded-t-xl px-2.5 pb-0.5 ${CHK_CREDIT}`}>SDP credits · 3 needed each</span>
              </th>
              <td colSpan={legacy ? 1 : 2} />
            </tr>
            <tr className="bg-[#f8fafd]">
              <SortableTh label="Scholar ID" sortKey="scholarIdNumber" sortState={sortState} onSort={toggleSort} className={`${CHK_TH} hidden @min-[940px]:table-cell`} />
              <SortableTh label="Scholar name" sortKey="name" sortState={sortState} onSort={toggleSort} className={CHK_TH} />
              <SortableTh label="Year" sortKey="year" sortState={sortState} onSort={toggleSort} className={CHK_TH} />
              <SortableTh label={<span title="Institutional Volunteerism">Institutional</span>} sortKey="communityService" sortState={sortState} onSort={toggleSort} className={`${CHK_TH} ${CHK_CREDIT} text-center`} />
              <SortableTh label={<span title="Community Volunteerism">Community</span>} sortKey="communityVolunteerism" sortState={sortState} onSort={toggleSort} className={`${CHK_TH} ${CHK_CREDIT} ${CHK_DIVIDER} text-center`} />
              <SortableTh label={<span title="Formation Program">Formation</span>} sortKey="formationProgram" sortState={sortState} onSort={toggleSort} className={`${CHK_TH} ${CHK_CREDIT} ${CHK_DIVIDER} text-center`} />
              {!legacy && <SortableTh label="SDP result" sortKey="result" sortState={sortState} onSort={toggleSort} className={`${CHK_TH} ${CHK_AFTER_CREDITS}`} />}
              <th scope="col" className={`${CHK_TH} text-center`}>History</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              Array.from({ length: 8 }, (_, i) => (
                <tr key={i} className="border-t border-[#f0f3f8]" aria-hidden="true">
                  {Array.from({ length: 8 }, (_, j) => <td key={j} className={`${CHK_TD} ${j === 0 ? "hidden @min-[940px]:table-cell" : ""}`}><div className="h-4 rounded bg-slate-200 animate-pulse" style={{ width: j === 1 ? "9rem" : "3.5rem" }} /></td>)}
                </tr>
              ))
            ) : error && serverPaging ? (
              <tr><td colSpan={8} role="alert" className="px-3 py-10 text-center text-red-700">Could not load the checklist: {error}</td></tr>
            ) : matchCount === 0 ? (
              <tr><td colSpan={8} className="px-3 py-10 text-center text-slate-600">No scholars found.</td></tr>
            ) : (
              paged.map(s => (
                <tr key={s.scholarIdNumber} className="border-t border-[#f0f3f8] hover:bg-[#f4f7fb]">
                  <td className={`${CHK_TD} hidden @min-[940px]:table-cell whitespace-nowrap text-[11px] tabular-nums text-slate-700`} style={CHK_MONO}>{s.scholarIdNumber}</td>
                  <td className={`${CHK_TD} font-medium text-[#062444]`}>
                    <span className="block truncate" title={s.name}>{s.name}</span>
                    <span className="@min-[940px]:hidden block truncate text-[10px] font-normal tabular-nums text-slate-500" style={CHK_MONO}>{s.scholarIdNumber}</span>
                    {advanced.has(s.scholarIdNumber) && (
                      <span className="mt-0.5 block truncate text-[10px] font-semibold text-[#0077b6]" title="This scholar is renewed, so the credits shown are for the next semester: 3 per category were used, credits above that carry on, and lacking credits are added to the requirement.">
                        Renewed — showing {termLabel(advanced.get(s.scholarIdNumber)!.semester)} {advanced.get(s.scholarIdNumber)!.schoolYear}
                      </span>
                    )}
                  </td>
                  <td className={`${CHK_TD} whitespace-nowrap text-[11px] text-slate-800`} title={s.yearLevel || undefined}>{shortYear(s.yearLevel)}</td>
                  <td className={`${CHK_TD} ${CHK_CREDIT} text-center`}><CreditCell compact credits={s.communityService} owed={owed.get(s.scholarIdNumber)?.communityService} /></td>
                  <td className={`${CHK_TD} ${CHK_CREDIT} ${CHK_DIVIDER} text-center`}><CreditCell compact credits={s.communityVolunteerism} owed={owed.get(s.scholarIdNumber)?.communityVolunteerism} /></td>
                  <td className={`${CHK_TD} ${CHK_CREDIT} ${CHK_DIVIDER} text-center`}><CreditCell compact credits={s.formationProgram} owed={owed.get(s.scholarIdNumber)?.formationProgram} /></td>
                  {!legacy && (
                    <td className={`${CHK_TD} ${CHK_AFTER_CREDITS} whitespace-nowrap`}>
                      <ComplianceBadge row={s} compact />
                      {compliedByReconsideration(s, reconsidered, owed) ? <ReconsideredDot compact />
                        : filter === "reconsidered" && reconsidered.has(s.scholarIdNumber) && <ReconsideredDot compact hint="This scholar's SDP reconsideration for this semester was approved." />}
                    </td>
                  )}
                  <td className={`${CHK_TD} text-center`}>
                    <HistoryButton compact name={s.name} onClick={() => setViewingScholar({ scholarIdNumber: s.scholarIdNumber, name: s.name })} />
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <div className="mb-3 @min-[800px]:hidden">{downloadBar}</div>
      {/* a narrow screen: one card per scholar (name, ID and year on top; the three credits; the result and the history button) */}
      <ul className="@min-[800px]:hidden space-y-2.5" aria-busy={loading}>
        {loading && Array.from({ length: 3 }, (_, i) => <li key={i} aria-hidden="true" className="h-32 animate-pulse rounded-xl border border-[#e6ecf5] bg-white" />)}
        {!loading && error && serverPaging && <li role="alert" className="rounded-xl border border-red-200 bg-white px-4 py-8 text-center text-[14px] text-red-700">Could not load the checklist: {error}</li>}
        {!loading && !(error && serverPaging) && matchCount === 0 && <li className="rounded-xl border border-dashed border-[#e6ecf5] bg-white px-4 py-8 text-center text-[14px] text-slate-600">No scholars found.</li>}
        {!loading && !(error && serverPaging) && paged.map(s => (
          <li key={s.scholarIdNumber} className="rounded-xl border border-[#e6ecf5] bg-white px-3.5 py-3 text-[14px]">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="break-words font-bold text-[#062444]">{s.name}</p>
                <p className="text-[13px] tabular-nums text-slate-600" style={CHK_MONO}>{s.scholarIdNumber}</p>
              </div>
              <span className="shrink-0 whitespace-nowrap text-[13px] font-medium text-slate-700" title={s.yearLevel || undefined}>{shortYear(s.yearLevel)}</span>
            </div>
            {advanced.has(s.scholarIdNumber) && (
              <p className="mt-1 text-[12.5px] font-semibold text-[#0077b6]">Renewed — showing {termLabel(advanced.get(s.scholarIdNumber)!.semester)} {advanced.get(s.scholarIdNumber)!.schoolYear}</p>
            )}
            <dl className="mt-2.5 grid grid-cols-3 gap-2 rounded-lg bg-[#f8fafd] px-2 py-2 text-center">
              {([["Institutional", "Institutional Volunteerism", s.communityService, owed.get(s.scholarIdNumber)?.communityService], ["Community", "Community Volunteerism", s.communityVolunteerism, owed.get(s.scholarIdNumber)?.communityVolunteerism], ["Formation", "Formation Program", s.formationProgram, owed.get(s.scholarIdNumber)?.formationProgram]] as const).map(([short, full, credits, extra]) => (
                <div key={short}>
                  <dt className="text-[12px] font-medium text-slate-600" title={full}>{short}</dt>
                  <dd><CreditCell credits={credits} owed={extra} /></dd>
                </div>
              ))}
            </dl>
            <div className="mt-2.5 flex items-center justify-between gap-3">
              {!legacy ? <div><ComplianceBadge row={s} />{compliedByReconsideration(s, reconsidered, owed) ? <ReconsideredDot bubble="right" />
                        : filter === "reconsidered" && reconsidered.has(s.scholarIdNumber) && <ReconsideredDot bubble="right" hint="This scholar's SDP reconsideration for this semester was approved." />}</div> : <span />}
              <HistoryButton name={s.name} onClick={() => setViewingScholar({ scholarIdNumber: s.scholarIdNumber, name: s.name })} />
            </div>
          </li>
        ))}
      </ul>
      </div>
      <ListPagination page={safePage} totalPages={totalPages} onPageChange={setPage} filteredCount={matchCount} pageSize={CHECKLIST_PAGE_SIZE} />

      {viewingScholar && (
        <SDPHistoryModal scholarIdNumber={viewingScholar.scholarIdNumber} scholarName={viewingScholar.name} onClose={() => setViewingScholar(null)} />
      )}
    </div>
  );
}

const SDP_VIEW_ICONS = {
  activities: <ClipboardList size={14} />, checklist: <CheckCircle2 size={14} />, required: <SlidersHorizontal size={14} />, progress: <Camera size={14} />,
};

/** What each view is about (behind the "i" beside the title). */
const SDP_VIEW_ABOUT = {
  activities: <p>Manage staff-created SDP activities.</p>,
  checklist: <p>Each scholar's SDP credits and whether they <strong>complied</strong> in the chosen semester: at least 3 credits in each of the 3 categories, counting credit carried over from earlier semesters. Summer has no SDP requirement. A scholar whose <strong>SDP reconsideration was approved</strong> also counts as complied (marked with a small <strong>R</strong> circle beside Complied), even with fewer credits; the credits that were lacking are added to the next semester.</p>,
  required: <p>Change how many SDP credits scholars need in a semester. The standard is <strong>3 credits in each of the 3 categories</strong>. Pick a semester, narrow the list with the filters (or tick scholars), then type the new number. Credits added after an approved SDP reconsideration stay on top. Every scholar changed is <strong>notified</strong> and sees the new number on their SDP tab, and each change is kept in a history.</p>,
  progress: <p>Pictures scholars took to confirm their attendance. Approving a picture gives the attendance and the SDP credit; a rejected picture has to be taken again.</p>,
};

/**
 * Monitoring tab for tagged CEDO staff (sdp_monitoring tag — assigned via
 * it.admin1's Staff Accounts page): SDP Activities (review/approve
 * proposals, credit attendance) and SDP Checklist (each scholar's
 * completion of the 3 required categories, and their attended/available
 * history) — SDP participation feeds into scholarship renewal, so this is
 * where that gets tracked.
 */
export function SDPMonitoringTab() {
  const [section, setSection] = useUrlState<"activities" | "checklist" | "required" | "progress">("sdpView", "activities", ["activities", "checklist", "required", "progress"]);
  const views = [
    { key: "activities" as const, label: "SDP Activities" },
    { key: "checklist" as const, label: "SDP Checklist" },
    { key: "required" as const, label: "Required Credits" },
    { key: "progress" as const, label: "Progress Monitoring" },
  ].map(v => ({ ...v, icon: SDP_VIEW_ICONS[v.key] }));

  return (
    <ToolPage id="sdp" title="SDP Monitoring" icon={<Lightbulb size={20} />} views={views} view={section} onView={setSection}
      about={<>
        <p>Track SDP activities and credit scholars' attendance and compliance.</p>
        <div className="mt-2 border-t border-border pt-2">{SDP_VIEW_ABOUT[section]}</div>
      </>}>
      {/* every view brings its own space, inside the frozen top */}
      {section === "activities" && <ActivitiesSection />}
      {section === "checklist" && <ChecklistSection />}
      {section === "required" && <RequiredCreditsSection />}
      {section === "progress" && <ProgressMonitoringSection />}
    </ToolPage>
  );
}
