// Quest sets (subject, level, day, tier; open only on their date) and weekly / monthly pre- and post-tests (opening and closing times).
import { useState } from "react";
import { LEVELS, levelLabel } from "../logic";
import { Button, Card, ErrorText, OkText, Select, TextInput } from "../ui";
import * as api from "./adminApi";
import { fromLocalInput, scheduleState, showDay, showWhen, TEST_TYPES, testTypeLabel, tierLabel, TIERS, toLocalInput, type Subject } from "./adminLogic";
import { Badge, Confirm, Modal, PageTitle, Small, Table, useLoad } from "./parts";

const levelOptions = LEVELS.map(l => ({ value: l.key, label: l.label }));

interface Draft { id?: string; kind: "quest" | "test"; subject: string; level: string; tier: string; setLabel: string; testType: string; title: string; date: string; opens: string; closes: string; status: "draft" | "published"; questionIds: string[] }

function Editor({ start, subjects, onClose, onSaved }: { start: Draft; subjects: Subject[]; onClose: () => void; onSaved: (message: string) => void }) {
  const [d, setD] = useState(start);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState("");
  const set = (patch: Partial<Draft>) => { setD(v => ({ ...v, ...patch })); setError(""); };
  const quest = d.kind === "quest";
  const ready = quest ? !!(d.subject && d.level && d.tier) : !!d.level;
  // the questions that may go into it: a quest keeps to its subject, level and tier; a test to its level
  const filter = quest ? { subject: d.subject, level: d.level, tier: d.tier } : { level: d.level, subject: d.subject };
  const bank = useLoad(() => (ready ? api.questions(filter, 500, 0) : Promise.resolve({ ok: true as const, data: { total: 0, rows: [] as api.Question[], topics: [] as api.Topic[] } })), JSON.stringify([ready, filter]));
  const rows = (bank.data?.rows ?? []).filter(q => q.body.toLowerCase().includes(search.trim().toLowerCase()));
  const drafts = (bank.data?.rows ?? []).filter(q => d.questionIds.includes(q.id) && q.status !== "published");
  const change = (patch: Partial<Draft>) => set({ ...patch, questionIds: [] });   // a different subject, level or tier means different questions

  async function save(status: "draft" | "published") {
    setBusy(true);
    const out = await api.saveSet({
      id: d.id, kind: d.kind, subject: d.subject, level: d.level, tier: d.tier, setLabel: d.setLabel, testType: d.testType, title: d.title,
      date: d.date, opensAt: fromLocalInput(d.opens), closesAt: fromLocalInput(d.closes), status, questionIds: d.questionIds,
    });
    setBusy(false);
    if (out.ok === false) { setError(out.error); return; }
    onSaved(status !== "published" ? "Saved as a draft." : quest ? `Published. Students can take it on ${showDay(d.date)} only (from Phase 3).` : "Published. Students can take it between its opening and closing times (from Phase 3).");
  }

  async function publishDrafts() {
    const out = await api.setQuestionStatus(drafts.map(q => q.id), "published");
    if (out.ok === false) setError(out.error); else { setError(""); void bank.reload(); }
  }

  return (
    <Modal title={`${d.id ? "Edit" : "New"} ${quest ? "quest set" : "test"}`} onClose={onClose} wide>
      <div className="grid gap-3 sm:grid-cols-2">
        <Select label={quest ? "Subject" : "Subject (only to narrow the list)"} value={d.subject} onChange={v => (quest ? change({ subject: v }) : set({ subject: v }))} placeholder={quest ? "Choose" : "All subjects"} options={subjects.map(s => ({ value: s.key, label: s.name }))} />
        <Select label="Level" value={d.level} onChange={v => change({ level: v })} placeholder="Choose" options={levelOptions} />
        {quest ? <>
          <Select label="Tier" value={d.tier} onChange={v => change({ tier: v })} placeholder="Choose" options={TIERS.map(t => ({ value: t.key, label: t.label }))} />
          <TextInput label="Day or set name" value={d.setLabel} maxLength={60} onChange={v => set({ setLabel: v })} placeholder="Day 1" />
        </> : <>
          <Select label="Kind of test" value={d.testType} onChange={v => set({ testType: v })} placeholder="Choose" options={TEST_TYPES.map(t => ({ value: t.key, label: t.label }))} />
          <TextInput label="Title" value={d.title} maxLength={160} onChange={v => set({ title: v })} placeholder="Week 1 pre-test" />
        </>}
        {quest
          ? <TextInput label="Date of the quest" type="date" value={d.date} onChange={v => set({ date: v })} hint="Open only that day, midnight to midnight (Philippine time)." />
          : <>
            <TextInput label="Opens (empty: as soon as published)" type="datetime-local" value={d.opens} onChange={v => set({ opens: v })} />
            <TextInput label="Closes" type="datetime-local" value={d.closes} onChange={v => set({ closes: v })} hint="Needed to publish. Students see the answers after this time." />
          </>}
      </div>
      <div className="space-y-2">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <p className="text-[13px] font-bold text-[#1e3a5f]">Questions — {d.questionIds.length} chosen (asked in the order you tick them)</p>
          {rows.length > 0 && <Small onClick={() => set({ questionIds: [...d.questionIds, ...rows.filter(q => !d.questionIds.includes(q.id)).map(q => q.id)] })}>Tick all shown</Small>}
        </div>
        {!ready ? <p className="text-[13.5px] text-slate-500">{quest ? "Choose the subject, level and tier first." : "Choose the level first."}</p> : <>
          <TextInput label="Find a question" value={search} onChange={setSearch} />
          <ul className="max-h-64 divide-y divide-slate-100 overflow-y-auto rounded-xl border border-slate-200">
            {rows.length === 0 && <li className="px-3 py-3 text-[13.5px] text-slate-500">{bank.loading ? "Loading…" : "No questions match. Add them in the Question bank first."}</li>}
            {rows.map(q => {
              const at = d.questionIds.indexOf(q.id);
              return (
                <li key={q.id}>
                  <label className="flex items-start gap-2 px-3 py-2 text-[14px] hover:bg-amber-50">
                    <input type="checkbox" checked={at >= 0} onChange={e => set({ questionIds: e.target.checked ? [...d.questionIds, q.id] : d.questionIds.filter(x => x !== q.id) })} className="mt-1 h-4 w-4 accent-[#1e3a5f]" />
                    <span className="min-w-0 flex-1">{at >= 0 && <b className="text-[#1e3a5f]">{at + 1}. </b>}{q.body}{!quest && <span className="text-slate-500"> · {tierLabel(q.tier)}</span>}</span>
                    {q.status !== "published" && <Badge tone="grey">Draft</Badge>}
                  </label>
                </li>
              );
            })}
          </ul>
        </>}
        {drafts.length > 0 && <p className="text-[13px] text-amber-900">{drafts.length} chosen question(s) are still drafts. <button type="button" className="font-bold underline" onClick={() => void publishDrafts()}>Publish them now</button></p>}
      </div>
      <ErrorText>{error}</ErrorText>
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="ghost" disabled={busy} onClick={() => void save("draft")}>{start.status === "published" ? "Save and unpublish" : "Save as draft"}</Button>
        <Button disabled={busy} onClick={() => void save("published")}>Save and publish</Button>
      </div>
    </Modal>
  );
}

