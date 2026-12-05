// Small pieces both report screens share: the date range bar, number tiles, bar lists and the chats-per-day chart.
import { useState, type ReactNode } from "react";
import { inputAuto } from "@/faqmanager/components/faqUi";
import { PRESETS, barWidth, dayLabel, presetRange, rangeProblem, type Preset } from "../reportsLogic";

/** The chosen date range (last 30 days at first) and whether it is a good one. */
export function useReportRange() {
  const first = presetRange("30");
  const [preset, setPreset] = useState<Preset>("30");
  const [from, setFrom] = useState(first.from);
  const [to, setTo] = useState(first.to);
  const pick = (p: Preset) => {
    setPreset(p);
    if (p !== "custom") { const r = presetRange(p); setFrom(r.from); setTo(r.to); }
  };
  return { preset, from, to, setFrom, setTo, pick, problem: rangeProblem(from, to) };
}

export function RangeBar({ range, children }: { range: ReturnType<typeof useReportRange>; children?: ReactNode }) {
  return (
    <div className="mb-4 flex flex-wrap items-end gap-2">
      <div className="flex flex-wrap gap-1" role="group" aria-label="Period">
        {PRESETS.map(p => (
          <button key={p.key} type="button" aria-pressed={range.preset === p.key} onClick={() => range.pick(p.key)}
            className={`rounded-lg border px-3 py-1.5 text-[12.5px] font-semibold transition ${range.preset === p.key ? "border-primary bg-primary text-primary-foreground" : "border-border bg-white text-foreground hover:bg-muted"}`}>{p.label}</button>
        ))}
      </div>
      {range.preset === "custom" && (
        <div className="flex flex-wrap items-center gap-2 text-[12.5px]">
          <label className="flex items-center gap-1">From <input type="date" aria-label="From date" className={inputAuto} value={range.from} onChange={e => range.setFrom(e.target.value)} /></label>
          <label className="flex items-center gap-1">to <input type="date" aria-label="To date" className={inputAuto} value={range.to} onChange={e => range.setTo(e.target.value)} /></label>
        </div>
      )}
      <div className="ml-auto flex items-center gap-2">{children}</div>
    </div>
  );
}

export function Tile({ label, value, sub, tone }: { label: string; value: ReactNode; sub?: ReactNode; tone?: "red" | "amber" | "green" }) {
  const ring = tone === "red" ? "border-red-300 bg-red-50" : tone === "amber" ? "border-amber-300 bg-amber-50" : tone === "green" ? "border-green-300 bg-green-50" : "border-border bg-white";
  return (
    <div className={`rounded-xl border px-3 py-2.5 ${ring}`}>
      <p className="text-[11.5px] font-semibold text-muted-foreground">{label}</p>
      <p className="text-[20px] font-bold leading-tight text-foreground">{value}</p>
      {sub && <p className="text-[11.5px] text-muted-foreground">{sub}</p>}
    </div>
  );
}

export function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="mb-5 rounded-xl border border-border bg-white p-4">
      <h2 className="text-[14px] font-bold text-foreground">{title}</h2>
      {hint && <p className="mb-2 text-[12px] text-muted-foreground">{hint}</p>}
      <div className={hint ? "" : "mt-2"}>{children}</div>
    </section>
  );
}

/** A list of names with a bar and a number each. */
export function BarList({ rows, empty }: { rows: { label: string; n: number; note?: string }[]; empty: string }) {
  if (rows.length === 0) return <p className="text-[13px] text-muted-foreground">{empty}</p>;
  const max = Math.max(...rows.map(r => r.n));
  return (
    <ul className="space-y-1.5">
      {rows.map(r => (
        <li key={r.label} className="grid grid-cols-[minmax(0,1fr)_minmax(60px,35%)_auto] items-center gap-2 text-[13px]">
          <span className="truncate" title={r.label}>{r.label}{r.note && <span className="ml-1 text-[11.5px] text-muted-foreground">{r.note}</span>}</span>
          <span className="h-2.5 rounded-full bg-muted" aria-hidden="true"><span className="block h-2.5 rounded-full bg-[#0088cc]" style={{ width: `${barWidth(r.n, max)}%` }} /></span>
          <span className="w-8 text-right font-bold tabular-nums">{r.n}</span>
        </li>
      ))}
    </ul>
  );
}

/** Chats started and chats sent to staff, a pair of bars for each day. */
export function DayBars({ days }: { days: { day: string; started: number; forwarded: number }[] }) {
  const max = Math.max(1, ...days.map(d => Math.max(d.started, d.forwarded)));
  const started = days.reduce((a, d) => a + d.started, 0), sent = days.reduce((a, d) => a + d.forwarded, 0);
  if (days.length === 0) return null;
  return (
    <div>
      <div className="mb-1 flex flex-wrap gap-3 text-[12px] text-muted-foreground">
        <span className="inline-flex items-center gap-1"><span className="inline-block h-2.5 w-2.5 rounded-sm bg-[#0088cc]" /> Chats started</span>
        <span className="inline-flex items-center gap-1"><span className="inline-block h-2.5 w-2.5 rounded-sm bg-amber-500" /> Sent to staff</span>
      </div>
      <div role="img" aria-label={`Chats per day: ${started} started and ${sent} sent to staff over ${days.length} days`} className="flex h-32 items-end gap-px overflow-x-auto rounded-lg bg-slate-50 px-1 pt-2">
        {days.map(d => (
          <div key={d.day} className="flex h-full min-w-[4px] flex-1 items-end justify-center gap-px" title={`${dayLabel(d.day)}: ${d.started} started, ${d.forwarded} sent to staff`}>
            <span className="w-full max-w-[10px] rounded-t bg-[#0088cc]" style={{ height: `${barWidth(d.started, max)}%` }} />
            <span className="w-full max-w-[10px] rounded-t bg-amber-500" style={{ height: `${barWidth(d.forwarded, max)}%` }} />
          </div>
        ))}
      </div>
      <div className="mt-1 flex justify-between text-[11px] text-muted-foreground"><span>{dayLabel(days[0].day)}</span><span>{dayLabel(days[days.length - 1].day)}</span></div>
    </div>
  );
}
