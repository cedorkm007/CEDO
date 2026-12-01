// The student's Home: greeting, open tests, announcements, today's quests, this month and progress.
import { Link } from "react-router";
import { ChevronRight, ClipboardList } from "lucide-react";
import type { Me, Options } from "../api";
import { levelLabel, teacherStatusLabel } from "../logic";
import { Card } from "../ui";
import { Announcements } from "../pages/Screens";
import * as api from "./studentApi";
import { dayName, manilaWhen, monthGrid, monthName, percent } from "./studentLogic";
import { SUBJECT_LOOK, TIER_LABEL, useFetch, Waiting } from "./parts";

const DAY_LOOK = { none: "text-slate-400", all: "bg-[#f4c430] font-bold text-[#1e3a5f]", some: "border-2 border-[#f4c430] font-bold text-[#1e3a5f]", missed: "bg-slate-100 text-slate-500", todo: "border-2 border-dashed border-[#1e3a5f]/40 text-[#1e3a5f]" };

function Month({ data }: { data: api.HomeData }) {
  return (
    <Card>
      <h2 className="mb-2 text-center text-[15px] font-bold text-[#1e3a5f]">{monthName(data.today)}</h2>
      <table className="w-full table-fixed text-center text-[13px]">
        <thead><tr className="text-[11px] text-slate-500">{["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"].map(d => <th key={d} scope="col" className="pb-1 font-bold">{d}</th>)}</tr></thead>
        <tbody>
          {monthGrid(data.today, data.month).map((week, i) => (
            <tr key={i}>
              {week.map((c, j) => (
                <td key={j} className="p-0.5">
                  {c && <span title={c.state === "all" ? "All quests done" : c.state === "some" ? "Some quests done" : c.state === "missed" ? "Missed" : c.state === "todo" ? "Quests today" : undefined}
                    className={`mx-auto flex h-8 w-8 items-center justify-center rounded-lg ${DAY_LOOK[c.state]} ${c.today ? "ring-2 ring-[#1e3a5f] ring-offset-1" : ""}`}>{c.day}</span>}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-2 text-center text-[12px] text-slate-500">Gold: all done · Gold edge: some done · Grey: missed</p>
    </Card>
  );
}

export function Home({ me, options }: { me: Me; options: Options }) {
  const { data, error, reload } = useFetch(api.home, "home");
  const name = (key: string) => options.subjects.find(s => s.key === key)?.name ?? key;
  const subjects = data ? options.subjects.filter(s => data.quests.some(q => q.subject === s.key)) : [];
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold text-white">Maayong adlaw, {me.firstName}!</h1>
        <p className="text-[14px] text-white/70">{levelLabel(me.level)} · {me.schoolName}</p>
        {data && <p className="text-[13px] text-white/60">{dayName(data.today)}</p>}
      </div>
      {me.teacher && <Card><p className="text-[14px] text-slate-700">Teacher: <span className="font-bold text-[#1e3a5f]">{me.teacher.name}</span> — {teacherStatusLabel(me.teacher.status)}</p></Card>}
      {data?.tests.map(t => (
        <Link key={t.setId} to="/tests" className="flex items-center gap-3 rounded-2xl bg-[#f4c430] p-4 text-[#1e3a5f] shadow-lg">
          <ClipboardList size={24} aria-hidden="true" />
          <span className="min-w-0 flex-1"><span className="block text-[15px] font-bold">{t.title} is open</span>{t.closesAt && <span className="text-[12.5px]">Until {manilaWhen(t.closesAt)}</span>}</span>
          <ChevronRight size={20} aria-hidden="true" />
        </Link>
      ))}
      <Announcements />
      {!data ? <Waiting error={error} retry={() => void reload()} /> : (
        <>
          <Card className="space-y-2">
            <h2 className="text-[16px] font-bold text-[#1e3a5f]">Today's quests</h2>
            {subjects.length === 0 && <p className="text-[14px] text-slate-600">No quests today. Check again tomorrow.</p>}
            {subjects.map(s => {
              const quests = data.quests.filter(q => q.subject === s.key), done = quests.filter(q => q.tries > 0).length;
              const Icon = SUBJECT_LOOK[s.key]?.icon;
              return (
                <Link key={s.key} to={`/quest/${s.key}`} className="flex items-center gap-3 rounded-xl border border-slate-200 p-3 hover:border-[#f4c430]">
                  <span className={`flex h-10 w-10 items-center justify-center rounded-lg bg-gradient-to-br text-white ${SUBJECT_LOOK[s.key]?.color}`}>{Icon && <Icon size={20} aria-hidden="true" />}</span>
                  <span className="flex-1 text-[14.5px] font-bold text-[#1e3a5f]">{s.name}</span>
                  <span className={`text-[13px] font-bold ${done === quests.length ? "text-green-700" : "text-slate-500"}`}>{done} of {quests.length} done</span>
                  <ChevronRight size={18} className="text-slate-400" aria-hidden="true" />
                </Link>
              );
            })}
          </Card>
          <Month data={data} />
          <Card className="space-y-3">
            <h2 className="text-[16px] font-bold text-[#1e3a5f]">My progress</h2>
            {data.subjects.length === 0 && <p className="text-[14px] text-slate-600">Your scores appear here after your first quest.</p>}
            {data.subjects.map(s => (
              <div key={s.subject}>
                <p className="flex justify-between text-[13.5px] text-slate-700"><span className="font-bold text-[#1e3a5f]">{name(s.subject)}</span><span>{s.average}% average of best scores · {s.quests} quest{s.quests === 1 ? "" : "s"}</span></p>
                <div role="progressbar" aria-valuenow={s.average} aria-valuemin={0} aria-valuemax={100} aria-label={`${name(s.subject)} average`} className="mt-1 h-2.5 overflow-hidden rounded-full bg-slate-200">
                  <div className="h-full rounded-full bg-[#f4c430]" style={{ width: `${s.average}%` }} />
                </div>
              </div>
            ))}
          </Card>
          {data.recent.length > 0 && (
            <Card className="space-y-2">
              <h2 className="text-[16px] font-bold text-[#1e3a5f]">My latest results</h2>
              {data.recent.map(r => (
                <Link key={r.attemptId} to={`/play/${r.attemptId}`} className="flex items-center gap-2 rounded-xl bg-slate-50 px-3 py-2 hover:bg-amber-50">
                  <span className="min-w-0 flex-1 text-[13.5px] text-slate-700"><span className="font-bold text-[#1e3a5f]">{name(r.subject)} · {TIER_LABEL[r.tier]}</span><br />{dayName(r.date)}</span>
                  <span className="text-[14px] font-bold text-[#1e3a5f]">{r.correct}/{r.total} · {percent(r.correct, r.total)}%</span>
                  <ChevronRight size={16} className="text-slate-400" aria-hidden="true" />
                </Link>
              ))}
            </Card>
          )}
        </>
      )}
    </div>
  );
}
