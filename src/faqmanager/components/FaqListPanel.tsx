// The list of FAQs: counts, filters, paging, publish / draft / archive several at once, mark reviewed, delete drafts.
import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, Pencil, Plus, Search, Trash2 } from "lucide-react";
import * as api from "../faqApi";
import { shortDate, topicChoices, type Topic } from "../faqLogic";
import { FaqEditor } from "./FaqEditor";
import { Btn, ConfirmBox, ErrorLine, inputAuto, inputClass, OkLine, Pill, StatusPill, useLoad } from "./faqUi";

const PAGE = 25;

export function FaqListPanel({ topics, onChanged, initialReview = "" }: { topics: Topic[]; onChanged: () => void; initialReview?: string }) {
  const [search, setSearch] = useState("");
  const [typed, setTyped] = useState("");
  const [topic, setTopic] = useState("");
  const [status, setStatus] = useState("");
  const [review, setReview] = useState(initialReview);
  const [page, setPage] = useState(0);
  const [picked, setPicked] = useState<string[]>([]);
  const [editing, setEditing] = useState<string | null | "new">(null);
  const [deleting, setDeleting] = useState<api.FaqRow | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const choices = useMemo(() => topicChoices(topics), [topics]);

  // the search box waits for a short pause in typing
  useEffect(() => { const t = setTimeout(() => { setSearch(typed.trim()); setPage(0); }, 350); return () => clearTimeout(t); }, [typed]);

  const filter = { search, topic_id: topic, status, review };
  const key = JSON.stringify([filter, page]);
  const list = useLoad(() => api.items(filter, PAGE, page * PAGE), key);
  const counts = useLoad(() => api.overview(), "overview");
  const shown = useLoad(() => api.publicIds(), "public");      // no data = the visitor chat's database update is not run: the controls stay hidden
  const isPublic = (id: string) => !!shown.data?.includes(id);
  async function showToVisitors(on: boolean) {
    setBusy(true); setError(""); setNotice("");
    const out = await api.setPublic(picked, on);
    setBusy(false);
    if (out.ok === false) { setError(out.error); return; }
    setNotice(on ? `${out.data} FAQ(s) will now show to visitors (when published).` : `${out.data} FAQ(s) are no longer shown to visitors.`);
    setPicked([]); void shown.reload();
  }
  const rows = list.data?.rows ?? [];
  const total = list.data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE));
  useEffect(() => { setPicked([]); }, [key]);

  function refresh() { void list.reload(); void counts.reload(); void shown.reload(); onChanged(); }
  const toggle = (id: string) => setPicked(p => (p.includes(id) ? p.filter(x => x !== id) : [...p, id]));
  const allOnPage = rows.length > 0 && rows.every(r => picked.includes(r.id));

  async function changeStatus(to: string) {
    if (!picked.length) return;
    setBusy(true); setError(""); setNotice("");
    const out = await api.setStatus(picked, to);
    setBusy(false);
    if (out.ok === false) { setError(out.error); return; }
    const skipped = out.data.skipped;
    setNotice(`${out.data.changed} FAQ(s) changed.${skipped.length ? ` ${skipped.length} could not be changed: ${skipped.slice(0, 3).map(s => `"${s.question}" (${s.reason})`).join("; ")}${skipped.length > 3 ? "…" : ""}` : ""}`);
    setPicked([]); refresh();
  }
  async function reviewed() {
    if (!picked.length) return;
    setBusy(true); setError(""); setNotice("");
    const out = await api.markReviewed(picked);
    setBusy(false);
    if (out.ok === false) { setError(out.error); return; }
    setNotice(`${picked.length} FAQ(s) marked as reviewed today.`); setPicked([]); refresh();
  }

  const o = counts.data;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          { label: "Published", value: o?.published, onClick: () => { setStatus("published"); setReview(""); setPage(0); } },
          { label: "Drafts", value: o?.draft, onClick: () => { setStatus("draft"); setReview(""); setPage(0); } },
          { label: "Archived", value: o?.archived, onClick: () => { setStatus("archived"); setReview(""); setPage(0); } },
          { label: `Not reviewed for ${o?.review_months ?? 6} months`, value: o?.overdue, onClick: () => { setStatus(""); setReview("overdue"); setPage(0); }, warn: (o?.overdue ?? 0) > 0 },
        ].map(c => (
          <button key={c.label} type="button" onClick={c.onClick} className={`rounded-xl border p-3 text-left hover:bg-muted ${c.warn ? "border-amber-300 bg-amber-50" : "border-border bg-white"}`}>
            <p className="text-2xl font-bold text-foreground">{c.value ?? "…"}</p>
            <p className="text-[12px] text-muted-foreground">{c.label}</p>
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-end gap-2">
        <div className="relative min-w-[200px] flex-1">
          <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <input value={typed} onChange={e => setTyped(e.target.value)} placeholder="Search questions, answers and keywords" aria-label="Search the FAQs" className={`${inputClass} pl-8`} />
        </div>
        <select value={topic} onChange={e => { setTopic(e.target.value); setPage(0); }} aria-label="Topic" className={`${inputAuto}`}>
          <option value="">All topics</option>
          {choices.map(c => <option key={c.id} value={c.id}>{c.main ? c.label : `   ${c.label}`}</option>)}
        </select>
        <select value={status} onChange={e => { setStatus(e.target.value); setPage(0); }} aria-label="Status" className={`${inputAuto}`}>
          <option value="">Any status</option>
          <option value="published">Published</option>
          <option value="draft">Draft</option>
          <option value="archived">Archived</option>
        </select>
        <label className="flex items-center gap-1.5 pb-2 text-[12.5px]"><input type="checkbox" checked={review === "overdue"} onChange={e => { setReview(e.target.checked ? "overdue" : ""); setPage(0); }} /> Needs review</label>
        <Btn onClick={() => setEditing("new")}><Plus size={14} /> New FAQ</Btn>
      </div>

      {picked.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-muted/50 px-3 py-2">
          <span className="text-[12.5px] font-bold">{picked.length} selected</span>
          <Btn small disabled={busy} onClick={() => void changeStatus("published")}>Publish</Btn>
          <Btn small kind="ghost" disabled={busy} onClick={() => void changeStatus("draft")}>Move to draft</Btn>
          <Btn small kind="ghost" disabled={busy} onClick={() => void changeStatus("archived")}>Archive</Btn>
          <Btn small kind="ghost" disabled={busy} onClick={() => void reviewed()}>Mark as reviewed</Btn>
          {shown.data && <Btn small kind="ghost" disabled={busy} onClick={() => void showToVisitors(true)}>Show to visitors</Btn>}
          {shown.data && <Btn small kind="ghost" disabled={busy} onClick={() => void showToVisitors(false)}>Hide from visitors</Btn>}
          <Btn small kind="ghost" onClick={() => setPicked([])}>Clear</Btn>
        </div>
      )}
      <ErrorLine>{list.error || counts.error || error}</ErrorLine>
      <OkLine>{notice}</OkLine>

      <div className="overflow-x-auto rounded-xl border border-border bg-white">
        <table className="w-full min-w-[760px] text-left text-[13px]">
          <thead className="bg-muted text-[11.5px] uppercase tracking-wide text-muted-foreground">
            <tr>
              <th className="w-8 px-3 py-2"><input type="checkbox" aria-label="Select all on this page" checked={allOnPage} onChange={e => setPicked(e.target.checked ? rows.map(r => r.id) : [])} /></th>
              <th className="px-3 py-2">Question</th><th className="px-3 py-2">Topic</th><th className="px-3 py-2">Status</th><th className="px-3 py-2">Reviewed</th><th className="px-3 py-2"><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            {rows.map(r => (
              <tr key={r.id} className="border-t border-border align-top hover:bg-muted/30">
                <td className="px-3 py-2"><input type="checkbox" aria-label={`Select ${r.question}`} checked={picked.includes(r.id)} onChange={() => toggle(r.id)} /></td>
                <td className="px-3 py-2">
                  <button type="button" onClick={() => setEditing(r.id)} className="text-left font-semibold text-foreground hover:underline">{r.question}</button>
                  <p className="line-clamp-2 text-[12px] text-muted-foreground">{r.answer.replace(/\*\*/g, "") || "No answer yet"}</p>
                  {(r.question_fil || r.question_ceb) && <p className="mt-0.5 text-[11px] text-muted-foreground">{r.question_fil ? "Filipino ✓ " : ""}{r.question_ceb ? "Bisaya ✓" : ""}</p>}
                </td>
                <td className="px-3 py-2 text-[12.5px]">{r.topic_name ?? <Pill tone="amber">No topic</Pill>}</td>
                <td className="px-3 py-2"><StatusPill status={r.status} />{isPublic(r.id) && <span className="ml-1"><Pill tone="blue">Visitors</Pill></span>}</td>
                <td className="px-3 py-2 text-[12px]">
                  {r.overdue ? <span className="inline-flex items-center gap-1 text-amber-800"><AlertTriangle size={12} /> {r.last_reviewed_at ? shortDate(r.last_reviewed_at) : "Never"}</span> : shortDate(r.last_reviewed_at)}
                </td>
                <td className="whitespace-nowrap px-3 py-2 text-right">
                  <button type="button" onClick={() => setEditing(r.id)} aria-label={`Edit ${r.question}`} className="rounded p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"><Pencil size={14} /></button>
                  {r.status === "draft" && <button type="button" onClick={() => setDeleting(r)} aria-label={`Delete ${r.question}`} className="rounded p-1.5 text-muted-foreground hover:bg-red-50 hover:text-red-600"><Trash2 size={14} /></button>}
                </td>
              </tr>
            ))}
            {!rows.length && (
              <tr><td colSpan={6} className="px-3 py-8 text-center text-[13px] text-muted-foreground">{list.loading ? "Loading…" : total === 0 && !search && !topic && !status && !review ? "No FAQs yet. Press New FAQ, or bring many in from a file under Import / Export." : "No FAQ matches these filters."}</td></tr>
            )}
          </tbody>
        </table>
      </div>

      <div className="flex items-center justify-between text-[12.5px] text-muted-foreground">
        <span>{total} FAQ(s)</span>
        <div className="flex items-center gap-2">
          <Btn small kind="ghost" disabled={page === 0} onClick={() => setPage(p => p - 1)}>Previous</Btn>
          <span>Page {page + 1} of {pages}</span>
          <Btn small kind="ghost" disabled={page + 1 >= pages} onClick={() => setPage(p => p + 1)}>Next</Btn>
        </div>
      </div>

      {editing && <FaqEditor id={editing === "new" ? null : editing} topics={topics} defaultTopicId={topic || undefined} onClose={() => setEditing(null)} onSaved={refresh} />}
      {deleting && (
        <ConfirmBox title="Delete this draft?" yes="Delete" danger onClose={() => setDeleting(null)}
          run={async () => { const out = await api.deleteItem(deleting.id); if (out.ok === false) return out.error; refresh(); return ""; }}>
          <p>“{deleting.question}” will be deleted for good. Only drafts can be deleted; to take a published FAQ away from scholars, archive it instead.</p>
        </ConfirmBox>
      )}
    </div>
  );
}
