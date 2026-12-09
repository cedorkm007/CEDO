import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Search, History, X, AlertTriangle, CheckCircle2, ChevronDown, ChevronUp } from "lucide-react";
import {
  fetchRequiredCreditsOptions, fetchRequiredCreditsPage, fetchRequiredCreditsIds, applyRequiredCredits, fetchRequiredCreditsHistory, fetchRequiredCreditsBatches,
  EMPTY_REQUIRED_FILTER, requiredFilterActive,
  type RequiredCreditsFilter, type RequiredCreditsRow, type RequiredCreditsOptions, type RequiredCreditsChange, type RequiredCreditsBatch, type SDPCategory,
} from "../sdpMonitorApi";
import { SDP_CATEGORIES } from "@/scholar/sdpApi";
import { PeriodSelect } from "@/app/components/PeriodSelect";
import { ListPagination } from "@/app/components/PaginatedList";
import { fetchAcademicPeriods } from "@/lib/academicPeriodsApi";
import { fetchCurrentGradingPeriod, type GradingPeriod } from "../scholarsGradesMonitoringApi";
import { nextRegularSemester, normalizeTerm, periodKey, periodOptions, termLabel, type AcademicPeriod } from "@/lib/academicPeriods";
import { shortYear } from "@/lib/renewalTableView";
import { ToolTabs, ToolHeaderTabs, ToolHeaderBesideViews, ToolHeaderByChosenView } from "@/app/components/ToolHeader";
import { AnnouncementDot } from "./AnnouncementDot";

const PAGE_SIZE = 50;
const STANDARD = 3;
const CATS = SDP_CATEGORIES.map(c => c.key) as SDPCategory[];
/** The column names, as on the SDP Checklist (the full name is the tooltip). */
const SHORT_CATEGORY: Record<SDPCategory, string> = { community_service: "Institutional", community_volunteerism: "Community", formation_program: "Formation" };
const labelOf = (k: string) => SDP_CATEGORIES.find(c => c.key === k)?.label ?? k;
const TH = "whitespace-nowrap px-2.5 py-2.5 text-left text-[14px] font-medium text-slate-600";
const TD = "px-2.5 py-2.5 align-middle";
// The three credit columns read as one soft panel, like the SDP Checklist. The tint is see-through, so the row's hover colour still shows.
const CREDIT = "bg-[#0077b6]/[0.045]";
// A short, pale divider between two of them. Drawn this way (not a table border) so it stays with the frozen header.
const DIVIDER = "relative before:pointer-events-none before:absolute before:top-2.5 before:bottom-2.5 before:left-0 before:w-px before:rounded-full before:bg-[#cfdcec] before:content-['']";
const MONO = { fontFamily: "'DM Mono', ui-monospace, monospace" } as const;
const SELECT = "rounded-lg border border-[#e6ecf5] bg-white px-2.5 py-1.5 text-[13px] font-normal text-[#062444]";

/** A whole number from 0 to 20, as typed; "" = leave that category alone. NaN = not a valid number. */
function parseCredits(s: string): number | null {
  const t = s.trim();
  if (t === "") return null;
  return /^\d{1,2}$/.test(t) && Number(t) <= 20 ? Number(t) : Number.NaN;
}

function Cell({ row, cat }: { row: RequiredCreditsRow; cat: SDPCategory }) {
  const set = row.set[cat], added = row.added[cat];
  return (
    <div className="flex items-baseline justify-center gap-1.5 whitespace-nowrap text-center">
      <span className={`text-[11px] tabular-nums ${set !== null ? "font-bold text-[#062444]" : "font-medium text-slate-700"}`}>{row.required[cat]}</span>
      {(set !== null || added > 0) && (
        <span className="text-[9px] text-slate-600">
          {set !== null && <span>set to {set}</span>}
          {set !== null && added > 0 && " · "}
          {added > 0 && <span>+{added} added</span>}
        </span>
      )}
    </div>
  );
}

