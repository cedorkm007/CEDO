import { useState } from "react";
import { BarChart3, FileSpreadsheet, History, ListTree, MessageCircleQuestion, Search, Settings2, SpellCheck } from "lucide-react";
import * as api from "./faqApi";
import { FaqListPanel } from "./components/FaqListPanel";
import { TopicsPanel } from "./components/TopicsPanel";
import { TestSearchPanel } from "./components/TestSearchPanel";
import { ImportExportPanel } from "./components/ImportExportPanel";
import { SettingsPanel } from "./components/SettingsPanel";
import { ActivityPanel, WordsPanel } from "./components/WordsPanel";
import { FaqEditor } from "./components/FaqEditor";
import { ReportsPanel } from "./components/ReportsPanel";
import { useLoad } from "./components/faqUi";

type Tab = "faqs" | "topics" | "test" | "reports" | "files" | "settings" | "words" | "activity";

const TABS: { key: Tab; label: string; icon: React.ReactNode }[] = [
  { key: "faqs", label: "FAQs", icon: <MessageCircleQuestion size={14} /> },
  { key: "topics", label: "Topics", icon: <ListTree size={14} /> },
  { key: "test", label: "Test the search", icon: <Search size={14} /> },
  { key: "reports", label: "Reports", icon: <BarChart3 size={14} /> },
  { key: "files", label: "Import / Export", icon: <FileSpreadsheet size={14} /> },
  { key: "settings", label: "Settings", icon: <Settings2 size={14} /> },
  { key: "words", label: "Word lists", icon: <SpellCheck size={14} /> },
  { key: "activity", label: "Activity", icon: <History size={14} /> },
];

/**
 * "FAQ Manager" — where the answers for the scholars' chat are written and kept: topics and sub-topics (the guided menu), FAQs in English, Filipino and Bisaya with keywords,
 * a box to test what the search finds, import / export through Excel, the settings and word lists the chat follows, and the history of changes. Only accounts with the
 * "FAQ Manager" tag see it; the database checks the tag again on every call, and this tool never shows anyone's conversations.
 * The scholar chat itself comes in a later phase. See supabase_migration_faq_manager.sql.
 */
export function FaqManagerPage() {
  const [tab, setTab] = useState<Tab>("faqs");
  const [open, setOpen] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const [startReview, setStartReview] = useState("");
  const topics = useLoad(() => api.topics(), "topics");
  const list = topics.data ?? [];

  return (
    <div className="pb-20">{/* room under the page for the round chat button that floats at the bottom right */}
      <h1 className="mb-1 text-xl font-bold text-foreground">FAQ Manager</h1>
      <p className="mb-5 text-sm text-muted-foreground">Write and keep the answers that scholars will get in the chat. Scholars see only published FAQs.</p>

      <div className="mb-5 flex w-full gap-1 overflow-x-auto border-b border-border" role="tablist" aria-label="FAQ Manager">
        {TABS.map(t => (
          <button key={t.key} role="tab" aria-selected={tab === t.key} onClick={() => { setTab(t.key); setStartReview(""); }}
            className={`flex shrink-0 items-center gap-2 whitespace-nowrap border-b-2 px-3 py-2.5 text-[13.5px] font-bold transition-colors ${tab === t.key ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"}`}>
            {t.icon} {t.label}
          </button>
        ))}
      </div>

      {tab === "faqs" && <FaqListPanel key={`${version}-${startReview}`} topics={list} initialReview={startReview} onChanged={() => void topics.reload()} />}
      {tab === "topics" && <TopicsPanel topics={list} loading={topics.loading} error={topics.error} onChanged={() => void topics.reload()} />}
      {tab === "test" && <TestSearchPanel onOpen={setOpen} />}
      {tab === "reports" && <ReportsPanel onOpen={setOpen} onShowOverdue={() => { setStartReview("overdue"); setTab("faqs"); }} onChanged={() => { void topics.reload(); setVersion(v => v + 1); }} />}
      {tab === "files" && <ImportExportPanel topics={list} onChanged={() => { void topics.reload(); setVersion(v => v + 1); }} />}
      {tab === "settings" && <SettingsPanel />}
      {tab === "words" && <WordsPanel />}
      {tab === "activity" && <ActivityPanel />}

      {open && <FaqEditor id={open} topics={list} onClose={() => setOpen(null)} onSaved={() => { void topics.reload(); setVersion(v => v + 1); }} />}
    </div>
  );
}
