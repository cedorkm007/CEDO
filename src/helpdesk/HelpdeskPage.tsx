import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { AlertTriangle, BarChart3, Info, MessagesSquare, Plus, Search, Users } from "lucide-react";
import * as api from "./helpdeskApi";
import { QueueList } from "./components/QueueList";
import { ChatView } from "./components/ChatView";
import { ReportsPanel } from "./components/ReportsPanel";
import { NewChatModal } from "./components/NewChatModal";
import { OutreachPanel } from "./components/OutreachPanel";
import { Btn, ErrorLine, inputAuto, inputClass } from "@/faqmanager/components/faqUi";
import { TAB_LABEL, TAB_ORDER, type ListTab } from "./helpdeskLogic";

const PAGE_SIZE = 25;
const POLL_MS = 10_000;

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
  const [view, setView] = useState<"chats" | "outreach" | "reports">("chats");
  const [newChat, setNewChat] = useState(false);
  const [outreachSelected, setOutreachSelected] = useState<string | null>(null);
  const [outreachKey, setOutreachKey] = useState(0);
  const [infoOpen, setInfoOpen] = useState(false);
  const infoBox = useRef<HTMLDivElement>(null);
  const [stickTop, setStickTop] = useState(64);
  const [gap, setGap] = useState(0);
  const page = useRef<HTMLDivElement>(null);
  const turn = useRef(0);

  // The frozen block sits right under the portal's fixed top bar, whose height changes with the screen size, so it is measured (one pixel of overlap hides any seam).
  // The page itself starts a little lower than that bar. The block is pulled up over this gap (and padded by as much, so it looks the same): it is then already in its
  // frozen place before any scrolling, and does not move at all.
  useLayoutEffect(() => {
    const measure = () => {
      const h = document.querySelector("header")?.getBoundingClientRect().bottom;
      if (!h || h <= 0) return;
      const top = Math.max(0, Math.floor(h) - 1);
      setStickTop(top);
      const box = page.current?.getBoundingClientRect();
      if (box && box.width > 0) setGap(Math.max(0, box.top + window.scrollY - top));     // width 0 = another tool is on screen
    };
    measure(); window.addEventListener("resize", measure);
    const watch = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    if (page.current) watch?.observe(page.current);
    return () => { window.removeEventListener("resize", measure); watch?.disconnect(); };
  }, []);

  // The little "i" next to the title: a click opens the explanation; a click anywhere else, or Escape, closes it.
  useEffect(() => {
    if (!infoOpen) return;
    const away = (e: MouseEvent) => { if (!infoBox.current?.contains(e.target as Node)) setInfoOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setInfoOpen(false); };
    document.addEventListener("mousedown", away); document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc); };
  }, [infoOpen]);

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
  const tabs = full ? TAB_ORDER : (["all"] as ListTab[]);
  useEffect(() => { if (!full && tab !== "all") setTab("all"); }, [full, tab]);
  const badge = (t: ListTab) => (t === "new" ? counts?.new : t === "mine" ? counts?.mine : t === "waiting" ? counts?.waiting : 0) || 0;
  const rows = list?.rows ?? [];
  const total = list?.total ?? 0;
  useEffect(() => { if (!full && view !== "chats") setView("chats"); }, [full, view]);

  return (
    <div ref={page} className="flow-root pb-20">
      {/* Frozen while the page scrolls (wider screens): the title, the Chats/Reports switch, the urgent warning and the tabs stay in view. */}
      <div className="z-30 -mx-4 bg-background px-4 md:sticky" style={{ top: stickTop, marginTop: -gap, paddingTop: 12 + gap }} data-testid="helpdesk-frozen-top">
      <div className="mb-3 flex items-center gap-2">
        <h1 className="flex items-center gap-2 text-xl font-bold text-foreground"><MessagesSquare size={20} /> Scholar Helpdesk</h1>
        <div className="relative" ref={infoBox}>
          <button type="button" aria-label="About the Scholar Helpdesk" aria-expanded={infoOpen} aria-controls="helpdesk-info" title="About the Scholar Helpdesk" onClick={() => setInfoOpen(o => !o)}
            className="rounded-full p-1 text-muted-foreground hover:bg-muted hover:text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"><Info size={16} /></button>
          {infoOpen && (
            <div id="helpdesk-info" role="note" className="absolute left-0 top-full z-40 mt-1 w-72 rounded-lg border border-border bg-white p-3 text-[13px] leading-relaxed text-foreground shadow-lg">
              {full ? "Chats that the assistant forwarded to staff. Answer them here; the scholar sees your answer in their chat." : "You can open and answer the URGENT chats here. Helpdesk staff handle the others."}
            </div>
          )}
        </div>
        {full && <Btn small className="ml-auto" onClick={() => setNewChat(true)}><Plus size={14} /> New chat</Btn>}
      </div>

      {full && (
        <div className="mb-4 inline-flex rounded-lg border border-border bg-white p-0.5" role="group" aria-label="Helpdesk view">
          <button type="button" aria-pressed={view === "chats"} onClick={() => setView("chats")} className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-[13px] font-semibold ${view === "chats" ? "bg-primary text-primary-foreground" : "text-foreground hover:bg-muted"}`}><MessagesSquare size={14} /> Chats</button>
          <button type="button" aria-pressed={view === "outreach"} onClick={() => setView("outreach")} className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-[13px] font-semibold ${view === "outreach" ? "bg-primary text-primary-foreground" : "text-foreground hover:bg-muted"}`}><Users size={14} /> Staff chats</button>
          <button type="button" aria-pressed={view === "reports"} onClick={() => setView("reports")} className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-[13px] font-semibold ${view === "reports" ? "bg-primary text-primary-foreground" : "text-foreground hover:bg-muted"}`}><BarChart3 size={14} /> Reports</button>
        </div>
      )}

      {view === "chats" && (<>
      {(counts?.urgent_open ?? 0) > 0 && (
        <p role="alert" className="mb-4 flex items-center gap-2 rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-[13px] font-semibold text-red-800">
          <AlertTriangle size={15} /> {counts?.urgent_open} urgent chat{counts?.urgent_open === 1 ? "" : "s"} still open.
          <button type="button" className="ml-1 underline" onClick={() => { setTab("all"); setUrgentOnly(true); setOffset(0); }}>Show them</button>
        </p>
      )}

      <div className="flex w-full gap-1 overflow-x-auto border-b border-border" role="tablist" aria-label="Chats">
        {tabs.map(t => (
          <button key={t} role="tab" aria-selected={tab === t} onClick={() => { setTab(t); setOffset(0); setSelected(null); }}
            className={`flex shrink-0 items-center gap-2 whitespace-nowrap border-b-2 px-3 py-2.5 text-[13.5px] font-bold transition-colors ${tab === t ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"}`}>
            {TAB_LABEL[t]}
            {badge(t) > 0 && <span className="rounded-full bg-red-600 px-1.5 text-[11px] font-bold text-white">{badge(t)}</span>}
          </button>
        ))}
      </div>
      </>)}
      </div>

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
    </div>
  );
}
