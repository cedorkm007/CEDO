// One chat for staff: who the scholar is, the whole conversation (what the assistant showed too), the answer box with quick replies, internal notes, hand over and resolve.
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, ArrowLeft, CheckCircle2, Lightbulb, ListPlus, RotateCcw, Send, StickyNote, UserPlus } from "lucide-react";
import { ModalShell } from "@/sead/components/SeadUiShell";
import { Btn, ConfirmBox, ErrorLine, Hint, OkLine, Pill, inputClass } from "@/faqmanager/components/faqUi";
import * as api from "../helpdeskApi";
import { draftProblem } from "../reportsLogic";
import { STATE_LABEL, STATE_TONE, ago, describeAutomatic, fillQuickReply, senderLabel, transferProblem } from "../helpdeskLogic";
import { QuickRepliesBox } from "./QuickReplies";

const POLL_MS = 5000;

function TransferBox({ chatId, onDone, onClose }: { chatId: string; onDone: () => void; onClose: () => void }) {
  const [people, setPeople] = useState<api.StaffChoice[] | null>(null);
  const [to, setTo] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { void api.staffList(chatId).then(r => { if (r.ok) setPeople(r.data); else { setPeople([]); setError(r.error); } }); }, [chatId]);
  async function go() {
    const problem = transferProblem(to, note);
    if (problem) { setError(problem); return; }
    setBusy(true); setError("");
    const r = await api.transfer(chatId, to, note.trim());
    setBusy(false);
    if (r.ok === false) { setError(r.error); return; }
    onDone();
  }
  return createPortal(
    <ModalShell title="Hand this chat to a colleague" onClose={onClose}>
      <label className="block space-y-1">
        <span className="text-[12.5px] font-bold">Who should take it?</span>
        <select className={inputClass} value={to} onChange={e => setTo(e.target.value)} disabled={!people}>
          <option value="">{people ? "Choose…" : "Loading…"}</option>
          {(people ?? []).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </label>
      <label className="block space-y-1">
        <span className="text-[12.5px] font-bold">A note for them (the scholar never sees it)</span>
        <textarea className={`${inputClass} resize-y`} rows={3} maxLength={500} value={note} onChange={e => setNote(e.target.value)} />
      </label>
      <ErrorLine>{error}</ErrorLine>
      <div className="flex justify-end gap-2"><Btn kind="ghost" onClick={onClose}>Cancel</Btn><Btn disabled={busy} onClick={() => void go()}>{busy ? "Please wait…" : "Hand over"}</Btn></div>
    </ModalShell>,
    document.body,
  );
}

/** "Turn into FAQ": sends a question and an answer to the FAQ Manager as a draft request. The database takes the scholar's name, e-mail addresses and long numbers out. */
function DraftFaqBox({ chatId, question, answer, onClose }: { chatId: string; question: string; answer: string; onClose: () => void }) {
  const [q, setQ] = useState(question.slice(0, 300));
  const [a, setA] = useState(answer);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<{ question: string; answer: string } | null>(null);
  async function go() {
    const problem = draftProblem(q, a);
    if (problem) { setError(problem); return; }
    setBusy(true); setError("");
    const r = await api.draftFaq(chatId, q.trim(), a.trim());
    setBusy(false);
    if (r.ok === false) { setError(r.error); return; }
    setSaved(r.data);
  }
  return createPortal(
    <ModalShell title="Turn into FAQ" onClose={onClose}>
      {saved ? (
        <>
          <OkLine>Sent to the FAQ Manager as a draft request. This is what was saved:</OkLine>
          <p className="rounded-lg bg-muted/60 px-3 py-2 text-[13px]"><span className="font-bold">Question:</span> {saved.question}</p>
          <p className="whitespace-pre-wrap rounded-lg bg-muted/60 px-3 py-2 text-[13px]"><span className="font-bold">Answer:</span> {saved.answer}</p>
          <div className="flex justify-end"><Btn onClick={onClose}>Done</Btn></div>
        </>
      ) : (
        <>
          <Hint>Write the question the way other scholars would ask it, and a short answer that works for everyone. The scholar's name, e-mail addresses and long numbers are taken out automatically, and the chat is not linked to the request. Please check that nothing personal is left. The FAQ Manager decides whether it becomes a FAQ.</Hint>
          <label className="block space-y-1">
            <span className="text-[12.5px] font-bold">The question</span>
            <input className={inputClass} maxLength={300} value={q} onChange={e => setQ(e.target.value)} />
          </label>
          <label className="block space-y-1">
            <span className="text-[12.5px] font-bold">The answer</span>
            <textarea className={`${inputClass} resize-y`} rows={6} maxLength={4000} value={a} onChange={e => setA(e.target.value)} />
          </label>
          <ErrorLine>{error}</ErrorLine>
          <div className="flex justify-end gap-2"><Btn kind="ghost" onClick={onClose}>Cancel</Btn><Btn disabled={busy} onClick={() => void go()}>{busy ? "Please wait…" : "Send to the FAQ Manager"}</Btn></div>
        </>
      )}
    </ModalShell>,
    document.body,
  );
}

