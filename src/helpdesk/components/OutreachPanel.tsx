// "Staff chats": the individual and group chats that staff started. A list on the left, one thread on the right (like the Chats view).
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, EyeOff, Lock, LockOpen, Send, UserMinus, Users } from "lucide-react";
import { Btn, ConfirmBox, ErrorLine, Hint, Pill, inputClass } from "@/faqmanager/components/faqUi";
import * as api from "../helpdeskApi";
import { ago } from "../helpdeskLogic";
import { MAX_TEXT, systemLine } from "../outreachLogic";

const POLL_MS = 5000;

function GroupView({ id, onBack, onChanged }: { id: string; onBack: () => void; onChanged: () => void }) {
  const [data, setData] = useState<api.OpenGroup | null>(null);
  const [error, setError] = useState("");
  const [text, setText] = useState("");
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const [showMembers, setShowMembers] = useState(false);
  const [remove, setRemove] = useState<api.GroupMember | null>(null);
  const [closing, setClosing] = useState(false);
  const bottom = useRef<HTMLDivElement>(null);
  const last = useRef(0);

  const load = useCallback(async () => {
    const r = await api.groupOpen(id);
    if (r.ok === false) { setError(r.error); return; }
    setError(""); setData(r.data);
  }, [id]);
  useEffect(() => { setData(null); setText(""); setProblem(""); setShowMembers(false); last.current = 0; void load(); }, [id, load]);
  useEffect(() => { const t = setInterval(() => { if (!document.hidden) void load(); }, POLL_MS); return () => clearInterval(t); }, [load]);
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
    if (!t) { setProblem("Write your message first."); return; }
    await act(() => api.groupSay(id, t), () => setText(""));
  }

  if (error && !data) return <div className="space-y-3 p-4"><Btn kind="ghost" onClick={onBack} className="lg:hidden"><ArrowLeft size={14} /> Back</Btn><ErrorLine>{error}</ErrorLine></div>;
  if (!data) return <p className="p-6 text-center text-[13px] text-muted-foreground">Loading the chat…</p>;
  const g = data.group, group = g.kind === "group", closed = g.state === "closed";
  const active = data.members.filter(m => m.active);
  const heading = group ? g.title : (data.members[0]?.name ?? "Scholar");

  return (
    <div className="flex min-h-[70vh] flex-col rounded-xl border border-border bg-white">
      <div className="space-y-2 border-b border-border p-4">
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={onBack} className="rounded p-1 text-muted-foreground hover:bg-muted lg:hidden" aria-label="Back to the list"><ArrowLeft size={16} /></button>
          <h2 className="text-[15px] font-bold text-foreground">{heading}{!group && data.members[0] && <span className="font-normal text-muted-foreground"> · {data.members[0].scholar_id_number}</span>}</h2>
          <Pill tone={group ? "blue" : "grey"}>{group ? "Group" : "Individual"}</Pill>
          <Pill tone={closed ? "grey" : "green"}>{closed ? "Closed" : "Open"}</Pill>
        </div>
        <p className="text-[12.5px] text-muted-foreground">Started by {g.created_by_name} · {ago(g.created_at)}{group ? ` · ${active.length} scholar${active.length === 1 ? "" : "s"} in the group` : ""}</p>
        {group && g.filter_text && <p className="rounded-lg bg-muted/60 px-3 py-2 text-[12.5px]"><span className="font-bold">Chosen with:</span> {g.filter_text}</p>}
        <div className="flex flex-wrap gap-2">
          {group && <Btn small kind="ghost" onClick={() => setShowMembers(s => !s)}><Users size={13} /> {showMembers ? "Hide the members" : "Members"}</Btn>}
          {closed ? <Btn small kind="ghost" disabled={busy} onClick={() => void act(() => api.groupClose(id, false))}><LockOpen size={13} /> Open it again</Btn>
            : <Btn small kind="ghost" disabled={busy} onClick={() => setClosing(true)}><Lock size={13} /> Close the chat</Btn>}
        </div>
        {group && showMembers && (
          <ul className="max-h-48 divide-y divide-border overflow-y-auto rounded-lg border border-border text-[13px]" aria-label="Members">
            {data.members.map(m => (
              <li key={m.scholar_id_number} className="flex items-center justify-between gap-2 px-3 py-1.5">
                <span className={m.active ? "" : "text-muted-foreground"}>{m.name} <span className="text-muted-foreground">· {m.scholar_id_number}</span>{!m.active && <span className="ml-2 text-[12px]">{m.removed_by_staff ? "(removed)" : "(left the group)"}</span>}</span>
                {m.active && <button type="button" className="inline-flex items-center gap-1 text-[12px] font-semibold text-red-700 hover:underline" onClick={() => setRemove(m)}><UserMinus size={12} /> Remove</button>}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="min-h-[220px] flex-1 space-y-2 overflow-y-auto bg-slate-50 p-4" aria-label="Conversation" style={{ maxHeight: "50vh" }}>
        {data.messages.map(m => {
          if (m.sender === "system") return <p key={m.id} className="text-center text-[11.5px] italic text-muted-foreground">{systemLine(m.body)} · {ago(m.created_at)}</p>;
          const mine = m.sender === "staff";
          return (
            <div key={m.id} className={`flex items-end gap-1 ${mine ? "justify-end" : "justify-start"}`}>
              <div className={`max-w-[85%] rounded-2xl px-3 py-2 text-[13.5px] ${mine ? "bg-[#062444] text-white" : "border border-border bg-white text-foreground"} ${m.hidden ? "opacity-60" : ""}`}>
                <p className={`mb-0.5 text-[11px] font-bold ${mine ? "text-white/70" : "text-muted-foreground"}`}>{m.name}{mine ? " (staff)" : m.scholar_id_number ? ` · ${m.scholar_id_number}` : ""} · {ago(m.created_at)}</p>
                <p className="whitespace-pre-wrap break-words">{m.body}</p>
                {m.hidden && <p className={`mt-1 text-[11px] italic ${mine ? "text-white/70" : "text-muted-foreground"}`}>Hidden: the scholars see “removed by staff”.</p>}
              </div>
              <button type="button" disabled={busy} title={m.hidden ? "Show this message to the scholars again" : "Hide this message from the scholars"} aria-label={m.hidden ? "Show this message again" : "Hide this message"}
                onClick={() => void act(() => api.groupHide(m.id, !m.hidden))} className="mb-1 rounded p-1 text-muted-foreground hover:bg-muted"><EyeOff size={13} /></button>
            </div>
          );
        })}
        <div ref={bottom} />
      </div>

      <div className="space-y-2 border-t border-border p-4">
        <ErrorLine>{problem}</ErrorLine>
        {closed ? <Hint>This chat is closed: nobody can write in it. Open it again to continue. Closed chats are erased after the number of months set in the FAQ Manager's Settings.</Hint> : (
          <>
            <textarea aria-label="Your message" className={`${inputClass} resize-y`} rows={3} maxLength={MAX_TEXT} placeholder={group ? "Write to the whole group…" : "Write to the scholar…"} value={text} onChange={e => setText(e.target.value)}
              onKeyDown={e => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) void send(); }} />
            <div className="flex items-center justify-between"><Hint>{group ? "Everyone in the group sees this. " : ""}The scholars see your first name. Ctrl+Enter sends.</Hint><Btn disabled={busy || !text.trim()} onClick={() => void send()}><Send size={14} /> Send</Btn></div>
          </>
        )}
      </div>

      {remove && (
        <ConfirmBox title="Remove from the group?" yes="Remove" danger onClose={() => setRemove(null)} run={async () => { const r = await api.groupRemoveMember(id, remove.scholar_id_number); if (r.ok === false) return r.error; await load(); onChanged(); return ""; }}>
          {remove.name} will no longer see or write in this group. The others see a line saying they were removed.
        </ConfirmBox>
      )}
      {closing && (
        <ConfirmBox title="Close this chat?" yes="Close" onClose={() => setClosing(false)} run={async () => { const r = await api.groupClose(id, true); if (r.ok === false) return r.error; await load(); onChanged(); return ""; }}>
          Nobody, scholars or staff, can write in it until you open it again.
        </ConfirmBox>
      )}
    </div>
  );
}

export function OutreachPanel({ selected, onSelect, refreshKey }: { selected: string | null; onSelect: (id: string | null) => void; refreshKey: number }) {
  const [state, setState] = useState<"open" | "closed">("open");
  const [rows, setRows] = useState<api.GroupRow[] | null>(null);
  const [error, setError] = useState("");
  const turn = useRef(0);
  const load = useCallback(async () => {
    const mine = ++turn.current;
    const r = await api.groups(state);
    if (mine !== turn.current) return;
    if (r.ok === false) { setError(r.error); return; }
    setError(""); setRows(r.data);
  }, [state]);
  useEffect(() => { setRows(null); void load(); }, [load, refreshKey]);
  useEffect(() => { const t = setInterval(() => { if (!document.hidden) void load(); }, 10_000); return () => clearInterval(t); }, [load]);

  return (
    <div className="mt-4 grid gap-4 lg:grid-cols-[360px_1fr]">
      <div className={`${selected ? "hidden lg:block" : ""} space-y-3`}>
        <div className="inline-flex rounded-lg border border-border bg-white p-0.5" role="group" aria-label="Staff chats shown">
          {(["open", "closed"] as const).map(s => <button key={s} type="button" aria-pressed={state === s} onClick={() => { setState(s); onSelect(null); }}
            className={`rounded-md px-3 py-1.5 text-[13px] font-semibold ${state === s ? "bg-primary text-primary-foreground" : "text-foreground hover:bg-muted"}`}>{s === "open" ? "Open" : "Closed"}</button>)}
        </div>
        <ErrorLine>{error}</ErrorLine>
        {!rows ? <p className="rounded-lg border border-dashed border-border px-4 py-8 text-center text-[13px] text-muted-foreground">Loading…</p>
          : rows.length === 0 ? <p className="rounded-lg border border-dashed border-border px-4 py-8 text-center text-[13px] text-muted-foreground">{state === "open" ? "No open chat started by staff. Use “New chat” to start one." : "No closed chat."}</p>
          : (
            <ul className="space-y-2" aria-label="Staff chats">
              {rows.map(r => (
                <li key={r.id}>
                  <button type="button" onClick={() => onSelect(r.id)} aria-current={selected === r.id}
                    className={`block w-full rounded-xl border px-3 py-2.5 text-left transition ${selected === r.id ? "border-[#0088cc] bg-sky-50" : "border-border bg-white hover:bg-muted/50"}`}>
                    <div className="flex items-start justify-between gap-2">
                      <p className="min-w-0 truncate text-[13.5px] font-bold text-foreground">{r.title}</p>
                      <span className="shrink-0 text-[11px] text-muted-foreground">{ago(r.updated_at)}</span>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5">
                      <Pill tone={r.kind === "group" ? "blue" : "grey"}>{r.kind === "group" ? `Group · ${r.members}` : "Individual"}</Pill>
                      {r.replies > 0 && <span className="text-[11.5px] text-muted-foreground">{r.replies} repl{r.replies === 1 ? "y" : "ies"}</span>}
                      {r.last_sender === "scholar" && r.state === "open" && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-900">Scholar wrote last</span>}
                    </div>
                    <p className="mt-1 line-clamp-2 text-[12.5px] text-muted-foreground">{r.last_body}</p>
                    <p className="mt-1 text-[11.5px] text-muted-foreground">Started by {r.created_by_name}</p>
                  </button>
                </li>
              ))}
            </ul>
          )}
      </div>
      <div className={selected ? "" : "hidden lg:block"}>
        {selected ? <GroupView key={selected} id={selected} onBack={() => onSelect(null)} onChanged={() => void load()} />
          : <p className="rounded-xl border border-dashed border-border px-4 py-16 text-center text-[13px] text-muted-foreground">Choose a chat on the left to read it.</p>}
      </div>
    </div>
  );
}
