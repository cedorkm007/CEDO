// The scholar's side of the chats that CEDO staff started: a list ("Messages from staff") and one thread. A GROUP is one thread for everyone in it:
// everyone sees every message and reply; scholars see each other only by first name and the first letter of the surname. An individual chat is only between the scholar and staff.
import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2, LogOut, Send, Users } from "lucide-react";
import * as api from "./chatApi";
import type { GroupItem, GroupMessage, GroupOpen, Lang } from "./chatApi";
import { t } from "./chatText";

const POLL_MS = 5000;

/** The centre lines of a thread ("group_created", "removed:Ana C.") in the scholar's language. */
export function systemWords(lang: Lang, body: string): string {
  if (body === "group_created") return t(lang, "sysGroupCreated");
  if (body === "closed") return t(lang, "sysClosed");
  if (body === "reopened") return t(lang, "sysReopened");
  if (body.startsWith("removed:")) return t(lang, "sysRemoved", { name: body.slice(8) });
  if (body.startsWith("left:")) return t(lang, "sysLeft", { name: body.slice(5) });
  return body;
}

export function GroupList({ lang, onOpen }: { lang: Lang; onOpen: (id: string) => void }) {
  const [rows, setRows] = useState<GroupItem[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => { void api.chatGroups().then(r => { if (r.ok) setRows(r.data); else { setError(r.error); setRows([]); } }); }, []);
  return (
    <div className="flex-1 space-y-2 overflow-y-auto p-4">
      <p className="text-[12.5px] text-slate-500">{t(lang, "groupsHint")}</p>
      {!rows && <p className="flex items-center gap-2 text-[13px] text-slate-500"><Loader2 size={14} className="animate-spin" /> {t(lang, "loading")}</p>}
      {rows && !rows.length && !error && <p className="text-[13px] text-slate-500">{t(lang, "noGroups")}</p>}
      {error && <p role="alert" className="text-[13px] text-red-700">{error}</p>}
      {(rows ?? []).map(g => (
        <button key={g.id} type="button" onClick={() => onOpen(g.id)} className="w-full rounded-xl border border-[#e6ecf5] bg-white p-3 text-left hover:bg-[#eef3fb]">
          <p className="flex items-center gap-1.5 text-[13.5px] font-semibold text-[#062444]">
            {g.kind === "group" && <Users size={14} />}<span className="min-w-0 truncate">{g.kind === "group" ? g.title : t(lang, "kindIndividual")}</span>
            {g.unread && <span className="ml-auto rounded-full bg-red-600 px-1.5 py-0.5 text-[10.5px] font-bold text-white">{t(lang, "newReply")}</span>}
          </p>
          <p className="line-clamp-2 text-[12.5px] text-slate-600">{g.preview || "…"}</p>
          <p className="text-[11.5px] text-slate-500">{g.kind === "group" ? `${t(lang, "kindGroup")} · ${t(lang, "groupMembers", { n: g.members })} · ` : ""}{new Date(g.updated_at).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}{g.state === "closed" ? ` · ${t(lang, "stateResolved")}` : ""}</p>
        </button>
      ))}
    </div>
  );
}