export function Schedules({ subjects }: { subjects: Subject[] }) {
  const [kind, setKind] = useState<"quest" | "test">("quest");
  const [level, setLevel] = useState("");
  const [edit, setEdit] = useState<Draft | null>(null);
  const [remove, setRemove] = useState<api.QuestSet | null>(null);
  const [ok, setOk] = useState("");
  const [ticked, setTicked] = useState<string[]>([]);
  const [publishing, setPublishing] = useState(false);
  const [left, setLeft] = useState<string[]>([]);       // sets the bulk publish could not publish, and why
  const list = useLoad(() => api.sets(kind, level), `${kind} ${level}`);
  const rows = (list.data ?? []).filter(s => s.kind === kind);
  const subjectName = (key: string | null) => subjects.find(s => s.key === key)?.name ?? "";
  const name = (s: api.QuestSet) => (s.kind === "quest" ? `${subjectName(s.subject)} · ${s.setLabel} · ${tierLabel(s.tier)}` : s.title || testTypeLabel(s.testType));
  const draftOf = (s: api.QuestSet): Draft => ({ id: s.id, kind: s.kind, subject: s.subject ?? "", level: s.level, tier: s.tier ?? "", setLabel: s.setLabel ?? "", testType: s.testType ?? "", title: s.title,
    date: s.date ?? "", opens: toLocalInput(s.opensAt), closes: toLocalInput(s.closesAt), status: s.status, questionIds: s.questionIds });
  const quests = kind === "quest";
  const chosen = rows.filter(s => ticked.includes(s.id));
  const clear = () => { setTicked([]); setLeft([]); setOk(""); };
  async function publishTicked(): Promise<string> {
    const out = await api.publishSets(chosen.map(s => s.id));
    if (out.ok === false) return out.error;
    setOk(`${out.data.sets} quest set(s) and ${out.data.questions} question(s) published.${out.data.skipped.length ? ` ${out.data.skipped.length} left out (see below).` : ""}`);
    setLeft(out.data.skipped.map(k => { const s = rows.find(r => r.id === k.id); return `${s ? `${name(s)}, ${levelLabel(s.level)}` : "A set"}: ${k.reason}`; }));
    setTicked([]);
    void list.reload();
    return "";
  }
  const fresh = (): Draft => ({ kind, subject: "", level, tier: "", setLabel: "", testType: "", title: "", date: "", opens: "", closes: "", status: "draft", questionIds: [] });
  const tab = (k: "quest" | "test", label: string) => (
    <button type="button" aria-pressed={kind === k} onClick={() => { setKind(k); clear(); }} className={`min-h-11 rounded-xl px-4 text-[14px] font-bold ${kind === k ? "bg-[#f4c430] text-[#1e3a5f]" : "bg-white/15 text-white"}`}>{label}</button>
  );
  return (
    <div className="space-y-4">
      <PageTitle title="Schedules" note="A daily quest is open only on its date. A test is open between its opening and closing times (your device's time).">
        <Button variant="gold" onClick={() => setEdit(fresh())}>{kind === "quest" ? "New quest set" : "New test"}</Button>
      </PageTitle>
      <div className="flex gap-2">{tab("quest", "Daily quests")}{tab("test", "Tests")}</div>
      <Card><Select label="Level" value={level} onChange={v => { setLevel(v); clear(); }} placeholder="All levels" options={levelOptions} /></Card>
      <ErrorText>{list.error}</ErrorText>
      <OkText>{ok}</OkText>
      {left.length > 0 && <Card><p className="text-[14px] font-bold text-[#1e3a5f]">Not published</p><ul className="list-disc pl-5 text-[13.5px] text-slate-700">{left.map((t, i) => <li key={i}>{t}</li>)}</ul></Card>}
      {quests && rows.length > 0 && (
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="gold" disabled={chosen.length === 0} onClick={() => { setOk(""); setLeft([]); setPublishing(true); }}>Publish ticked ({chosen.length})</Button>
          <p className="text-[13px] text-white/75">Tick the quest sets you have checked. Their draft questions are published with them.</p>
        </div>
      )}
      <Table heads={[...(quests ? [<input key="all" type="checkbox" aria-label="Tick all shown" checked={rows.length > 0 && chosen.length === rows.length} onChange={e => setTicked(e.target.checked ? rows.slice(0, 500).map(s => s.id) : [])} className="h-4 w-4" />] : []),
        kind === "quest" ? "Quest set" : "Test", "Level", "Questions", kind === "quest" ? "Date" : "Opens – closes", "Now", "Actions"]} count={rows.length} empty={list.loading ? "Loading…" : "Nothing here yet."}>
        {rows.map(s => {
          const state = scheduleState(s);
          return (
            <tr key={s.id}>
              {quests && <td><input type="checkbox" aria-label={`Tick ${name(s)}, ${levelLabel(s.level)}`} checked={ticked.includes(s.id)} onChange={e => setTicked(t => (e.target.checked ? [...t, s.id] : t.filter(x => x !== s.id)))} className="h-4 w-4" /></td>}
              <td className="font-bold text-[#1e3a5f]">{name(s)}{s.kind === "test" && s.title && <><br /><span className="font-normal text-slate-500">{testTypeLabel(s.testType)}</span></>}</td>
              <td>{levelLabel(s.level)}</td>
              <td>{s.questionIds.length}{s.drafts > 0 && <><br /><span className="text-amber-800">{s.drafts} draft</span></>}</td>
              <td>{s.kind === "quest" ? showDay(s.date) || "Not set" : <>{showWhen(s.opensAt) || "When published"}<br />{showWhen(s.closesAt) || "No closing date"}</>}</td>
              <td><Badge tone={state === "Open now" ? "green" : state === "Not open yet" ? "amber" : state === "No date" ? "red" : "grey"}>{state}</Badge></td>
              <td>
                <div className="flex flex-wrap gap-1.5">
                  <Small onClick={() => { setOk(""); setEdit(draftOf(s)); }}>Edit</Small>
                  {s.status === "draft" && <Small tone="danger" onClick={() => setRemove(s)}>Delete</Small>}
                </div>
              </td>
            </tr>
          );
        })}
      </Table>
      {publishing && (
        <Confirm title={`Publish ${chosen.length} quest set(s)?`} yes="Publish" run={publishTicked} onClose={() => setPublishing(false)}>
          Their draft questions are published too, and students will see each quest on its date. Sets with no date, no questions or a date that has passed are left out and listed.
        </Confirm>
      )}
      {edit && <Editor start={edit} subjects={subjects} onClose={() => setEdit(null)} onSaved={message => { setEdit(null); setOk(message); void list.reload(); }} />}
      {remove && (
        <Confirm title="Delete this draft?" yes="Delete" danger onClose={() => setRemove(null)}
          run={async () => { const out = await api.deleteSet(remove.id); if (out.ok === false) return out.error; void list.reload(); return ""; }}>
          "{name(remove)}" ({levelLabel(remove.level)}) is removed. Its questions stay in the question bank.
        </Confirm>
      )}
    </div>
  );
}
