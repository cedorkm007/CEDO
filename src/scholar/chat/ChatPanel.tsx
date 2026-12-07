// The scholar's chat: the round button on every portal page and the panel it opens.
// Menu first (topics, then questions), typed questions are searched in the FAQs the office wrote, Yes / No under each answer, "My status" buttons, and a hand-over to staff.
// "Talk to a staff member" sends the chat to the Scholar Helpdesk; from then on the scholar's messages go to staff, the panel asks for staff answers every few seconds while it is open,
// and a dot on the chat button says an answer is waiting. Everything said is saved, so the chat can be picked up again.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, ArrowLeft, ExternalLink, History, Loader2, MessageCircle, Plus, Send, UserRound, Users, X } from "lucide-react";
import { parseAnswer } from "@/faqmanager/faqLogic";
import { FaqIcon } from "@/faqmanager/components/FaqIcon";
import * as api from "./chatApi";
import type { ChatConversation, ChatListItem, ChatMessage, ChatStart, ChatTopic, Lang, StatusKind } from "./chatApi";
import { useLiveReload } from "@/lib/liveUpdates";
import { LANG_NAME, t, topicName } from "./chatText";
import { loadStatus, type StatusCard } from "./chatStatus";
import { mergeMessages } from "./chatLogic";
import { GroupList, GroupThread } from "./GroupChat";

const NAVY = "#062444";
const pstr = (m: ChatMessage, k: string): string => (typeof m.payload[k] === "string" ? (m.payload[k] as string) : "");
const parr = <T,>(m: ChatMessage, k: string): T[] => (Array.isArray(m.payload[k]) ? (m.payload[k] as T[]) : []);

/** An answer shown from elements, never from HTML text: **bold**, paragraphs and lists only. */
function Answer({ text }: { text: string }) {
  const blocks = parseAnswer(text);
  return (
    <div className="space-y-1.5 text-[13.5px] leading-relaxed">
      {blocks.map((b, i) => b.kind === "p"
        ? <p key={i} className="whitespace-pre-line">{b.inline.map((s, j) => s.bold ? <strong key={j}>{s.text}</strong> : <span key={j}>{s.text}</span>)}</p>
        : <ul key={i} className="list-disc space-y-0.5 pl-5">{b.items.map((it, k) => <li key={k}>{it.map((s, j) => s.bold ? <strong key={j}>{s.text}</strong> : <span key={j}>{s.text}</span>)}</li>)}</ul>)}
    </div>
  );
}

function Bubble({ mine, children, tone }: { mine?: boolean; children: React.ReactNode; tone?: "urgent" | "system" | "staff" }) {
  const look = mine ? "ml-auto bg-[#062444] text-white" : tone === "staff" ? "border border-[#0088cc]/40 bg-sky-50 text-slate-800" : tone === "urgent" ? "border border-red-300 bg-red-50 text-red-900" : tone === "system" ? "border border-dashed border-slate-300 bg-slate-50 text-slate-700" : "bg-white text-slate-800 border border-[#e6ecf5]";
  return <div className={`max-w-[88%] rounded-2xl px-3.5 py-2.5 ${look} ${mine ? "rounded-br-md" : "rounded-bl-md"}`}>{children}</div>;
}

