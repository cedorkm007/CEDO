// Settings the chat will follow: office hours and holidays, how long chats are kept, limits, the minimum match, and the messages scholars read.
import { useEffect, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import * as api from "../faqApi";
import { privacyPreview, settingsProblem, shortDateTime, WEEKDAYS, type FaqSettings } from "../faqLogic";
import { Btn, ErrorLine, Field, Hint, inputAuto, inputClass, OkLine, useLoad } from "./faqUi";

export function SettingsPanel() {
  const load = useLoad(() => api.settings(), "settings");
  const [s, setS] = useState<FaqSettings | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [ok, setOk] = useState("");
  useEffect(() => { if (load.data) setS(load.data); }, [load.data]);
  if (load.error && !s) return <ErrorLine>{load.error}</ErrorLine>;
  if (!s) return <p className="text-[13px] text-muted-foreground">Loading…</p>;
  const dirty = JSON.stringify(s) !== JSON.stringify(load.data);
  const set = <K extends keyof FaqSettings>(k: K, v: FaqSettings[K]) => { setS({ ...s, [k]: v }); setOk(""); };
  const num = (k: "reopen_days" | "retention_months" | "review_months" | "per_minute" | "per_day" | "min_score", label: string, hint: string) => (
    <Field label={label} hint={hint}><input type="number" step={k === "min_score" ? 0.05 : 1} value={Number.isFinite(s[k]) ? s[k] : ""} onChange={e => set(k, e.target.value === "" ? NaN : Number(e.target.value))} className={inputClass} /></Field>
  );

  async function save() {
    if (!s) return;
    const problem = settingsProblem(s);
    if (problem) { setError(problem); return; }
    setBusy(true); setError(""); setOk("");
    const out = await api.saveSettings(s);
    setBusy(false);
    if (out.ok === false) { setError(out.error); return; }
    setOk("Settings saved.");
    void load.reload();
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <section className="space-y-3 rounded-xl border border-border bg-white p-4">
        <h3 className="text-[14px] font-bold">Office hours</h3>
        <Hint>Used by the chat to tell scholars when staff can answer (Philippine time). Outside these hours the chat still takes the message and says when a reply is expected.</Hint>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Office days">
          {WEEKDAYS.map(d => (
            <button key={d.n} type="button" aria-pressed={s.office_days.includes(d.n)} onClick={() => set("office_days", s.office_days.includes(d.n) ? s.office_days.filter(x => x !== d.n) : [...s.office_days, d.n].sort())}
              className={`rounded-lg border px-3 py-1.5 text-[12.5px] font-bold ${s.office_days.includes(d.n) ? "border-primary bg-primary text-primary-foreground" : "border-border bg-white"}`}>{d.label}</button>
          ))}
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Opens"><input type="time" value={s.open_time} onChange={e => set("open_time", e.target.value)} className={inputClass} /></Field>
          <Field label="Closes"><input type="time" value={s.close_time} onChange={e => set("close_time", e.target.value)} className={inputClass} /></Field>
          <Field label="Reply time shown to scholars" hint="For example: within 1 working day."><input value={s.reply_time_text} maxLength={120} onChange={e => set("reply_time_text", e.target.value)} className={inputClass} /></Field>
        </div>
        <div className="space-y-2">
          <p className="text-[12.5px] font-bold">Holidays and days the office is closed</p>
          {s.holidays.map((h, i) => (
            <div key={i} className="flex flex-wrap gap-2">
              <input type="date" aria-label="Holiday date" value={h.date} onChange={e => set("holidays", s.holidays.map((x, j) => (j === i ? { ...x, date: e.target.value } : x)))} className={`${inputAuto}`} />
              <input aria-label="Holiday name" value={h.label} maxLength={80} placeholder="Name (for example Christmas Day)" onChange={e => set("holidays", s.holidays.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} className={`${inputClass} min-w-[160px] flex-1`} />
              <button type="button" aria-label="Remove this holiday" onClick={() => set("holidays", s.holidays.filter((_, j) => j !== i))} className="rounded p-2 text-muted-foreground hover:bg-red-50 hover:text-red-600"><Trash2 size={14} /></button>
            </div>
          ))}
          <Btn small kind="ghost" onClick={() => set("holidays", [...s.holidays, { date: "", label: "" }])}><Plus size={13} /> Add a day</Btn>
        </div>
      </section>

      <section className="space-y-3 rounded-xl border border-border bg-white p-4">
        <h3 className="text-[14px] font-bold">Keeping and limits</h3>
        <div className="grid gap-3 sm:grid-cols-2">
          {num("reopen_days", "Days a resolved chat can be reopened", "After this the scholar starts a new chat.")}
          {num("retention_months", "Months chats are kept after they are resolved", "Then they are erased. Also shown in the privacy notice.")}
          {num("review_months", "Remind me to review a FAQ every (months)", "A FAQ not reviewed for this long is listed as needing review.")}
          {num("min_score", "Minimum match to offer a FAQ (0.2 to 0.95)", "Higher = fewer, surer answers. Lower = more answers, some less fitting. Use Test the search after changing it.")}
          {num("per_minute", "Messages one scholar can send per minute", "Stops a stuck button or a flood of messages.")}
          {num("per_day", "Messages one scholar can send per day", "")}
        </div>
      </section>

      <section className="space-y-3 rounded-xl border border-border bg-white p-4">
        <h3 className="text-[14px] font-bold">Messages scholars read</h3>
        <Field label="Greeting when the chat opens"><textarea rows={2} maxLength={500} value={s.greeting} onChange={e => set("greeting", e.target.value)} className={`${inputClass} resize-y`} /></Field>
        <Field label="Message shown when urgent words are found" hint="Keep the hotline numbers up to date: NCMH Crisis Hotline 1553 and 911."><textarea rows={3} maxLength={1000} value={s.urgent_message} onChange={e => set("urgent_message", e.target.value)} className={`${inputClass} resize-y`} /></Field>
        <Field label="Data privacy notice shown before the first chat" hint="Keep {months}: it is replaced by the number of months above.">
          <textarea rows={7} maxLength={3000} value={s.privacy_notice} onChange={e => set("privacy_notice", e.target.value)} className={`${inputClass} resize-y font-mono text-[12.5px]`} />
        </Field>
        <div className="rounded-lg border border-dashed border-border bg-muted/40 p-3">
          <p className="mb-1 text-[11px] font-bold uppercase tracking-wide text-muted-foreground">How the notice reads</p>
          <p className="whitespace-pre-line text-[13px]">{privacyPreview(s)}</p>
        </div>
      </section>

      <ErrorLine>{error}</ErrorLine>
      <OkLine>{ok}</OkLine>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Hint>{s.updated_by ? `Last changed by ${s.updated_by}, ${shortDateTime(s.updated_at)}.` : "Not changed yet."}</Hint>
        <Btn disabled={busy || !dirty} onClick={() => void save()}>{busy ? "Saving…" : "Save settings"}</Btn>
      </div>
    </div>
  );
}
