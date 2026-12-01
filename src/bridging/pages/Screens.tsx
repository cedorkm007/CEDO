// The announcements, the teacher's Home and the screens whose content arrives in later phases (they say plainly what is not there yet).
import { Library, Megaphone, Users } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { fetchAnnouncements, type Announcement, type Me } from "../api";
import { Card } from "../ui";

const Soon = ({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) => (
  <Card className="flex items-start gap-3">
    <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#f4c430] text-[#1e3a5f]">{icon}</span>
    <div><h2 className="text-[16px] font-bold text-[#1e3a5f]">{title}</h2><p className="text-[14px] text-slate-600">{children}</p></div>
  </Card>
);

/** Messages from CEDO, important ones first. */
export function Announcements() {
  const [list, setList] = useState<Announcement[] | null>(null);
  useEffect(() => { let on = true; void fetchAnnouncements().then(l => { if (on) setList(l); }); return () => { on = false; }; }, []);
  if (!list?.length) return <Soon icon={<Megaphone size={22} />} title="Announcements">{list ? "None yet. Messages from CEDO will appear here." : "Loading…"}</Soon>;
  return (
    <Card className="space-y-3">
      <h2 className="flex items-center gap-2 text-[16px] font-bold text-[#1e3a5f]"><Megaphone size={20} aria-hidden="true" /> Announcements</h2>
      <ul className="space-y-3">
        {list.map(a => (
          <li key={a.id} className={`rounded-xl p-3 ${a.urgent ? "border-2 border-[#f4c430] bg-amber-50" : "bg-slate-50"}`}>
            <p className="text-[14.5px] font-bold text-[#1e3a5f]">{a.urgent ? "Important: " : ""}{a.title}</p>
            {a.body && <p className="whitespace-pre-wrap text-[14px] text-slate-700">{a.body}</p>}
            <p className="mt-1 text-[12px] text-slate-500">{new Date(a.createdAt).toLocaleDateString("en-PH", { month: "long", day: "numeric", year: "numeric" })}</p>
          </li>
        ))}
      </ul>
    </Card>
  );
}

export function Materials() {
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold text-[#f4c430]">Materials</h1>
      <Soon icon={<Library size={22} />} title="Reading materials">Reading materials will be added in a later version.</Soon>
    </div>
  );
}

export function TeacherHome({ me }: { me: Me }) {
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold text-white">Maayong adlaw, {me.firstName}!</h1>
        <p className="text-[14px] text-white/70">{me.schoolName}</p>
      </div>
      {me.status === "active" ? (
        <Soon icon={<Users size={22} />} title="Your students">Your account is approved. Student requests and progress will appear here in a later update.</Soon>
      ) : me.status === "pending" ? (
        <Soon icon={<Users size={22} />} title="Waiting for approval">An administrator needs to approve your teacher account. Until then you cannot see any student information.</Soon>
      ) : (
        <Soon icon={<Users size={22} />} title="Not approved">Your teacher account was not approved. Please contact CEDO.</Soon>
      )}
      <Announcements />
    </div>
  );
}
