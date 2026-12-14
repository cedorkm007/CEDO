import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, Search, Send } from "lucide-react";
import { Btn, ErrorLine, Hint, inputAuto, inputClass, Pill } from "@/faqmanager/components/faqUi";
import * as api from "../helpdeskApi";

const PAGE = 25;
const POLL_MS = 10_000;
const when = (iso: string): string => new Date(iso).toLocaleString("en-PH", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "Asia/Manila" });
const contactOf = (c: { mobile: string; email: string }): string => [c.mobile, c.email].filter(Boolean).join(" · ");

/** Scholar Helpdesk > Visitors: the messages of people who are not signed in (from the public website, /CEDO), and the switch that turns their chat on or off. */
export function VisitorsPanel({ onUnread }: { onUnread: (n: number) => void }) {
  const [counts, setCounts] = useState<api.VisitorCounts | null>(null);
  const [state, setState] = useState<"open" | "resolved">("open");
  const [typed, setTyped] = useState("");
  const [search, setSearch] = useState("");
  const [offset, setOffset] = useState(0);
  const [list, setList] = useState<{ total: number; rows: api.VisitorRow[] } | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [thread, setThread] = useState<api.VisitorThread | null>(null);
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const turn = useRef(0);

  useEffect(() => { const t = setTimeout(() => { setSearch(typed.trim()); setOffset(0); }, 300); return () => clearTimeout(t); }, [typed]);

  const load = useCallback(async () => {
    const mine = ++turn.current;
    const [c, l] = await Promise.all([api.visitorCounts(), api.visitorList(state, search, PAGE, offset)]);
    if (mine !== turn.current) return;
    if (c.ok) { setCounts(c.data); onUnread(c.data.unread); }
    if (l.ok === false) { setError(/not been set up/i.test(l.error) ? "The visitor chat needs the latest database update (supabase_migration_visitor_chat.sql)." : l.error); return; }
    setError(""); setList(l.data);
  }, [state, search, offset, onUnread]);
  useEffect(() => { void load(); const t = setInterval(() => { if (!document.hidden) void load(); }, POLL_MS); return () => clearInterval(t); }, [load]);

  const openChat = useCallback(async (id: string) => {
    const r = await api.visitorOpen(id);
    if (r.ok === false) { setError(r.error); return; }
    setThread(r.data);
  }, []);
  useEffect(() => {
    setThread(null); setText("");
    if (!selected) return;
    void openChat(selected).then(() => void load());
    const t = setInterval(() => { if (!document.hidden) void openChat(selected); }, POLL_MS);
    return () => clearInterval(t);
  }, [selected, openChat]);      // eslint-disable-line react-hooks/exhaustive-deps

  async function act(run: () => Promise<{ ok: boolean; error?: string }>, after?: () => void) {
    setBusy(true); setError("");
    const r = await run();
    setBusy(false);
    if (!r.ok) { setError(r.error ?? "That did not work."); return; }
    after?.();
    if (selected) await openChat(selected);
    await load();
  }
  function toggle() {
    if (!counts) return;
    const on = !counts.enabled;
    if (!window.confirm(on ? "Turn on the visitor chat? Anyone on the public website (/CEDO) will be able to read the FAQs marked for visitors and send messages." : "Turn off the visitor chat? The chat button disappears from the public website.")) return;
    void act(() => api.visitorEnable(on));
  }

  const rows = list?.rows ?? [];
  const total = list?.total ?? 0;
  const chat = thread?.chat;

  return (
    <div className="mt-4 space-y-3">
      {counts && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-white px-3 py-2.5" data-testid="visitor-switch">
          <Pill tone={counts.enabled ? "green" : "grey"}>{counts.enabled ? "Visitor chat is ON" : "Visitor chat is OFF"}</Pill>
          <span className="text-[12.5px] text-muted-foreground">{counts.public_faqs} FAQ{counts.public_faqs === 1 ? "" : "s"} shown to visitors (mark them in FAQ Manager).</span>
          <Btn small kind={counts.enabled ? "ghost" : "primary"} className="ml-auto" disabled={busy} onClick={toggle}>{counts.enabled ? "Turn off visitor chat" : "Turn on visitor chat"}</Btn>
        </div>
      )}
      <ErrorLine>{error}</ErrorLine>
      <div className="grid gap-4 lg:grid-cols-[360px_1fr]">
        <div className={`${selected ? "hidden lg:block" : ""} space-y-3`}>
          <div className="flex flex-wrap gap-2">
            <select aria-label="Show" className={inputAuto} value={state} onChange={e => { setState(e.target.value as "open" | "resolved"); setOffset(0); setSelected(null); }}>
              <option value="open">Open</option><option value="resolved">Resolved</option>
            </select>
            <div className="relative min-w-0 flex-1"><Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <input aria-label="Search visitor chats" className={`${inputClass} pl-8`} placeholder="Name, mobile or email…" value={typed} onChange={e => setTyped(e.target.value)} /></div>
          </div>
          <ul className="space-y-1.5">
            {rows.map(r => (
              <li key={r.id}>
                <button type="button" onClick={() => setSelected(r.id)} className={`w-full rounded-xl border px-3 py-2 text-left ${selected === r.id ? "border-primary bg-muted" : "border-border bg-white hover:bg-muted/50"}`}>
                  <span className="flex items-center gap-2"><span className={`min-w-0 flex-1 truncate text-[13.5px] ${r.unread ? "font-extrabold" : "font-semibold"}`}>{r.name}</span>{r.urgent && <Pill tone="red">Urgent</Pill>}{r.unread && <Pill tone="blue">New</Pill>}</span>
                  <span className="block truncate text-[12px] text-muted-foreground">{contactOf(r)}</span>
                  <span className="block truncate text-[12px] text-muted-foreground">{r.preview}</span>
                  <span className="block text-[11px] text-muted-foreground">{when(r.last_message_at)}</span>
                </button>
              </li>
            ))}
          </ul>
          {list && rows.length === 0 && <p className="text-[13px] text-muted-foreground">{search ? "No chat matches." : "No visitor chats here."}</p>}
          {total > PAGE && (
            <div className="flex items-center justify-between text-[12.5px] text-muted-foreground">
              <button type="button" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE))} className="font-semibold disabled:opacity-40">← Previous</button>
              <span>{offset + 1}–{Math.min(offset + PAGE, total)} of {total}</span>
              <button type="button" disabled={offset + PAGE >= total} onClick={() => setOffset(offset + PAGE)} className="font-semibold disabled:opacity-40">Next →</button>
            </div>
          )}
        </div>
        <div className={selected ? "" : "hidden lg:block"}>
          {!selected && <p className="rounded-xl border border-dashed border-border px-4 py-16 text-center text-[13px] text-muted-foreground">Choose a chat on the left to read it.</p>}
          {selected && !chat && <p className="text-[13px] text-muted-foreground">Loading…</p>}
          {selected && chat && thread && (
            <div className="rounded-xl border border-border bg-white">
              <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2.5">
                <button type="button" aria-label="Back to the list" className="lg:hidden" onClick={() => setSelected(null)}><ArrowLeft size={16} /></button>
                <div className="min-w-0 flex-1"><p className="truncate text-[14px] font-bold">{chat.name} <Pill tone="amber">Visitor</Pill></p><p className="text-[12.5px] text-muted-foreground">{contactOf(chat)} · started {when(chat.created_at)}</p></div>
                <Btn small kind="ghost" disabled={busy} onClick={() => void act(() => api.visitorResolve(chat.id, chat.status === "open"))}>{chat.status === "open" ? "Mark resolved" : "Re-open"}</Btn>
              </div>
              <div className="max-h-[52vh] space-y-2 overflow-y-auto px-3 py-3">
                {thread.messages.map(m => m.sender === "system"
                  ? <p key={m.seq} className="text-center text-[12px] font-semibold text-muted-foreground">{m.body === "reopened" ? "Re-opened" : "Marked resolved"} · {when(m.at)}</p>
                  : (
                    <div key={m.seq} className={`w-fit max-w-[80%] rounded-2xl px-3.5 py-2 text-[13.5px] ${m.sender === "staff" ? "ml-auto bg-primary text-primary-foreground" : "border border-border bg-muted"}`}>
                      <p className="text-[11px] font-bold opacity-70">{m.sender === "staff" ? m.staff || "Staff" : chat.name} · {when(m.at)}</p>
                      <p className="whitespace-pre-wrap break-words">{m.body}</p>
                    </div>
                  ))}
              </div>
              {chat.status === "open" && (
                <form className="space-y-1.5 border-t border-border p-3" onSubmit={e => { e.preventDefault(); if (text.trim()) void act(() => api.visitorReply(chat.id, text), () => setText("")); }}>
                  <textarea aria-label="Reply to the visitor" rows={2} maxLength={2000} className={inputClass} placeholder="Write a reply…" value={text} onChange={e => setText(e.target.value)} />
                  <div className="flex items-center gap-2">
                    <Hint>Visitors are not verified: do not give out any scholar's personal information.</Hint>
                    <Btn small className="ml-auto" disabled={busy || !text.trim()} type="submit"><Send size={13} /> Reply</Btn>
                  </div>
                </form>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
