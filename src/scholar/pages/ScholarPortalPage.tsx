import { useEffect, useState, useRef } from "react";
import { LogOut, ClipboardList, CheckCircle2, X as XIcon } from "lucide-react";
import {
  fetchCurrentScholarProfile, fetchSubjectsAndGrades, fetchQuestScores, scholarSignOut,
  fetchMyPendingSurveys, fetchAttendanceFinalizedNotifications, markAttendanceFinalizedNotificationsRead,
  type PendingSurvey, type AttendanceFinalizedNotification,
} from "../scholarApi";
import { SurveyResponseModal } from "../components/dashboard/SurveyResponseModal";
import { ProfileBanner } from "../components/dashboard/ProfileBanner";
import { DashboardHome } from "../components/dashboard/DashboardHome";
import { CompactNav } from "../components/dashboard/CompactNav";
import { BottomNav } from "../components/dashboard/BottomNav";
import { MobilePortalHeader } from "../components/dashboard/MobilePortalHeader";
import { NotificationBell, NOTIFICATIONS_CHANGED } from "../components/dashboard/NotificationBell";
import { RenewalHomeBanner } from "../components/dashboard/RenewalHomeBanner";
import { ProfilePopupModal } from "../components/dashboard/ProfilePopupModal";
import { ProfilePanel } from "../components/dashboard/ProfilePanel";
import { SubjectsGradesPanel } from "../components/dashboard/SubjectsGradesPanel";
import { FormsAndServicesPanel } from "../components/dashboard/FormsAndServicesPanel";
import { QuestsPanel } from "../components/dashboard/QuestsPanel";
import { ChatLauncher } from "../chat/ChatPanel";
import { SDPPanel } from "../components/dashboard/SDPPanel";
import { fetchScholarSDPCategoryStatus, type SDPCategoryStatus } from "../sdpApi";
import { fetchOwnPositionLabels } from "../formationApi";
import { CalendarAndActivitiesPanel } from "../components/dashboard/CalendarAndActivitiesPanel";
import { ChangePasswordModal } from "../components/dashboard/ChangePasswordModal";
import { SecurityQuestionSetupModal } from "../components/dashboard/SecurityQuestionSetupModal";
import { NewlyUnlockedModal } from "../components/dashboard/NewlyUnlockedModal";
import { syncAndFetchUnreadFormUnlockNotifications, markFormUnlockNotificationsRead, type FormUnlockNotification } from "../formsApi";
import { useUrlState } from "@/app/useUrlState";
import { ForcePasswordChange } from "@/app/components/ForcePasswordChange";
import { LiveProvider, useLiveReload } from "@/lib/liveUpdates";
import { usePasswordChangeRequired } from "@/lib/passwordGate";
import type { DashPanelKey } from "../components/dashboard/types";
import type { ScholarProfile, SubjectGrade, QuestScore } from "../types";

interface ScholarPortalPageProps {
  onSignOut: () => void;
}

// URL representation of the panel state — "home" stands in for `panel ===
// null` (the DashboardHome grid) since useUrlState's default value must be
// a real string, not null, and "home" doubles as a readable URL rather
// than an empty/missing param meaning something implicit. Converted back
// to `DashPanelKey | null` immediately below so every other line in this
// file keeps using the exact same `panel`/`setPanel` shape as before —
// nested tabs and in-progress quiz state are deliberately NOT part of
// this (Quests' internal browse/topics/quiz steps, Formation Tools-style
// drill-downs, etc. — out of scope per this milestone's instructions).
type PanelUrlValue = "home" | DashPanelKey;
const PANEL_VALUES: readonly PanelUrlValue[] = ["home", "profile", "subjects-grades", "services", "quests", "sdp", "calendar"];

/** The scholar portal, kept up to date while it is open: a change made by someone else (the evaluator, the school, the office) shows up without refreshing (src/lib/liveUpdates.tsx). */
export function ScholarPortalPage(props: ScholarPortalPageProps) {
  return <LiveProvider kind="scholar"><ScholarPortalPageInner {...props} /></LiveProvider>;
}

