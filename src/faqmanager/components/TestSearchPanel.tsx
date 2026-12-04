// "Test the search": type what a scholar might type and see which FAQs the chat would offer, with the words used, the words ignored and the scores.
// It uses the same search function the scholar chat will use, so what is seen here is what scholars get.
import { useState } from "react";
import { AlertTriangle, Search, UserRound } from "lucide-react";
import * as api from "../faqApi";
import { Btn, ErrorLine, Hint, inputClass, Pill, StatusPill } from "./faqUi";
import type { FaqStatus } from "../faqLogic";

const EXAMPLES = ["how do i renew", "magrenew ako", "unsa ang SDP credits", "nakalimutan ko password", "kailan ang deadline ng grades"];

export function TestSearchPanel({ onOpen }: { onOpen: (id: string) => void }) {
  const [text, setText] = useState("");
  const [drafts, setDrafts] = useState(false);
  const [result, setResult] = useState<api.SearchTest | null>(null);
  const [asked, setAsked] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function run(query = text) {
    if (!query.trim()) return;
    setBusy(true); setError("");
    const out = await api.testSearch(query, drafts);
    setBusy(false);
    if (out.ok === false) { setError(out.error); setResult(null); return; }
    setResult(out.data); setAsked(query);
  }

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <Hint>Type a question the way a scholar would — in English, Filipino or Bisaya, with or without mistakes. Nothing here is saved or sent to anyone.</Hint>
      <form onSubmit={e => { e.preventDefault(); void run(); }} className="flex flex-wrap gap-2">
        <div className="relative min-w-[220px] flex-1">
          <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <input value={text} onChange={e => setText(e.target.value)} maxLength={200} placeholder="Type a scholar's question" aria-label="A scholar's question" className={`${inputClass} pl-8`} />
        </div>
        <Btn disabled={busy || !text.trim()} type="submit">{busy ? "Searching…" : "Test"}</Btn>
      </form>
      <label className="flex items-center gap-2 text-[12.5px]"><input type="checkbox" checked={drafts} onChange={e => setDrafts(e.target.checked)} /> Also look in drafts (to see how a FAQ you are still writing would do). Scholars never see drafts.</label>
      <div className="flex flex-wrap gap-1.5">
        {EXAMPLES.map(ex => <button key={ex} type="button" onClick={() => { setText(ex); void run(ex); }} className="rounded-full border border-border bg-white px-2.5 py-1 text-[12px] hover:bg-muted">{ex}</button>)}
      </div>
      <ErrorLine>{error}</ErrorLine>

      {result && (
        <div className="space-y-3">
          <p className="text-[12.5px] text-muted-foreground">Results for “{asked}”</p>
          {result.flags.urgent && (
            <div className="flex gap-2 rounded-lg border border-red-300 bg-red-50 p-3 text-[13px] text-red-800">
              <AlertTriangle size={16} className="mt-0.5 shrink-0" />
              <p><strong>Urgent words found</strong> (“{result.flags.urgent_phrase}”). In the chat, the scholar would be shown the hotline message and the message would go to staff straight away — no FAQ is offered.</p>
            </div>
          )}
          {result.flags.wants_staff && !result.flags.urgent && (
            <div className="flex gap-2 rounded-lg border border-sky-300 bg-sky-50 p-3 text-[13px] text-sky-900">
              <UserRound size={16} className="mt-0.5 shrink-0" />
              <p><strong>Wants to talk to staff</strong> (“{result.flags.staff_phrase}”). In the chat, the scholar would be offered to talk to a staff member.</p>
            </div>
          )}
          <div className="space-y-2">
            {result.matches.map((m, i) => (
              <div key={m.id} className="rounded-lg border border-border bg-white p-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-[11px] font-bold text-muted-foreground">#{i + 1} · {m.topic_name ?? "No topic"}</p>
                    <button type="button" onClick={() => onOpen(m.id)} className="text-left text-[14px] font-semibold hover:underline">{m.question}</button>
                    {m.keywords.length > 0 && <p className="mt-0.5 text-[11.5px] text-muted-foreground">Keywords: {m.keywords.join(", ")}</p>}
                  </div>
                  <div className="flex items-center gap-2"><StatusPill status={m.status as FaqStatus} /><Pill tone="green">score {Number(m.score).toFixed(2)}</Pill></div>
                </div>
              </div>
            ))}
            {!result.matches.length && (
              <div className="rounded-lg border border-dashed border-border bg-muted/40 p-4 text-[13px]">
                <p className="font-semibold">No FAQ is good enough.</p>
                <p className="text-muted-foreground">The chat would say it could not find an answer and offer the topic menu and “Talk to staff”. If a scholar might really ask this, add its words as keywords to the FAQ that should answer it, or write a new FAQ.</p>
              </div>
            )}
          </div>
          <div className="rounded-lg bg-muted/50 p-3 text-[12.5px]">
            <p><strong>Words used:</strong> {result.words_used.length ? result.words_used.join(", ") : <em>none</em>}</p>
            <p className="mt-1"><strong>Words ignored</strong> (too common to help): {result.words_ignored.length ? result.words_ignored.join(", ") : <em>none</em>}</p>
            <p className="mt-1 text-muted-foreground">A FAQ must score at least {Number(result.minimum).toFixed(2)} to be offered (changeable under Settings). A keyword match counts most, then the question, then the answer.</p>
          </div>
        </div>
      )}
    </div>
  );
}
