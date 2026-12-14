import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, BarChart3, Globe, MessagesSquare, Plus, Search, Users } from "lucide-react";
import { ToolPage, ToolTabs, type ToolView } from "@/app/components/ToolHeader";
import * as api from "./helpdeskApi";
import { QueueList } from "./components/QueueList";
import { ChatView } from "./components/ChatView";
import { ReportsPanel } from "./components/ReportsPanel";
import { NewChatModal } from "./components/NewChatModal";
import { OutreachPanel } from "./components/OutreachPanel";
import { VisitorsPanel } from "./components/VisitorsPanel";
import { Btn, ErrorLine, inputAuto, inputClass } from "@/faqmanager/components/faqUi";
import { TAB_LABEL, TAB_ORDER, type ListTab } from "./helpdeskLogic";

const PAGE_SIZE = 25;
const POLL_MS = 10_000;
type View = "chats" | "visitors" | "outreach" | "reports";
const VIEWS: ToolView<View>[] = [
  { key: "chats", label: "Chats", icon: <MessagesSquare size={14} /> },
  { key: "visitors", label: "Visitors", icon: <Globe size={14} /> },
  { key: "outreach", label: "Staff chats", icon: <Users size={14} /> },
  { key: "reports", label: "Reports", icon: <BarChart3 size={14} /> },
];

/**
 * "Scholar Helpdesk": the chats the scholars' assistant forwarded to staff. Helpdesk staff see every forwarded chat; consultation staff see the urgent ones only.
 * The database checks the tag on every call and never lets staff read a chat that was not forwarded. See supabase_migration_helpdesk.sql.
 */