export function GroupThread({ lang, id, onLeft }: { lang: Lang; id: string; onLeft: () => void }) {
  const [data, setData] = useState<GroupOpen | null>(null);
  const [messages, setMessages] = useState<GroupMessage[]>([]);
  const [state, setState] = useState<"open" | "closed">("open");
  const [error, setError] = useState("");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  const busyRef = useRef(false); busyRef.current = busy;

  const load = useCallback(async () => {
    const r = await api.chatGroupOpen(id);
    if (r.ok === false) { setError(r.error); return; }
    setError(""); setData(r.data); setMessages(r.data.messages); setState(r.data.group.state);
  }, [id]);
  useEffect(() => { setData(null); setMessages([]); void load(); }, [load]);
  // The thread is read again every few seconds while it is open and the page is visible (the other scholars' replies, and anything staff hid, show up).
  useEffect(() => {
    const timer = setInterval(() => { if (!document.hidden && !busyRef.current) void load(); }, POLL_MS);
    return () => clearInterval(timer);
  }, [load]);
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [messages.length]);

  async function send() {
    const v = text.trim();
    if (!v || busy) return;
    setBusy(true); setError("");
    const r = await api.chatGroupSend(id, v);
    setBusy(false);
    if (r.ok === false) { setError(r.error); return; }
    setText("");
    setMessages(prev => { const ids = new Set(prev.map(m => m.id)); return [...prev, ...r.data.messages.filter(m => !ids.has(m.id))]; });
  }
  async function leave() {
    setBusy(true);
    const r = await api.chatGroupLeave(id);
    setBusy(false);
    if (r.ok === false) { setError(r.error); setLeaving(false); return; }
    onLeft();
  }

  if (!data) return <p className="flex flex-1 items-center justify-center gap-2 text-[13px] text-slate-500">{error ? <span role="alert" className="text-red-700">{error}</span> : <><Loader2 size={16} className="animate-spin" /> {t(lang, "loading")}</>}</p>;
  const group = data.group.kind === "group";
  return (
    <>
      <div className="shrink-0 border-b border-[#e6ecf5] bg-white px-4 py-2.5">
        <p className="flex items-center gap-1.5 text-[13.5px] font-bold text-[#062444]">{group && <Users size={14} />}{group ? data.group.title : t(lang, "kindIndividual")}</p>
        <p className="text-[11.5px] text-slate-500">{group ? t(lang, "groupPrivacy") : t(lang, "individualPrivacy")}</p>
      </div>
      <div className="flex-1 space-y-2.5 overflow-y-auto p-4" aria-live="polite" data-testid="group-thread">
        {messages.map(m => {
          if (m.sender === "system") return <p key={m.id} className="text-center text-[11.5px] italic text-slate-500">{systemWords(lang, m.body)}</p>;
          const mine = m.mine, staff = m.sender === "staff";
          return (
            <div key={m.id} className={`flex ${mine ? "justify-end" : "justify-start"}`}>
              <div className="max-w-[88%]">
                <p className={`mb-0.5 text-[11px] font-bold text-slate-500 ${mine ? "text-right" : ""}`}>{mine ? t(lang, "groupYou") : staff ? `${t(lang, "staffName")}${m.name ? ` · ${m.name}` : ""}` : m.name}</p>
                <div className={`rounded-2xl px-3.5 py-2.5 text-[13.5px] ${m.hidden ? "border border-dashed border-slate-300 bg-slate-50 italic text-slate-500" : mine ? "rounded-br-md bg-[#062444] text-white" : staff ? "rounded-bl-md border border-[#0088cc]/40 bg-sky-50 text-slate-800" : "rounded-bl-md border border-[#e6ecf5] bg-white text-slate-800"}`}>
                  <p className="whitespace-pre-line break-words">{m.hidden ? t(lang, "groupRemoved") : m.body}</p>
                </div>
              </div>
            </div>
          );
        })}
        <div ref={end} />
      </div>
      <div className="shrink-0 border-t border-[#e6ecf5] bg-white p-3">
        {error && <p role="alert" className="mb-2 text-[12.5px] text-red-700">{error}</p>}
        {state === "closed" ? <p className="rounded-lg bg-[#eef3fb] px-3 py-2 text-[12.5px] text-[#062444]">{t(lang, "groupClosed")}</p> : (
          <form onSubmit={e => { e.preventDefault(); void send(); }} className="flex gap-2">
            <input value={text} onChange={e => setText(e.target.value)} maxLength={500} placeholder={t(lang, "groupPlaceholder")} aria-label={t(lang, "groupPlaceholder")} className="min-w-0 flex-1 rounded-xl border border-[#062444]/20 px-3.5 py-2.5 text-[14px] outline-none focus:border-[#0088cc]" />
            <button type="submit" disabled={busy || !text.trim()} aria-label={t(lang, "send")} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#062444] text-white disabled:opacity-50"><Send size={17} /></button>
          </form>
        )}
        {group && (leaving ? (
          <p className="mt-2 flex flex-wrap items-center gap-2 text-[12.5px] text-slate-700">{t(lang, "groupLeaveAsk")}
            <button type="button" disabled={busy} onClick={() => void leave()} className="rounded-full bg-red-600 px-3 py-1 text-[12px] font-bold text-white">{t(lang, "groupLeaveYes")}</button>
            <button type="button" onClick={() => setLeaving(false)} className="rounded-full border border-[#062444]/25 px-3 py-1 text-[12px] font-semibold text-[#062444]">{t(lang, "cancel")}</button></p>
        ) : (
          <button type="button" onClick={() => setLeaving(true)} className="mt-2 inline-flex items-center gap-1 text-[12px] font-semibold text-slate-500 hover:text-red-700"><LogOut size={12} /> {t(lang, "groupLeave")}</button>
        ))}
      </div>
    </>
  );
}