function HistoryModal({ scholarIdNumber, name, onClose }: { scholarIdNumber: string; name: string; onClose: () => void }) {
  const [rows, setRows] = useState<RequiredCreditsChange[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => { void fetchRequiredCreditsHistory(scholarIdNumber).then(r => { if (r.ok) setRows(r.rows); else setError(r.error); }); }, [scholarIdNumber]);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true" aria-label={`Required credits history of ${name}`}>
      <div className="flex max-h-[85vh] w-full max-w-2xl flex-col rounded-2xl bg-white shadow-xl">
        <div className="flex items-start justify-between gap-3 border-b border-[#e6ecf5] px-5 py-4">
          <div>
            <h3 className="text-[15px] font-bold text-[#062444]">Required credits history</h3>
            <p className="text-[13px] text-slate-600">{name} · {scholarIdNumber}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-1.5 text-slate-500 hover:bg-[#f7f9fc]"><X size={18} /></button>
        </div>
        <div className="overflow-y-auto px-5 py-4">
          {error && <p role="alert" className="text-[13px] text-red-700">{error}</p>}
          {!error && rows === null && <p className="text-[13px] text-slate-500">Loading…</p>}
          {rows && rows.length === 0 && <p className="text-[13px] italic text-slate-500">The required credits of this scholar were never changed here.</p>}
          {rows && rows.length > 0 && (
            <ul className="space-y-3">
              {rows.map((r, i) => (
                <li key={i} className="rounded-lg border border-[#e6ecf5] px-3 py-2 text-[13px] text-slate-800">
                  <p className="font-semibold text-[#062444]">{labelOf(r.category)}: {r.oldRequired} → {r.newRequired} {r.action === "reset" && <span className="font-normal text-slate-600">(back to the standard)</span>}</p>
                  <p className="text-slate-600">{termLabel(r.semester)} {r.schoolYear} · {new Date(r.changedAt).toLocaleString()} · {r.changedBy || "Staff"}</p>
                  {r.reason && <p className="mt-0.5">Reason: {r.reason}</p>}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}

export function RequiredCreditsSection() {
  const [periods, setPeriods] = useState<AcademicPeriod[]>([]);
  const [current, setCurrent] = useState<GradingPeriod>({ schoolYear: "", semester: "" });
  const [viewKey, setViewKey] = useState<string | null>(null);
  const [options, setOptions] = useState<RequiredCreditsOptions>({ yearLevels: [], schools: [], courses: [] });
  const [searchInput, setSearchInput] = useState("");
  const [filter, setFilter] = useState<RequiredCreditsFilter>(EMPTY_REQUIRED_FILTER);
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<RequiredCreditsRow[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [needsUpdate, setNeedsUpdate] = useState(false);
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set());
  const [target, setTarget] = useState<"group" | "selected">("group");
  const [vals, setVals] = useState<Record<SDPCategory, string>>({ community_service: "", community_volunteerism: "", formation_program: "" });
  const [reason, setReason] = useState("");
  const [formError, setFormError] = useState("");
  const [confirm, setConfirm] = useState<{ reset: boolean } | null>(null);
  const [applying, setApplying] = useState<{ done: number; total: number } | null>(null);
  const [notice, setNotice] = useState("");
  const [history, setHistory] = useState<{ id: string; name: string } | null>(null);
  const [batches, setBatches] = useState<RequiredCreditsBatch[] | null>(null);
  const [showBatches, setShowBatches] = useState(false);
  const [openReasons, setOpenReasons] = useState<ReadonlySet<string>>(() => new Set());   // the rows whose reason is opened
  const requestId = useRef(0);

  useEffect(() => {
    void Promise.all([fetchAcademicPeriods(), fetchCurrentGradingPeriod(), fetchRequiredCreditsOptions()]).then(([p, cur, o]) => {
      if (p.ok) setPeriods(p.periods);
      setCurrent(cur);
      if (o.ok) setOptions(o.options); else if (o.missing) setNeedsUpdate(true);
    });
  }, []);
  useEffect(() => {
    const t = window.setTimeout(() => setFilter(f => (f.search === searchInput ? f : { ...f, search: searchInput })), 300);
    return () => window.clearTimeout(t);
  }, [searchInput]);

  // The semesters on record, the current one and the one after it (so its requirements can be set before it starts). Summer is left out: it has no SDP requirement.
  const upcoming = useMemo(() => nextRegularSemester(current.schoolYear, current.semester), [current]);
  const upcomingKey = upcoming ? periodKey(upcoming.schoolYear, upcoming.term) : "";
  const allPeriods = useMemo(() => {
    const list = [...periods];
    const term = normalizeTerm(current.semester);
    if (current.schoolYear && term && !list.some(x => periodKey(x.schoolYear, x.term) === periodKey(current.schoolYear, term))) list.push({ id: periodKey(current.schoolYear, term), schoolYear: current.schoolYear, term, status: "open", deadline: null });
    if (upcoming && !list.some(x => periodKey(x.schoolYear, x.term) === upcomingKey)) list.push({ id: upcomingKey, schoolYear: upcoming.schoolYear, term: upcoming.term, status: "open", deadline: null });
    return list.filter(p => !/summer/i.test(p.term));
  }, [periods, current, upcoming, upcomingKey]);
  const periodChoices = useMemo(() => periodOptions(allPeriods, current).map(o => (o.key === upcomingKey ? { ...o, label: `${o.label} (upcoming)` } : o)), [allPeriods, current, upcomingKey]);
  const currentKey = current.schoolYear ? periodKey(current.schoolYear, normalizeTerm(current.semester) ?? current.semester) : "";
  const effectiveKey = viewKey && periodChoices.some(o => o.key === viewKey) ? viewKey : periodChoices.some(o => o.key === currentKey) ? currentKey : (periodChoices[0]?.key ?? "");
  const chosen = allPeriods.find(x => periodKey(x.schoolYear, x.term) === effectiveKey) ?? null;
  const chosenLabel = chosen ? `${termLabel(chosen.term)} ${chosen.schoolYear}` : "";

  const load = useCallback(async () => {
    if (!chosen) { setRows([]); setTotal(0); setLoading(false); return; }
    const id = ++requestId.current;
    setLoading(true); setError("");
    const res = await fetchRequiredCreditsPage({ schoolYear: chosen.schoolYear, semester: chosen.term, filter, page, pageSize: PAGE_SIZE });
    if (id !== requestId.current) return;
    if (res.ok) { setRows(res.rows); setTotal(res.total); }
    else { setRows([]); setTotal(0); setError(res.error); if (res.missing) setNeedsUpdate(true); }
    setLoading(false);
  }, [chosen, filter, page]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { setPage(1); }, [filter, effectiveKey]);
  useEffect(() => { setSelected(new Set()); setTarget("group"); }, [effectiveKey]);

  const loadBatches = useCallback(() => { void fetchRequiredCreditsBatches().then(setBatches); }, []);
  useEffect(() => { if (showBatches) loadBatches(); }, [showBatches, loadBatches]);

  const filtering = requiredFilterActive(filter);
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const pageIds = rows.map(r => r.scholarIdNumber);
  const allOnPage = pageIds.length > 0 && pageIds.every(id => selected.has(id));
  const toggleReason = (id: string) => setOpenReasons(s => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const toggleOne = (id: string) => setSelected(s => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const togglePage = () => setSelected(s => { const n = new Set(s); if (allOnPage) pageIds.forEach(id => n.delete(id)); else pageIds.forEach(id => n.add(id)); return n; });
  const useSelected = target === "selected" && selected.size > 0;
  const shownTotal = loading ? "…" : total.toLocaleString();
  const howMany = useSelected ? selected.size : total;

  const parsed = { community_service: parseCredits(vals.community_service), community_volunteerism: parseCredits(vals.community_volunteerism), formation_program: parseCredits(vals.formation_program) };
  const anyValue = CATS.some(c => parsed[c] !== null);
  const badValue = CATS.some(c => Number.isNaN(parsed[c]));

  function review(reset: boolean) {
    setNotice("");
    if (!chosen) { setFormError("Choose the semester first."); return; }
    if (!reset && badValue) { setFormError("Credits must be a whole number from 0 to 20."); return; }
    if (!reset && !anyValue) { setFormError("Type the number of credits needed for at least one category."); return; }
    if (reason.trim().length < 3) { setFormError("Please write the reason for the change. The scholars are told the reason."); return; }
    if (howMany === 0) { setFormError("There is no scholar to change. Check the filter."); return; }
    setFormError("");
    setConfirm({ reset });
  }

  async function doApply() {
    if (!confirm || !chosen) return;
    const reset = confirm.reset;
    setApplying({ done: 0, total: howMany });
    setFormError("");
    let ids: string[];
    if (useSelected) ids = [...selected];
    else {
      const got = await fetchRequiredCreditsIds(chosen.schoolYear, chosen.term, filter);
      if (!got.ok) { setApplying(null); setConfirm(null); setFormError(got.error); return; }
      ids = got.ids;
      if (ids.length !== total) { setApplying(null); setConfirm(null); setFormError(`The list changed while you were reviewing it (${ids.length.toLocaleString()} scholars now, ${total.toLocaleString()} before). Check the number and try again.`); void load(); return; }
    }
    setApplying({ done: 0, total: ids.length });
    const res = await applyRequiredCredits(ids, {
      schoolYear: chosen.schoolYear, semester: chosen.term, reset, reason: reason.trim(),
      communityService: reset ? null : parsed.community_service, communityVolunteerism: reset ? null : parsed.community_volunteerism, formationProgram: reset ? null : parsed.formation_program,
    }, (done, tot) => setApplying({ done, total: tot }));
    setApplying(null); setConfirm(null);
    if (!res.ok) { setFormError(`${res.error}${res.done > 0 ? ` (${res.done.toLocaleString()} of ${ids.length.toLocaleString()} scholars were done before it stopped; run it again to finish: scholars that already have the new number are skipped.)` : ""}`); void load(); return; }
    setNotice(res.scholarsChanged === 0 ? "Nothing needed to change: the scholars already had these numbers." : `Done. ${res.scholarsChanged.toLocaleString()} scholar${res.scholarsChanged === 1 ? "" : "s"} now ${reset ? "need the standard 3 credits" : "have the new requirement"} for ${chosenLabel}, and each was told.`);
    setVals({ community_service: "", community_volunteerism: "", formation_program: "" }); setReason(""); setSelected(new Set()); setTarget("group");
    void load(); if (showBatches) loadBatches();
  }

  const changeSummary = (reset: boolean) => reset
    ? "go back to the standard 3 credits in every category"
    : CATS.filter(c => parsed[c] !== null).map(c => `${labelOf(c)} needs ${parsed[c]}`).join(", ");

  return (
    <div>
      {needsUpdate && <p role="alert" className="mb-4 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-[13.5px] text-amber-950">{error || "This tab needs the latest database update (supabase_migration_sdp_required_credits.sql). Please ask the IT admin to run it."}</p>}

      {/* Arranged like the SDP Checklist: Semester beside the view buttons; the tabs, filters and search in the frozen top. */}
      <ToolHeaderBesideViews>
        <PeriodSelect label="Semester" options={periodChoices} value={effectiveKey} onChange={setViewKey} className="min-w-[21rem] flex-1 justify-end" />
      </ToolHeaderBesideViews>
      <ToolHeaderTabs>
        <div className="pb-3">
          <ToolTabs<"all" | "changed"> label="Which scholars" value={filter.onlyChanged ? "changed" : "all"} onChange={v => setFilter(f => ({ ...f, onlyChanged: v === "changed" }))} tabs={[
            { key: "all", label: filter.onlyChanged ? "All" : `All (${shownTotal})` },
            { key: "changed", label: <span title="Only scholars whose requirement was changed here">{filter.onlyChanged ? `Changed here (${shownTotal})` : "Changed here"}</span> },
          ]}>
            <div className="flex min-w-[min(48rem,100%)] flex-1 flex-wrap items-center gap-x-3 gap-y-2 py-1.5" role="group" aria-label="Filters">
              <label className="flex shrink-0 items-center gap-2 text-[13px] font-semibold text-slate-700">Year level
                <select value={filter.yearLevel} onChange={e => setFilter(f => ({ ...f, yearLevel: e.target.value }))} className={SELECT} aria-label="Filter by year level">
                  <option value="">All</option>{options.yearLevels.map(y => <option key={y} value={y}>{shortYear(y)}</option>)}
                </select>
              </label>
              <label className="flex shrink-0 items-center gap-2 text-[13px] font-semibold text-slate-700">School
                <select value={filter.school} onChange={e => setFilter(f => ({ ...f, school: e.target.value }))} className={`${SELECT} w-[8.5rem]`} aria-label="Filter by school">
                  <option value="">All</option>{options.schools.map(s => <option key={s} value={s}>{s}</option>)}
                </select>
              </label>
              <label className="flex shrink-0 items-center gap-2 text-[13px] font-semibold text-slate-700">Course
                <select value={filter.course} onChange={e => setFilter(f => ({ ...f, course: e.target.value }))} className={`${SELECT} w-[8.5rem]`} aria-label="Filter by course">
                  <option value="">All</option>{options.courses.map(s => <option key={s} value={s}>{s}</option>)}
                </select>
              </label>
              <div className="flex min-w-[10rem] flex-1 items-center gap-2 rounded-lg border border-[#e6ecf5] bg-white px-3 py-2">
                <Search size={15} className="shrink-0 text-slate-500" aria-hidden="true" />
                <input value={searchInput} onChange={e => setSearchInput(e.target.value)} placeholder="Search by name or Scholar ID…" aria-label="Search by name or Scholar ID" className="w-full min-w-0 text-sm outline-none" />
                {filtering && <button type="button" onClick={() => { setSearchInput(""); setFilter(EMPTY_REQUIRED_FILTER); }} className="shrink-0 text-[12.5px] font-bold text-[#0077b6] underline underline-offset-2">Clear filters</button>}
              </div>
            </div>
          </ToolTabs>
        </div>
      </ToolHeaderTabs>

      {chosen && effectiveKey === upcomingKey && (
        <ToolHeaderByChosenView>
          <AnnouncementDot label="Announcements about this semester">
            <p role="status" data-testid="required-upcoming-note" className="rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-[13.5px] text-sky-900">
              <strong>{chosenLabel}</strong> is not the current semester yet. A change is saved now and counts for that semester. Scholars are notified right away, but their SDP tab shows the new numbers
              only once that semester applies to them (it becomes current, or their renewal for it is confirmed).
            </p>
          </AnnouncementDot>
        </ToolHeaderByChosenView>
      )}

      {/* The change */}
      <section aria-label="Change the required credits" data-testid="required-form" className="mb-5 rounded-2xl border border-[#e6ecf5] bg-[#f8fafd] p-4">
        <h3 className="mb-1 text-[14px] font-bold text-[#062444]">Change the credits needed in {chosenLabel || "…"}</h3>
        <fieldset className="mb-3">
          <legend className="sr-only">Who is changed</legend>
          <div className="flex flex-wrap gap-x-6 gap-y-1.5 text-[13.5px] text-slate-800">
            <label className="flex items-center gap-2"><input type="radio" name="req-target" checked={!useSelected} onChange={() => setTarget("group")} className="accent-[#062444]" />
              {filtering ? <>All <strong>{total.toLocaleString()}</strong> scholars in this filter</> : <><strong>Everyone</strong> ({total.toLocaleString()} scholars)</>}</label>
            <label className={`flex items-center gap-2 ${selected.size === 0 ? "opacity-60" : ""}`}><input type="radio" name="req-target" checked={useSelected} disabled={selected.size === 0} onChange={() => setTarget("selected")} className="accent-[#062444]" />
              Only the <strong>{selected.size.toLocaleString()}</strong> I ticked in the list{selected.size > 0 && <button type="button" onClick={() => { setSelected(new Set()); setTarget("group"); }} className="ml-1 text-[12.5px] font-bold text-[#0077b6] underline underline-offset-2">untick all</button>}</label>
          </div>
        </fieldset>
        <div className="mb-3 grid gap-3 sm:grid-cols-3">
          {SDP_CATEGORIES.map(c => (
            <label key={c.key} className="block text-[12.5px] font-bold text-[#062444]">{c.label}
              <input inputMode="numeric" value={vals[c.key]} onChange={e => setVals(v => ({ ...v, [c.key]: e.target.value }))} placeholder="no change" aria-label={`Credits needed in ${c.label}`} aria-invalid={Number.isNaN(parsed[c.key])}
                className={`mt-1 block w-full rounded-lg border bg-white px-3 py-2 text-[14px] font-normal text-slate-900 outline-none focus:border-[#0088cc] ${Number.isNaN(parsed[c.key]) ? "border-red-400" : "border-[#e6ecf5]"}`} />
            </label>
          ))}
        </div>
        <label className="mb-3 block text-[12.5px] font-bold text-[#062444]">Reason (the scholars are told this)
          <textarea value={reason} onChange={e => setReason(e.target.value)} rows={2} maxLength={500} placeholder="For example: CEDO raised the formation requirement for 1st Year scholars this semester."
            className="mt-1 block w-full rounded-lg border border-[#e6ecf5] bg-white px-3 py-2 text-[13.5px] font-normal text-slate-900 outline-none focus:border-[#0088cc]" />
        </label>
        {formError && <p role="alert" className="mb-3 flex items-start gap-1.5 text-[13px] font-semibold text-red-700"><AlertTriangle size={15} className="mt-0.5 shrink-0" aria-hidden="true" />{formError}</p>}
        {notice && <p role="status" className="mb-3 flex items-start gap-1.5 text-[13px] font-semibold text-green-800"><CheckCircle2 size={15} className="mt-0.5 shrink-0" aria-hidden="true" />{notice}</p>}
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" onClick={() => review(false)} disabled={applying !== null || needsUpdate} data-testid="required-review"
            className="rounded-lg bg-[#062444] px-4 py-2 text-[13px] font-bold text-white hover:bg-[#0a3566] disabled:opacity-50">Review the change…</button>
          <button type="button" onClick={() => review(true)} disabled={applying !== null || needsUpdate} data-testid="required-reset"
            className="rounded-lg border border-[#062444]/30 bg-white px-4 py-2 text-[13px] font-bold text-[#062444] hover:bg-[#f7f9fc] disabled:opacity-50">Put back to the standard {STANDARD}…</button>
          <span className="text-[12.5px] text-slate-600">Leave a box empty to keep that category as it is.</span>
        </div>
      </section>

      {/* The list */}
      <div className="@container">
      {/* relative: keeps the hidden screen-reader labels inside this box, so a phone does not stretch the whole page */}
      <div className="relative overflow-x-auto rounded-2xl border border-[#e6ecf5] bg-white @min-[960px]:overflow-clip">
        <table className="w-full min-w-[960px] table-fixed border-collapse text-left text-[11px] text-slate-900" aria-busy={loading}>
          <caption className="sr-only">Scholars and the SDP credits each needs in the chosen semester</caption>
          <colgroup>
            <col style={{ width: 44 }} />
            <col style={{ width: 96 }} />
            <col />
            <col style={{ width: 76 }} />
            <col style={{ width: 140 }} />
            <col style={{ width: 140 }} />
            <col style={{ width: 140 }} />
            <col style={{ width: 108 }} />
            <col style={{ width: 56 }} />
          </colgroup>
          <thead className="z-10 bg-[#f8fafd] @min-[960px]:sticky [&>tr:last-child>th]:shadow-[inset_0_-1px_0_#dbe3ee]" style={{ top: "var(--tool-frozen-bottom, 0px)" }}>
            <tr className="bg-[#f8fafd]">
              <td colSpan={4} />
              <th scope="colgroup" colSpan={3} className="h-full p-0 pt-2 align-bottom text-center text-[11.5px] font-semibold uppercase tracking-wide text-slate-500">
                <span className={`flex h-full min-h-7 items-end justify-center whitespace-nowrap rounded-t-xl px-2.5 pb-0.5 ${CREDIT}`}>SDP credits needed</span>
              </th>
              <td colSpan={2} />
            </tr>
            <tr className="bg-[#f8fafd] align-bottom">
              <th className={TH}><input type="checkbox" checked={allOnPage} onChange={togglePage} aria-label="Tick every scholar on this page" className="h-4 w-4 accent-[#062444]" /></th>
              <th className={TH}>Scholar ID</th>
              <th className={TH}>Scholar name</th>
              <th className={TH}>Year</th>
              {SDP_CATEGORIES.map((c, i) => <th key={c.key} className={`${TH} ${CREDIT} ${i > 0 ? DIVIDER : ""} text-center`} title={c.label}>{SHORT_CATEGORY[c.key]}</th>)}
              <th className={TH}>Reason</th>
              <th className={TH}><span className="sr-only">History</span></th>
            </tr>
          </thead>
          <tbody>
            {rows.map(r => (
              <Fragment key={r.scholarIdNumber}>
              <tr className="border-t border-[#e6ecf5]">
                <td className={TD}><input type="checkbox" checked={selected.has(r.scholarIdNumber)} onChange={() => toggleOne(r.scholarIdNumber)} aria-label={`Tick ${r.name}`} className="h-4 w-4 accent-[#062444]" /></td>
                <td className={TD}><span className="block truncate text-[11px] tabular-nums text-slate-600" style={MONO} title={r.scholarIdNumber}>{r.scholarIdNumber}</span></td>
                <td className={TD}><span className="block truncate text-[11px] font-medium text-[#062444]" title={r.name}>{r.name}</span></td>
                <td className={`${TD} whitespace-nowrap text-[11px]`} title={r.yearLevel || undefined}>{shortYear(r.yearLevel)}</td>
                {CATS.map((c, i) => <td key={c} className={`${TD} ${CREDIT} ${i > 0 ? DIVIDER : ""}`}><Cell row={r} cat={c} /></td>)}
                <td className={TD}>
                  {r.reason ? (
                    <button type="button" onClick={() => toggleReason(r.scholarIdNumber)} aria-expanded={openReasons.has(r.scholarIdNumber)} aria-label={`${openReasons.has(r.scholarIdNumber) ? "Hide" : "Show"} the reason for ${r.name}`} data-testid="required-reason-toggle"
                      className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-[#e6ecf5] bg-white px-[10px] py-[5px] text-[11px] font-semibold text-[#0077b6] hover:bg-[#e8f3fa]">
                      {openReasons.has(r.scholarIdNumber) ? "Hide" : "View"}
                      {openReasons.has(r.scholarIdNumber) ? <ChevronUp size={12} aria-hidden="true" /> : <ChevronDown size={12} aria-hidden="true" />}
                    </button>
                  ) : <span className="text-slate-400">—</span>}
                </td>
                <td className={TD}>
                  <button type="button" onClick={() => setHistory({ id: r.scholarIdNumber, name: r.name })} title="View the history of changes" aria-label={`View the required credits history of ${r.name}`}
                    className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-[#0077b6] hover:bg-[#e8f3fa]"><History size={15} aria-hidden="true" /></button>
                </td>
              </tr>
              {r.reason && openReasons.has(r.scholarIdNumber) && (
                <tr data-testid="required-reason-row">
                  <td colSpan={9} className="px-2.5 pb-3 pt-0">
                    <p className="ml-11 rounded-lg bg-[#f8fafd] px-3 py-2 text-[13px] leading-relaxed text-slate-800"><span className="font-semibold text-[#062444]">Reason:</span> <span className="whitespace-pre-line break-words">{r.reason}</span></p>
                  </td>
                </tr>
              )}
              </Fragment>
            ))}
            {!loading && rows.length === 0 && !error && <tr><td colSpan={9} className="px-4 py-8 text-center text-[13.5px] text-slate-500">No scholars match this filter.</td></tr>}
            {loading && rows.length === 0 && <tr><td colSpan={9} className="px-4 py-8 text-center text-[13.5px] text-slate-500">Loading…</td></tr>}
          </tbody>
        </table>
      </div>
      </div>
      {error && !needsUpdate && <p role="alert" className="mt-3 text-[13px] text-red-700">{error}</p>}
      <ListPagination page={Math.min(page, totalPages)} totalPages={totalPages} onPageChange={setPage} filteredCount={total} pageSize={PAGE_SIZE} />

      {/* Recent changes */}
      <div className="mt-6">
        <button type="button" onClick={() => setShowBatches(s => !s)} aria-expanded={showBatches} className="inline-flex items-center gap-1.5 text-[13.5px] font-bold text-[#062444]">
          {showBatches ? <ChevronUp size={16} aria-hidden="true" /> : <ChevronDown size={16} aria-hidden="true" />} Recent changes
        </button>
        {showBatches && (
          <ul className="mt-2 space-y-2" data-testid="required-batches">
            {batches === null && <li className="text-[13px] text-slate-500">Loading…</li>}
            {batches && batches.length === 0 && <li className="text-[13px] italic text-slate-500">Nothing was changed here yet.</li>}
            {batches?.map(b => (
              <li key={b.batchId} className="rounded-lg border border-[#e6ecf5] bg-white px-3 py-2 text-[13px] text-slate-800">
                <p className="font-semibold text-[#062444]">{termLabel(b.semester)} {b.schoolYear}: {b.summary} · {b.scholars.toLocaleString()} scholar{b.scholars === 1 ? "" : "s"}</p>
                <p className="text-slate-600">{new Date(b.changedAt).toLocaleString()} · {b.changedBy || "Staff"}{b.reason ? ` · ${b.reason}` : ""}</p>
              </li>
            ))}
          </ul>
        )}
      </div>

      {history && <HistoryModal scholarIdNumber={history.id} name={history.name} onClose={() => setHistory(null)} />}

      {confirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="alertdialog" aria-modal="true" aria-labelledby="req-confirm-title">
          <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl">
            <h3 id="req-confirm-title" className="mb-2 text-[15px] font-bold text-[#062444]">Change the required credits?</h3>
            <p className="mb-2 text-[13.5px] text-slate-800">For <strong>{chosenLabel}</strong>, <strong>{howMany.toLocaleString()}</strong> scholar{howMany === 1 ? "" : "s"}{!useSelected && !filtering ? " (everyone)" : ""} will {changeSummary(confirm.reset)}.</p>
            {!useSelected && !filtering && <p className="mb-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-[13px] font-semibold text-amber-950">This changes every scholar on the list.</p>}
            <p className="mb-4 text-[13px] text-slate-600">Reason: {reason.trim()}<br />Each scholar gets a notification. You can change it back later, and the history keeps every change.</p>
            {applying && <p role="status" className="mb-3 text-[13px] font-semibold text-[#062444]">Working… {applying.done.toLocaleString()} of {applying.total.toLocaleString()}</p>}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setConfirm(null)} disabled={applying !== null} className="rounded-lg px-3 py-2 text-[13px] font-semibold text-slate-600 hover:bg-[#f7f9fc] disabled:opacity-50">Cancel</button>
              <button type="button" onClick={() => void doApply()} disabled={applying !== null} data-testid="required-confirm" className="rounded-lg bg-[#062444] px-4 py-2 text-[13px] font-bold text-white hover:bg-[#0a3566] disabled:opacity-50">Yes, change it</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
