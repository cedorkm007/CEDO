// The administrator side of /bridging/admin. Loaded only for administrators: students never download it.
import { Navigate, NavLink, Route, Routes } from "react-router";
import { BarChart3, CalendarClock, ClipboardList, Eye, FileUp, GraduationCap, HelpCircle, History, Inbox, LayoutDashboard, LogOut, Megaphone, School, ShieldCheck, Users } from "lucide-react";
import { Logo } from "../ui";
import type { AdminMe } from "./adminApi";
import type { Subject } from "./adminLogic";
import { People, Requests } from "./People";
import { ActionLog, Announcements, Overview, Privacy, Schools } from "./Settings";
import { Questions } from "./Questions";
import { Upload } from "./Upload";
import { Schedules } from "./Schedules";
import { TeacherView } from "./TeacherView";
import { Monitoring, StudentPage } from "./Monitoring";

const PAGES = [
  { to: "/admin", label: "Overview", icon: LayoutDashboard, end: true },
  { to: "/admin/monitoring", label: "Monitoring", icon: BarChart3 },
  { to: "/admin/questions", label: "Question bank", icon: HelpCircle },
  { to: "/admin/upload", label: "Bulk upload", icon: FileUp },
  { to: "/admin/schedules", label: "Schedules", icon: CalendarClock },
  { to: "/admin/students", label: "Students", icon: Users },
  { to: "/admin/teachers", label: "Teachers", icon: GraduationCap },
  { to: "/admin/teacher-view", label: "What teachers see", icon: Eye },
  { to: "/admin/requests", label: "Requests", icon: Inbox },
  { to: "/admin/schools", label: "Schools", icon: School },
  { to: "/admin/announcements", label: "Announcements", icon: Megaphone },
  { to: "/admin/privacy", label: "Privacy", icon: ShieldCheck },
  { to: "/admin/log", label: "Action log", icon: History },
];

export default function AdminApp({ me, subjects, onSignOut }: { me: AdminMe; subjects: Subject[]; onSignOut: () => void }) {
  const look = ({ isActive }: { isActive: boolean }) =>
    `flex shrink-0 items-center gap-2 whitespace-nowrap rounded-xl px-3 py-2 text-[13.5px] font-bold ${isActive ? "bg-[#f4c430] text-[#1e3a5f]" : "text-white/80 hover:bg-white/10"}`;
  return (
    <div className="min-h-dvh bg-gradient-to-br from-[#1e3a5f] to-[#2a5080] lg:flex">
      <aside className="bg-black/20 p-3 lg:w-60 lg:shrink-0 lg:p-4">
        <div className="mb-2 flex items-center gap-3 lg:mb-4">
          <Logo className="h-11 w-11" />
          <div className="min-w-0 flex-1">
            <p className="text-[13px] font-bold leading-tight text-[#f4c430]">Bridging Administrator</p>
            <p className="truncate text-[12px] text-white/70">{me.name}</p>
          </div>
          <button type="button" onClick={onSignOut} className="flex items-center gap-1.5 rounded-xl border border-white/30 px-3 py-2 text-[13px] font-bold text-white hover:bg-white/10 lg:hidden"><LogOut size={16} /> Sign out</button>
        </div>
        <nav aria-label="Administrator" className="flex gap-1 overflow-x-auto pb-1 lg:flex-col lg:overflow-visible">
          {PAGES.map(({ to, label, icon: Icon, end }) => <NavLink key={to} to={to} end={end} className={look}><Icon size={17} aria-hidden="true" />{label}</NavLink>)}
        </nav>
        <button type="button" onClick={onSignOut} className="mt-4 hidden w-full items-center gap-2 rounded-xl border border-white/30 px-3 py-2 text-[13.5px] font-bold text-white hover:bg-white/10 lg:flex"><LogOut size={17} /> Sign out</button>
        <p className="mt-3 hidden text-[11.5px] text-white/50 lg:block"><ClipboardList size={12} className="mr-1 inline" />What you do here is recorded in the action log.</p>
      </aside>
      <main className="mx-auto w-full min-w-0 max-w-6xl px-4 py-5">
        <Routes>
          <Route path="/" element={<Overview />} />
          <Route path="/monitoring" element={<Monitoring subjects={subjects} />} />
          <Route path="/student/:id" element={<StudentPage subjects={subjects} />} />
          <Route path="/questions" element={<Questions subjects={subjects} />} />
          <Route path="/upload" element={<Upload subjects={subjects} />} />
          <Route path="/schedules" element={<Schedules subjects={subjects} />} />
          <Route path="/students" element={<People key="student" role="student" />} />
          <Route path="/teachers" element={<People key="teacher" role="teacher" />} />
          <Route path="/teacher-view" element={<TeacherView />} />
          <Route path="/requests" element={<Requests />} />
          <Route path="/schools" element={<Schools />} />
          <Route path="/announcements" element={<Announcements />} />
          <Route path="/privacy" element={<Privacy />} />
          <Route path="/log" element={<ActionLog />} />
          <Route path="*" element={<Navigate to="/admin" replace />} />
        </Routes>
      </main>
    </div>
  );
}