export function ChatView({ id, onBack, onChanged, full = true }: { id: string; onBack: () => void; onChanged: () => void; full?: boolean }) {
  const [data, setData] = useState<api.OpenChat | null>(null);
  const [error, setError] = useState("");
  const [text, setText] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [quick, setQuick] = useState<api.QuickReply[]>([]);
  const [box, setBox] = useState<"" | "transfer" | "quick" | "resolve" | "faq">("");
  const bottom = useRef<HTMLDivElement>(null);
  const last = useRef(0);

  const load = useCallback(async () => {
    const r = await api.openChat(id);
    if (r.ok === false) { setError(r.error); return; }
    setError(""); setData(r.data);
  }, [id]);
  // Quick replies are for Helpdesk staff only; the database refuses them for consultation staff, so they are not asked for.
  const loadQuick = useCallback(async () => { if (!full) return; const r = await api.quickList(); if (r.ok) setQuick(r.data); }, [full]);

  useEffect(() => { setData(null); setText(""); setNote(""); setProblem(""); last.current = 0; void load(); void loadQuick(); }, [id, load, loadQuick]);
  useEffect(() => {
    const t = setInterval(() => { if (!document.hidden) void load(); }, POLL_MS);
    return () => clearInterval(t);
  }, [load]);
  useEffect(() => {
    const n = data?.messages.length ?? 0;
    if (n !== last.current) { last.current = n; bottom.current?.scrollIntoView({ block: "end" }); }
  }, [data]);

  async function act(run: () => Promise<{ ok: true } | { ok: false; error: string }>, then?: () => void) {
    setBusy(true); setProblem("");
    const r = await run();
    setBusy(false);
    if (r.ok === false) { setProblem(r.error); return; }
    then?.(); await load(); onChanged();
  }
  async function send() {
    const t = text.trim();
    if (!t) { setProblem("Write your answer first."); return; }
    await act(() => api.reply(id, t), () => setText(""));
  }
  async function saveNote() {
    const t = note.trim();
    if (!t) { setProblem("Write the note first."); return; }
    await act(() => api.addNote(id, t), () => setNote(""));
  }

  if (error && !data) return <div className="space-y-3 p-4"><Btn kind="ghost" onClick={onBack} className="lg:hidden"><ArrowLeft size={14} /> Back</Btn><ErrorLine>{error}</ErrorLine></div>;
  if (!data) return <p className="p-6 text-center text-[13px] text-muted-foreground">Loading the chat…</p>;
  const c = data.conversation, s = data.scholar;
  const canAct = c.can_act;
  const timeline = [
    ...data.messages.map(m => ({ at: m.created_at, seq: m.seq, kind: "msg" as const, m })),
    ...data.transfers.map(t => ({ at: t.created_at, seq: Number.MAX_SAFE_INTEGER, kind: "transfer" as const, t })),
  ].sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || (a.seq - b.seq));

  return (
    <div className="flex min-h-[70vh] flex-col rounded-xl border border-border bg-white">
      <div className="space-y-2 border-b border-border p-4">
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={onBack} className="rounded p-1 text-muted-foreground hover:bg-muted lg:hidden" aria-label="Back to the list"><ArrowLeft size={16} /></button>
          <h2 className="text-[15px] font-bold text-foreground">{s.name} <span className="font-normal text-muted-foreground">· {s.scholar_id_number}</span></h2>
          {c.urgent && <span className="inline-flex items-center gap-1 rounded-full bg-red-600 px-2 py-0.5 text-[11px] font-bold text-white"><AlertTriangle size={11} /> URGENT</span>}
          <Pill tone={STATE_TONE[c.state]}>{STATE_LABEL[c.state]}</Pill>
          <span className="text-[12px] text-muted-foreground">{c.assigned_name ? `Held by ${c.mine ? "you" : c.assigned_name}` : "Nobody has it yet"}</span>
        </div>
        <p className="text-[12.5px] text-muted-foreground">{[s.school, s.course, s.year_level, s.status].filter(Boolean).join(" · ")}{s.earlier_chats > 0 ? ` · ${s.earlier_chats} earlier chat${s.earlier_chats === 1 ? "" : "s"}` : ""}</p>
        <p className="rounded-lg bg-muted/60 px-3 py-2 text-[13px]"><span className="font-bold">{c.category || "No category"}:</span> {c.description || "—"}</p>
        {c.urgent && <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[12.5px] text-red-800">The scholar wrote words that may mean they are in danger. They were shown the hotline numbers. Please answer as soon as you can.</p>}
        <div className="flex flex-wrap gap-2">
          {c.state !== "resolved" && !c.assigned_name && <Btn small disabled={busy} onClick={() => void act(() => api.claim(id))}>Take this chat</Btn>}
          {c.state !== "resolved" && canAct && <Btn small kind="ghost" onClick={() => setBox("transfer")}><UserPlus size={13} /> Hand over</Btn>}
          {c.state !== "resolved" && (c.mine || !c.assigned_name) && <Btn small kind="ghost" disabled={busy} onClick={() => setBox("resolve")}><CheckCircle2 size={13} /> Resolve</Btn>}
          {c.state === "resolved" && <Btn small kind="ghost" disabled={busy} onClick={() => void act(() => api.reopen(id))}><RotateCcw size={13} /> Re-open</Btn>}
          {full && <Btn small kind="ghost" onClick={() => setBox("faq")}><Lightbulb size={13} /> Turn into FAQ</Btn>}
        </div>
      </div>

      <div className="min-h-[220px] flex-1 space-y-2 overflow-y-auto bg-slate-50 p-4" aria-label="Conversation" style={{ maxHeight: "50vh" }}>
        {timeline.map((row, i) => {
          if (row.kind === "transfer") return <p key={`t${i}`} className="text-center text-[11.5px] italic text-muted-foreground">{row.t.from_name || "Someone"} handed this chat to {row.t.to_name}{row.t.note ? ` — "${row.t.note}"` : ""} · {ago(row.t.created_at)}</p>;
          const m = row.m;
          if (m.sender === "assistant" || m.sender === "system") return <p key={m.id} className="text-center text-[11.5px] italic text-muted-foreground">{senderLabel(m.sender)}: {describeAutomatic(m)}</p>;
          if (m.kind === "status") return <p key={m.id} className="text-center text-[11.5px] italic text-muted-foreground">{describeAutomatic(m)}</p>;
          const mine = m.sender === "staff";
          return (
            <div key={m.id} className={`flex ${mine ? "justify-end" : "justify-start"}`}>
              <div className={`max-w-[85%] rounded-2xl px-3 py-2 text-[13.5px] ${mine ? "bg-[#062444] text-white" : "border border-border bg-white text-foreground"}`}>
                <p className={`mb-0.5 text-[11px] font-bold ${mine ? "text-white/70" : "text-muted-foreground"}`}>{senderLabel(m.sender, String(m.payload?.staff_name ?? ""))} · {ago(m.created_at)}</p>
                <p className="whitespace-pre-wrap break-words">{m.body}</p>
              </div>
            </div>
          );
        })}
        <div ref={bottom} />
      </div>

      <div className="space-y-2 border-t border-border p-4">
        <ErrorLine>{problem}</ErrorLine>
        {c.state === "resolved" ? (
          <Hint>This chat is resolved. The scholar can still write for a few days, and that opens it again. You can also re-open it.</Hint>
        ) : !canAct ? (
          <Hint>This chat is held by {c.assigned_name}. Only they can answer it, unless they hand it over to you.</Hint>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2">
              {full && <select aria-label="Quick replies" className="rounded-lg border border-border bg-white px-2 py-1.5 text-[12.5px]" value="" onChange={e => { const q = quick.find(x => x.id === e.target.value); if (q) setText(fillQuickReply(q.body, s.name)); }}>
                <option value="">Insert a quick reply…</option>
                {quick.map(q => <option key={q.id} value={q.id}>{q.title}{q.shared ? " (shared)" : ""}</option>)}
              </select>}
              {full && <button type="button" onClick={() => setBox("quick")} className="inline-flex items-center gap-1 text-[12.5px] font-semibold text-[#0088cc] hover:underline"><ListPlus size={13} /> Manage</button>}
              {!data.office.open && <span className="text-[11.5px] text-muted-foreground">The office is closed now; the scholar was told staff are back {data.office.next_open}.</span>}
            </div>
            <textarea aria-label="Your answer" className={`${inputClass} resize-y`} rows={3} maxLength={2000} placeholder="Write your answer to the scholar…" value={text} onChange={e => setText(e.target.value)}
              onKeyDown={e => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) void send(); }} />
            <div className="flex items-center justify-between"><Hint>The scholar sees your first name. Ctrl+Enter sends.</Hint><Btn disabled={busy || !text.trim()} onClick={() => void send()}><Send size={14} /> Send answer</Btn></div>
          </>
        )}
      </div>

      <div className="space-y-2 border-t border-border bg-amber-50/50 p-4">
        <p className="flex items-center gap-1.5 text-[12.5px] font-bold text-amber-900"><StickyNote size={13} /> Internal notes (only staff see these)</p>
        {data.notes.map(n => <p key={n.id} className="rounded-lg bg-amber-100/70 px-3 py-1.5 text-[12.5px]"><span className="font-bold">{n.staff_name}</span> · {ago(n.created_at)}: {n.body}</p>)}
        <div className="flex gap-2">
          <input aria-label="Write a note" className={inputClass} maxLength={2000} placeholder="Add a note for your colleagues…" value={note} onChange={e => setNote(e.target.value)} onKeyDown={e => { if (e.key === "Enter") void saveNote(); }} />
          <Btn kind="ghost" disabled={busy || !note.trim()} onClick={() => void saveNote()}>Add note</Btn>
        </div>
      </div>

      {box === "transfer" && <TransferBox chatId={id} onClose={() => setBox("")} onDone={() => { setBox(""); void load(); onChanged(); }} />}
      {box === "faq" && <DraftFaqBox chatId={id} question={c.description} answer={[...data.messages].reverse().find(m => m.sender === "staff")?.body ?? ""} onClose={() => setBox("")} />}
      {box === "quick" && <QuickRepliesBox list={quick} onChanged={() => void loadQuick()} onClose={() => setBox("")} />}
      {box === "resolve" && (
        <ConfirmBox title="Resolve this chat?" yes="Resolve" onClose={() => setBox("")} run={async () => { const r = await api.resolve(id); if (r.ok === false) return r.error; await load(); onChanged(); return ""; }}>
          The scholar is told the chat is resolved, and can still write in it for a few days. If they write again, it opens again.
        </ConfirmBox>
      )}
    </div>
  );
}