function ScholarPortalPageInner({ onSignOut }: ScholarPortalPageProps) {
  const [profile, setProfile] = useState<ScholarProfile | null>(null);
  const [grades, setGrades] = useState<SubjectGrade[]>([]);
  const [scores, setScores] = useState<QuestScore[]>([]);
  const [sdpStatus, setSdpStatus] = useState<SDPCategoryStatus>({ community_service: false, community_volunteerism: false, formation_program: false });
  const [positions, setPositions] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [panelUrlValue, setPanelUrlValue] = useUrlState<PanelUrlValue>("panel", "home", PANEL_VALUES);
  const panel: DashPanelKey | null = panelUrlValue === "home" ? null : panelUrlValue;
  function setPanel(next: DashPanelKey | null) { setPanelUrlValue(next ?? "home"); }
  const [showChangePassword, setShowChangePassword] = useState(false);
  const [showSecurityQuestionSetup, setShowSecurityQuestionSetup] = useState(false);
  const [showProfilePopup, setShowProfilePopup] = useState(false);
  const [newlyUnlocked, setNewlyUnlocked] = useState<FormUnlockNotification[]>([]);
  const [pendingSurveys, setPendingSurveys] = useState<PendingSurvey[]>([]);
  const [finalizedNotifications, setFinalizedNotifications] = useState<AttendanceFinalizedNotification[]>([]);
  const [openSurvey, setOpenSurvey] = useState<{ surveyId: string; activityId: string | null } | null>(null);
  // the surveys already known to be waiting (null until the first load), to notice a new one
  const knownSurveys = useRef<Set<string> | null>(null);
  useEffect(() => {
    // something just happened (for example a reconsideration request was sent): look again, and open a newly asked reconsideration survey
    const refresh = () => {
      if (!knownSurveys.current) return;
      void fetchMyPendingSurveys().then(next => {
        const known = knownSurveys.current ?? new Set<string>();
        const fresh = next.find(n => n.trigger === "reconsideration" && !known.has(`${n.surveyId}:${n.activityId}`));
        knownSurveys.current = new Set(next.map(n => `${n.surveyId}:${n.activityId}`));
        setPendingSurveys(next);
        if (fresh) setOpenSurvey({ surveyId: fresh.surveyId, activityId: fresh.activityId });
      });
    };
    window.addEventListener(NOTIFICATIONS_CHANGED, refresh);
    return () => window.removeEventListener(NOTIFICATIONS_CHANGED, refresh);
  }, []);
  const passwordGate = usePasswordChangeRequired(profile?.id);

  function goToForms() { setPanel("services"); }

  /** A button in the chat opens a page of the portal. The Forms and Services pages are chosen through the address, the same way the Renewal banner does it. */
  function goFromChat(page: string) {
    const toServices = (tab: "forms" | "services", service?: string) => {
      const url = new URL(window.location.href);
      url.searchParams.set("formsTab", tab);
      if (service) url.searchParams.set("service", service); else url.searchParams.delete("service");
      window.history.pushState(window.history.state, "", url.toString());
      window.dispatchEvent(new PopStateEvent("popstate"));     // the tab that is already open reads the new address
      setPanel("services");
    };
    switch (page) {
      case "home": setPanel(null); break;
      case "profile": setPanel("profile"); break;
      case "grades": setPanel("subjects-grades"); break;
      case "sdp": setPanel("sdp"); break;
      case "quests": setPanel("quests"); break;
      case "calendar": setPanel("calendar"); break;
      case "forms": toServices("forms"); break;
      case "renewal": toServices("services", "renewal"); break;
      case "consultation": toServices("services", "consultation"); break;
    }
  }

  useEffect(() => {
    (async () => {
      const p = await fetchCurrentScholarProfile();
      setProfile(p);
      // Any restored panel value is already guaranteed to be a real
      // PANEL_VALUES member by useUrlState itself (invalid/garbage URL
      // values fall back to "home" there) — every one of the six panels
      // is available to any signed-in scholar (no per-panel tag/role gate
      // exists on this side, unlike the staff app), so there's no further
      // per-panel authorization check needed here once a profile exists.
      // The one thing that DOES need checking is "no profile at all"
      // (session expired / sign-in failed) — the early-return screens
      // below already cover that by never reaching the panel switch, so a
      // stale ?panel=... on an unauthenticated load safely shows the
      // sign-in-again screen instead of a broken panel.
      if (p) {
        setShowSecurityQuestionSetup(!p.hasSecurityQuestion);
        const [g, s, status, pos, unread, pendingSurveysResult, finalizedResult] = await Promise.all([
          fetchSubjectsAndGrades(p.scholarIdNumber), fetchQuestScores(p.scholarIdNumber), fetchScholarSDPCategoryStatus(p.scholarIdNumber),
          fetchOwnPositionLabels(p.scholarIdNumber),
          // Catches unlocks the scholar didn't personally just cause — staff
          // created a newly-qualifying material, loosened a condition, or
          // changed their year level since they were last here.
          syncAndFetchUnreadFormUnlockNotifications(),
          // Any time-out/voucher scan still held on a survey they haven't
          // finished — possible if they closed the app mid-survey in an
          // earlier session (see AttendanceScanner/SurveyResponseModal).
          fetchMyPendingSurveys(),
          fetchAttendanceFinalizedNotifications(),
        ]);
        setGrades(g);
        setScores(s);
        setSdpStatus(status);
        setPositions(pos);
        setNewlyUnlocked(unread);
        setPendingSurveys(pendingSurveysResult);
        knownSurveys.current = new Set(pendingSurveysResult.map(n => `${n.surveyId}:${n.activityId}`));
        setFinalizedNotifications(finalizedResult);
      }
      setLoading(false);
    })();
  }, []);

  // The parts that can change while the portal is open (status, grades, scores, SDP marks, positions), read again quietly when the database says something changed.
  useLiveReload(async () => {
    const p = await fetchCurrentScholarProfile();
    if (!p) return;
    setProfile(prev => (prev && JSON.stringify(prev) === JSON.stringify(p) ? prev : p));
    const [g, s, status, pos] = await Promise.all([fetchSubjectsAndGrades(p.scholarIdNumber), fetchQuestScores(p.scholarIdNumber), fetchScholarSDPCategoryStatus(p.scholarIdNumber), fetchOwnPositionLabels(p.scholarIdNumber)]);
    setGrades(g); setScores(s); setSdpStatus(status); setPositions(pos);
    // a survey announced (or turned off) while the portal is open: the banner follows
    const surveys = await fetchMyPendingSurveys();
    knownSurveys.current = new Set(surveys.map(n => `${n.surveyId}:${n.activityId}`));
    setPendingSurveys(surveys);
  });

  function dismissNewlyUnlocked() {
    const ids = newlyUnlocked.map(n => n.notificationId);
    setNewlyUnlocked([]);
    if (ids.length > 0) void markFormUnlockNotificationsRead(ids);
  }

  function handleSurveyFinalized(done: { surveyId: string; activityId: string | null }) {
    setOpenSurvey(null);
    // only the activity just answered leaves the banner (the same survey may be waiting for another one)
    setPendingSurveys(prev => prev.filter(s => !(s.surveyId === done.surveyId && (!done.activityId || s.activityId === done.activityId))));
  }

  function dismissFinalizedNotification(notificationId: string) {
    setFinalizedNotifications(prev => prev.filter(n => n.notificationId !== notificationId));
    void markAttendanceFinalizedNotificationsRead([notificationId]);
  }

  async function handleSignOut() {
    await scholarSignOut();
    onSignOut();
  }

  if (loading) {
    return <div className="min-h-[calc(100vh-64px)] flex items-center justify-center text-slate-400 text-sm">Loading your profile…</div>;
  }

  // A scholar given a temporary password (new account, or reset by staff) must choose their own first.
  if (profile && passwordGate.required) {
    return <ForcePasswordChange who="your Scholar ID" avoid={[profile.scholarIdNumber, profile.firstName, profile.lastName]} onDone={passwordGate.clear} onSignOut={() => void handleSignOut()} />;
  }

  if (!profile) {
    return (
      <div className="min-h-[calc(100vh-64px)] flex items-center justify-center text-center px-4">
        <p className="text-slate-500 text-sm">We couldn't load your profile. Please sign in again.</p>
      </div>
    );
  }

  return (
    <>
      {/* Mobile-only: replaces the hidden PublicNav (see ScholarSiteApp) — Home · CEDO logo · Profile popup trigger */}
      <MobilePortalHeader onHome={() => setPanel(null)} onOpenProfile={() => setShowProfilePopup(true)} />

      <div className="min-h-[calc(100vh-64px)] bg-[#F5F7FA] px-4 md:px-8 py-8 pb-24 md:pb-8">
        <div className="max-w-[1100px] mx-auto">
          {/* Desktop only — on mobile, Sign Out lives in the profile popup instead */}
          <div className="hidden md:flex items-center justify-between mb-4">
            <p className="text-sm text-slate-500">Scholar Portal</p>
            <div className="flex items-center gap-4">
              <NotificationBell tone="light" />
              <button onClick={handleSignOut} style={{ cursor: 'pointer' }} className="flex items-center gap-1.5 text-sm font-semibold text-[#062444] hover:text-red-600 hover:opacity-80 transition-colors">
                <LogOut size={15} /> Sign Out
              </button>
            </div>
          </div>

          {panel === null && (
            <RenewalHomeBanner onOpen={() => {
              // open Forms and Services > Services > Renewal directly
              const url = new URL(window.location.href);
              url.searchParams.set("formsTab", "services");
              url.searchParams.set("service", "renewal");
              window.history.pushState(window.history.state, "", url.toString());
              setPanel("services");
            }} />
          )}

          {(pendingSurveys.length > 0 || finalizedNotifications.length > 0) && (
            <div className="space-y-2 mb-4">
              {pendingSurveys.map(s => (
                <div key={`${s.surveyId}:${s.activityId}`} className="flex items-center justify-between gap-3 rounded-xl border border-[#F3BC00]/40 bg-[#F3BC00]/10 px-4 py-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <ClipboardList size={18} className="text-[#062444] shrink-0" />
                    <p className="text-[13px] text-[#062444] min-w-0">
                      {s.trigger === "announcement"
                        ? <>Please answer the survey <span className="font-semibold">{s.surveyTitle}</span>.</>
                        : s.holdsCredit
                        ? <>Finish the survey for <span className="font-semibold">{s.activityName}</span> to finalize your attendance.</>
                        : <>Please answer the survey {s.trigger === "reconsideration" ? "about your" : "for"} <span className="font-semibold">{s.activityName}</span>.</>}
                    </p>
                  </div>
                  <button onClick={() => setOpenSurvey({ surveyId: s.surveyId, activityId: s.activityId })} className="shrink-0 bg-[#062444] text-white text-[12.5px] font-semibold rounded-lg px-3.5 py-1.5">
                    {s.holdsCredit ? "Resume" : "Answer"}
                  </button>
                </div>
              ))}
              {finalizedNotifications.map(n => (
                <div key={n.notificationId} className="flex items-center justify-between gap-3 rounded-xl border border-green-200 bg-green-50 px-4 py-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <CheckCircle2 size={18} className="text-green-600 shrink-0" />
                    <p className="text-[13px] text-green-800 min-w-0">
                      Your attendance for <span className="font-semibold">{n.activityName}</span> was finalized.
                    </p>
                  </div>
                  <button onClick={() => dismissFinalizedNotification(n.notificationId)} className="shrink-0 text-green-700 hover:text-green-900">
                    <XIcon size={16} />
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* Desktop only — on mobile this info lives in the profile popup instead, and the
              home screen goes straight to the widget grid (matches the reference app's simpler
              icon-grid home screen). */}
          <div className="hidden md:block">
            <ProfileBanner profile={profile} sdpStatus={sdpStatus} positions={positions} onChangePassword={() => setShowChangePassword(true)} />
          </div>

          {panel === null ? (
            <DashboardHome onOpen={setPanel} />
          ) : (
            <>
              {/* Desktop only — on mobile, switching panels is the bottom nav's job; no separate
                  "minimize back to grid" control is needed alongside it. */}
              <div className="hidden md:block">
                <CompactNav active={panel} onSelect={setPanel} onHome={() => setPanel(null)} />
              </div>

              {panel === "profile" && <ProfilePanel profile={profile} onProfileUpdated={setProfile} />}
              {panel === "subjects-grades" && <SubjectsGradesPanel grades={grades} program={profile?.course ?? ""} />}
              {panel === "services" && <FormsAndServicesPanel />}
              {panel === "quests" && (
                <QuestsPanel
                  scores={scores}
                  scholarIdNumber={profile.scholarIdNumber}
                  onScoreSubmitted={() => { fetchQuestScores(profile.scholarIdNumber).then(setScores); }}
                  onNavigateToForms={goToForms}
                />
              )}
              {panel === "sdp" && <SDPPanel scholarIdNumber={profile.scholarIdNumber} />}
              {panel === "calendar" && <CalendarAndActivitiesPanel scholarIdNumber={profile.scholarIdNumber} onNavigateToForms={goToForms} />}
            </>
          )}
        </div>
      </div>

      {showChangePassword && <ChangePasswordModal onClose={() => setShowChangePassword(false)} />}
      {showSecurityQuestionSetup && (
        <SecurityQuestionSetupModal
          onSaved={() => { setShowSecurityQuestionSetup(false); setProfile(p => p ? { ...p, hasSecurityQuestion: true } : p); }}
        />
      )}
      {showProfilePopup && (
        <ProfilePopupModal
          profile={profile}
          sdpStatus={sdpStatus}
          positions={positions}
          onClose={() => setShowProfilePopup(false)}
          onChangePassword={() => { setShowProfilePopup(false); setShowChangePassword(true); }}
          onSignOut={handleSignOut}
        />
      )}
      <BottomNav active={panel} onSelect={setPanel} />
      <ChatLauncher scholarIdNumber={profile.scholarIdNumber} onNavigate={goFromChat} />
      <NewlyUnlockedModal notifications={newlyUnlocked} onGoToForms={goToForms} onClose={dismissNewlyUnlocked} />
      {openSurvey && (
        <SurveyResponseModal
          surveyId={openSurvey.surveyId}
          activityId={openSurvey.activityId}
          onClose={() => setOpenSurvey(null)}
          onFinalized={() => handleSurveyFinalized(openSurvey)}
        />
      )}
    </>
  );
}
