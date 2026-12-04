// Small pieces the FAQ Manager's screens share: loading, messages, buttons, the safe answer view, confirmation, file saving.
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ModalShell } from "@/sead/components/SeadUiShell";
import { parseAnswer, STATUS_LABEL, type FaqStatus } from "../faqLogic";
import type { Answer } from "../faqApi";

/** Loads something when the screen opens or `key` changes; reload() reads it again. An older answer that arrives late is ignored. */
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
    if (mine !== turn.current) return;
    setLoading(false);
    if (out.ok === false) { setError(out.error); return; }
    setError(""); setData(out.data);
  }, []);
  useEffect(() => { void reload(); }, [key, reload]);
  return { data, error, loading, reload };
}

export function ErrorLine({ children }: { children?: ReactNode }) {
  if (!children) return null;
  return <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[13px] text-red-700">{children}</p>;
}
export function OkLine({ children }: { children?: ReactNode }) {
  if (!children) return null;
  return <p role="status" className="rounded-lg border border-green-200 bg-green-50 px-3 py-2 text-[13px] text-green-800">{children}</p>;
}
export function Hint({ children }: { children: ReactNode }) {
  return <p className="text-[12px] leading-relaxed text-muted-foreground">{children}</p>;
}

type BtnKind = "primary" | "ghost" | "danger";
export function Btn({ kind = "primary", small, ...rest }: { kind?: BtnKind; small?: boolean } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  const look = kind === "primary" ? "bg-primary text-primary-foreground hover:opacity-90"
    : kind === "danger" ? "bg-red-600 text-white hover:bg-red-700"
    : "border border-border bg-white text-foreground hover:bg-muted";
  return <button type="button" {...rest} className={`inline-flex items-center justify-center gap-1.5 rounded-lg font-semibold transition disabled:cursor-not-allowed disabled:opacity-50 ${small ? "px-2.5 py-1.5 text-[12px]" : "px-4 py-2 text-[13px]"} ${look} ${rest.className ?? ""}`} />;
}

const inputBase = "rounded-lg border border-border bg-white px-3 py-2 text-[13.5px] outline-none focus:border-[#0088cc] disabled:bg-muted";
export const inputClass = `w-full ${inputBase}`;
/** the same look at its natural width (for a choice box that sits in a row of filters) */
export const inputAuto = `w-auto ${inputBase}`;

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block space-y-1">
      <span className="text-[12.5px] font-bold text-foreground">{label}</span>
      {children}
      {hint && <Hint>{hint}</Hint>}
    </label>
  );
}

const STATUS_STYLE: Record<FaqStatus, string> = {
  draft: "bg-amber-100 text-amber-900",
  published: "bg-green-100 text-green-800",
  archived: "bg-slate-200 text-slate-700",
};
export function StatusPill({ status }: { status: FaqStatus }) {
  return <span className={`inline-block rounded-full px-2 py-0.5 text-[11px] font-bold ${STATUS_STYLE[status]}`}>{STATUS_LABEL[status]}</span>;
}
export function Pill({ tone, children }: { tone: "amber" | "blue" | "grey" | "red" | "green"; children: ReactNode }) {
  const look = { amber: "bg-amber-100 text-amber-900", blue: "bg-sky-100 text-sky-900", grey: "bg-slate-200 text-slate-700", red: "bg-red-100 text-red-800", green: "bg-green-100 text-green-800" }[tone];
  return <span className={`inline-block rounded-full px-2 py-0.5 text-[11px] font-bold ${look}`}>{children}</span>;
}

/** An answer as the scholar will see it. Built from elements, never from HTML text, so nothing typed in an answer can run or change the page. */
export function SafeAnswer({ text }: { text: string }) {
  const blocks = parseAnswer(text);
  if (!blocks.length) return <p className="text-[13px] italic text-muted-foreground">No answer written yet.</p>;
  return (
    <div className="space-y-2 text-[13.5px] leading-relaxed text-foreground">
      {blocks.map((b, i) => b.kind === "p"
        ? <p key={i} className="whitespace-pre-line">{b.inline.map((s, j) => s.bold ? <strong key={j}>{s.text}</strong> : <span key={j}>{s.text}</span>)}</p>
        : <ul key={i} className="list-disc space-y-0.5 pl-5">{b.items.map((it, k) => <li key={k}>{it.map((s, j) => s.bold ? <strong key={j}>{s.text}</strong> : <span key={j}>{s.text}</span>)}</li>)}</ul>)}
    </div>
  );
}

/** "Are you sure?" — runs the action, shows what went wrong, closes when it worked. */
export function ConfirmBox({ title, children, yes, danger, run, onClose }: { title: string; children: ReactNode; yes: string; danger?: boolean; run: () => Promise<string>; onClose: () => void }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function go() {
    setBusy(true);
    const problem = await run();
    setBusy(false);
    if (problem) setError(problem); else onClose();
  }
  return createPortal(
    <ModalShell title={title} onClose={onClose}>
      <div className="text-[13.5px] text-foreground">{children}</div>
      <ErrorLine>{error}</ErrorLine>
      <div className="flex justify-end gap-2">
        <Btn kind="ghost" onClick={onClose}>Cancel</Btn>
        <Btn kind={danger ? "danger" : "primary"} disabled={busy} onClick={() => void go()}>{busy ? "Please wait…" : yes}</Btn>
      </div>
    </ModalShell>,
    document.body,
  );
}

export function saveFile(name: string, data: BlobPart, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement("a");
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  URL.revokeObjectURL(url);
}
export const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
