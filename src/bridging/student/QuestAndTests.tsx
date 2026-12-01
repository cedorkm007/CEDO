// Quest: today's quests by subject and tier. Tests: open, coming and past tests.
import { useState } from "react";
import { Link, Navigate, useNavigate, useParams } from "react-router";
import { ArrowLeft } from "lucide-react";
import type { Options } from "../api";
import { Button, Card, ErrorText } from "../ui";
import * as api from "./studentApi";
import { manilaWhen, percent, questButton } from "./studentLogic";
import { Heading, SUBJECT_LOOK, TIER_LABEL, useFetch, Waiting } from "./parts";

/** Starts (or continues) a quest or test and opens it. */
function useStart(reload: () => Promise<void>) {
  const navigate = useNavigate();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  async function go(setId: string) {
    setBusy(setId); setError("");
    const out = await api.start(setId);
    setBusy("");
    if (out.ok === false) { setError(out.error); void reload(); return; }
    navigate(`/play/${out.data}`);
  }
  return { busy, error, go };
}

export function Quest({ options }: { options: Options }) {
  const { subject } = useParams();
  const { data, error, reload } = useFetch(api.home, "quest");
  const begin = useStart(reload);
  if (subject && !options.subjects.some(s => s.key === subject)) return <Navigate to="/quest" replace />;

  if (!subject) {
    return (
      <div className="space-y-4">
        <Heading note="Daily quests are open only on their day. Try them as often as you like: your best score counts.">Quest</Heading>
        {!data ? <Waiting error={error} retry={() => void reload()} /> : (
          <div className="grid grid-cols-2 gap-3">
            {options.subjects.map(s => {
              const quests = data.quests.filter(q => q.subject === s.key), done = quests.filter(q => q.tries > 0).length;
              const look = SUBJECT_LOOK[s.key], Icon = look?.icon;
              return (
                <Link key={s.key} to={`/quest/${s.key}`} className={`flex flex-col items-center gap-2 rounded-2xl bg-gradient-to-br p-5 text-white shadow-lg ${look?.color}`}>
                  {Icon && <Icon size={30} aria-hidden="true" />}
                  <span className="text-[15px] font-bold">{s.name}</span>
                  <span className="rounded-full bg-white/25 px-2.5 py-0.5 text-[12px] font-bold">{quests.length === 0 ? "None today" : `${done} of ${quests.length} done`}</span>
                </Link>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  const quests = data?.quests.filter(q => q.subject === subject) ?? [];
  return (
    <div className="space-y-4">
      <Link to="/quest" className="inline-flex items-center gap-1.5 text-[14px] font-bold text-white/80"><ArrowLeft size={16} aria-hidden="true" /> All subjects</Link>
      <Heading note="Open until midnight tonight.">{options.subjects.find(s => s.key === subject)?.name}</Heading>
      <ErrorText>{begin.error}</ErrorText>
      {!data ? <Waiting error={error} retry={() => void reload()} /> : quests.length === 0 ? <Card><p className="text-[14.5px] text-slate-600">No quest for this subject today.</p></Card> : (
        quests.map(q => (
          <Card key={q.setId} className="flex flex-wrap items-center gap-3">
            <div className="min-w-0 flex-1">
              <h2 className="text-[17px] font-bold text-[#1e3a5f]">{TIER_LABEL[q.tier]}</h2>
              <p className="text-[13.5px] text-slate-600">{q.questions} question{q.questions === 1 ? "" : "s"}{q.tries > 0 ? ` · tried ${q.tries} time${q.tries === 1 ? "" : "s"}` : ""}</p>
              {q.best && <p className="text-[13.5px] font-bold text-green-700">Best: {q.best.correct}/{q.best.total} ({percent(q.best.correct, q.best.total)}%)</p>}
            </div>
            <Button variant={q.tries > 0 && !q.resume ? "ghost" : "gold"} disabled={!!begin.busy} onClick={() => void begin.go(q.setId)}>{begin.busy === q.setId ? "Opening…" : questButton(q)}</Button>
          </Card>
        ))
      )}
    </div>
  );
}

export function Tests() {
  const { data, error, reload } = useFetch(api.tests, "tests");
  const begin = useStart(reload);
  const section = (title: string, list: api.TestListing[]) => list.length > 0 && (
    <section className="space-y-3">
      <h2 className="text-[15px] font-bold text-white">{title}</h2>
      {list.map((t, i) => (
        <Card key={t.setId ?? t.attempt?.id ?? i} className="flex flex-wrap items-center gap-3">
          <div className="min-w-0 flex-1">
            <h3 className="text-[16px] font-bold text-[#1e3a5f]">{t.title}</h3>
            <p className="text-[13.5px] text-slate-600">{t.questions} question{t.questions === 1 ? "" : "s"}
              {t.state === "upcoming" && t.opensAt ? ` · opens ${manilaWhen(t.opensAt)}` : ""}
              {t.state === "open" && t.closesAt ? ` · until ${manilaWhen(t.closesAt)}` : ""}</p>
            {t.attempt?.finished && <p className="text-[13.5px] font-bold text-green-700">Your score: {t.attempt.correct}/{t.attempt.total} ({percent(t.attempt.correct ?? 0, t.attempt.total)}%)</p>}
            {t.attempt?.finished && t.state === "open" && <p className="text-[12.5px] text-slate-500">Answers appear after it closes.</p>}
          </div>
          {t.attempt?.finished
            ? <Link to={`/play/${t.attempt.id}`} className="min-h-11 rounded-xl border border-[#1e3a5f]/25 px-4 py-2.5 text-[15px] font-bold text-[#1e3a5f]">Review</Link>
            : t.state === "open" && t.setId
              ? <Button variant="gold" disabled={!!begin.busy} onClick={() => void begin.go(t.setId!)}>{t.attempt ? "Continue" : "Start"}</Button>
              : <span className="text-[13px] font-bold text-slate-500">{t.state === "upcoming" ? "Not open yet" : "Missed"}</span>}
        </Card>
      ))}
    </section>
  );
  return (
    <div className="space-y-4">
      <Heading note="Each test is taken once. Your score shows when you submit; the correct answers appear after the test closes.">Tests</Heading>
      <ErrorText>{begin.error}</ErrorText>
      {!data ? <Waiting error={error} retry={() => void reload()} /> : data.length === 0 ? <Card><p className="text-[14.5px] text-slate-600">No tests yet. Weekly and monthly tests appear here when CEDO schedules them.</p></Card> : (
        <>
          {section("Open now", data.filter(t => t.state === "open" && !t.attempt?.finished))}
          {section("Coming", data.filter(t => t.state === "upcoming" && !t.attempt?.finished))}
          {section("Done and past", data.filter(t => t.state === "closed" || t.attempt?.finished))}
        </>
      )}
    </div>
  );
}
