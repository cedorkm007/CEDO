// Taking a quest or a test, one question at a time, and reviewing it afterwards. /bridging/play/<try>: reloading the page continues where it was.
import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { ArrowLeft, Check, X } from "lucide-react";
import { Button, Card, ErrorText } from "../ui";
import * as api from "./studentApi";
import { dayName, firstUnanswered, manilaWhen, nextUnanswered, percent } from "./studentLogic";
import { TIER_LABEL, Waiting } from "./parts";

const Question = ({ item }: { item: api.Item }) => (
  <>
    {item.imagePath && <img src={api.pictureUrl(item.imagePath)} alt="Picture for this question" className="mx-auto max-h-64 rounded-xl" />}
    <p className="whitespace-pre-wrap text-[17px] font-bold text-[#1e3a5f]">{item.body}</p>
  </>
);

/** The choices. `shown` = nothing can be changed. When the right answer is known it is green and a wrong pick red; otherwise only the pick is marked. */
function Choices({ item, picked, shown, onPick, disabled }: { item: api.Item; picked: string; shown: boolean; onPick: (key: string) => void; disabled?: boolean }) {
  return (
    <div role="radiogroup" aria-label="Answers" className="space-y-2">
      {item.choices.map(c => {
        const known = shown && item.answer !== undefined;
        const right = known && c.key === item.answer, wrong = known && item.chosen === c.key && c.key !== item.answer;
        const on = shown ? !known && item.chosen === c.key : picked === c.key;
        return (
          <button key={c.key} type="button" role="radio" aria-checked={shown ? item.chosen === c.key : on} disabled={shown || disabled} onClick={() => onPick(c.key)}
            className={`flex w-full items-start gap-2.5 rounded-xl border-2 px-3.5 py-3 text-left text-[15.5px] text-slate-800 ${right ? "border-green-500 bg-green-50" : wrong ? "border-red-400 bg-red-50" : on ? "border-[#1e3a5f] bg-amber-50" : "border-slate-200 enabled:hover:border-[#f4c430]"}`}>
            <b className="text-[#1e3a5f]">{c.key}.</b>
            <span className="min-w-0 flex-1 whitespace-pre-wrap">{c.text}</span>
            {right && <Check size={20} className="shrink-0 text-green-600" aria-label="Correct answer" />}
            {wrong && <X size={20} className="shrink-0 text-red-600" aria-label="Your answer, not correct" />}
          </button>
        );
      })}
    </div>
  );
}

const Explanation = ({ item }: { item: api.Item }) => (
  <div role="status" className={`rounded-xl p-3.5 ${item.isCorrect ? "bg-green-50" : "bg-amber-50"}`}>
    <p className={`text-[15px] font-bold ${item.isCorrect ? "text-green-800" : "text-[#1e3a5f]"}`}>{item.isCorrect ? "Correct!" : item.chosen ? `Not quite. The answer is ${item.answer}.` : `Not answered. The answer is ${item.answer}.`}</p>
    <p className="whitespace-pre-wrap text-[14.5px] text-slate-700">{item.explanation}</p>
  </div>
);

