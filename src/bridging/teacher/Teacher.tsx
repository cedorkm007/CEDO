// The teacher side: requests from students, the teacher's own students, one student, and the class as a whole. Only what the administrator switched on.
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { ArrowLeft, ChevronRight } from "lucide-react";
import { db, type Me, type Options } from "../api";
import { levelLabel } from "../logic";
import { Button, Card, ErrorText, TextInput } from "../ui";
import { buildXlsx } from "../../lib/xlsxLite";
import { Announcements } from "../pages/Screens";
import { Heading, TIER_LABEL, useFetch, Waiting } from "../student/parts";
import { Modal } from "../admin/parts";
import type { Answer } from "../student/studentApi";
import { dayName, percent } from "../student/studentLogic";
import { day, exportTable, facts, type Summary, type Switches } from "./teacherLogic";

async function rpc<T>(fn: string, args?: Record<string, unknown>): Promise<Answer<T>> {
  const { data, error } = await db.rpc(fn, args);
  if (!error) return { ok: true, data: data as T };
  const message = /failed to fetch|network/i.test(error.message) ? "Couldn't reach the server. Check your connection and try again."
    : /could not find the function/i.test(error.message) ? "The teacher side is not set up yet. Please come back later." : error.message;
  return { ok: false, error: message };
}

interface TeacherData { switches: Switches; requests: { studentId: string; name: string; level: string; school: string; since: string }[]; students: Summary[] }
interface StudentData {
  switches: Switches; summary: Summary;
  questList?: { date: string; subject: string; tier: string; tries: number; correct: number; total: number }[];
  testList?: { title: string; correct: number; total: number; at: string }[];
}
interface ClassData {
  switches: Switches;
  missed?: { subject: string; question: string; answer: string; answered: number; wrong: number }[];
  ranking?: { name: string; level: string; quests: number; average?: number }[];
  compare?: { subject: string; class: number | null; school: number | null; city: number | null }[];
}

/** Shown instead of the teacher screens until the account is approved. */
function NotApproved({ me }: { me: Me }) {
  return (
    <Card>
      <h2 className="text-[16px] font-bold text-[#1e3a5f]">{me.status === "pending" ? "Waiting for approval" : "Not approved"}</h2>
      <p className="text-[14px] text-slate-600">{me.status === "pending" ? "An administrator needs to approve your teacher account. Until then you cannot see any student information." : "Your teacher account was not approved. Please contact CEDO."}</p>
    </Card>
  );
}

export function TeacherHome({ me }: { me: Me }) {
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold text-white">Maayong adlaw, {me.firstName}!</h1>
        <p className="text-[14px] text-white/70">{me.schoolName}</p>
      </div>
      <Announcements />
      {me.status === "active" ? <Students /> : <NotApproved me={me} />}
    </div>
  );
}

