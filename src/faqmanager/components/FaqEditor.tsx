// One FAQ: write it in three languages, add keywords, an optional button to a portal page / a link / a form, see how it will look, and its history.
import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { ModalShell } from "@/sead/components/SeadUiShell";
import * as api from "../faqApi";
import {
  draftPayload, draftProblem, emptyDraft, keywordsText, parseKeywords, PORTAL_PAGES, portalPageLabel, shortDateTime, STATUS_HELP, STATUS_LABEL, topicChoices,
  type FaqDraft, type FaqStatus, type Topic,
} from "../faqLogic";
import { Btn, ErrorLine, Field, Hint, inputClass, SafeAnswer, useLoad } from "./faqUi";

type Lang = "en" | "fil" | "ceb";
const LANG_LABEL: Record<Lang, string> = { en: "English", fil: "Filipino", ceb: "Bisaya" };

function toDraft(r: api.FaqRow): FaqDraft {
  return {
    id: r.id, topic_id: r.topic_id ?? "", question: r.question, answer: r.answer, question_fil: r.question_fil, answer_fil: r.answer_fil, question_ceb: r.question_ceb, answer_ceb: r.answer_ceb,
    keywords: keywordsText(r.keywords), action_page: r.action_page, action_label: r.action_label, link_url: r.link_url, link_label: r.link_label, form_material_id: r.form_material_id ?? "", status: r.status,
  };
}

/** What a version of the history changed, in words (it compares the saved wording with the wording now). */
function versionLine(v: api.Version): string {
  const what: Record<string, string> = { create: "Created", edit: "Edited", status: "Status changed", import: "Changed by a file import", restore: "An older version was put back", review: "Marked as reviewed" };
  return what[v.action] ?? v.action;
}