export function HelpdeskPage() {
  const [counts, setCounts] = useState<api.Counts | null>(null);
  const [tab, setTab] = useState<ListTab>("new");
  const [search, setSearch] = useState("");
  const [typed, setTyped] = useState("");
  const [category, setCategory] = useState("");
  const [urgentOnly, setUrgentOnly] = useState(false);
  const [offset, setOffset] = useState(0);
  const [list, setList] = useState<{ total: number; rows: api.QueueRow[] } | null>(null);
  const [categories, setCategories] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<string | null>(null);
  const [view, setView] = useState<View>("chats");
  const [visitorUnread, setVisitorUnread] = useState(0);
  const [newChat, setNewChat] = useState(false);
  const [outreachSelected, setOutreachSelected] = useState<string | null>(null);
  const [outreachKey, setOutreachKey] = useState(0);
  const turn = useRef(0);

  useEffect(() => { const t = setTimeout(() => { setSearch(typed.trim()); setOffset(0); }, 300); return () => clearTimeout(t); }, [typed]);

  const loadList = useCallback(async () => {
    const mine = ++turn.current;
    const [c, l] = await Promise.all([api.counts(), api.queue(tab, search, category, urgentOnly, PAGE_SIZE, offset)]);
    if (mine !== turn.current) return;
    setLoading(false);
    if (c.ok) setCounts(c.data);
    if (l.ok === false) { setError(l.error); return; }
    setError(""); setList(l.data);
    setCategories(prev => [...new Set([...prev, ...l.data.rows.map(r => r.category).filter(Boolean)])].sort());
  }, [tab, search, category, urgentOnly, offset]);

  useEffect(() => { setLoading(true); void loadList(); }, [loadList]);
  useEffect(() => { const t = setInterval(() => { if (!document.hidden) void loadList(); }, POLL_MS); return () => clearInterval(t); }, [loadList]);

  const full = counts?.full !== false;
  // how many visitor chats wait (nothing is shown before the visitor chat's database update is run)
  useEffect(() => {
    if (!full) return;
    const look = () => void api.visitorCounts().then(r => { if (r.ok) setVisitorUnread(r.data.unread); });
    look();
    const t = setInterval(() => { if (!document.hidden) look(); }, POLL_MS * 3);
    return () => clearInterval(t);
  }, [full]);
  const views = VIEWS.map(v => (v.key === "visitors" && visitorUnread > 0 ? { ...v, label: `Visitors (${visitorUnread})` } : v));
  const tabs = full ? TAB_ORDER : (["all"] as ListTab[]);
  useEffect(() => { if (!full && tab !== "all") setTab("all"); }, [full, tab]);
  const badge = (t: ListTab) => (t === "new" ? counts?.new : t === "mine" ? counts?.mine : t === "waiting" ? counts?.waiting : 0) || 0;
  const rows = list?.rows ?? [];
  const total = list?.total ?? 0;
  useEffect(() => { if (!full && view !== "chats") setView("chats"); }, [full, view]);

  return (
    <ToolPage id="helpdesk" title="Scholar Helpdesk" icon={<MessagesSquare size={20} />} aboutLabel="About the Scholar Helpdesk" className="pb-20"
      about={full ? "Chats that the assistant forwarded to staff. Answer them here; the scholar sees your answer in their chat." : "You can open and answer the URGENT chats here. Helpdesk staff handle the others."}
      action={full && <Btn small className="ml-auto" onClick={() => setNewChat(true)}><Plus size={14} /> New chat</Btn>}
      views={full ? views : undefined} view={view} onView={setView} viewsLabel="Helpdesk view"
      top={view === "chats" && (<>
        {(counts?.urgent_open ?? 0) > 0 && (
          <p role="alert" className="mb-4 flex items-center gap-2 rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-[13px] font-semibold text-red-800">
            <AlertTriangle size={15} /> {counts?.urgent_open} urgent chat{counts?.urgent_open === 1 ? "" : "s"} still open.
            <button type="button" className="ml-1 underline" onClick={() => { setTab("all"); setUrgentOnly(true); setOffset(0); }}>Show them</button>
          </p>
        )}
        <ToolTabs label="Chats" value={tab} onChange={t => { setTab(t); setOffset(0); setSelected(null); }} tabs={tabs.map(t => ({ key: t, label: TAB_LABEL[t], badge: badge(t) }))} />
      </>)}>

      {view === "visitors" && full && <VisitorsPanel onUnread={setVisitorUnread} />}

      {view === "reports" && full && <ReportsPanel />}

      {view === "outreach" && full && <OutreachPanel selected={outreachSelected} onSelect={setOutreachSelected} refreshKey={outreachKey} />}

      {view === "chats" && (<>
      <div className="mt-4 grid gap-4 lg:grid-cols-[360px_1fr]">
        <div className={`${selected ? "hidden lg:block" : ""} space-y-3`}>
          <div className="flex flex-wrap gap-2">
            <div className="relative min-w-0 flex-1"><Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <input aria-label="Search chats" className={`${inputClass} pl-8`} placeholder="Name, ID or words…" value={typed} onChange={e => setTyped(e.target.value)} /></div>
            <select aria-label="Category" className={inputAuto} value={category} onChange={e => { setCategory(e.target.value); setOffset(0); }}>
              <option value="">All categories</option>
              {categories.map(c => <option key={c} value={c}>{c}</option>)}
            </select>
            <label className="flex items-center gap-1.5 text-[12.5px]"><input type="checkbox" checked={urgentOnly} onChange={e => { setUrgentOnly(e.target.checked); setOffset(0); }} /> Urgent only</label>
          </div>
          <ErrorLine>{error}</ErrorLine>
          <QueueList rows={rows} selected={selected} onSelect={setSelected} loading={loading} empty={search || category || urgentOnly ? "No chat matches." : "No chats here."} />
          {total > PAGE_SIZE && (
            <div className="flex items-center justify-between text-[12.5px] text-muted-foreground">
              <button type="button" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))} className="font-semibold disabled:opacity-40">← Newer</button>
              <span>{offset + 1}–{Math.min(offset + PAGE_SIZE, total)} of {total}</span>
              <button type="button" disabled={offset + PAGE_SIZE >= total} onClick={() => setOffset(offset + PAGE_SIZE)} className="font-semibold disabled:opacity-40">Older →</button>
            </div>
          )}
        </div>
        <div className={selected ? "" : "hidden lg:block"}>
          {selected
            ? <ChatView key={selected} id={selected} full={full} onBack={() => setSelected(null)} onChanged={() => void loadList()} />
            : <p className="rounded-xl border border-dashed border-border px-4 py-16 text-center text-[13px] text-muted-foreground">Choose a chat on the left to read it.</p>}
        </div>
      </div>
      </>)}
      {newChat && full && <NewChatModal onClose={() => setNewChat(false)} onCreated={id => { setNewChat(false); setView("outreach"); setOutreachSelected(id); setOutreachKey(k => k + 1); }} />}
    </ToolPage>
  );
}
