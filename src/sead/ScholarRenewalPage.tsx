import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Info, BarChart3, CalendarClock, CalendarRange, CheckCheck, ClipboardCheck, ClipboardList, FileCheck2, FileText, LayoutDashboard, RotateCw, Scale, ShieldCheck, Tag, UserX } from "lucide-react";
import { ToolHeaderBesideViews, ToolPage, ToolTabs } from "@/app/components/ToolHeader";
import { formatDay, termLabelOf, windowState } from "@/lib/renewal";
import { fetchRenewalWindows, type RenewalWindowRow } from "./renewalApi";
import { INTRO, RenewalListTab } from "./renewal/RenewalListTab";
import { LIST_TAB_LABEL, type RenewalListTab as ListKind } from "@/lib/renewalTabs";
import { RenewalDocumentsTab } from "./renewal/RenewalDocumentsTab";
import { RenewalSdpReconsiderationTab } from "./renewal/RenewalSdpReconsiderationTab";
import { RenewalEnteredGradesTab } from "./renewal/RenewalEnteredGradesTab";
import { LiveProvider, useLiveReload } from "@/lib/liveUpdates";
import { RenewalWindowsTab } from "./renewal/RenewalWindowsTab";
import { RenewalDetailView } from "./renewal/RenewalDetailView";
import { AppointmentsTab } from "./appointments/AppointmentsTab";
import { RenewalDivisionHeadTab } from "./renewal/RenewalDivisionHeadTab";
import { KeepAlivePane } from "@/lib/keepAlive";
import { RenewalDashboardTab } from "./renewal/RenewalDashboardTab";
import { RenewalCertificateTab } from "./renewal/RenewalCertificateTab";
import { RenewalTaggingTab } from "./renewal/RenewalTaggingTab";

type Tab = "applications" | "renewed" | "notApplied" | "sdpReconsideration" | "enteredGrades" | "documents" | "calendar" | "windows" | "divisionHead" | "dashboard" | "certificate" | "tagging";

/**
 * "Scholar Renewal" — the evaluator's tool. Gated by the "scholar_renewal_evaluator" tag (src/app/staffToolTags.ts). The Division Head
 * (tag "sead_division_head") opens the same page and sees only the "Division Head" tab, where the cases wait for their decision.
 * Three lists, each with sub-tabs by the scholar's grades (Applications and Not applied) or status (Renewed), whose Actions column shows what waits on staff (late applications and INC decisions
 * included); then the Dashboard, the approvers' tabs, the Consultations calendar, the Division Head tab, the renewal windows, and a detail page per scholar. The rules are decided by the database; this page shows them and records the evaluator's decisions.
 * The IT admin (it.admin1) opens it only for the "Certificate" tab (the signatories of the Certificate of Scholarship Renewal).
 */
type ScholarRenewalPageProps = { canAct?: boolean; isEvaluator?: boolean; isDivisionHead?: boolean; isSeadHead?: boolean; isItAdmin?: boolean; isSdpApprover?: boolean; isGradesApprover?: boolean; isDocumentsApprover?: boolean; isTagger?: boolean };

/** A small (i) that opens a short explanation (a click opens it; a click elsewhere or Escape closes it), the same as the (i) beside a tool's title. */
function InfoNote({ label, text }: { label: string; text: string }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", away); document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc); };
  }, [open]);
  useEffect(() => setOpen(false), [text]);
  return (
    <span ref={box} className="relative mb-2 self-end">
      <button type="button" aria-label={label} aria-expanded={open} title={label} onClick={() => setOpen(o => !o)}
        className="rounded-full p-1 text-muted-foreground hover:bg-muted hover:text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"><Info size={16} /></button>
      {open && <div role="note" className="absolute left-0 top-full z-40 mt-1 max-h-[60vh] w-80 max-w-[calc(100vw-2rem)] overflow-y-auto rounded-lg border border-border bg-white p-3 text-[13px] leading-relaxed text-foreground shadow-lg">{text}</div>}
    </span>
  );
}

/** Scholar Renewal, kept up to date while it is open: when a scholar applies, a document is reviewed, a booking is made, the school uploads grades... every tab shows it without refreshing (src/lib/liveUpdates.tsx). */
export function ScholarRenewalPage(props: ScholarRenewalPageProps) {
  return <LiveProvider kind="staff"><ScholarRenewalPageInner {...props} /></LiveProvider>;
}

