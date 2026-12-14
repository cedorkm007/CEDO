import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, ExternalLink, Loader2, MessageCircle, Search, Send, X } from "lucide-react";
import { SafeAnswer } from "@/faqmanager/components/faqUi";
import * as api from "./visitorApi";
import { vt, type VisitorWord } from "./visitorText";

const OPEN_POLL_MS = 8_000;
const CLOSED_POLL_MS = 60_000;
const field = "w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-[14px] text-slate-900 focus:border-[#00709f] focus:outline-none";
const solid = "inline-flex items-center justify-center gap-2 rounded-lg bg-[#062444] px-4 py-2.5 text-[14px] font-bold text-white hover:bg-[#0a3a6b] disabled:opacity-50";

type Screen = "home" | "answer" | "form" | "chat";

/** The round button on the public CEDO pages (/CEDO), for people who are not signed in. Nothing is shown unless staff switched the visitor chat on. */
export function VisitorChat() {
  const [lang, setLang] = useState<api.VisitorLang>("en");
  const [data, setData] = useState<api.VisitorMenu | null>(null);
  const [open, setOpen] = useState(false);
  const [screen, setScreen] = useState<Screen>("home");
  const [token, setToken] = useState(() => api.readToken());
  const [messages, setMessages] = useState<api.VisitorMessage[]>([]);
  const [status, setStatus] = useState<"open" | "resolved">("open");
  const [seen, setSeen] = useState(() => api.readSeen());
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<api.VisitorFaqCard[] | null>(null);
  const [current, setCurrent] = useState<api.VisitorAnswer | null>(null);
  const [urgent, setUrgent] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ name: "", mobile: "", email: "", text: "", consent: false });
  const [reply, setReply] = useState("");
  const last = useRef(0);
  const bottom = useRef<HTMLDivElement>(null);
  const t = (key: VisitorWord, vars?: Record<string, string>) => vt(lang, key, vars);

  useEffect(() => { let live = true; void api.menu(lang).then(r => { if (live && r.ok) setData(r.data); }); return () => { live = false; }; }, [lang]);

  const enabled = data?.enabled === true;
  const forget = useCallback(() => { api.saveToken(""); setToken(""); setMessages([]); last.current = 0; setSeen(0); api.saveSeen(0); setStatus("open"); }, []);
  const refresh = useCallback(async () => {
    if (!token) return;
    const r = await api.poll(token, last.current);
    if (r.ok === false) { if (api.isGone(r.error)) { forget(); setScreen("home"); } return; }
    setStatus(r.data.status);
    if (r.data.messages.length === 0) return;
    last.current = Math.max(last.current, ...r.data.messages.map(m => m.seq));
    setMessages(prev => [...prev, ...r.data.messages.filter(m => !prev.some(p => p.seq === m.seq))]);
  }, [token, forget]);

  useEffect(() => {
    if (!enabled || !token) return;
    void refresh();
    const timer = setInterval(() => { if (!document.hidden) void refresh(); }, open && screen === "chat" ? OPEN_POLL_MS : CLOSED_POLL_MS);
    return () => clearInterval(timer);
  }, [enabled, token, open, screen, refresh]);

  const newest = messages.length ? messages[messages.length - 1].seq : 0;
  useEffect(() => { if (open && screen === "chat" && newest) { setSeen(newest); api.saveSeen(newest); bottom.current?.scrollIntoView({ block: "end" }); } }, [open, screen, newest]);

  if (!enabled) return null;

  const faqs = data?.faqs ?? [];
  const unread = messages.some(m => m.sender === "staff" && m.seq > seen) && !(open && screen === "chat");
  const office = data?.office;
  const officeLine = !office ? "" : office.open ? t("openNow", { time: office.reply_time }) : t("closedNow", { next: office.next_open || office.open_time, time: office.reply_time });

  async function doSearch(e: React.FormEvent) {
    e.preventDefault();
    if (!query.trim()) { setFound(null); return; }
    setBusy(true); setError("");
    const r = await api.search(query);
    setBusy(false);
    if (r.ok === false) { setError(r.error); return; }
    setUrgent(r.data.urgent ?? "");
    setFound(r.data.ids.map(id => faqs.find(f => f.id === id)).filter((f): f is api.VisitorFaqCard => !!f));
  }
  async function show(id: string) {
    setBusy(true); setError("");
    const r = await api.answer(id, lang);
    setBusy(false);
    if (r.ok === false) { setError(r.error); return; }
    setCurrent(r.data); setScreen("answer");
  }
  async function startChat(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError("");
    const r = await api.start({ ...form, lang });
    setBusy(false);
    if (r.ok === false) { setError(r.error); return; }
    api.saveToken(r.data.token); last.current = 0; setMessages([]); setStatus("open"); setToken(r.data.token);
    setUrgent(r.data.urgent ?? ""); setForm(f => ({ ...f, text: "", consent: false })); setScreen("chat");
  }
  async function sendReply(e: React.FormEvent) {
    e.preventDefault();
    if (!reply.trim()) return;
    setBusy(true); setError("");
    const r = await api.send(token, reply);
    setBusy(false);
    if (r.ok === false) { setError(r.error); return; }
    if (r.data.urgent) setUrgent(r.data.urgent);
    setReply("");
    await refresh();
  }
  const toStaff = () => { setError(""); setScreen(token ? "chat" : "form"); if (!token && query.trim()) setForm(f => ({ ...f, text: f.text || query.trim() })); };
  const home = () => { setError(""); setScreen("home"); };

  const groups = [...new Set(faqs.map(f => f.topic))];
  const card = (f: api.VisitorFaqCard) => (
    <li key={f.id}><button type="button" onClick={() => void show(f.id)} className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-left text-[13.5px] text-[#062444] hover:border-[#00709f]">{f.question}</button></li>
  );

  return (
    <>
      {!open && (
        <button type="button" onClick={() => { setOpen(true); if (unread) setScreen("chat"); }} data-testid="visitor-chat-open" aria-label={unread ? `${t("open")} — ${t("newReply")}` : t("open")}
          className="fixed bottom-4 right-4 z-40 flex h-14 w-14 items-center justify-center gap-2 rounded-full bg-[#F3BC00] text-[14px] font-bold text-[#062444] shadow-xl transition hover:scale-105 sm:bottom-24 sm:h-auto sm:w-auto sm:px-4 sm:py-3 md:right-6">
          <MessageCircle size={22} aria-hidden="true" /> <span className="hidden sm:inline">{t("open")}</span>
          {unread && <span data-testid="visitor-chat-unread" className="absolute right-1 top-1 h-3 w-3 rounded-full bg-red-600 ring-2 ring-white sm:static" />}
        </button>
      )}
      {open && (
        <div role="dialog" aria-label={t("title")} data-testid="visitor-chat" className="fixed inset-0 z-50 flex flex-col bg-slate-50 sm:inset-auto sm:bottom-6 sm:right-6 sm:h-[min(640px,85vh)] sm:w-[380px] sm:rounded-2xl sm:border sm:border-slate-200 sm:shadow-2xl">
          <div className="flex items-center gap-2 bg-[#062444] px-3 py-2.5 text-white sm:rounded-t-2xl">
            {screen !== "home" && <button type="button" onClick={home} aria-label={t("back")} className="rounded p-1 hover:bg-white/10"><ArrowLeft size={18} /></button>}
            <p className="flex-1 text-[15px] font-bold">{t("title")}</p>
            <select aria-label={t("language")} value={lang} onChange={e => { setLang(e.target.value as api.VisitorLang); setFound(null); if (screen === "answer") setScreen("home"); }} className="rounded-md bg-white/10 px-1.5 py-1 text-[12px] [&>option]:text-slate-900">
              <option value="en">English</option><option value="fil">Filipino</option><option value="ceb">Bisaya</option>
            </select>
            <button type="button" onClick={() => setOpen(false)} aria-label={t("close")} className="rounded p-1 hover:bg-white/10"><X size={18} /></button>
          </div>

          {urgent && <p role="alert" className="border-b border-red-300 bg-red-50 px-3 py-2 text-[13px] font-semibold text-red-800">{urgent}</p>}
          {error && <p role="alert" className="border-b border-amber-300 bg-amber-50 px-3 py-2 text-[13px] text-amber-950">{error}</p>}

          <div className="min-h-0 flex-1 overflow-y-auto p-3">
            {screen === "home" && (
              <div className="space-y-3">
                <p className="rounded-xl bg-white px-3 py-2 text-[13.5px] text-slate-800 shadow-sm">{t("hello")}</p>
                {token && <button type="button" onClick={() => setScreen("chat")} className="w-full rounded-lg border border-[#00709f] bg-sky-50 px-3 py-2 text-[13.5px] font-bold text-[#062444]">{t("yourChat")}{unread ? ` · ${t("newReply")}` : ""}</button>}
                <form onSubmit={e => void doSearch(e)} className="flex gap-2">
                  <input aria-label={t("search")} placeholder={t("search")} value={query} maxLength={200} onChange={e => { setQuery(e.target.value); if (!e.target.value) setFound(null); }} className={field} />
                  <button type="submit" disabled={busy} aria-label={t("find")} className={solid}><Search size={16} /></button>
                </form>
                {found !== null ? (
                  <div>
                    <p className="mb-1.5 text-[12px] font-bold uppercase tracking-wide text-slate-500">{found.length ? t("results") : ""}</p>
                    {found.length ? <ul className="space-y-1.5">{found.map(card)}</ul> : <p className="text-[13.5px] text-slate-700">{t("none")}</p>}
                  </div>
                ) : groups.map(g => (
                  <div key={g || "other"}>
                    <p className="mb-1.5 text-[12px] font-bold uppercase tracking-wide text-slate-500">{g || (groups.length > 1 ? t("other") : t("all"))}</p>
                    <ul className="space-y-1.5">{faqs.filter(f => f.topic === g).map(card)}</ul>
                  </div>
                ))}
                <div className="pt-1">
                  <p className="mb-1.5 text-[12.5px] text-slate-600">{t("still")}</p>
                  <button type="button" onClick={toStaff} className={`${solid} w-full`}><MessageCircle size={16} aria-hidden="true" /> {t("staff")}</button>
                </div>
              </div>
            )}

            {screen === "answer" && current && (
              <div className="space-y-3">
                <p className="ml-auto w-fit max-w-[85%] rounded-2xl bg-[#062444] px-3.5 py-2 text-[13.5px] text-white">{current.question}</p>
                <div className="max-w-[95%] rounded-2xl bg-white px-3.5 py-2.5 text-[13.5px] text-slate-800 shadow-sm">
                  <SafeAnswer text={current.answer} />
                  {current.link_url && <a href={current.link_url} target="_blank" rel="noopener noreferrer" className="mt-2 inline-flex items-center gap-1 font-bold text-[#00709f] underline">{current.link_label || current.link_url} <ExternalLink size={13} /></a>}
                </div>
                <p className="text-[12.5px] text-slate-600">{t("still")}</p>
                <button type="button" onClick={toStaff} className={`${solid} w-full`}><MessageCircle size={16} aria-hidden="true" /> {t("staff")}</button>
              </div>
            )}

            {screen === "form" && (
              <form onSubmit={e => void startChat(e)} className="space-y-2.5">
                {officeLine && <p className="text-[12.5px] text-slate-600">{officeLine}</p>}
                <label className="block text-[12.5px] font-bold text-slate-700">{t("name")}<input required maxLength={80} autoComplete="name" value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} className={`${field} mt-1 font-normal`} /></label>
                <label className="block text-[12.5px] font-bold text-slate-700">{t("mobile")}<input type="tel" maxLength={20} autoComplete="tel" value={form.mobile} onChange={e => setForm({ ...form, mobile: e.target.value })} className={`${field} mt-1 font-normal`} /></label>
                <label className="block text-[12.5px] font-bold text-slate-700">{t("email")}<input type="email" maxLength={120} autoComplete="email" value={form.email} onChange={e => setForm({ ...form, email: e.target.value })} className={`${field} mt-1 font-normal`} /></label>
                <p className="text-[12px] text-slate-500">{t("contactHint")}</p>
                <label className="block text-[12.5px] font-bold text-slate-700">{t("message")}<textarea required rows={4} maxLength={1000} value={form.text} onChange={e => setForm({ ...form, text: e.target.value })} className={`${field} mt-1 font-normal`} /></label>
                <label className="flex items-start gap-2 text-[12.5px] text-slate-700"><input type="checkbox" required checked={form.consent} onChange={e => setForm({ ...form, consent: e.target.checked })} className="mt-0.5" /> <span>{t("consent", { months: String(data?.keep_months ?? 12) })}</span></label>
                <p className="text-[12px] text-slate-500">{t("private")}</p>
                <button type="submit" disabled={busy || !form.consent || (!form.mobile.trim() && !form.email.trim())} className={`${solid} w-full`}>{busy ? <><Loader2 size={15} className="animate-spin" /> {t("sending")}</> : <><Send size={15} /> {t("send")}</>}</button>
              </form>
            )}

            {screen === "chat" && (
              <div className="space-y-2">
                <p className="text-center text-[12px] text-slate-500">{t("sent")}</p>
                {officeLine && <p className="text-center text-[12px] text-slate-500">{officeLine}</p>}
                {messages.map(m => m.sender === "system"
                  ? <p key={m.seq} className="text-center text-[12px] font-semibold text-slate-500">{t(m.body === "reopened" ? "reopened" : "resolved")}</p>
                  : (
                    <div key={m.seq} className={`w-fit max-w-[85%] rounded-2xl px-3.5 py-2 text-[13.5px] ${m.sender === "visitor" ? "ml-auto bg-[#062444] text-white" : "border border-[#0088cc]/40 bg-sky-50 text-slate-800"}`}>
                      <p className="text-[11px] font-bold opacity-70">{m.sender === "visitor" ? t("you") : t("cedo")}</p>
                      <p className="whitespace-pre-wrap break-words">{m.body}</p>
                    </div>
                  ))}
                <div ref={bottom} />
              </div>
            )}
          </div>

          {screen === "chat" && (
            <div className="border-t border-slate-200 bg-white p-2.5 sm:rounded-b-2xl">
              <form onSubmit={e => void sendReply(e)} className="flex gap-2">
                <input aria-label={t("reply")} placeholder={t("reply")} maxLength={1000} value={reply} onChange={e => setReply(e.target.value)} className={field} />
                <button type="submit" disabled={busy || !reply.trim()} aria-label={t("send")} className={solid}><Send size={16} /></button>
              </form>
              {status === "resolved" && <button type="button" onClick={() => { forget(); setScreen("form"); }} className="mt-1.5 text-[12.5px] font-semibold text-[#00709f] underline">{t("newChat")}</button>}
            </div>
          )}
        </div>
      )}
    </>
  );
}
