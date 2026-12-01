// Small pieces the administrator screens share.
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { X } from "lucide-react";
import { Button, Card, ErrorText } from "../ui";
import type { Answer } from "./adminApi";

export function PageTitle({ title, note, children }: { title: string; note?: string; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div><h1 className="text-2xl font-bold text-[#f4c430]">{title}</h1>{note && <p className="text-[13.5px] text-white/75">{note}</p>}</div>
      {children && <div className="flex flex-wrap gap-2">{children}</div>}
    </div>
  );
}

/** Loads something when the screen opens or `key` changes; reload() reads it again. */
export function useLoad<T>(load: () => Promise<Answer<T>>, key: string) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const latest = useRef(load);
  latest.current = load;
  const turn = useRef(0);
  const reload = useCallback(async () => {
    const mine = ++turn.current;
    setLoading(true);
    const out = await latest.current();
    if (mine !== turn.current) return;          // a newer search has started meanwhile
    setLoading(false);
    if (out.ok === false) { setError(out.error); return; }
    setError(""); setData(out.data);
  }, []);
  useEffect(() => { void reload(); }, [key, reload]);
  return { data, error, loading, reload };
}

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    box.current?.focus();
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", key);
    return () => { window.removeEventListener("keydown", key); before?.focus?.(); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/55 p-3 sm:p-6">
      <div ref={box} role="dialog" aria-modal="true" aria-labelledby={id} tabIndex={-1} className={`my-auto w-full rounded-2xl bg-white p-5 shadow-2xl outline-none ${wide ? "max-w-3xl" : "max-w-md"}`}>
        <div className="mb-3 flex items-start justify-between gap-3">
          <h2 id={id} className="text-[18px] font-bold text-[#1e3a5f]">{title}</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-1 text-slate-500 hover:bg-slate-100"><X size={20} /></button>
        </div>
        <div className="space-y-3">{children}</div>
      </div>
    </div>
  );
}

/** "Are you sure?" — runs the action and shows what went wrong, if anything. */
export function Confirm({ title, children, yes, danger, run, onClose }: { title: string; children: ReactNode; yes: string; danger?: boolean; run: () => Promise<string>; onClose: () => void }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function go() {
    setBusy(true);
    const problem = await run();
    setBusy(false);
    if (problem) setError(problem); else onClose();
  }
  return (
    <Modal title={title} onClose={onClose}>
      <div className="text-[14.5px] text-slate-700">{children}</div>
      <ErrorText>{error}</ErrorText>
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
        <Button variant={danger ? "danger" : "primary"} disabled={busy} onClick={() => void go()}>{busy ? "Please wait…" : yes}</Button>
      </div>
    </Modal>
  );
}

export function Small({ children, tone = "plain", ...props }: { children: ReactNode; tone?: "plain" | "danger" | "strong" } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  const look = tone === "danger" ? "border-red-300 text-red-700 hover:bg-red-50" : tone === "strong" ? "border-[#1e3a5f] bg-[#1e3a5f] text-white hover:bg-[#2a5080]" : "border-slate-300 text-[#1e3a5f] hover:bg-slate-50";
  return <button type="button" {...props} className={`min-h-9 whitespace-nowrap rounded-lg border px-2.5 py-1 text-[13px] font-bold disabled:opacity-50 ${look}`}>{children}</button>;
}

export function Badge({ children, tone }: { children: ReactNode; tone: "green" | "amber" | "grey" | "red" }) {
  const look = { green: "bg-green-100 text-green-800", amber: "bg-amber-100 text-amber-900", grey: "bg-slate-100 text-slate-700", red: "bg-red-100 text-red-700" }[tone];
  return <span className={`inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-[12px] font-bold ${look}`}>{children}</span>;
}

export function Table({ heads, children, empty, count }: { heads: ReactNode[]; children: ReactNode; empty: string; count: number }) {
  return (
    <Card className="overflow-x-auto p-0">
      <table className="w-full text-left text-[13.5px] text-slate-800">
        <thead><tr className="border-b border-slate-200 text-[12px] uppercase tracking-wide text-slate-500">{heads.map((h, i) => <th key={i} scope="col" className="px-3 py-2.5 font-bold">{h}</th>)}</tr></thead>
        <tbody className="[&>tr]:border-b [&>tr]:border-slate-100 [&>tr]:align-top [&_td]:px-3 [&_td]:py-2.5">{children}</tbody>
      </table>
      {count === 0 && <p className="px-4 py-5 text-[14px] text-slate-500">{empty}</p>}
    </Card>
  );
}

export function Pager({ page, size, total, onPage }: { page: number; size: number; total: number; onPage: (p: number) => void }) {
  if (total <= size) return <p className="text-[13px] text-white/75">{total} {total === 1 ? "entry" : "entries"}</p>;
  const pages = Math.ceil(total / size);
  return (
    <div className="flex flex-wrap items-center gap-2 text-[13px] text-white">
      <Button variant="ghost" disabled={page === 0} onClick={() => onPage(page - 1)}>Previous</Button>
      <span>Page {page + 1} of {pages} ({total} entries)</span>
      <Button variant="ghost" disabled={page + 1 >= pages} onClick={() => onPage(page + 1)}>Next</Button>
    </div>
  );
}

export function Check({ label, checked, onChange }: { label: ReactNode; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex items-center gap-2 text-[14px] text-slate-800">
      <input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} className="h-4 w-4 accent-[#1e3a5f]" />
      {label}
    </label>
  );
}

export function TextArea({ label, value, onChange, rows = 3, maxLength = 4000 }: { label: string; value: string; onChange: (v: string) => void; rows?: number; maxLength?: number }) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-[13px] font-bold text-[#1e3a5f]">{label}</label>
      <textarea id={id} rows={rows} maxLength={maxLength} value={value} onChange={e => onChange(e.target.value)}
        className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-[15px] text-slate-900 outline-none focus:border-[#1e3a5f] focus:ring-2 focus:ring-[#f4c430]/60" />
    </div>
  );
}

/** Saves a file the person asked for. */
export function saveFile(name: string, data: BlobPart, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement("a");
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  URL.revokeObjectURL(url);
}
export const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