export function Play({ subjectName }: { subjectName: (key: string | null) => string }) {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const [data, setData] = useState<api.Attempt | null>(null);
  const [error, setError] = useState("");
  const [at, setAt] = useState(0);
  const [picked, setPicked] = useState("");
  const [busy, setBusy] = useState(false);
  const [summary, setSummary] = useState(false);      // quest: the score and review after the last question
  const [asking, setAsking] = useState(false);        // test: "submit now?"
  const top = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    const out = await api.attempt(id);
    if (out.ok === false) { setError(out.error); return; }
    setError(""); setData(out.data);
    setAt(firstUnanswered(out.data.items)); setPicked(""); setSummary(out.data.finished); setAsking(false);
  }, [id]);
  useEffect(() => { setData(null); void load(); }, [load]);
  useEffect(() => { top.current?.scrollIntoView(); }, [at, summary]);

  if (!data) {
    return <div className="space-y-4"><Waiting error={error} retry={() => void load()} />{error && <Button variant="gold" className="w-full" onClick={() => navigate("/home")}>Back to Home</Button>}</div>;
  }
  const quest = data.kind === "quest";
  const back = quest ? (data.subject && data.open ? `/quest/${data.subject}` : "/home") : "/tests";
  const title = quest ? `${subjectName(data.subject)} · ${TIER_LABEL[data.tier ?? ""] ?? ""}` : data.title;
  const header = (
    <div ref={top}>
      <Link to={back} className="inline-flex items-center gap-1.5 text-[14px] font-bold text-white/80"><ArrowLeft size={16} aria-hidden="true" /> Back</Link>
      <h1 className="text-xl font-bold text-[#f4c430]">{title}</h1>
      <p className="text-[13px] text-white/70">{quest && data.date ? dayName(data.date) : data.closesAt && !data.finished ? `Submit before ${manilaWhen(data.closesAt)}` : ""}</p>
    </div>
  );

  async function again() {
    setBusy(true);
    const out = await api.start(data!.setId!);
    setBusy(false);
    if (out.ok === false) { setError(out.error); return; }
    navigate(`/play/${out.data}`, { replace: true });
  }

  // ── score and review ──
  if (data.finished && (summary || !quest)) {
    const correct = data.correct ?? 0;
    return (
      <div className="space-y-4">
        {header}
        <Card className="text-center">
          <p className="text-[14px] text-slate-600">{quest ? "Quest complete" : "Test submitted"}</p>
          <p className="text-4xl font-bold text-[#1e3a5f]">{correct}/{data.total}</p>
          <p className="text-[15px] font-bold text-slate-600">{percent(correct, data.total)}%</p>
          {quest && data.open && <p className="mt-1 text-[13px] text-slate-500">You can try again today. Your best score counts.</p>}
          {!data.revealed && <p className="mt-2 rounded-xl bg-amber-50 px-3 py-2 text-[13.5px] text-slate-700">The correct answers and explanations appear {data.answersAt ? <>after the test closes, <b>{manilaWhen(data.answersAt)}</b></> : "after the test closes"}.</p>}
        </Card>
        <ErrorText>{error}</ErrorText>
        <div className="flex flex-wrap gap-2">
          {quest && data.open && data.setId && <Button variant="gold" disabled={busy} onClick={() => void again()}>Try again</Button>}
          <Button variant="ghost" onClick={() => navigate(back)}>Done</Button>
        </div>
        <h2 className="text-[15px] font-bold text-white">{data.revealed ? "Review" : "Your answers"}</h2>
        {data.items.map((item, i) => (
          <Card key={item.position} className="space-y-3">
            <p className="text-[12px] font-bold uppercase text-slate-500">Question {i + 1} of {data.total}</p>
            <Question item={item} />
            <Choices item={item} picked="" shown onPick={() => {}} />
            {item.answer !== undefined ? <Explanation item={item} /> : !item.chosen && <p className="text-[13.5px] text-slate-500">You did not answer this one.</p>}
          </Card>
        ))}
      </div>
    );
  }

  const item = data.items[at];
  const answered = data.items.filter(i => i.chosen).length;
  const patch = (change: Partial<api.Item>) => setData(d => (d ? { ...d, items: d.items.map((x, i) => (i === at ? { ...x, ...change } : x)) } : d));

  async function check() {                      // quest: one final answer, then the result and explanation
    setBusy(true); setError("");
    const out = await api.answer(data!.id, item.position, picked);
    setBusy(false);
    if (out.ok === false) { if (/closed|finished/.test(out.error)) await load(); setError(out.error); return; }
    patch({ chosen: out.data.chosen, answer: out.data.answer, explanation: out.data.explanation, isCorrect: out.data.isCorrect });
    setData(d => (d ? { ...d, finished: !!out.data.finished, correct: out.data.correct ?? d.correct } : d));
  }
  async function choose(key: string) {          // test: saved at once, can be changed until submitted
    const before = item.chosen;
    patch({ chosen: key }); setBusy(true); setError("");
    const out = await api.answer(data!.id, item.position, key);
    setBusy(false);
    if (out.ok === false) {
      if (/closed|finished/.test(out.error)) await load(); else patch({ chosen: before });
      setError(`${out.error} Your answer was not saved.`);
    }
  }
  async function send() {
    setBusy(true); setError("");
    const out = await api.submit(data!.id);
    setBusy(false);
    if (out.ok === false) { setError(out.error); setAsking(false); if (/closed/.test(out.error)) await load(); return; }
    await load();
  }
  const shown = quest && item.answer !== undefined;
  const next = nextUnanswered(data.items, at);
  const goTo = (i: number) => { setAt(i); setPicked(""); setError(""); };

  return (
    <div className="space-y-4">
      {header}
      <div role="progressbar" aria-label="Questions answered" aria-valuemin={0} aria-valuemax={data.total} aria-valuenow={answered} className="h-2.5 overflow-hidden rounded-full bg-white/20">
        <div className="h-full rounded-full bg-[#f4c430] transition-all" style={{ width: `${percent(answered, data.total)}%` }} />
      </div>
      <Card className="space-y-4">
        <p className="text-[12px] font-bold uppercase text-slate-500">Question {at + 1} of {data.total}</p>
        <Question item={item} />
        <Choices item={item} picked={quest ? picked : item.chosen ?? ""} shown={shown} disabled={busy} onPick={key => (quest ? setPicked(key) : void choose(key))} />
        {shown && <Explanation item={item} />}
        <ErrorText>{error}</ErrorText>
        {quest ? (
          shown
            ? <Button className="w-full" onClick={() => (next < 0 ? setSummary(true) : goTo(next))}>{next < 0 ? "See my score" : "Next question"}</Button>
            : <Button className="w-full" variant="gold" disabled={!picked || busy} onClick={() => void check()}>{busy ? "Checking…" : "Check answer"}</Button>
        ) : (
          <div className="flex items-center justify-between gap-2">
            <Button variant="ghost" disabled={at === 0} onClick={() => goTo(at - 1)}>Previous</Button>
            <span role="status" className="text-[12.5px] text-slate-500">{busy ? "Saving…" : item.chosen ? "Saved" : ""}</span>
            <Button variant="ghost" disabled={at + 1 >= data.total} onClick={() => goTo(at + 1)}>Next</Button>
          </div>
        )}
      </Card>
      {!quest && (
        <Card className="space-y-3">
          <div className="flex flex-wrap gap-1.5" aria-label="Go to a question">
            {data.items.map((x, i) => (
              <button key={x.position} type="button" onClick={() => goTo(i)} aria-label={`Question ${i + 1}${x.chosen ? ", answered" : ", not answered"}`} aria-current={i === at}
                className={`h-9 w-9 rounded-lg text-[13px] font-bold ${x.chosen ? "bg-[#1e3a5f] text-white" : "border border-slate-300 text-slate-600"} ${i === at ? "ring-2 ring-[#f4c430]" : ""}`}>{i + 1}</button>
            ))}
          </div>
          {asking ? (
            <div className="space-y-2">
              <p className="text-[14.5px] text-slate-700">{answered < data.total ? <b>{data.total - answered} question(s) have no answer. </b> : null}Submit your test now? You cannot change it afterwards.</p>
              <div className="flex gap-2">
                <Button variant="ghost" className="flex-1" onClick={() => setAsking(false)}>Not yet</Button>
                <Button className="flex-1" disabled={busy} onClick={() => void send()}>{busy ? "Submitting…" : "Submit"}</Button>
              </div>
            </div>
          ) : <Button className="w-full" variant="gold" disabled={busy} onClick={() => setAsking(true)}>Submit test ({answered} of {data.total} answered)</Button>}
        </Card>
      )}
    </div>
  );
}