function ScholarRenewalPageInner({ canAct = true, isEvaluator = true, isDivisionHead = false, isSeadHead = false, isItAdmin = false, isSdpApprover = false, isGradesApprover = false, isDocumentsApprover = false, isTagger = false }: { canAct?: boolean; isEvaluator?: boolean; isDivisionHead?: boolean; isSeadHead?: boolean; isItAdmin?: boolean; isSdpApprover?: boolean; isGradesApprover?: boolean; isDocumentsApprover?: boolean; isTagger?: boolean }) {
  const seesRenewals = isEvaluator || isDivisionHead || isSeadHead;   // a lone IT admin sees only the Certificate tab
  const seesList = isEvaluator || isDivisionHead || isSdpApprover || isGradesApprover || isDocumentsApprover;      // the three lists: the evaluator and the people who act on them
  const viewer = useMemo(() => ({ evaluator: isEvaluator, gradesApprover: isGradesApprover, sdpApprover: isSdpApprover, documentsApprover: isDocumentsApprover, divisionHead: isDivisionHead }), [isEvaluator, isGradesApprover, isSdpApprover, isDocumentsApprover, isDivisionHead]);
  const [windows, setWindows] = useState<RenewalWindowRow[] | null>(null);
  const [error, setError] = useState("");
  const [windowId, setWindowId] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>(isEvaluator ? "applications" : isDivisionHead ? "divisionHead" : seesRenewals ? "dashboard" : isSdpApprover ? "sdpReconsideration" : isGradesApprover ? "enteredGrades" : isDocumentsApprover ? "documents" : isTagger ? "tagging" : "certificate");
  const [detailId, setDetailId] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  /** A tab is "shown" when it is the chosen tab and no scholar's detail page is open on top of it. */
  const shown = (k: Tab) => !detailId && tab === k;
  /** The tabs that do not need a renewal term (they have their own data). */
  const NO_TERM_NEEDED: Tab[] = ["windows", "calendar", "divisionHead", "certificate", "sdpReconsideration", "enteredGrades", "documents", "tagging"];

  const loadWindows = useCallback(async () => {
    if (!seesRenewals && !seesList) return;
    const r = await fetchRenewalWindows();
    if (r.ok) { setWindows(r.rows); setError(""); } else setError(r.error);
  }, [seesRenewals, seesList]);
  useEffect(() => { void loadWindows(); }, [loadWindows]);
  useLiveReload(loadWindows);

  // Default to a window that is open now, else the newest.
  const current = useMemo(() => {
    if (!windows || windows.length === 0) return null;
    const picked = windows.find(w => w.id === windowId);
    if (picked) return picked;
    return windows.find(w => windowState(w.opensOn, w.closesOn, w.lateAllowed) === "open") ?? windows[0];
  }, [windows, windowId]);

  const bump = useCallback(() => setRefreshKey(k => k + 1), []);

  const ALL_TABS: { key: Tab; label: string; icon: React.ReactNode; evaluatorOnly?: boolean }[] = [
    { key: "applications", label: "Applications", icon: <ClipboardList size={14} aria-hidden="true" /> },
    { key: "renewed", label: "Renewed", icon: <CheckCheck size={14} aria-hidden="true" /> },
    { key: "notApplied", label: "Not applied", icon: <UserX size={14} aria-hidden="true" /> },
    { key: "dashboard", label: "Dashboard", icon: <BarChart3 size={14} aria-hidden="true" /> },
    { key: "enteredGrades", label: "Entered grades", icon: <ClipboardCheck size={14} aria-hidden="true" />, evaluatorOnly: true },
    { key: "sdpReconsideration", label: "SDP Reconsideration", icon: <Scale size={14} aria-hidden="true" />, evaluatorOnly: true },
    { key: "documents", label: "Documents", icon: <FileText size={14} aria-hidden="true" />, evaluatorOnly: true },
    { key: "calendar", label: "Consultations", icon: <CalendarClock size={14} aria-hidden="true" />, evaluatorOnly: true },
    { key: "divisionHead", label: "Division Head", icon: <ShieldCheck size={14} aria-hidden="true" /> },
    { key: "windows", label: "Windows", icon: <CalendarRange size={14} aria-hidden="true" />, evaluatorOnly: true },
    { key: "certificate", label: "Certificate", icon: <FileCheck2 size={14} aria-hidden="true" /> },
    { key: "tagging", label: "Scholar tagging", icon: <Tag size={14} aria-hidden="true" /> },
  ];
  // The heads of SEAD (neither evaluator nor Division Head) see only the Dashboard; the Division Head tab is for the Division Head and the evaluator.
  // The Certificate tab is for the evaluator and the IT admin; the Division Head and the heads of SEAD never see it.
  // The SDP Reconsideration tab is for the evaluator (read-only) and for the people who decide (it.admin1 and the accounts he appoints).
  // The Scholar tagging tab is for the accounts that tag (it.admin1 and the accounts he appoints); the evaluator reads it. An account that only tags sees nothing else.
  const TABS = ALL_TABS.filter(t => t.key === "tagging" ? (isEvaluator || isTagger)
    : t.key === "certificate" ? (isEvaluator || isItAdmin)
    : (t.key === "applications" || t.key === "renewed" || t.key === "notApplied") ? seesList
    : t.key === "dashboard" ? (seesRenewals || isSdpApprover)        // the SDP Reconsideration Approver reads the numbers (not the Excel file)
    : t.key === "sdpReconsideration" ? (isEvaluator || isSdpApprover)
    : t.key === "enteredGrades" ? (isEvaluator || isGradesApprover)
    : t.key === "documents" ? (isEvaluator || isDocumentsApprover)
    : seesRenewals && (isEvaluator || !t.evaluatorOnly) && (t.key !== "divisionHead" || isEvaluator || isDivisionHead));
  const termBarNeeded = tab !== "divisionHead" && tab !== "certificate" && tab !== "sdpReconsideration" && tab !== "enteredGrades" && tab !== "documents" && tab !== "tagging";   // the dashboard and the lists work on the chosen term (the tagging tab has its own term choice)

  // Twelve tabs do not fit on one line, so they come in three groups: pick a group (first row), then its tab (second row). A group none of whose tabs this person may see is left out.
  const GROUPS: { key: string; label: string; icon: React.ReactNode; tabs: Tab[] }[] = [
    { key: "lists", label: "Lists", icon: <ClipboardList size={14} aria-hidden="true" />, tabs: ["applications", "renewed", "notApplied"] },
    { key: "approvals", label: "Approvals", icon: <ShieldCheck size={14} aria-hidden="true" />, tabs: ["enteredGrades", "sdpReconsideration", "documents", "divisionHead"] },
    { key: "more", label: "Overview & setup", icon: <LayoutDashboard size={14} aria-hidden="true" />, tabs: ["dashboard", "calendar", "windows", "certificate", "tagging"] },
  ];
  const visibleGroups = GROUPS.map(g => ({ ...g, tabs: TABS.filter(t => g.tabs.includes(t.key)) })).filter(g => g.tabs.length > 0);
  const group = visibleGroups.find(g => g.tabs.some(t => t.key === tab)) ?? visibleGroups[0];
  const listKind: ListKind | null = tab === "applications" ? "applications" : tab === "renewed" ? "renewed" : tab === "notApplied" ? "not_applied" : null;
  const openTab = (k: Tab) => { setTab(k); setDetailId(null); };      // choosing a tab also leaves a scholar's detail page
  const aboutText = !seesRenewals ? (isSdpApprover ? "Requests from scholars who lack SDP credits and ask, with their renewal application, to be treated as complied." : isGradesApprover ? "Grades that scholars entered themselves during renewal, waiting for your approval." : isDocumentsApprover ? "The study plans, INC letters and clearances that scholars sent for their renewal, waiting for your approval." : isTagger && !isItAdmin ? "Tag scholars for automatic renewal: a tagged scholar who applies is renewed once their grades and SDP are approved." : "The signatories and the on/off switch of the Certificate of Scholarship Renewal.") : isEvaluator ? "Review renewal applications, accept late ones, track INC subjects, send cases to the Division Head, and confirm every renewal." : isDivisionHead ? "The renewal cases that wait for your decision, and how each term is going." : "How each renewal term is going, and the Excel report.";

  const termPicker = termBarNeeded ? (
    <ToolHeaderBesideViews>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px]">
        <label className="font-bold text-[#062444]" htmlFor="renewal-term">Renewal term</label>
        {windows && windows.length > 0 ? (
          <select id="renewal-term" value={current?.id ?? ""} onChange={e => setWindowId(e.target.value)} className="rounded-lg border border-[#062444]/25 bg-white px-2.5 py-1.5 text-[13px] outline-none focus:border-[#062444]">
            {/* one entry per TERM: a term can have several windows (one per group of schools), and the lists below cover the whole term */}
            {windows.filter((w, i) => windows.findIndex(x => x.schoolYear === w.schoolYear && x.term === w.term) === i).map(w => <option key={w.id} value={w.id}>{termLabelOf(w.schoolYear, w.term)}</option>)}
          </select>
        ) : <span className="text-slate-700">No renewal window yet — open one in the Windows tab.</span>}
        {current && <span className="text-slate-700">{formatDay(current.opensOn)} to {formatDay(current.closesOn)}</span>}
      </div>
    </ToolHeaderBesideViews>
  ) : null;

  return (
    <ToolPage title="Scholar Renewal" icon={<RotateCw size={20} aria-hidden="true" />} about={aboutText} id="renewal"
      views={visibleGroups.length > 1 || termBarNeeded ? visibleGroups.map(g => ({ key: g.key, label: g.label, icon: g.icon })) : undefined} view={group?.key} onView={k => { const g = visibleGroups.find(x => x.key === k); if (g) openTab(g.tabs.some(t => t.key === tab) ? tab : g.tabs[0].key); }} viewsLabel="Scholar Renewal groups"
      top={group && group.tabs.length > 1 ? <div className="pb-3"><ToolTabs tabs={group.tabs.map(t => ({ key: t.key, label: <span className="inline-flex items-center gap-1.5">{t.icon} {t.label}</span> }))} value={tab} onChange={openTab} label={`${group.label} tabs`}>{listKind && current && <InfoNote label={`About ${LIST_TAB_LABEL[listKind]}`} text={`${LIST_TAB_LABEL[listKind]} for ${termLabelOf(current.schoolYear, current.term)}. ${INTRO[listKind]}`} />}</ToolTabs></div> : undefined}>
      {termPicker}
      {error && <p role="alert" className="mb-3 text-[14px] text-red-700">Couldn't load the renewal windows: {error}</p>}

      {/* A scholar's detail page opens ON TOP of the tabs: the tabs stay alive (hidden), so "Back to the list" shows the same list at once (same filters, page and scroll) with no new read. */}
      {detailId && <RenewalDetailView recordId={detailId} canAct={canAct && isEvaluator} canReviewDocuments={false} onBack={() => setDetailId(null)} onChanged={bump} />}
      <div hidden={!!detailId}>
          {/* Every tab the staff member opened stays alive while they look at another tab: coming back shows it at once; it reads again only when something changed meanwhile (live updates / refreshKey). */}
          <KeepAlivePane active={shown("certificate")} refreshKey={refreshKey}>{() => <RenewalCertificateTab />}</KeepAlivePane>
          <KeepAlivePane active={shown("tagging")} refreshKey={refreshKey}>{rk => <RenewalTaggingTab canManage={isTagger} refreshKey={rk} onChanged={bump} />}</KeepAlivePane>
          <KeepAlivePane active={shown("sdpReconsideration")} refreshKey={refreshKey}>{rk => <RenewalSdpReconsiderationTab refreshKey={rk} onChanged={bump} />}</KeepAlivePane>
          <KeepAlivePane active={shown("enteredGrades")} refreshKey={refreshKey}>{rk => <RenewalEnteredGradesTab refreshKey={rk} onChanged={bump} />}</KeepAlivePane>
          <KeepAlivePane active={shown("documents")} refreshKey={refreshKey}>{rk => <RenewalDocumentsTab canApprove={false} refreshKey={rk} onChanged={bump} />}</KeepAlivePane>
          <KeepAlivePane active={shown("divisionHead")} refreshKey={refreshKey}>{rk => <RenewalDivisionHeadTab canDecide={isDivisionHead} onOpenRecord={setDetailId} onChanged={bump} refreshKey={rk} />}</KeepAlivePane>
          <KeepAlivePane active={shown("calendar")} refreshKey={refreshKey}>{() => <AppointmentsTab readOnly onOpenRecord={setDetailId} />}</KeepAlivePane>
          {current && <KeepAlivePane active={shown("dashboard")} refreshKey={refreshKey}>{rk => <RenewalDashboardTab schoolYear={current.schoolYear} term={current.term} refreshKey={rk} canExport={seesRenewals} />}</KeepAlivePane>}
          <KeepAlivePane active={shown("windows")} refreshKey={refreshKey}>{() => <RenewalWindowsTab windows={windows ?? []} onChanged={async () => { await loadWindows(); bump(); }} />}</KeepAlivePane>
          {!current && !NO_TERM_NEEDED.includes(tab) && <p className="rounded-xl border border-dashed border-[#e6ecf5] px-4 py-8 text-center text-[14px] text-slate-700">{isEvaluator ? "Open a renewal window first (Windows tab)." : "No renewal window has been opened yet."}</p>}
          {current && (
            <>
              <KeepAlivePane active={shown("applications")} refreshKey={refreshKey}>{rk => <RenewalListTab tab="applications" schoolYear={current.schoolYear} term={current.term} refreshKey={rk} viewer={viewer} onOpenRecord={setDetailId} onChanged={bump} onGoToDocuments={() => setTab("documents")} />}</KeepAlivePane>
              <KeepAlivePane active={shown("renewed")} refreshKey={refreshKey}>{rk => <RenewalListTab tab="renewed" schoolYear={current.schoolYear} term={current.term} refreshKey={rk} viewer={viewer} onOpenRecord={setDetailId} onChanged={bump} onGoToDocuments={() => setTab("documents")} />}</KeepAlivePane>
              <KeepAlivePane active={shown("notApplied")} refreshKey={refreshKey}>{rk => <RenewalListTab tab="not_applied" schoolYear={current.schoolYear} term={current.term} refreshKey={rk} viewer={viewer} onOpenRecord={setDetailId} onChanged={bump} onGoToDocuments={() => setTab("documents")} />}</KeepAlivePane>
            </>
          )}
      </div>
    </ToolPage>
  );
}
