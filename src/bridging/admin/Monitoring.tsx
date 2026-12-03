// Monitoring: figures for administrators with filters, the students who need help, one student's page, and Excel exports.
import { useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { ArrowLeft } from "lucide-react";
import { LEVELS, levelLabel } from "../logic";
import { Button, Card, ErrorText, Select, TextInput } from "../ui";
import { buildXlsx } from "../../lib/xlsxLite";
import { dayName, manilaWhen, percent } from "../student/studentLogic";
import * as api from "./adminApi";
import { barHeights, defaultMonitor, HELP_NOTE, monitorPayload, monitorProblem, testTypeLabel, tierLabel, type Subject } from "./adminLogic";
import { Badge, PageTitle, saveFile, Table, useLoad, XLSX_TYPE } from "./parts";

const dash = (v: number | null | undefined, unit = "") => (v === null || v === undefined ? "—" : `${v}${unit}`);

function Stat({ label, value, note }: { label: string; value: string | number; note?: string }) {
  return <div className="rounded-2xl bg-white p-4 shadow-lg"><span className="block text-3xl font-bold text-[#1e3a5f]">{value}</span><span className="text-[13px] font-bold text-slate-700">{label}</span>{note && <span className="block text-[12px] text-slate-500">{note}</span>}</div>;
}

/** A row of bars, one per day. The numbers are also in the title of each bar. */
function Bars({ days, label }: { days: { date: string; value: number }[]; label: string }) {
  const heights = useMemo(() => barHeights(days.map(d => d.value)), [days]);
  return (
    <div>
      <div role="img" aria-label={label} className="flex h-28 items-end gap-px">
        {days.map((d, i) => <div key={d.date} title={`${d.date}: ${d.value}`} className="min-w-px flex-1 rounded-t bg-[#f4c430]" style={{ height: `${heights[i]}%` }} />)}
      </div>
      <div className="mt-1 flex justify-between text-[11.5px] text-slate-500"><span>{days[0]?.date}</span><span>{days[days.length - 1]?.date}</span></div>
    </div>
  );
}

export function Monitoring({ subjects }: { subjects: Subject[] }) {
  const [filter, setFilter] = useState(defaultMonitor);
  const [exporting, setExporting] = useState("");
  const [message, setMessage] = useState("");
  const problem = monitorProblem(filter);
  const payload = monitorPayload(filter);
  const navigate = useNavigate();
  const set = (patch: Partial<typeof filter>) => { setFilter(f => ({ ...f, ...patch })); setMessage(""); };
  const subjectName = (key: string) => subjects.find(s => s.key === key)?.name ?? key;

  const schools = useLoad(api.schools, "schools");
  const teachers = useLoad(() => api.people({ role: "teacher", search: "", school: filter.school, level: "", status: "active", teacher: "" }, 1000, 0), `teachers ${filter.school}`);
  const bank = useLoad(() => api.questions({}, 1, 0), "topics");
  const data = useLoad(() => (problem ? Promise.resolve({ ok: false as const, error: problem }) : api.dashboard(payload)), JSON.stringify(filter));
  const d = data.data;
  const topics = (bank.data?.topics ?? []).filter(t => (!filter.subject || t.subject === filter.subject) && (!filter.level || t.level === filter.level));

  async function exportStudents() {
    setExporting("students"); setMessage("");
    const rows: api.ExportStudent[] = [];
    for (let offset = 0; ; offset += 1000) {
      const out = await api.exportStudents(payload, offset);
      if (out.ok === false) { setMessage(out.error); setExporting(""); return; }
      rows.push(...out.data.rows);
      if (rows.length >= out.data.total || out.data.rows.length === 0) break;
    }
    const head = ["Name", "Username", "School", "Level", "Teacher", "Registered", "Last active", "Quests done", "Average best quest score (%)", "Tests", "Average test score (%)", "Minutes (last 30 days)"];
    const body = rows.map(r => [r.name, r.username, r.school, levelLabel(r.level), r.teacher ?? "", manilaWhen(r.registeredAt), r.lastActive ? manilaWhen(r.lastActive) : "", r.quests, r.questAverage ?? "", r.tests, r.testAverage ?? "", r.minutes30]);
    const bytes = await buildXlsx({ name: "Students", rows: [head.map(v => ({ value: v, style: "header" as const })), ...body], widths: head.map((_, i) => (i < 5 ? 26 : 16)) });
    saveFile(`bridging-students-${filter.from}-to-${filter.to}.xlsx`, bytes as BlobPart, XLSX_TYPE);
    setExporting("");
  }
  async function exportQuestions() {
    setExporting("questions"); setMessage("");
    const rows: api.ExportQuestion[] = [];
    for (let offset = 0; ; offset += 2000) {
      const out = await api.exportQuestions(payload, offset);
      if (out.ok === false) { setMessage(out.error); setExporting(""); return; }
      rows.push(...out.data.rows);
      if (rows.length >= out.data.total || out.data.rows.length === 0) break;
    }
    const head = ["Subject", "Level", "Tier", "Topic", "Question", "Correct answer", "Students", "Missed", "Missed (%)"];
    const body = rows.map(r => [subjectName(r.subject), levelLabel(r.level), tierLabel(r.tier), r.topic ?? "", r.question, r.answer, r.answered, r.wrong, r.wrongPercent]);
    const bytes = await buildXlsx({ name: "Questions", rows: [head.map(v => ({ value: v, style: "header" as const })), ...body], widths: [14, 18, 14, 18, 60, 30, 10, 10, 10] });
    saveFile(`bridging-questions-${filter.from}-to-${filter.to}.xlsx`, bytes as BlobPart, XLSX_TYPE);
    setExporting("");
  }

  return (
    <div className="space-y-4">
      <PageTitle title="Monitoring" note="Figures for the students and dates you choose. Each student's first answer to a question is used for most-missed questions.">
        <Button variant="gold" disabled={!!exporting || !!problem} onClick={() => void exportStudents()}>{exporting === "students" ? "Preparing…" : "Export students (Excel)"}</Button>
        <Button variant="gold" disabled={!!exporting || !!problem} onClick={() => void exportQuestions()}>{exporting === "questions" ? "Preparing…" : "Export questions (Excel)"}</Button>
      </PageTitle>
      <Card className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Select label="School" value={filter.school} onChange={v => set({ school: v, teacher: "" })} placeholder="All schools" options={(schools.data ?? []).map(s => ({ value: s.id, label: s.name }))} />
        <Select label="Level" value={filter.level} onChange={v => set({ level: v, topic: "" })} placeholder="All levels" options={LEVELS.map(l => ({ value: l.key, label: l.label }))} />
        <Select label="Teacher" value={filter.teacher} onChange={v => set({ teacher: v })} placeholder="All teachers" options={(teachers.data?.rows ?? []).map(t => ({ value: t.userId, label: `${t.lastName}, ${t.firstName}` }))} />
        <Select label="Subject" value={filter.subject} onChange={v => set({ subject: v, topic: "" })} placeholder="All subjects" options={subjects.map(s => ({ value: s.key, label: s.name }))} />
        <Select label="Topic (most-missed questions)" value={filter.topic} onChange={v => set({ topic: v })} placeholder="All topics" options={topics.map(t => ({ value: t.id, label: filter.subject ? t.name : `${t.name} (${subjectName(t.subject)})` }))} />
        <TextInput label="From" type="date" value={filter.from} onChange={v => set({ from: v })} />
        <TextInput label="To" type="date" value={filter.to} onChange={v => set({ to: v })} />
      </Card>
      <ErrorText>{message || data.error}</ErrorText>
      {!d ? (!data.error && <Card><p className="text-[14px] text-slate-600">Loading…</p></Card>) : (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
            <Stat label="Students" value={d.registered} note={`${d.newStudents} new in these dates`} />
            <Stat label="Active students" value={d.active} note={`${d.answers} answers`} />
            <Stat label="Quests done" value={d.questsDone} note={`average ${dash(d.questAverage, "%")}`} />
            <Stat label="Tests done" value={d.testsHidden ? "—" : d.testsDone} note={d.testsHidden ? "tests are not split by subject" : `average ${dash(d.testAverage, "%")}`} />
            <Stat label="Need help" value={d.helpCount} note="see the list below" />
          </div>
          <Card className="space-y-2">
            <h2 className="text-[16px] font-bold text-[#1e3a5f]">Active students each day</h2>
            <Bars days={d.days.map(x => ({ date: x.date, value: x.active }))} label="Active students on each day" />
          </Card>
          <div className="grid gap-4 lg:grid-cols-2">
            <Card className="space-y-2">
              <h2 className="text-[16px] font-bold text-[#1e3a5f]">Quests by subject</h2>
              {d.subjects.length === 0 ? <p className="text-[14px] text-slate-600">No quest finished in these dates.</p> : (
                <table className="w-full text-left text-[13.5px] text-slate-700"><thead><tr className="text-[12px] uppercase text-slate-500"><th scope="col" className="py-1">Subject</th><th scope="col">Quests done</th><th scope="col">Average best score</th></tr></thead>
                  <tbody>{d.subjects.map(s => <tr key={s.subject} className="border-t border-slate-100"><th scope="row" className="py-1.5 font-bold text-[#1e3a5f]">{subjectName(s.subject)}</th><td>{s.quests}</td><td>{s.average}%</td></tr>)}</tbody></table>
              )}
            </Card>
            <Card className="space-y-2">
              <h2 className="text-[16px] font-bold text-[#1e3a5f]">Post-test against pre-test</h2>
              {d.testsHidden ? <p className="text-[14px] text-slate-600">Tests are not split by subject. Choose "All subjects" to see them.</p> : d.prePost.length === 0 ? <p className="text-[14px] text-slate-600">No student has both a pre-test and a post-test in these dates yet.</p> : (
                <table className="w-full text-left text-[13.5px] text-slate-700"><thead><tr className="text-[12px] uppercase text-slate-500"><th scope="col" className="py-1">Tests</th><th scope="col">Students</th><th scope="col">Pre</th><th scope="col">Post</th><th scope="col">Change</th></tr></thead>
                  <tbody>{d.prePost.map(p => <tr key={p.kind} className="border-t border-slate-100"><th scope="row" className="py-1.5 font-bold capitalize text-[#1e3a5f]">{p.kind}</th><td>{p.pairs}</td><td>{p.pre}%</td><td>{p.post}%</td><td className={p.change >= 0 ? "font-bold text-green-700" : "font-bold text-red-700"}>{p.change > 0 ? "+" : ""}{p.change} points</td></tr>)}</tbody></table>
              )}
              <p className="text-[12px] text-slate-500">Each post-test is compared with the same student's latest earlier pre-test (weekly with weekly, monthly with monthly, within 45 days).</p>
            </Card>
          </div>
          <Card className="space-y-2">
            <h2 className="text-[16px] font-bold text-[#1e3a5f]">Most-missed questions</h2>
            <p className="text-[12.5px] text-slate-500">Questions answered by at least 3 students in these dates. The Excel export lists every question.</p>
            {d.missed.length === 0 && <p className="text-[14px] text-slate-600">Nothing yet.</p>}
            {d.missed.map(m => (
              <div key={m.questionId} className="rounded-xl bg-slate-50 p-3 text-[13.5px] text-slate-700">
                <p className="whitespace-pre-wrap font-bold text-[#1e3a5f]">{m.question}</p>
                <p>Answer: {m.answer}</p>
                <p className="text-slate-500">{subjectName(m.subject)} · {levelLabel(m.level)}{m.topic ? ` · ${m.topic}` : ""} · missed by <b>{m.wrong} of {m.answered}</b> ({m.wrongPercent}%)</p>
              </div>
            ))}
          </Card>
          <div className="space-y-2">
            <h2 className="text-[16px] font-bold text-white">Students who need help ({d.helpCount})</h2>
            <p className="text-[12.5px] text-white/75">{HELP_NOTE}</p>
            <Table heads={["Student", "School", "Teacher", "Quests (30 days)", "Last active", "Why"]} count={d.help.length} empty="Nobody needs help right now.">
              {d.help.map(h => (
                <tr key={h.userId}>
                  <td><button type="button" onClick={() => navigate(`/admin/student/${h.userId}`)} className="font-bold text-[#1e3a5f] underline">{h.name}</button><br /><span className="text-slate-500">{levelLabel(h.level)}</span></td>
                  <td>{h.school}</td><td>{h.teacher ?? "—"}</td>
                  <td>{h.quests ? `${h.quests} · ${h.average}%` : "—"}</td>
                  <td>{h.lastActive ? manilaWhen(h.lastActive) : "Never"}</td>
                  <td className="space-x-1">{h.reasons.map(r => <Badge key={r} tone={r === "low scores" ? "red" : "amber"}>{r}</Badge>)}</td>
                </tr>
              ))}
            </Table>
            {d.helpCount > d.help.length && <p className="text-[12.5px] text-white/75">Showing the first {d.help.length}. Narrow the filters to see others.</p>}
          </div>
        </>
      )}
    </div>
  );
}

/** One student's activity and scores over time. */
export function StudentPage({ subjects }: { subjects: Subject[] }) {
  const { id = "" } = useParams();
  const { data, error } = useLoad(() => api.studentDetail(id), id);
  const subjectName = (key: string) => subjects.find(s => s.key === key)?.name ?? key;
  return (
    <div className="space-y-4">
      <Link to="/admin/monitoring" className="inline-flex items-center gap-1.5 text-[14px] font-bold text-white/80"><ArrowLeft size={16} aria-hidden="true" /> Monitoring</Link>
      <ErrorText>{error}</ErrorText>
      {!data ? (!error && <Card><p className="text-[14px] text-slate-600">Loading…</p></Card>) : (
        <>
          <PageTitle title={data.name} note={`${levelLabel(data.level)} · ${data.school} · ${data.username}`} />
          <Card className="grid gap-2 text-[14px] text-slate-700 sm:grid-cols-2">
            <p>Teacher: <b>{data.teacher ?? "none"}</b></p><p>Status: <b>{data.status}</b></p>
            <p>Registered: <b>{manilaWhen(data.createdAt)}</b></p><p>Last active: <b>{data.lastActive ? manilaWhen(data.lastActive) : "never"}</b></p>
            <p>Time spent, last 30 days: <b>about {data.minutes30} min</b></p>
          </Card>
          <Card className="space-y-2">
            <h2 className="text-[16px] font-bold text-[#1e3a5f]">Answers each day, last 90 days</h2>
            <Bars days={data.days.map(x => ({ date: x.date, value: x.answers }))} label="Answers on each day" />
          </Card>
          <div className="grid gap-4 lg:grid-cols-2">
            <Card className="space-y-2">
              <h2 className="text-[16px] font-bold text-[#1e3a5f]">Daily quests (best score)</h2>
              {data.quests.length === 0 && <p className="text-[14px] text-slate-600">No quest answered yet.</p>}
              {data.quests.map((q, i) => (
                <p key={i} className="flex justify-between gap-2 rounded-xl bg-slate-50 px-3 py-2 text-[13.5px] text-slate-700"><span><b className="text-[#1e3a5f]">{subjectName(q.subject)} · {tierLabel(q.tier)}</b><br />{q.date ? dayName(q.date) : ""} · {q.tries} {q.tries === 1 ? "try" : "tries"}</span><b>{q.correct}/{q.total} · {percent(q.correct, q.total)}%</b></p>
              ))}
            </Card>
            <Card className="space-y-2">
              <h2 className="text-[16px] font-bold text-[#1e3a5f]">Tests</h2>
              {data.tests.length === 0 && <p className="text-[14px] text-slate-600">No test submitted yet.</p>}
              {data.tests.map((t, i) => (
                <p key={i} className="flex justify-between gap-2 rounded-xl bg-slate-50 px-3 py-2 text-[13.5px] text-slate-700"><span><b className="text-[#1e3a5f]">{t.title}</b><br />{testTypeLabel(t.testType)} · {manilaWhen(t.at)}</span><b>{t.correct}/{t.total} · {percent(t.correct, t.total)}%</b></p>
              ))}
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
