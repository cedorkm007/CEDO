// The three word lists the search and the chat use, and the log of what was changed.
import { useEffect, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import * as api from "../faqApi";
import { ACTIVITY_LABEL, LANGUAGES, parseWordList, shortDateTime, type WordLists } from "../faqLogic";
import { Btn, ErrorLine, Field, Hint, inputAuto, inputClass, OkLine, useLoad } from "./faqUi";

type Phrase = { phrase: string; language: string };

function PhraseEditor({ title, help, list, onChange }: { title: string; help: string; list: Phrase[]; onChange: (next: Phrase[]) => void }) {
  const [text, setText] = useState("");
  const [language, setLanguage] = useState("any");
  function add() {
    const phrase = text.trim().toLowerCase();
    if (!phrase || phrase.length > 80) return;
    if (!list.some(p => p.phrase.toLowerCase() === phrase && p.language === language)) onChange([...list, { phrase, language }]);
    setText("");
  }
  return (
    <section className="space-y-2 rounded-xl border border-border bg-white p-4">
      <h3 className="text-[14px] font-bold">{title}</h3>
      <Hint>{help}</Hint>
      <div className="flex flex-wrap gap-2">
        <input value={text} onChange={e => setText(e.target.value)} onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); add(); } }} maxLength={80} placeholder="Add a word or phrase" aria-label={`Add to ${title}`} className={`${inputClass} min-w-[180px] flex-1`} />
        <select value={language} onChange={e => setLanguage(e.target.value)} aria-label="Language" className={`${inputAuto}`}>
          {LANGUAGES.map(l => <option key={l.key} value={l.key}>{l.label}</option>)}
        </select>
        <Btn kind="ghost" onClick={add} disabled={!text.trim()}><Plus size={14} /> Add</Btn>
      </div>
      <ul className="flex max-h-72 flex-wrap gap-1.5 overflow-y-auto">
        {list.map(p => (
          <li key={`${p.language}:${p.phrase}`} className="inline-flex items-center gap-1 rounded-full bg-muted px-2.5 py-1 text-[12.5px]">
            {p.phrase} <span className="text-[10.5px] uppercase text-muted-foreground">{p.language}</span>
            <button type="button" aria-label={`Remove ${p.phrase}`} onClick={() => onChange(list.filter(x => x !== p))} className="text-muted-foreground hover:text-red-600"><Trash2 size={11} /></button>
          </li>
        ))}
        {!list.length && <li className="text-[12.5px] text-muted-foreground">Nothing in this list.</li>}
      </ul>
    </section>
  );
}

export function WordsPanel() {
  const load = useLoad(() => api.words(), "words");
  const [lists, setLists] = useState<WordLists | null>(null);
  const [stop, setStop] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [ok, setOk] = useState("");
  useEffect(() => { if (load.data) { setLists(load.data); setStop(load.data.stopwords.join(", ")); } }, [load.data]);
  if (load.error && !lists) return <ErrorLine>{load.error}</ErrorLine>;
  if (!lists) return <p className="text-[13px] text-muted-foreground">Loading…</p>;

  const current: WordLists = { ...lists, stopwords: parseWordList(stop) };
  const dirty = JSON.stringify(current) !== JSON.stringify(load.data);

  async function save() {
    if (!current.urgent.length) { setError("The urgent words list cannot be empty: it is the safety net for messages about self-harm and abuse."); return; }
    setBusy(true); setError(""); setOk("");
    const out = await api.saveWords(current);
    setBusy(false);
    if (out.ok === false) { setError(out.error); return; }
    setOk("Word lists saved.");
    void load.reload();
  }

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <section className="space-y-2 rounded-xl border border-border bg-white p-4">
        <h3 className="text-[14px] font-bold">Words the search ignores</h3>
        <Hint>Very common words (“the”, “ang”, “unsa”) that do not help find an answer. Separate them with commas. Do not add words that carry meaning, such as renew or grades.</Hint>
        <Field label={`${current.stopwords.length} word(s)`}><textarea rows={6} value={stop} onChange={e => { setStop(e.target.value); setOk(""); }} aria-label="Words the search ignores" className={`${inputClass} resize-y`} /></Field>
      </section>
      <PhraseEditor title="Urgent words and phrases" help="If a scholar types one of these, the chat shows the hotline message and sends the chat to staff right away, without offering FAQs. Cover English, Filipino and Bisaya, and common spellings. These lists were started with an example set: please have a counselor or a Bisaya-speaking staff member review them before the chat opens to scholars."
        list={lists.urgent} onChange={urgent => { setLists({ ...lists, urgent }); setOk(""); }} />
      <PhraseEditor title="“Talk to staff” phrases" help="Short messages like “kausap staff” or “talk to a person” that mean the scholar wants a human. The chat then offers to send the chat to staff."
        list={lists.staff} onChange={staff => { setLists({ ...lists, staff }); setOk(""); }} />
      <ErrorLine>{error}</ErrorLine>
      <OkLine>{ok}</OkLine>
      <div className="flex justify-end"><Btn disabled={busy || !dirty} onClick={() => void save()}>{busy ? "Saving…" : "Save the word lists"}</Btn></div>
    </div>
  );
}

export function ActivityPanel() {
  const load = useLoad(() => api.activity(100), "activity");
  return (
    <div className="mx-auto max-w-3xl space-y-3">
      <Hint>The latest changes to topics, settings, word lists and imports. Changes to a single FAQ are kept in that FAQ's own History.</Hint>
      <ErrorLine>{load.error}</ErrorLine>
      <div className="overflow-x-auto rounded-xl border border-border bg-white">
        <table className="w-full min-w-[520px] text-left text-[13px]">
          <thead className="bg-muted text-[11.5px] uppercase tracking-wide text-muted-foreground"><tr><th className="px-3 py-2">When</th><th className="px-3 py-2">Who</th><th className="px-3 py-2">What</th></tr></thead>
          <tbody>
            {(load.data ?? []).map((a, i) => (
              <tr key={i} className="border-t border-border align-top">
                <td className="whitespace-nowrap px-3 py-2 text-[12.5px]">{shortDateTime(a.at)}</td>
                <td className="px-3 py-2">{a.by ?? "—"}</td>
                <td className="px-3 py-2"><strong>{ACTIVITY_LABEL[a.what] ?? a.what}</strong>{a.target ? ` · ${a.target}` : ""} — {a.summary}</td>
              </tr>
            ))}
            {load.data && !load.data.length && <tr><td colSpan={3} className="px-3 py-6 text-center text-muted-foreground">Nothing yet.</td></tr>}
            {load.loading && !load.data && <tr><td colSpan={3} className="px-3 py-6 text-center text-muted-foreground">Loading…</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
