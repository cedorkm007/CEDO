// The question bank: filters, add / edit / duplicate / delete, preview as a student, publish and unpublish.
import { useRef, useState } from "react";
import { LEVELS, levelLabel } from "../logic";
import { Button, Card, ErrorText, OkText, Select, TextInput } from "../ui";
import * as api from "./adminApi";
import { CHOICE_KEYS, emptyQuestion, questionPayload, questionProblem, tierLabel, TIERS, type QuestionDraft, type Subject } from "./adminLogic";
import { Badge, Confirm, Modal, PageTitle, Pager, Small, Table, TextArea, useLoad } from "./parts";

const SIZE = 50;
const levelOptions = LEVELS.map(l => ({ value: l.key, label: l.label }));
const tierOptions = TIERS.map(t => ({ value: t.key, label: t.label }));

/** The question the way a student will see it: pick an answer, get the result and the explanation. */
export function Preview({ q, onClose }: { q: QuestionDraft; onClose: () => void }) {
  const [picked, setPicked] = useState("");
  return (
    <Modal title="Preview as a student" onClose={onClose}>
      <div className="rounded-2xl bg-gradient-to-br from-[#1e3a5f] to-[#2a5080] p-4">
        <div className="space-y-3 rounded-2xl bg-white p-4">
          {q.imagePath && <img src={api.pictureUrl(q.imagePath)} alt="Picture for this question" className="mx-auto max-h-56 rounded-xl" />}
          <p className="whitespace-pre-wrap text-[16px] font-bold text-[#1e3a5f]">{q.body}</p>
          <div className="space-y-2">
            {q.choices.filter(c => c.text.trim()).map(c => {
              const right = picked && c.key === q.correct, wrong = picked === c.key && c.key !== q.correct;
              return (
                <button key={c.key} type="button" disabled={!!picked} onClick={() => setPicked(c.key)}
                  className={`flex w-full gap-2 rounded-xl border-2 px-3 py-2.5 text-left text-[14.5px] ${right ? "border-green-500 bg-green-50" : wrong ? "border-red-400 bg-red-50" : "border-slate-200 hover:border-[#f4c430]"}`}>
                  <b>{c.key}.</b><span className="whitespace-pre-wrap">{c.text}</span>
                </button>
              );
            })}
          </div>
          {picked && (
            <div className="rounded-xl bg-amber-50 p-3">
              <p className="text-[14px] font-bold text-[#1e3a5f]">{picked === q.correct ? "Correct!" : `Not quite. The answer is ${q.correct}.`}</p>
              <p className="whitespace-pre-wrap text-[14px] text-slate-700">{q.explanation}</p>
            </div>
          )}
        </div>
      </div>
      <div className="flex justify-end gap-2">
        {picked && <Button variant="ghost" onClick={() => setPicked("")}>Try again</Button>}
        <Button onClick={onClose}>Close</Button>
      </div>
    </Modal>
  );
}