export function FaqEditor({ id, topics, defaultTopicId, onClose, onSaved }: { id: string | null; topics: Topic[]; defaultTopicId?: string; onClose: () => void; onSaved: () => void }) {
  const [draft, setDraft] = useState<FaqDraft | null>(id ? null : emptyDraft(defaultTopicId ?? ""));
  const [loadError, setLoadError] = useState("");
  const [lang, setLang] = useState<Lang>("en");
  const [tab, setTab] = useState<"write" | "history">("write");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [lastSaved, setLastSaved] = useState("");
  const forms = useLoad(() => api.formList(), "forms");
  const shown = useLoad(() => api.publicIds(), "public");      // no data = the visitor chat's database update is not run: the tick stays hidden
  const wasPublic = !!id && !!shown.data?.includes(id);
  const [publicTick, setPublicTick] = useState<boolean | null>(null);      // null = not touched
  const isPublic = publicTick ?? wasPublic;
  const publicChanged = publicTick !== null && publicTick !== wasPublic;
  const choices = useMemo(() => topicChoices(topics), [topics]);

  useEffect(() => {
    if (!id) return;
    let alive = true;
    void api.item(id).then(out => { if (!alive) return; if (out.ok === false) setLoadError(out.error); else { setDraft(toDraft(out.data)); setLastSaved(JSON.stringify(toDraft(out.data))); } });
    return () => { alive = false; };
  }, [id]);
  useEffect(() => { if (!id && draft && !lastSaved) setLastSaved(JSON.stringify(draft)); }, [id, draft, lastSaved]);

  const dirty = !!draft && JSON.stringify(draft) !== lastSaved;
  function close() { if ((dirty || publicChanged) && !window.confirm("You have changes that are not saved. Close without saving?")) return; onClose(); }

  const set = <K extends keyof FaqDraft>(key: K, value: FaqDraft[K]) => setDraft(d => (d ? { ...d, [key]: value } : d));

  async function save(status?: FaqStatus) {
    if (!draft) return;
    const next = status ? { ...draft, status } : draft;
    const problem = draftProblem(next);
    if (problem) { setError(problem); return; }
    setBusy(true); setError("");
    const out = await api.saveItem(draftPayload(next));
    if (out.ok === false) { setBusy(false); setError(out.error); return; }
    if (publicChanged) {
      const pub = await api.setPublic([out.data], isPublic);
      if (pub.ok === false) { setBusy(false); onSaved(); setError(`The FAQ was saved, but "Show to visitors" was not: ${pub.error}`); return; }
    }
    setBusy(false);
    onSaved();
    onClose();
  }

  const q = lang === "en" ? "question" : lang === "fil" ? "question_fil" : "question_ceb";
  const a = lang === "en" ? "answer" : lang === "fil" ? "answer_fil" : "answer_ceb";
  const missing = draft ? (["fil", "ceb"] as Lang[]).filter(l => !(l === "fil" ? draft.question_fil.trim() && draft.answer_fil.trim() : draft.question_ceb.trim() && draft.answer_ceb.trim())) : [];

  return createPortal(
    <ModalShell title={id ? "Edit FAQ" : "New FAQ"} onClose={close} wide>
      {loadError && <ErrorLine>{loadError}</ErrorLine>}
      {!draft && !loadError && <p className="text-[13px] text-muted-foreground">Loading…</p>}
      {draft && (
        <>
          {id && (
            <div className="flex gap-1 border-b border-border" role="tablist">
              {(["write", "history"] as const).map(t => (
                <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={`px-3 py-1.5 text-[12.5px] font-bold border-b-2 ${tab === t ? "border-primary text-foreground" : "border-transparent text-muted-foreground"}`}>{t === "write" ? "Write" : "History"}</button>
              ))}
            </div>
          )}
          {tab === "history" && id ? <History id={id} onRestored={() => { onSaved(); onClose(); }} /> : (
            <div className="space-y-3">
              <Field label="Topic" hint="Where the scholar finds it in the menu. A FAQ needs a topic before it can be published.">
                <select value={draft.topic_id} onChange={e => set("topic_id", e.target.value)} className={inputClass}>
                  <option value="">— No topic yet —</option>
                  {choices.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}
                </select>
              </Field>

              <div className="flex gap-1" role="tablist" aria-label="Language">
                {(Object.keys(LANG_LABEL) as Lang[]).map(l => (
                  <button key={l} role="tab" aria-selected={lang === l} onClick={() => setLang(l)} className={`rounded-full px-3 py-1 text-[12px] font-bold ${lang === l ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`}>
                    {LANG_LABEL[l]}{l !== "en" && missing.includes(l) ? " (not written)" : ""}
                  </button>
                ))}
              </div>
              <Field label={`Question in ${LANG_LABEL[lang]}`} hint={lang === "en" ? "Write it the way a scholar would ask it." : "Optional. If it is empty, the scholar sees the English one."}>
                <input value={draft[q]} onChange={e => set(q, e.target.value)} maxLength={300} className={inputClass} />
              </Field>
              <Field label={`Answer in ${LANG_LABEL[lang]}`} hint="For bold, put **two stars** around the words. A line that starts with - is a list item. Leave a blank line between paragraphs.">
                <textarea value={draft[a]} onChange={e => set(a, e.target.value)} rows={6} maxLength={4000} className={`${inputClass} resize-y`} />
              </Field>
              <div className="rounded-lg border border-dashed border-border bg-muted/40 p-3">
                <p className="mb-1 text-[11px] font-bold uppercase tracking-wide text-muted-foreground">How the scholar will see it</p>
                <SafeAnswer text={draft[a]} />
              </div>

              <Field label="Keywords" hint="Words and short phrases scholars might type, separated by commas. Include Filipino and Bisaya words and spellings (for example renew, i-renew, pag-renew). The search matches these first.">
                <textarea value={draft.keywords} onChange={e => set("keywords", e.target.value)} rows={2} className={`${inputClass} resize-y`} />
              </Field>
              {parseKeywords(draft.keywords).length > 0 && <Hint>{parseKeywords(draft.keywords).length} keyword(s) will be saved in lower case.</Hint>}

              <fieldset className="space-y-3 rounded-lg border border-border p-3">
                <legend className="px-1 text-[12.5px] font-bold">Buttons under the answer (optional)</legend>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Open a portal page">
                    <select value={draft.action_page} onChange={e => set("action_page", e.target.value)} className={inputClass}>
                      <option value="">— None —</option>
                      {PORTAL_PAGES.map(p => <option key={p.key} value={p.key}>{p.label}</option>)}
                    </select>
                  </Field>
                  <Field label="Words on that button">
                    <input value={draft.action_label} onChange={e => set("action_label", e.target.value)} disabled={!draft.action_page} maxLength={60} placeholder={draft.action_page ? `Open ${portalPageLabel(draft.action_page)}` : ""} className={inputClass} />
                  </Field>
                  <Field label="Open a web link" hint="Must start with https://">
                    <input value={draft.link_url} onChange={e => set("link_url", e.target.value)} maxLength={500} placeholder="https://" className={inputClass} />
                  </Field>
                  <Field label="Words on the link button">
                    <input value={draft.link_label} onChange={e => set("link_label", e.target.value)} disabled={!draft.link_url.trim()} maxLength={80} className={inputClass} />
                  </Field>
                </div>
                <Field label="Offer a form" hint="One of the forms in Forms Management. The scholar still needs to be allowed to open it.">
                  <select value={draft.form_material_id} onChange={e => set("form_material_id", e.target.value)} className={inputClass}>
                    <option value="">— None —</option>
                    {(forms.data ?? []).map(f => <option key={f.id} value={f.id}>{f.title}</option>)}
                    {draft.form_material_id && !(forms.data ?? []).some(f => f.id === draft.form_material_id) && <option value={draft.form_material_id}>(a form that is no longer listed)</option>}
                  </select>
                </Field>
              </fieldset>

              <Field label="Status" hint={STATUS_HELP[draft.status]}>
                <select value={draft.status} onChange={e => set("status", e.target.value as FaqStatus)} className={inputClass}>
                  {(["draft", "published", "archived"] as const).map(s => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
                </select>
              </Field>
              {shown.data && (
                <label className="flex items-start gap-2 text-[13px]"><input type="checkbox" className="mt-0.5" checked={isPublic} onChange={e => setPublicTick(e.target.checked)} />
                  <span><strong>Show to visitors</strong> (people who are not signed in, on the public website). Only when the FAQ is published.</span></label>
              )}
              {id && <Hint>Every save counts as reviewed today, and the old wording is kept in History.</Hint>}
              <ErrorLine>{error}</ErrorLine>
              <div className="flex flex-wrap justify-end gap-2">
                <Btn kind="ghost" onClick={close}>Cancel</Btn>
                {draft.status !== "published" && <Btn kind="ghost" disabled={busy} onClick={() => void save("published")}>Save and publish</Btn>}
                <Btn disabled={busy || (!dirty && !publicChanged)} onClick={() => void save()}>{busy ? "Saving…" : "Save"}</Btn>
              </div>
            </div>
          )}
        </>
      )}
    </ModalShell>,
    document.body,
  );
}

function History({ id, onRestored }: { id: string; onRestored: () => void }) {
  const list = useLoad(() => api.versions(id), id);
  const [open, setOpen] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  async function restore(v: api.Version) {
    if (!window.confirm(`Put version ${v.version} back? The wording now will be kept in the history too. The status does not change.`)) return;
    setBusy(v.id); setError("");
    const out = await api.restoreVersion(v.id);
    setBusy("");
    if (out.ok === false) { setError(out.error); return; }
    onRestored();
  }
  if (list.loading && !list.data) return <p className="text-[13px] text-muted-foreground">Loading…</p>;
  return (
    <div className="space-y-2">
      <ErrorLine>{list.error || error}</ErrorLine>
      {(list.data ?? []).map((v, i) => {
        const snap = v.snapshot as Record<string, string | string[] | null>;
        return (
          <div key={v.id} className="rounded-lg border border-border p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[13px]"><strong>Version {v.version}</strong> · {versionLine(v)} · {shortDateTime(v.changed_at)}{v.changed_by ? ` · ${v.changed_by}` : ""}{i === 0 ? " · (now)" : ""}</p>
              <div className="flex gap-2">
                <Btn small kind="ghost" onClick={() => setOpen(open === v.id ? null : v.id)}>{open === v.id ? "Hide" : "Show the wording"}</Btn>
                {i > 0 && <Btn small disabled={!!busy} onClick={() => void restore(v)}>{busy === v.id ? "…" : "Put this back"}</Btn>}
              </div>
            </div>
            {open === v.id && (
              <div className="mt-2 space-y-2 border-t border-border pt-2">
                <p className="text-[13px] font-bold">{String(snap.question ?? "")}</p>
                <SafeAnswer text={String(snap.answer ?? "")} />
                {Array.isArray(snap.keywords) && snap.keywords.length > 0 && <Hint>Keywords: {snap.keywords.join(", ")}</Hint>}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
