import { AlertTriangle } from "lucide-react";
import { Pill } from "@/faqmanager/components/faqUi";
import type { QueueRow } from "../helpdeskApi";
import { STATE_LABEL, STATE_TONE, ago, turnLine } from "../helpdeskLogic";

/** The list of chats on the left. An urgent chat is on top and red. */
export function QueueList({ rows, selected, onSelect, loading, empty }: { rows: QueueRow[]; selected: string | null; onSelect: (id: string) => void; loading: boolean; empty: string }) {
  if (!rows.length) return <p className="rounded-lg border border-dashed border-border px-4 py-8 text-center text-[13px] text-muted-foreground">{loading ? "Loading…" : empty}</p>;
  return (
    <ul className="space-y-2" aria-label="Chats">
      {rows.map(r => (
        <li key={r.id}>
          <button type="button" onClick={() => onSelect(r.id)} aria-current={selected === r.id}
            className={`block w-full rounded-xl border px-3 py-2.5 text-left transition ${selected === r.id ? "border-[#0088cc] bg-sky-50" : r.urgent && r.state !== "resolved" ? "border-red-300 bg-red-50 hover:bg-red-100/60" : "border-border bg-white hover:bg-muted/50"}`}>
            <div className="flex items-start justify-between gap-2">
              <p className="min-w-0 truncate text-[13.5px] font-bold text-foreground">{r.scholar_name} <span className="font-normal text-muted-foreground">· {r.scholar_id_number}</span></p>
              <span className="shrink-0 text-[11px] text-muted-foreground">{ago(r.state === "waiting_staff" ? r.forwarded_at : r.updated_at)}</span>
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-1.5">
              {r.urgent && r.state !== "resolved" && <span className="inline-flex items-center gap-1 rounded-full bg-red-600 px-2 py-0.5 text-[11px] font-bold text-white"><AlertTriangle size={11} /> URGENT</span>}
              <Pill tone={STATE_TONE[r.state]}>{STATE_LABEL[r.state]}</Pill>
              {r.category && <span className="text-[11.5px] text-muted-foreground">{r.category}</span>}
            </div>
            <p className="mt-1 line-clamp-2 text-[12.5px] text-muted-foreground">{r.last_message || r.description}</p>
            <p className="mt-1 text-[11.5px] text-muted-foreground">{turnLine(r.state, r.awaiting_reply)}{r.assigned_name ? ` · ${r.assigned_name}` : r.state === "waiting_staff" ? " · nobody has it yet" : ""}</p>
          </button>
        </li>
      ))}
    </ul>
  );
}