function Editor({ start, subjects, topics, published, onClose, onSaved }: {
  start: QuestionDraft; subjects: Subject[]; topics: api.Topic[]; published: boolean; onClose: () => void; onSaved: (message: string) => void;
}) {
  const [q, setQ] = useState<QuestionDraft>(() => ({ ...start, choices: CHOICE_KEYS.slice(0, Math.max(4, start.choices.length)).map(key => start.choices.find(c => c.key === key) ?? { key, text: "" }) }));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState(false);
  const savedId = useRef(start.id);           // so a second try after a failed publish edits the same question
  const set = (patch: Partial<QuestionDraft>) => { setQ(v => ({ ...v, ...patch })); setError(""); };
  const suggestions = topics.filter(t => t.subject === q.subject && t.level === q.level);

  async function picture(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    const out = await api.uploadPicture(file);
    setBusy(false);
    if (out.ok === false) setError(out.error); else set({ imagePath: out.data });
  }
  async function save(publish: boolean) {
    const problem = questionProblem(q);
    if (problem) { setError(problem); return; }
    setBusy(true);
    const out = await api.saveQuestion({ ...questionPayload(q), id: savedId.current });
    if (out.ok === false) { setBusy(false); setError(out.error); return; }
    savedId.current = out.data;
    if (publish !== published || !start.id) {
      const status = await api.setQuestionStatus([out.data], publish ? "published" : "draft");
      if (status.ok === false) { setBusy(false); setError(status.error); return; }
    }
    setBusy(false);
    onSaved(publish ? "Saved and published." : "Saved as a draft.");
  }

  return (
    <Modal title={start.id ? "Edit question" : "New question"} onClose={onClose} wide>
      <div className="grid gap-3 sm:grid-cols-3">
        <Select label="Subject" value={q.subject} onChange={v => set({ subject: v })} placeholder="Choose" options={subjects.map(s => ({ value: s.key, label: s.name }))} />
        <Select label="Level" value={q.level} onChange={v => set({ level: v })} placeholder="Choose" options={levelOptions} />
        <Select label="Tier" value={q.tier} onChange={v => set({ tier: v })} placeholder="Choose" options={tierOptions} />
      </div>
      <TextInput label="Topic (optional)" value={q.topic} maxLength={120} onChange={v => set({ topic: v })} list="bridging-topics" />
      <datalist id="bridging-topics">{suggestions.map(t => <option key={t.id} value={t.name} />)}</datalist>
      <TextArea label="Question" value={q.body} onChange={v => set({ body: v })} />
      <div className="space-y-2">
        <p className="text-[13px] font-bold text-[#1e3a5f]">Picture (optional, at most 1 MB)</p>
        {q.imagePath && <img src={api.pictureUrl(q.imagePath)} alt="Chosen picture" className="max-h-32 rounded-lg border border-slate-200" />}
        <div className="flex flex-wrap items-center gap-2">
          <input type="file" accept={api.PICTURE_TYPES.join(",")} aria-label="Add a picture" onChange={e => { void picture(e.target.files?.[0]); e.target.value = ""; }} className="text-[13px]" />
          {q.imagePath && <Small tone="danger" onClick={() => set({ imagePath: null })}>Remove picture</Small>}
        </div>
      </div>
      <fieldset className="space-y-2">
        <legend className="mb-1 text-[13px] font-bold text-[#1e3a5f]">Choices (2 to 6) — mark the correct one</legend>
        {q.choices.map((c, i) => (
          <div key={c.key} className="flex items-center gap-2">
            <input type="radio" name="correct" checked={q.correct === c.key} onChange={() => set({ correct: c.key })} aria-label={`Choice ${c.key} is correct`} className="h-5 w-5 shrink-0 accent-green-600" />
            <span className="w-5 text-[14px] font-bold text-[#1e3a5f]">{c.key}</span>
            <input value={c.text} maxLength={1000} aria-label={`Choice ${c.key}`} onChange={e => set({ choices: q.choices.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)) })}
              className="min-h-11 w-full rounded-xl border border-slate-300 px-3 py-2 text-[15px] outline-none focus:border-[#1e3a5f]" />
          </div>
        ))}
        {q.choices.length < 6 && <Small onClick={() => set({ choices: [...q.choices, { key: CHOICE_KEYS[q.choices.length], text: "" }] })}>Add a choice</Small>}
      </fieldset>
      <TextArea label="Explanation (shown after answering)" value={q.explanation} onChange={v => set({ explanation: v })} />
      {start.id && <p className="text-[12.5px] text-slate-500">Changing the wording, picture, choices or answer keeps the old version, so answers students already gave are not changed.</p>}
      <ErrorText>{error}</ErrorText>
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="ghost" onClick={() => { const p = questionProblem(q); if (p) setError(p); else setPreview(true); }}>Preview</Button>
        <Button variant="ghost" disabled={busy} onClick={() => void save(false)}>{published ? "Save and unpublish" : "Save as draft"}</Button>
        <Button disabled={busy} onClick={() => void save(true)}>Save and publish</Button>
      </div>
      {preview && <Preview q={questionPayload(q)} onClose={() => setPreview(false)} />}
    </Modal>
  );
}