function Students() {
  const { data, error, reload } = useFetch(() => rpc<TeacherData>("bridging_teacher_home"), "teacher");
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState("");
  const [problem, setProblem] = useState("");
  if (!data) return <Waiting error={error} retry={() => void reload()} />;

  async function decide(studentId: string, confirm: boolean) {
    setBusy(studentId); setProblem("");
    const out = await rpc("bridging_teacher_decide", { p_student: studentId, p_confirm: confirm });
    if (out.ok === false) setProblem(out.error);
    await reload(); setBusy("");
  }
  async function download() {
    setProblem("");
    const out = await rpc<Summary[]>("bridging_teacher_export");       // the database refuses when export is off
    if (out.ok === false) { setProblem(out.error); void reload(); return; }
    const [head, ...rows] = exportTable(out.data);
    const bytes = await buildXlsx({ name: "My students", rows: [head.map(v => ({ value: v, style: "header" as const })), ...rows], widths: head.map((_, i) => (i === 0 ? 30 : 20)) });
    const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
    const a = document.createElement("a");
    a.href = url; a.download = "my-students.xlsx"; document.body.appendChild(a); a.click(); a.remove();
    URL.revokeObjectURL(url);
  }

  const results = data.switches.quest_scores || data.switches.test_scores || data.switches.activity || data.switches.time_spent;
  const shown = data.students.filter(s => s.name.toLowerCase().includes(search.trim().toLowerCase()));
  const levels = [...new Set(shown.map(s => s.level))];
  return (
    <>
      <ErrorText>{problem}</ErrorText>
      {data.requests.length > 0 && (
        <Card className="space-y-3">
          <h2 className="text-[16px] font-bold text-[#1e3a5f]">Students waiting for you ({data.requests.length})</h2>
          <p className="text-[13px] text-slate-600">Confirm only students you really teach: you will be able to see their results.</p>
          {data.requests.map(r => (
            <div key={r.studentId} className="flex flex-wrap items-center gap-2 rounded-xl bg-amber-50 p-3">
              <p className="min-w-0 flex-1 text-[14px] text-slate-700"><b className="text-[#1e3a5f]">{r.name}</b><br />{levelLabel(r.level)} · {r.school}</p>
              <Button disabled={busy === r.studentId} onClick={() => void decide(r.studentId, true)}>Confirm</Button>
              <Button variant="ghost" disabled={busy === r.studentId} onClick={() => void decide(r.studentId, false)}>Decline</Button>
            </div>
          ))}
        </Card>
      )}
      <Card className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-[16px] font-bold text-[#1e3a5f]">My students ({data.students.length})</h2>
          {data.switches.export && data.students.length > 0 && <Button variant="gold" onClick={() => void download()}>Export to Excel</Button>}
        </div>
        {data.students.length === 0 && <p className="text-[14px] text-slate-600">No students yet. They choose you in their Profile or when they register; then you confirm them here.</p>}
        {data.students.length > 0 && !results && <p className="rounded-xl bg-slate-50 px-3 py-2 text-[13.5px] text-slate-600">CEDO has not switched on any results for teachers yet.</p>}
        {data.students.length > 8 && <TextInput label="Find a student" value={search} onChange={setSearch} />}
        {levels.map(level => (
          <section key={level} className="space-y-2">
            <h3 className="text-[13px] font-bold uppercase tracking-wide text-slate-500">{levelLabel(level)}</h3>
            {shown.filter(s => s.level === level).map(s => (
              <Link key={s.studentId} to={`/teacher/student/${s.studentId}`} className="flex items-center gap-2 rounded-xl border border-slate-200 p-3 hover:border-[#f4c430]">
                <span className="min-w-0 flex-1"><span className="block text-[14.5px] font-bold text-[#1e3a5f]">{s.name}</span><span className="text-[12.5px] text-slate-600">{facts(s).join(" · ")}</span></span>
                <ChevronRight size={18} className="shrink-0 text-slate-400" aria-hidden="true" />
              </Link>
            ))}
          </section>
        ))}
      </Card>
    </>
  );
}

export function TeacherStudent({ options }: { options: Options }) {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const { data, error, reload } = useFetch(() => rpc<StudentData>("bridging_teacher_student", { p_student: id }), id);
  const [asking, setAsking] = useState(false);
  const [problem, setProblem] = useState("");
  const [resetting, setResetting] = useState<"ask" | "busy" | { password: string; warning?: string } | null>(null);
  const subject = (key: string) => options.subjects.find(s => s.key === key)?.name ?? key;
  async function remove() {
    const out = await rpc("bridging_teacher_remove", { p_student: id });
    if (out.ok === false) setProblem(out.error); else navigate("/teacher", { replace: true });
  }
  async function giveNewPassword() {
    setResetting("busy"); setProblem("");
    const { data: answer, error: failed } = await db.functions.invoke("bridging-admin", { body: { action: "teacher_reset_password", userId: id } });
    const said = failed ? await (failed as { context?: Response }).context?.json?.().catch(() => null) as { error?: string } | null : null;
    const result = answer as { password?: string; warning?: string; error?: string } | null;
    if (failed || !result?.password) { setResetting(null); setProblem(said?.error ?? result?.error ?? "Couldn't reach the service. Check your connection and try again."); return; }
    setResetting({ password: result.password, warning: result.warning });
  }
  const back = <Link to="/teacher" className="inline-flex items-center gap-1.5 text-[14px] font-bold text-white/80"><ArrowLeft size={16} aria-hidden="true" /> My students</Link>;
  if (!data) return <div className="space-y-4">{back}<Waiting error={error} retry={() => void reload()} /></div>;
  const lines = facts(data.summary);
  return (
    <div className="space-y-4">
      {back}
      <Heading note={levelLabel(data.summary.level)}>{data.summary.name}</Heading>
      <Card>
        {lines.length ? <ul className="space-y-1 text-[14px] text-slate-700">{lines.map(l => <li key={l}>{l}</li>)}</ul> : <p className="text-[14px] text-slate-600">CEDO has not switched on any results for teachers yet.</p>}
      </Card>
      {data.testList && (
        <Card className="space-y-2">
          <h2 className="text-[16px] font-bold text-[#1e3a5f]">Tests</h2>
          {data.testList.length === 0 && <p className="text-[14px] text-slate-600">No test submitted yet.</p>}
          {data.testList.map((t, i) => (
            <p key={i} className="flex justify-between gap-2 rounded-xl bg-slate-50 px-3 py-2 text-[13.5px] text-slate-700"><span><b className="text-[#1e3a5f]">{t.title}</b><br />{day(t.at)}</span><b>{t.correct}/{t.total} · {percent(t.correct, t.total)}%</b></p>
          ))}
        </Card>
      )}
      {data.questList && (
        <Card className="space-y-2">
          <h2 className="text-[16px] font-bold text-[#1e3a5f]">Daily quests (best score)</h2>
          {data.questList.length === 0 && <p className="text-[14px] text-slate-600">No quest answered yet.</p>}
          {data.questList.map((q, i) => (
            <p key={i} className="flex justify-between gap-2 rounded-xl bg-slate-50 px-3 py-2 text-[13.5px] text-slate-700">
              <span><b className="text-[#1e3a5f]">{subject(q.subject)} · {TIER_LABEL[q.tier]}</b><br />{q.date ? dayName(q.date) : ""} · {q.tries} {q.tries === 1 ? "try" : "tries"}</span>
              <b>{q.correct}/{q.total} · {percent(q.correct, q.total)}%</b>
            </p>
          ))}
        </Card>
      )}
      <ErrorText>{problem}</ErrorText>
      {asking ? (
        <Card className="space-y-2">
          <p className="text-[14px] text-slate-700">Remove {data.summary.name} from your students? You will no longer see their results. Their account is not changed.</p>
          <div className="flex gap-2"><Button variant="ghost" onClick={() => setAsking(false)}>Cancel</Button><Button variant="danger" onClick={() => void remove()}>Remove</Button></div>
        </Card>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button variant="ghost" onClick={() => setResetting("ask")}>Give a new password</Button>
          <Button variant="ghost" onClick={() => setAsking(true)}>Remove from my students</Button>
        </div>
      )}
      {resetting === "ask" || resetting === "busy" ? (
        <Modal title="Give a new password?" onClose={() => setResetting(null)}>
          <p className="text-[14.5px] text-slate-700">{data.summary.name}'s old password stops working. You get a temporary password to tell them; they must choose their own when they sign in. This is recorded.</p>
          <div className="flex justify-end gap-2"><Button variant="ghost" onClick={() => setResetting(null)}>Cancel</Button><Button disabled={resetting === "busy"} onClick={() => void giveNewPassword()}>{resetting === "busy" ? "Please wait…" : "Give new password"}</Button></div>
        </Modal>
      ) : resetting ? (
        <Modal title="Temporary password" onClose={() => setResetting(null)}>
          <p className="text-[14.5px] text-slate-700">Tell this to {data.summary.name}. It is shown only once.</p>
          <p className="select-all rounded-xl border-2 border-[#f4c430] bg-amber-50 px-4 py-3 text-center font-mono text-[20px] font-bold text-[#1e3a5f]">{resetting.password}</p>
          <ErrorText>{resetting.warning}</ErrorText>
          <Button className="w-full" onClick={() => setResetting(null)}>Done</Button>
        </Modal>
      ) : null}
    </div>
  );
}

export function TeacherClass({ me, options }: { me: Me; options: Options }) {
  return (
    <div className="space-y-4">
      <Heading>My class</Heading>
      {me.status === "active" ? <ClassFigures options={options} /> : <NotApproved me={me} />}
    </div>
  );
}

function ClassFigures({ options }: { options: Options }) {
  const { data, error, reload } = useFetch(() => rpc<ClassData>("bridging_teacher_class"), "class");
  const subject = (key: string) => options.subjects.find(s => s.key === key)?.name ?? key;
  if (!data) return <Waiting error={error} retry={() => void reload()} />;
  if (!data.missed && !data.ranking && !data.compare) return <Card><p className="text-[14px] text-slate-600">CEDO has not switched on any class figures for teachers yet.</p></Card>;
  return (
    <>
      {data.compare && (
        <Card className="space-y-2">
          <h2 className="text-[16px] font-bold text-[#1e3a5f]">Average best quest score, last 30 days</h2>
          {data.compare.length === 0 ? <p className="text-[14px] text-slate-600">Nothing to compare yet.</p> : (
            <table className="w-full text-left text-[13.5px] text-slate-700">
              <thead><tr className="text-[12px] uppercase text-slate-500"><th scope="col" className="py-1">Subject</th><th scope="col">My class</th><th scope="col">My school</th><th scope="col">City</th></tr></thead>
              <tbody>{data.compare.map(c => (
                <tr key={c.subject} className="border-t border-slate-100"><th scope="row" className="py-1.5 font-bold text-[#1e3a5f]">{subject(c.subject)}</th>
                  {[c.class, c.school, c.city].map((v, i) => <td key={i}>{v === null ? "—" : `${v}%`}</td>)}</tr>
              ))}</tbody>
            </table>
          )}
          <p className="text-[12px] text-slate-500">— means fewer than 5 students, so no average is shown.</p>
        </Card>
      )}
      {data.ranking && (
        <Card className="space-y-2">
          <h2 className="text-[16px] font-bold text-[#1e3a5f]">Ranking, last 30 days</h2>
          {data.ranking.length === 0 && <p className="text-[14px] text-slate-600">No quests answered yet.</p>}
          <ol className="space-y-1.5">
            {data.ranking.map((r, i) => (
              <li key={i} className="flex items-center gap-2 rounded-xl bg-slate-50 px-3 py-2 text-[13.5px] text-slate-700">
                <b className="w-7 text-[#1e3a5f]">{i + 1}.</b><span className="min-w-0 flex-1">{r.name}<span className="text-slate-500"> · {levelLabel(r.level)}</span></span>
                <span className="text-slate-500">{r.quests} quest{r.quests === 1 ? "" : "s"}</span>{r.average !== undefined && <b>{r.average}%</b>}
              </li>
            ))}
          </ol>
        </Card>
      )}
      {data.missed && (
        <Card className="space-y-2">
          <h2 className="text-[16px] font-bold text-[#1e3a5f]">Most-missed questions</h2>
          <p className="text-[12.5px] text-slate-500">From quests and tests that are over, counting each student's first answer (last 90 days).</p>
          {data.missed.length === 0 && <p className="text-[14px] text-slate-600">Nothing yet.</p>}
          {data.missed.map((q, i) => (
            <div key={i} className="rounded-xl bg-slate-50 p-3 text-[13.5px] text-slate-700">
              <p className="whitespace-pre-wrap font-bold text-[#1e3a5f]">{q.question}</p>
              <p>Answer: {q.answer}</p>
              <p className="text-slate-500">{subject(q.subject)} · missed by {q.wrong} of {q.answered}</p>
            </div>
          ))}
        </Card>
      )}
    </>
  );
}
