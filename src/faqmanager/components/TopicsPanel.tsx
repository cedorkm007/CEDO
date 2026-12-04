// Topics and sub-topics: the guided menu a scholar sees first. Add, rename (in three languages), move up and down, hide, mark "always needs staff", delete when empty.
import { useState } from "react";
import { createPortal } from "react-dom";
import { ArrowDown, ArrowUp, ChevronRight, EyeOff, Pencil, Plus, Trash2, UserRound } from "lucide-react";
import { ModalShell } from "@/sead/components/SeadUiShell";
import * as api from "../faqApi";
import { mainTopics, moveId, subTopics, TOPIC_ICONS, type Topic } from "../faqLogic";
import { FaqIcon } from "./FaqIcon";
import { Btn, ConfirmBox, ErrorLine, Field, Hint, inputClass, Pill, useLoad } from "./faqUi";

interface TopicDraft { id: string; parent_id: string; name: string; name_fil: string; name_ceb: string; icon: string; hidden: boolean; needs_staff: boolean }

function TopicDialog({ draft: first, topics, onClose, onSaved }: { draft: TopicDraft; topics: Topic[]; onClose: () => void; onSaved: () => void }) {
  const [d, setD] = useState(first);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = <K extends keyof TopicDraft>(k: K, v: TopicDraft[K]) => setD(x => ({ ...x, [k]: v }));
  const hasChildren = !!d.id && topics.some(t => t.parent_id === d.id);
  async function save() {
    if (!d.name.trim()) { setError("Write the topic name."); return; }
    setBusy(true); setError("");
    const out = await api.saveTopic({ ...d, id: d.id || null, parent_id: d.parent_id || null });
    setBusy(false);
    if (out.ok === false) { setError(out.error); return; }
    onSaved(); onClose();
  }
  return createPortal(
    <ModalShell title={d.id ? "Edit topic" : d.parent_id ? "New sub-topic" : "New topic"} onClose={onClose} wide>
      <Field label="Name (English)"><input value={d.name} onChange={e => set("name", e.target.value)} maxLength={80} className={inputClass} autoFocus /></Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Name in Filipino" hint="Optional."><input value={d.name_fil} onChange={e => set("name_fil", e.target.value)} maxLength={80} className={inputClass} /></Field>
        <Field label="Name in Bisaya" hint="Optional."><input value={d.name_ceb} onChange={e => set("name_ceb", e.target.value)} maxLength={80} className={inputClass} /></Field>
      </div>
      <Field label="Inside" hint={hasChildren ? "This topic has sub-topics, so it stays a main topic." : "A sub-topic can only be inside a main topic."}>
        <select value={d.parent_id} onChange={e => set("parent_id", e.target.value)} disabled={hasChildren} className={inputClass}>
          <option value="">— A main topic —</option>
          {mainTopics(topics).filter(t => t.id !== d.id).map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
      </Field>
      <Field label="Picture">
        <div className="flex flex-wrap gap-1.5">
          <button type="button" onClick={() => set("icon", "")} className={`rounded-lg border px-2 py-1 text-[12px] ${d.icon === "" ? "border-primary bg-primary/10 font-bold" : "border-border"}`}>None</button>
          {TOPIC_ICONS.map(n => (
            <button key={n} type="button" onClick={() => set("icon", n)} aria-label={n} aria-pressed={d.icon === n} title={n} className={`rounded-lg border p-1.5 ${d.icon === n ? "border-primary bg-primary/10" : "border-border hover:bg-muted"}`}><FaqIcon name={n} size={18} /></button>
          ))}
        </div>
      </Field>
      <label className="flex items-start gap-2 text-[13px]"><input type="checkbox" className="mt-0.5" checked={d.hidden} onChange={e => set("hidden", e.target.checked)} /> <span><strong>Hide this topic</strong> from scholars. Its FAQs are kept but not shown or found by the search.</span></label>
      <label className="flex items-start gap-2 text-[13px]"><input type="checkbox" className="mt-0.5" checked={d.needs_staff} onChange={e => set("needs_staff", e.target.checked)} /> <span><strong>Always goes to staff.</strong> The chat does not answer this topic by itself: it offers to send the scholar to the office (for complaints, appeals, personal matters).</span></label>
      <ErrorLine>{error}</ErrorLine>
      <div className="flex justify-end gap-2"><Btn kind="ghost" onClick={onClose}>Cancel</Btn><Btn disabled={busy} onClick={() => void save()}>{busy ? "Saving…" : "Save"}</Btn></div>
    </ModalShell>,
    document.body,
  );
}

export function TopicsPanel({ topics, loading, error, onChanged }: { topics: Topic[]; loading: boolean; error: string; onChanged: () => void }) {
  const [editing, setEditing] = useState<TopicDraft | null>(null);
  const [deleting, setDeleting] = useState<Topic | null>(null);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const preview = useLoad(() => api.menuPreview(), `menu-${topics.map(t => `${t.id}${t.hidden}${t.published_count}`).join("")}`);

  const blank = (parent = ""): TopicDraft => ({ id: "", parent_id: parent, name: "", name_fil: "", name_ceb: "", icon: "", hidden: false, needs_staff: false });
  const edit = (t: Topic): TopicDraft => ({ id: t.id, parent_id: t.parent_id ?? "", name: t.name, name_fil: t.name_fil, name_ceb: t.name_ceb, icon: t.icon, hidden: t.hidden, needs_staff: t.needs_staff });

  async function move(t: Topic, by: -1 | 1) {
    const siblings = (t.parent_id ? subTopics(topics, t.parent_id) : mainTopics(topics)).map(x => x.id);
    const next = moveId(siblings, t.id, by);
    if (next === siblings) return;
    setBusy(true); setProblem("");
    const out = await api.reorderTopics(t.parent_id, next);
    setBusy(false);
    if (out.ok === false) { setProblem(out.error); return; }
    onChanged();
  }

  function Row({ t, last, first }: { t: Topic; first: boolean; last: boolean }) {
    return (
      <div className={`flex flex-wrap items-center gap-2 rounded-lg border border-border bg-white px-3 py-2 ${t.parent_id ? "ml-8" : ""} ${t.hidden ? "opacity-70" : ""}`}>
        {t.parent_id ? <ChevronRight size={14} className="text-muted-foreground" /> : <FaqIcon name={t.icon} size={18} className="text-primary" />}
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13.5px] font-semibold">{t.name}</p>
          <p className="text-[11.5px] text-muted-foreground">{t.published_count} published · {t.faq_count} in use{t.name_fil ? ` · ${t.name_fil}` : ""}</p>
        </div>
        {t.hidden && <Pill tone="grey"><EyeOff size={11} className="mr-1 inline" />Hidden</Pill>}
        {t.needs_staff && <Pill tone="blue"><UserRound size={11} className="mr-1 inline" />Goes to staff</Pill>}
        <div className="flex items-center">
          <button type="button" disabled={busy || first} onClick={() => void move(t, -1)} aria-label={`Move ${t.name} up`} className="rounded p-1.5 text-muted-foreground hover:bg-muted disabled:opacity-30"><ArrowUp size={14} /></button>
          <button type="button" disabled={busy || last} onClick={() => void move(t, 1)} aria-label={`Move ${t.name} down`} className="rounded p-1.5 text-muted-foreground hover:bg-muted disabled:opacity-30"><ArrowDown size={14} /></button>
          {!t.parent_id && <button type="button" onClick={() => setEditing(blank(t.id))} aria-label={`Add a sub-topic to ${t.name}`} title="Add a sub-topic" className="rounded p-1.5 text-muted-foreground hover:bg-muted"><Plus size={14} /></button>}
          <button type="button" onClick={() => setEditing(edit(t))} aria-label={`Edit ${t.name}`} className="rounded p-1.5 text-muted-foreground hover:bg-muted"><Pencil size={14} /></button>
          <button type="button" onClick={() => setDeleting(t)} aria-label={`Delete ${t.name}`} className="rounded p-1.5 text-muted-foreground hover:bg-red-50 hover:text-red-600"><Trash2 size={14} /></button>
        </div>
      </div>
    );
  }

  const mains = mainTopics(topics);
  return (
    <div className="grid gap-5 lg:grid-cols-[1fr_320px]">
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <Hint>The order here is the order scholars see. Use the arrows to move a topic.</Hint>
          <Btn onClick={() => setEditing(blank())}><Plus size={14} /> New topic</Btn>
        </div>
        <ErrorLine>{error || problem}</ErrorLine>
        {loading && !topics.length && <p className="text-[13px] text-muted-foreground">Loading…</p>}
        {mains.map((m, i) => {
          const subs = subTopics(topics, m.id);
          return (
            <div key={m.id} className="space-y-1.5">
              <Row t={m} first={i === 0} last={i === mains.length - 1} />
              {subs.map((s, j) => <Row key={s.id} t={s} first={j === 0} last={j === subs.length - 1} />)}
            </div>
          );
        })}
      </div>

      <aside className="h-fit space-y-2 rounded-xl border border-border bg-muted/40 p-3">
        <h3 className="text-[13px] font-bold">How the scholar's menu will look</h3>
        <Hint>Only topics that are shown, with their published FAQs. This is a preview: nothing is sent to scholars from here.</Hint>
        <ErrorLine>{preview.error}</ErrorLine>
        <ul className="space-y-1.5">
          {(preview.data ?? []).filter(t => !t.parent_id).map(t => {
            const subs = (preview.data ?? []).filter(s => s.parent_id === t.id);
            const n = t.faqs.length + subs.reduce((a, s) => a + s.faqs.length, 0);
            return (
              <li key={t.id} className="rounded-lg bg-white px-2.5 py-1.5 text-[12.5px]">
                <span className="flex items-center gap-2"><FaqIcon name={t.icon} size={14} className="text-primary" /><strong className="flex-1">{t.name}</strong>{t.needs_staff ? <Pill tone="blue">staff</Pill> : <span className="text-muted-foreground">{n}</span>}</span>
                {subs.length > 0 && <span className="mt-0.5 block pl-6 text-[11.5px] text-muted-foreground">{subs.map(s => s.name).join(" · ")}</span>}
              </li>
            );
          })}
          {preview.data && !preview.data.length && <li className="text-[12.5px] text-muted-foreground">No topic is shown.</li>}
        </ul>
      </aside>

      {editing && <TopicDialog draft={editing} topics={topics} onClose={() => setEditing(null)} onSaved={onChanged} />}
      {deleting && (
        <ConfirmBox title="Delete this topic?" yes="Delete" danger onClose={() => setDeleting(null)}
          run={async () => { const out = await api.deleteTopic(deleting.id); if (out.ok === false) return out.error; onChanged(); return ""; }}>
          <p>“{deleting.name}” will be deleted. This only works for a topic with no FAQs and no sub-topics. To take a topic away from scholars without losing it, hide it instead.</p>
        </ConfirmBox>
      )}
    </div>
  );
}