export function Questions({ subjects }: { subjects: Subject[] }) {
  const [filter, setFilter] = useState<api.QuestionFilter>(api.emptyFilter);
  const [page, setPage] = useState(0);
  const [picked, setPicked] = useState<string[]>([]);
  const [edit, setEdit] = useState<{ q: QuestionDraft; published: boolean } | null>(null);
  const [preview, setPreview] = useState<QuestionDraft | null>(null);
  const [remove, setRemove] = useState<api.Question | null>(null);
  const [message, setMessage] = useState({ error: "", ok: "" });
  const set = (patch: Partial<api.QuestionFilter>) => { setFilter(f => ({ ...f, ...patch })); setPage(0); setPicked([]); };
  const list = useLoad(() => api.questions(filter, SIZE, page * SIZE), JSON.stringify([filter, page]));
  const rows = list.data?.rows ?? [];
  const topics = list.data?.topics ?? [];
  const subjectName = (key: string) => subjects.find(s => s.key === key)?.name ?? key;
  const allPicked = rows.length > 0 && rows.every(r => picked.includes(r.id));

  async function status(ids: string[], to: "draft" | "published") {
    const out = await api.setQuestionStatus(ids, to);
    setMessage(out.ok === false ? { error: out.error, ok: "" } : { error: "", ok: `${out.data} question(s) ${to === "published" ? "published" : "unpublished"}.` });
    setPicked([]); void list.reload();
  }
  const draftOf = (q: api.Question): QuestionDraft => ({ id: q.id, subject: q.subject, level: q.level, tier: q.tier, topic: q.topic, body: q.body, imagePath: q.imagePath, choices: q.choices, correct: q.correct, explanation: q.explanation });
  const start = (): QuestionDraft => ({ ...emptyQuestion, subject: filter.subject, level: filter.level, tier: filter.tier });

  return (
    <div className="space-y-4">
      <PageTitle title="Question bank" note="Only published questions can be used in quests and tests.">
        <Button variant="gold" onClick={() => setEdit({ q: start(), published: false })}>Add a question</Button>
      </PageTitle>
      <Card className="grid gap-3 sm:grid-cols-3 xl:grid-cols-6">
        <Select label="Subject" value={filter.subject} onChange={v => set({ subject: v, topic: "" })} placeholder="All" options={subjects.map(s => ({ value: s.key, label: s.name }))} />
        <Select label="Level" value={filter.level} onChange={v => set({ level: v, topic: "" })} placeholder="All" options={levelOptions} />
        <Select label="Topic" value={filter.topic} onChange={v => set({ topic: v })} placeholder="All"
          options={topics.filter(t => (!filter.subject || t.subject === filter.subject) && (!filter.level || t.level === filter.level)).map(t => ({ value: t.id, label: t.name }))} />
        <Select label="Tier" value={filter.tier} onChange={v => set({ tier: v })} placeholder="All" options={tierOptions} />
        <Select label="Status" value={filter.status} onChange={v => set({ status: v })} placeholder="All" options={[{ value: "draft", label: "Draft" }, { value: "published", label: "Published" }]} />
        <TextInput label="Search" value={filter.search} onChange={v => set({ search: v })} placeholder="Words in the question" />
      </Card>
      <ErrorText>{message.error || list.error}</ErrorText>
      <OkText>{message.ok}</OkText>
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-2 text-[13.5px] text-white">
          <input type="checkbox" checked={allPicked} onChange={e => setPicked(e.target.checked ? rows.map(r => r.id) : [])} className="h-4 w-4" /> Select this page
        </label>
        {picked.length > 0 && <>
          <Small onClick={() => void status(picked, "published")} style={{ background: "white" }}>Publish {picked.length}</Small>
          <Small onClick={() => void status(picked, "draft")} style={{ background: "white" }}>Unpublish {picked.length}</Small>
        </>}
      </div>
      <Table heads={["", "Question", "Where", "Status", "Actions"]} count={rows.length} empty={list.loading ? "Loading…" : "No questions here yet."}>
        {rows.map(q => (
          <tr key={q.id}>
            <td><input type="checkbox" aria-label="Select" checked={picked.includes(q.id)} onChange={e => setPicked(p => (e.target.checked ? [...p, q.id] : p.filter(x => x !== q.id)))} className="h-4 w-4" /></td>
            <td className="min-w-56">
              <span className="line-clamp-3 whitespace-pre-wrap font-semibold text-[#1e3a5f]">{q.body}</span>
              <span className="text-slate-500">Answer {q.correct}: {q.choices.find(c => c.key === q.correct)?.text}{q.imagePath ? " · has a picture" : ""}{q.version > 1 ? ` · version ${q.version}` : ""}</span>
            </td>
            <td>{subjectName(q.subject)} · {levelLabel(q.level)}<br /><span className="text-slate-500">{tierLabel(q.tier)}{q.topic ? ` · ${q.topic}` : ""}{q.sets ? ` · in ${q.sets} set(s)` : ""}</span></td>
            <td><Badge tone={q.status === "published" ? "green" : "grey"}>{q.status === "published" ? "Published" : "Draft"}</Badge></td>
            <td>
              <div className="flex flex-wrap gap-1.5">
                <Small onClick={() => setEdit({ q: draftOf(q), published: q.status === "published" })}>Edit</Small>
                <Small onClick={() => setPreview(draftOf(q))}>Preview</Small>
                <Small onClick={() => setEdit({ q: { ...draftOf(q), id: undefined }, published: false })}>Duplicate</Small>
                <Small onClick={() => void status([q.id], q.status === "published" ? "draft" : "published")}>{q.status === "published" ? "Unpublish" : "Publish"}</Small>
                <Small tone="danger" onClick={() => setRemove(q)}>Delete</Small>
              </div>
            </td>
          </tr>
        ))}
      </Table>
      <Pager page={page} size={SIZE} total={list.data?.total ?? 0} onPage={p => { setPage(p); setPicked([]); }} />
      {edit && <Editor start={edit.q} published={edit.published} subjects={subjects} topics={topics} onClose={() => { setEdit(null); void list.reload(); }}
        onSaved={ok => { setEdit(null); setMessage({ error: "", ok }); void list.reload(); }} />}
      {preview && <Preview q={preview} onClose={() => setPreview(null)} />}
      {remove && (
        <Confirm title="Delete this question?" yes="Delete" danger onClose={() => setRemove(null)}
          run={async () => { const out = await api.deleteQuestion(remove.id); if (out.ok === false) return out.error; setMessage({ error: "", ok: "Question deleted." }); void list.reload(); return ""; }}>
          <p className="line-clamp-3 font-semibold">{remove.body}</p>
          <p>It is removed from the question bank{remove.sets ? ` and from ${remove.sets} quest set(s) or test(s)` : ""}. Answers students already gave are kept.</p>
        </Confirm>
      )}
    </div>
  );
}