function Chip({ onClick, children, disabled, tone }: { onClick: () => void; children: React.ReactNode; disabled?: boolean; tone?: "primary" }) {
  return (
    <button type="button" disabled={disabled} onClick={onClick}
      className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-left text-[12.5px] font-semibold transition disabled:opacity-50 ${tone === "primary" ? "border-[#062444] bg-[#062444] text-white hover:opacity-90" : "border-[#062444]/25 bg-white text-[#062444] hover:bg-[#eef3fb]"}`}>
      {children}
    </button>
  );
}

function StatusBubble({ kind, scholarId, lang, onOpen }: { kind: StatusKind; scholarId: string; lang: Lang; onOpen: (page: string) => void }) {
  const [card, setCard] = useState<StatusCard | null>(null);
  useEffect(() => { let alive = true; void loadStatus(kind, scholarId, lang).then(c => { if (alive) setCard(c); }); return () => { alive = false; }; }, [kind, scholarId, lang]);
  if (!card) return <p className="flex items-center gap-2 text-[13px] text-slate-500"><Loader2 size={14} className="animate-spin" /> {t(lang, "loading")}</p>;
  return (
    <div className="space-y-1.5 text-[13.5px]">
      {card.title && <p className="font-bold text-[#062444]">{card.title}</p>}
      {card.lines.map((l, i) => <p key={i}>{l}</p>)}
      {card.page && <Chip onClick={() => onOpen(card.page!)}>{t(lang, "openPage")} {pageName(card.page, lang)} <ExternalLink size={12} /></Chip>}
    </div>
  );
}
const PAGE_NAME: Record<string, string> = { renewal: "Renewal", sdp: "SDP Credits", grades: "Subjects and Grades", consultation: "Consultation", home: "Home", profile: "Profile", forms: "Forms and Services", quests: "Quests", calendar: "Calendar" };
const pageName = (key: string, _lang: Lang) => PAGE_NAME[key] ?? key;

export interface ChatLauncherProps {
  scholarIdNumber: string;
  /** Opens a page of the portal: home, profile, grades, sdp, forms, quests, calendar, renewal or consultation. */
  onNavigate: (page: string) => void;
}

/** The round button at the bottom right of every portal page, and the chat it opens. */
export function ChatLauncher(props: ChatLauncherProps) {
  const [open, setOpen] = useState(false);
  const [unread, setUnread] = useState<{ count: number; conversation_id: string | null }>({ count: 0, conversation_id: null });
  const [groupUnread, setGroupUnread] = useState<api.GroupUnread>({ count: 0, group_id: null });   // chats that staff started (individual or group)
  const [startWith, setStartWith] = useState<string | null>(null);
  const [startGroups, setStartGroups] = useState(false);
  const off = useRef(false);        // the chat's database part is not installed: stop asking
  const refresh = useCallback(async () => {
    if (off.current) return;
    const r = await api.chatUnread();
    if (r.ok === false) { if (/not set up/i.test(r.error)) off.current = true; return; }
    setUnread(r.data);
    const g = await api.chatGroupUnread();                               // an older database without the staff chats just answers with an error: nothing to show
    setGroupUnread(g.ok ? g.data : { count: 0, group_id: null });
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);                      // once when the portal opens
  useLiveReload(() => { if (!open) void refresh(); });                  // and whenever the portal's change code moves: a staff answer rings the bell, which moves it
  useEffect(() => {                                                      // a phone notification opens the portal with ?chat=open
    const url = new URL(window.location.href);
    if (url.searchParams.get("chat") !== "open") return;
    url.searchParams.delete("chat");
    window.history.replaceState(window.history.state, "", url.toString());
    setStartWith(null); setOpen(true);
  }, []);
  const openPanel = () => { setStartWith(unread.count > 0 ? unread.conversation_id : null); setStartGroups(unread.count === 0 && groupUnread.count > 0); setOpen(true); };
  const closePanel = () => { setOpen(false); setUnread({ count: 0, conversation_id: null }); setGroupUnread({ count: 0, group_id: null }); void refresh(); };
  const total = unread.count + groupUnread.count;
  return (
    <>
      {!open && (
        <button type="button" onClick={openPanel} aria-label={total > 0 ? `${t("en", "open")} — ${t("en", "newReply")}` : t("en", "open")} data-testid="chat-open"
          className="fixed bottom-20 right-4 z-40 flex h-14 w-14 items-center justify-center rounded-full bg-[#F3BC00] text-[#062444] shadow-xl transition hover:scale-105 md:bottom-6 md:right-6">
          <MessageCircle size={26} />
          {total > 0 && <span data-testid="chat-unread" className="absolute -right-0.5 -top-0.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-red-600 px-1 text-[11px] font-bold text-white ring-2 ring-white">{total}</span>}
        </button>
      )}
      {open && <ChatPanel {...props} initialConversation={startWith} initialGroups={startGroups} groupUnread={groupUnread.count} onClose={closePanel} />}
    </>
  );
}

function ChatPanel({ scholarIdNumber, onNavigate, onClose, initialConversation, initialGroups, groupUnread }: ChatLauncherProps & { onClose: () => void; initialConversation?: string | null; initialGroups?: boolean; groupUnread?: number }) {
  const [start, setStart] = useState<ChatStart | null>(null);
  const [loadError, setLoadError] = useState("");
  const [lang, setLang] = useState<Lang>("en");
  const [accepted, setAccepted] = useState(false);
  const [convId, setConvId] = useState<string | null>(null);
  const [conv, setConv] = useState<ChatConversation | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [view, setView] = useState<"chat" | "handover" | "history" | "groups" | "group">(initialGroups ? "groups" : "chat");
  const [groupId, setGroupId] = useState<string | null>(null);
  const [showMenu, setShowMenu] = useState(true);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [history, setHistory] = useState<ChatListItem[] | null>(null);
  const [category, setCategory] = useState("");
  const [description, setDescription] = useState("");
  const endRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async (conversation?: string | null) => {
    setLoadError("");
    const out = await api.chatStart(conversation);
    if (out.ok === false) { setLoadError(out.error); return; }
    setStart(out.data); setLang(out.data.language); setAccepted(out.data.privacy_accepted);
    setConvId(out.data.conversation?.id ?? null); setConv(out.data.conversation); setMessages(out.data.messages); setShowMenu(out.data.messages.length === 0);
  }, []);
  useEffect(() => { void load(initialConversation); }, [load, initialConversation]);

  // A chat that is with staff: ask for new messages every few seconds while the panel is open and the page is visible.
  const withStaff = conv !== null && conv.state !== "assistant";
  const busyRef = useRef(false); busyRef.current = busy;
  const lastSeq = useRef(0);
  useEffect(() => { lastSeq.current = messages.reduce((n, m) => Math.max(n, m.seq ?? 0), 0); }, [messages]);
  useEffect(() => {
    if (!convId || !withStaff || view !== "chat" || conv?.state === "resolved") return;
    let stop = false;
    const tick = async () => {
      if (document.hidden || busyRef.current) return;
      const r = await api.chatPoll(convId, lastSeq.current);
      if (stop || r.ok === false) return;
      setConv(r.data.conversation);
      if (r.data.messages.length) setMessages(prev => mergeMessages(prev, r.data.messages));
    };
    const timer = setInterval(() => void tick(), 5000);
    return () => { stop = true; clearInterval(timer); };
  }, [convId, withStaff, view, conv?.state]);
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); }; window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [onClose]);
  useEffect(() => { endRef.current?.scrollIntoView({ block: "end" }); }, [messages, view, showMenu, busy]);

  // one step of the conversation: send, add what came back, show what went wrong
  async function step(run: () => Promise<api.Answer<api.ChatReply>>) {
    setBusy(true); setError("");
    const out = await run();
    setBusy(false);
    if (out.ok === false) { setError(out.error); return false; }
    setConvId(out.data.conversation_id);
    if (out.data.conversation) setConv(out.data.conversation);
    setMessages(prev => mergeMessages(prev, out.data.messages));
    setShowMenu(false);
    return true;
  }
  /** a feedback answer changes the answer it belongs to (the Yes / No row goes away) */
  const markFeedback = (id: string, value: "yes" | "no") => setMessages(prev => prev.map(m => (m.id === id ? { ...m, payload: { ...m.payload, feedback: value } } : m)));

  async function changeLanguage(next: Lang) { setLang(next); void api.chatSetPrefs(next, false); }
  async function accept() { setBusy(true); const out = await api.chatSetPrefs(lang, true); setBusy(false); if (out.ok === false) { setError(out.error); return; } setAccepted(true); }

  const topicsAll = start?.topics ?? [];
  const mains = useMemo(() => topicsAll.filter(x => !x.parent_id), [topicsAll]);
  const pickTopic = (id: string) => { setView("chat"); void step(() => api.chatPickTopic(convId, id, lang)); };
  const pickFaq = (id: string) => { setView("chat"); void step(() => api.chatPickFaq(convId, id, lang)); };
  async function sendText() {
    const v = text.trim();
    if (!v || busy) return;
    setText(""); setView("chat");
    if (!(await step(() => api.chatSend(convId, v, lang)))) setText(v);
  }
  async function rate(m: ChatMessage, helpful: boolean) {
    if (!convId) return;
    if (await step(() => api.chatFeedback(convId, m.id, helpful, lang))) markFeedback(m.id, helpful ? "yes" : "no");
  }
  const showStatus = (kind: StatusKind) => { setView("chat"); void step(() => api.chatStatusView(convId, kind)); };
  async function newChat() {
    setBusy(true);
    const out = await api.chatNew();
    setBusy(false);
    if (out.ok === false) { setError(out.error); return; }
    setConvId(out.data); setConv(null); setMessages([]); setShowMenu(true); setView("chat"); setError("");
  }
  async function openHistory() {
    setView("history"); setHistory(null);
    const out = await api.chatList();
    setHistory(out.ok ? out.data : []);
  }
  async function openOld(id: string) { await load(id); setView("chat"); }
  async function submitHandover() {
    if (!category) { setError(t(lang, "category")); return; }
    if (await step(() => api.chatHandover(convId, category, description))) { setView("chat"); setCategory(""); setDescription(""); }
  }

  const office = start?.office;
  const officeLine = office ? (office.open ? t(lang, "officeOpen", { close: office.close_time, reply: office.reply_time }) : t(lang, "officeClosed", { next: office.next_open || "—", reply: office.reply_time })) : "";
  const categories = useMemo(() => [...mains.filter(m => !m.needs_staff).map(m => topicName(m, lang)), ...mains.filter(m => m.needs_staff).map(m => topicName(m, lang)), t(lang, "other")], [mains, lang]);

  function TopicButtons({ list }: { list: ChatTopic[] }) {
    return <div className="flex flex-wrap gap-2">{list.map(x => <Chip key={x.id} disabled={busy} onClick={() => pickTopic(x.id)}><FaqIcon name={x.icon} size={14} /> {topicName(x, lang)}</Chip>)}</div>;
  }

  function renderMessage(m: ChatMessage, isLast: boolean) {
    // the scholar's side
    if (m.sender === "scholar") {
      const fb = pstr(m, "feedback"), st = pstr(m, "status");
      const body = fb ? t(lang, fb === "yes" ? "sentYes" : "sentNo") : st ? t(lang, `status${st[0].toUpperCase()}${st.slice(1)}`) : m.body;
      return <Bubble mine><p className="whitespace-pre-line text-[13.5px]">{body}</p></Bubble>;
    }
    if (m.sender === "staff") {
      return (
        <div className="max-w-[88%]">
          <p className="mb-0.5 text-[11px] font-bold text-slate-500">{t(lang, "staffName")}{pstr(m, "staff_name") ? ` · ${pstr(m, "staff_name")}` : ""}</p>
          <Bubble tone="staff"><p className="whitespace-pre-line text-[13.5px]">{m.body}</p></Bubble>
        </div>
      );
    }
    if (m.sender === "system") {
      const key = pstr(m, "key");
      const words = key === "handover_preview" ? t(lang, "previewNote") : key === "forwarded" ? t(lang, "forwardedNote") : key === "resolved" ? t(lang, "resolvedNote", { days: String(m.payload.days ?? conv?.reopen_days ?? 7) }) : m.body;
      return <Bubble tone="system"><p className="text-[12.5px]">{words}</p>{key === "forwarded" && officeLine && <p className="mt-1 text-[12px] text-slate-500">{officeLine}</p>}</Bubble>;
    }
    // the assistant
    if (m.kind === "urgent") {
      return (
        <Bubble tone="urgent">
          <p className="mb-1 flex items-center gap-1.5 text-[12px] font-bold"><AlertTriangle size={14} /> {t(lang, "urgentHotlines")}</p>
          <p className="whitespace-pre-line text-[13.5px]">{m.body}</p>
        </Bubble>
      );
    }
    if (m.kind === "status") return <Bubble><StatusBubble kind={pstr(m, "status") as StatusKind} scholarId={scholarIdNumber} lang={lang} onOpen={onNavigate} /></Bubble>;
    if (m.kind === "handover") {
      const reason = pstr(m, "reason");
      const key = reason === "topic" ? "handoverTopic" : reason === "asked" ? "handoverAsked" : reason === "no_match" ? "handoverNoMatch" : reason === "not_helpful" ? "handoverNotHelpful" : reason === "no_other" ? "noOther" : "handoverAsked";
      return (
        <Bubble>
          <p className="mb-2 text-[13.5px]">{t(lang, key)}</p>
          {isLast && <div className="flex flex-wrap gap-2"><Chip tone="primary" onClick={() => { setError(""); setView("handover"); }}><UserRound size={13} /> {t(lang, "talkStaff")}</Chip>{reason !== "topic" && <Chip onClick={() => setShowMenu(true)}>{t(lang, "browse")}</Chip>}</div>}
        </Bubble>
      );
    }
    if (m.kind === "faq") {
      const page = pstr(m, "action_page"), link = pstr(m, "link_url"), formTitle = pstr(m, "form_title");
      const related = parr<{ id: string; question: string }>(m, "related");
      const fb = pstr(m, "feedback");
      return (
        <Bubble>
          <p className="mb-1 text-[12px] font-bold text-[#0088cc]">{pstr(m, "question")}</p>
          <Answer text={m.body} />
          {(page || link || formTitle) && (
            <div className="mt-2 flex flex-wrap gap-2">
              {page && <Chip tone="primary" onClick={() => onNavigate(page)}>{pstr(m, "action_label") || `${t(lang, "openPage")} ${pageName(page, lang)}`} <ExternalLink size={12} /></Chip>}
              {link && /^https:\/\//i.test(link) && <a href={link} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 rounded-full border border-[#062444]/25 bg-white px-3 py-1.5 text-[12.5px] font-semibold text-[#062444] hover:bg-[#eef3fb]">{pstr(m, "link_label") || t(lang, "openLink")} <ExternalLink size={12} /></a>}
              {formTitle && <Chip onClick={() => onNavigate("forms")}>{t(lang, "openForm")}: {formTitle}</Chip>}
            </div>
          )}
          {!fb && (
            <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-[#e6ecf5] pt-2">
              <span className="text-[12px] text-slate-500">{t(lang, "helpful")}</span>
              <Chip disabled={busy} onClick={() => void rate(m, true)}>{t(lang, "yes")}</Chip>
              <Chip disabled={busy} onClick={() => void rate(m, false)}>{t(lang, "no")}</Chip>
            </div>
          )}
          {related.length > 0 && (
            <div className="mt-3 border-t border-[#e6ecf5] pt-2">
              <p className="mb-1 text-[11.5px] font-bold uppercase tracking-wide text-slate-400">{t(lang, "related")}</p>
              <div className="flex flex-wrap gap-2">{related.map(r => <Chip key={r.id} disabled={busy} onClick={() => pickFaq(r.id)}>{r.question}</Chip>)}</div>
            </div>
          )}
        </Bubble>
      );
    }
    if (m.kind === "menu") {
      const subs = parr<ChatTopic>(m, "subtopics"), faqs = parr<{ id: string; question: string }>(m, "faqs");
      return (
        <Bubble>
          <p className="mb-2 text-[13.5px] font-semibold">{pstr(m, "key") === "maybe" ? t(lang, "maybe") : m.body}</p>
          {subs.length > 0 && <div className="mb-2"><TopicButtons list={subs} /></div>}
          <div className="flex flex-col items-start gap-2">{faqs.map(f => <Chip key={f.id} disabled={busy} onClick={() => pickFaq(f.id)}>{f.question}</Chip>)}</div>
          {!subs.length && !faqs.length && <p className="text-[13px] text-slate-500">—</p>}
        </Bubble>
      );
    }
    // plain assistant text (its words come from the chat's own dictionary when it has a key)
    return <Bubble><p className="whitespace-pre-line text-[13.5px]">{pstr(m, "key") ? t(lang, pstr(m, "key")) : m.body}</p></Bubble>;
  }

  return (
    <div role="dialog" aria-modal="false" aria-label={t(lang, "title")} data-testid="chat-panel"
      className="fixed inset-0 z-50 flex flex-col bg-[#F5F7FA] md:inset-auto md:bottom-6 md:right-6 md:h-[640px] md:max-h-[calc(100vh-3rem)] md:w-[410px] md:overflow-hidden md:rounded-2xl md:shadow-2xl md:ring-1 md:ring-black/10">
      <header className="flex shrink-0 items-center gap-2 px-4 py-3 text-white" style={{ background: `linear-gradient(135deg, ${NAVY}, #0a3a6b)` }}>
        {view !== "chat" ? <button type="button" onClick={() => setView(view === "group" ? "groups" : "chat")} aria-label={t(lang, "back")} className="rounded p-1 hover:bg-white/10"><ArrowLeft size={18} /></button> : <MessageCircle size={20} className="text-[#F3BC00]" />}
        <div className="min-w-0 flex-1"><p className="truncate text-[14.5px] font-bold">{t(lang, "title")}</p><p className="truncate text-[11.5px] text-white/70">{t(lang, "subtitle")}</p></div>
        {accepted && (view === "chat") && (<>
          <button type="button" onClick={() => void newChat()} disabled={busy} aria-label={t(lang, "newChat")} title={t(lang, "newChat")} className="rounded p-1.5 hover:bg-white/10"><Plus size={18} /></button>
          <button type="button" onClick={() => setView("groups")} aria-label={t(lang, "groupsTitle")} title={t(lang, "groupsTitle")} data-testid="chat-groups" className="relative rounded p-1.5 hover:bg-white/10"><Users size={18} />{(groupUnread ?? 0) > 0 && <span className="absolute right-0.5 top-0.5 h-2.5 w-2.5 rounded-full bg-red-500 ring-2 ring-[#0a3a6b]" />}</button>
          <button type="button" onClick={() => void openHistory()} aria-label={t(lang, "earlier")} title={t(lang, "earlier")} className="rounded p-1.5 hover:bg-white/10"><History size={18} /></button>
        </>)}
        <button type="button" onClick={onClose} aria-label={t(lang, "close")} className="rounded p-1.5 hover:bg-white/10"><X size={18} /></button>
      </header>

      {!start && !loadError && <p className="flex flex-1 items-center justify-center gap-2 text-[13px] text-slate-500"><Loader2 size={16} className="animate-spin" /> {t(lang, "loading")}</p>}
      {loadError && <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center"><p role="alert" className="text-[13.5px] text-red-700">{loadError}</p><Chip onClick={() => void load()}>{t(lang, "retry")}</Chip></div>}

      {start && !accepted && (
        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          <div className="flex gap-1.5" role="group" aria-label={t(lang, "language")}>
            {(Object.keys(LANG_NAME) as Lang[]).map(l => <button key={l} type="button" aria-pressed={lang === l} onClick={() => void changeLanguage(l)} className={`rounded-full px-3 py-1 text-[12px] font-bold ${lang === l ? "bg-[#062444] text-white" : "bg-white text-slate-600 border border-[#e6ecf5]"}`}>{LANG_NAME[l]}</button>)}
          </div>
          <h2 className="text-[16px] font-bold text-[#062444]">{t(lang, "privacyTitle")}</h2>
          <p className="whitespace-pre-line rounded-xl border border-[#e6ecf5] bg-white p-4 text-[13.5px] leading-relaxed text-slate-700">{start.privacy_notice}</p>
          <p data-testid="privacy-groups" className="whitespace-pre-line rounded-xl border border-[#e6ecf5] bg-white p-4 text-[13.5px] leading-relaxed text-slate-700">{t(lang, "privacyGroups")}</p>
          {error && <p role="alert" className="text-[13px] text-red-700">{error}</p>}
          <button type="button" disabled={busy} onClick={() => void accept()} className="w-full rounded-xl bg-[#F3BC00] px-4 py-3 text-[14px] font-extrabold text-[#062444] hover:bg-[#e0ac00] disabled:opacity-60">{t(lang, "privacyOk")}</button>
        </div>
      )}

      {start && accepted && view === "groups" && <GroupList lang={lang} onOpen={id => { setGroupId(id); setView("group"); }} />}
      {start && accepted && view === "group" && groupId && <GroupThread lang={lang} id={groupId} onLeft={() => setView("groups")} />}

      {start && accepted && view === "history" && (
        <div className="flex-1 space-y-2 overflow-y-auto p-4">
          <p className="text-[12.5px] text-slate-500">{t(lang, "historyHint")}</p>
          {!history && <p className="flex items-center gap-2 text-[13px] text-slate-500"><Loader2 size={14} className="animate-spin" /> {t(lang, "loading")}</p>}
          {history && !history.length && <p className="text-[13px] text-slate-500">{t(lang, "noEarlier")}</p>}
          {(history ?? []).map(h => (
            <button key={h.id} type="button" onClick={() => void openOld(h.id)} className="w-full rounded-xl border border-[#e6ecf5] bg-white p-3 text-left hover:bg-[#eef3fb]">
              <p className="line-clamp-2 text-[13.5px] font-semibold text-[#062444]">{h.preview || "…"}</p>
              <p className="text-[11.5px] text-slate-500">{new Date(h.updated_at).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })} · {h.messages}{h.state === "resolved" ? ` · ${t(lang, "stateResolved")}` : h.state !== "assistant" ? ` · ${t(lang, "stateWithStaff")}` : ""}{h.unread && <span className="ml-1.5 rounded-full bg-red-600 px-1.5 py-0.5 text-[10.5px] font-bold text-white">{t(lang, "newReply")}</span>}</p>
            </button>
          ))}
        </div>
      )}

      {start && accepted && view === "handover" && (
        <div className="flex-1 space-y-3 overflow-y-auto p-4">
          <p className="text-[12.5px] text-slate-600">{officeLine}</p>
          <label className="block space-y-1"><span className="text-[13px] font-bold text-[#062444]">{t(lang, "category")}</span>
            <select value={category} onChange={e => setCategory(e.target.value)} className="w-full rounded-lg border border-[#062444]/20 bg-white px-3 py-2.5 text-[14px]">
              <option value="">{t(lang, "chooseCategory")}</option>
              {categories.map(c => <option key={c} value={c}>{c}</option>)}
            </select>
          </label>
          <label className="block space-y-1"><span className="text-[13px] font-bold text-[#062444]">{t(lang, "describe")}</span>
            <textarea value={description} onChange={e => setDescription(e.target.value)} maxLength={1000} rows={5} className="w-full resize-none rounded-lg border border-[#062444]/20 bg-white px-3 py-2.5 text-[14px]" />
            <span className="block text-[11.5px] text-slate-500">{t(lang, "describeHint")}</span>
          </label>
          {error && <p role="alert" className="text-[13px] text-red-700">{error}</p>}
          <div className="flex gap-2"><button type="button" disabled={busy || description.trim().length < 5} onClick={() => void submitHandover()} className="flex-1 rounded-xl bg-[#062444] px-4 py-2.5 text-[13.5px] font-bold text-white disabled:opacity-50">{busy ? t(lang, "sending") : t(lang, "submit")}</button><button type="button" onClick={() => setView("chat")} className="rounded-xl border border-[#062444]/25 bg-white px-4 py-2.5 text-[13.5px] font-semibold text-[#062444]">{t(lang, "cancel")}</button></div>
        </div>
      )}

      {start && accepted && view === "chat" && (
        <>
          <div className="flex-1 space-y-3 overflow-y-auto p-4" aria-live="polite">
            <Bubble><p className="whitespace-pre-line text-[13.5px]">{start.greeting}</p>{officeLine && <p className="mt-1.5 text-[12px] text-slate-500">{officeLine}</p>}</Bubble>
            {messages.map((m, i) => <div key={m.id} className={m.sender === "scholar" ? "flex justify-end" : "flex"}>{renderMessage(m, i === messages.length - 1)}</div>)}
            {showMenu && (
              <Bubble>
                <p className="mb-2 text-[13.5px] font-semibold">{t(lang, "chooseTopic")}</p>
                <TopicButtons list={mains} />
                {!mains.length && <p className="text-[13px] text-slate-500">—</p>}
              </Bubble>
            )}
            {busy && <p className="flex items-center gap-2 text-[12.5px] text-slate-500"><Loader2 size={13} className="animate-spin" /> {t(lang, "sending")}</p>}
            <div ref={endRef} />
          </div>
          <div className="shrink-0 border-t border-[#e6ecf5] bg-white p-3">
            {withStaff && conv && (
              <p className="mb-2 rounded-lg bg-[#eef3fb] px-3 py-2 text-[12.5px] text-[#062444]">
                {conv.state === "resolved" ? t(lang, conv.can_reopen ? "resolvedOpen" : "resolvedClosed", { days: String(conv.reopen_days) }) : conv.state === "waiting_scholar" ? t(lang, "staffAnswered") : t(lang, "waitingStaff")}
              </p>
            )}
            {!withStaff && <div className="mb-2 flex flex-wrap gap-1.5">
              <Chip disabled={busy} onClick={() => setShowMenu(true)}>{t(lang, "topics")}</Chip>
              {(["renewal", "sdp", "grades", "consultation"] as StatusKind[]).map(k => <Chip key={k} disabled={busy} onClick={() => showStatus(k)}>{t(lang, `status${k[0].toUpperCase()}${k.slice(1)}`)}</Chip>)}
              <Chip disabled={busy} onClick={() => { setError(""); setView("handover"); }}><UserRound size={13} /> {t(lang, "talkStaff")}</Chip>
            </div>}
            <div className="mb-2 flex items-center gap-1.5" role="group" aria-label={t(lang, "language")}>
              {(Object.keys(LANG_NAME) as Lang[]).map(l => <button key={l} type="button" aria-pressed={lang === l} onClick={() => void changeLanguage(l)} className={`rounded-full px-2.5 py-0.5 text-[11.5px] font-bold ${lang === l ? "bg-[#062444] text-white" : "bg-[#f1f4f9] text-slate-600"}`}>{LANG_NAME[l]}</button>)}
            </div>
            {error && <p role="alert" className="mb-2 text-[12.5px] text-red-700">{error}</p>}
            {withStaff && conv?.state === "resolved" && !conv.can_reopen ? (
              <Chip tone="primary" disabled={busy} onClick={() => void newChat()}><Plus size={13} /> {t(lang, "startNewChat")}</Chip>
            ) : (
            <form onSubmit={e => { e.preventDefault(); void sendText(); }} className="flex gap-2">
              <input value={text} onChange={e => setText(e.target.value)} maxLength={500} placeholder={t(lang, withStaff ? "placeholderStaff" : "placeholder")} aria-label={t(lang, withStaff ? "placeholderStaff" : "placeholder")} className="min-w-0 flex-1 rounded-xl border border-[#062444]/20 px-3.5 py-2.5 text-[14px] outline-none focus:border-[#0088cc]" />
              <button type="submit" disabled={busy || !text.trim()} aria-label={t(lang, "send")} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#062444] text-white disabled:opacity-50"><Send size={17} /></button>
            </form>
            )}
          </div>
        </>
      )}
    </div>
  );
}
