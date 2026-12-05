// "New chat": staff start a chat with scholars. As an INDIVIDUAL (one scholar, private) or as a GROUP (the scholars that match the same filters as
// Scholar Management Tools > Scholars > Scholars Information; everyone in the group sees every message and reply). The database checks the tag, the limits and the filters.
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { User, Users } from "lucide-react";
import { ModalShell } from "@/sead/components/SeadUiShell";
import { ALL_BARANGAYS } from "@/lib/cdoBarangays";
import { FORMATION_YEAR_LEVELS } from "@/scholar/formationActivitiesApi";
import { EDITABLE_SCHOLARSHIP_STATUSES } from "@/sead/types";
import { Btn, ErrorLine, Hint, inputClass } from "@/faqmanager/components/faqUi";
import * as api from "../helpdeskApi";
import { EMPTY_FIELD_OPTIONS, MAX_GROUP, MAX_TEXT, NO_FILTERS, describeFilters, filtersToJson, groupProblem, individualProblem, type EmptyKey, type OutreachFilters } from "../outreachLogic";

type Mode = "individual" | "group";

const label = "mb-1 block text-[11px] font-bold uppercase text-slate-400";

function FilterFields({ f, set }: { f: OutreachFilters; set: (next: OutreachFilters) => void }) {
  const text = (k: keyof OutreachFilters, name: string, placeholder: string, type = "text") => (
    <div><label className={label}>{name}</label><input type={type} min={type === "number" ? 0 : undefined} className={inputClass} placeholder={placeholder} value={String(f[k])} onChange={e => set({ ...f, [k]: e.target.value })} /></div>
  );
  const pick = (k: keyof OutreachFilters, name: string, options: readonly string[]) => (
    <div><label className={label}>{name}</label>
      <select className={inputClass} value={String(f[k])} onChange={e => set({ ...f, [k]: e.target.value })}><option value="">Any</option>{options.map(o => <option key={o} value={o}>{o}</option>)}</select></div>
  );
  const toggle = (k: EmptyKey) => set({ ...f, emptyFields: f.emptyFields.includes(k) ? f.emptyFields.filter(x => x !== k) : [...f.emptyFields, k] });
  return (
    <div className="grid grid-cols-1 gap-3 rounded-xl border border-border bg-slate-50 p-3 sm:grid-cols-2" aria-label="Who is in the group">
      {text("name", "Name", "Search name…")}
      {pick("barangay", "Barangay", ALL_BARANGAYS)}
      {text("course", "Program", "e.g. BSIT")}
      {text("school", "School", "Search school…")}
      {pick("yearLevel", "Year Level", FORMATION_YEAR_LEVELS)}
      {pick("status", "Scholarship Status", EDITABLE_SCHOLARSHIP_STATUSES)}
      {text("fatherName", "Father's Name", "Search father's name…")}
      {text("motherName", "Mother's Name", "Search mother's name…")}
      {text("contactEmail", "Email", "Search email…")}
      <div className="grid grid-cols-2 gap-3">{text("ageMin", "Age (min)", "e.g. 18", "number")}{text("ageMax", "Age (max)", "e.g. 25", "number")}</div>
      <div className="sm:col-span-2">
        <label className="mb-1.5 block text-[11px] font-bold uppercase text-slate-400">Missing / Empty Fields <span className="font-normal normal-case">— scholars missing any one of the checked fields</span></label>
        <div className="flex flex-wrap gap-x-4 gap-y-1.5">
          {EMPTY_FIELD_OPTIONS.map(o => <label key={o.key} className="flex cursor-pointer items-center gap-1.5 text-[12.5px]"><input type="checkbox" checked={f.emptyFields.includes(o.key)} onChange={() => toggle(o.key)} /> {o.label}</label>)}
        </div>
      </div>
    </div>
  );
}

function IndividualForm({ onCreated }: { onCreated: (id: string) => void }) {
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<api.ScholarHit[]>([]);
  const [chosen, setChosen] = useState<api.ScholarHit | null>(null);
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (chosen || q.trim().length < 2) { setHits([]); return; }
    let live = true;
    const t = setTimeout(() => { void api.scholarFind(q.trim()).then(r => { if (live && r.ok) setHits(r.data); }); }, 300);
    return () => { live = false; clearTimeout(t); };
  }, [q, chosen]);
  async function send() {
    const problem = individualProblem(chosen?.scholar_id_number ?? "", text);
    if (problem) { setError(problem); return; }
    setBusy(true); setError("");
    const r = await api.individualCreate(chosen!.scholar_id_number, text.trim());
    setBusy(false);
    if (r.ok === false) { setError(r.error); return; }
    onCreated(r.data);
  }
  return (
    <div className="space-y-3">
      <Hint>A private chat between you and ONE scholar. The scholar sees it in the chat button of their portal and can reply. If you already have an open chat with that scholar, your message goes there.</Hint>
      {chosen ? (
        <div className="flex items-center justify-between rounded-lg border border-border bg-sky-50 px-3 py-2 text-[13px]">
          <span><span className="font-bold">{chosen.name}</span> · {chosen.scholar_id_number}<span className="block text-[12px] text-muted-foreground">{[chosen.school, chosen.year_level, chosen.status].filter(Boolean).join(" · ")}</span></span>
          <button type="button" className="text-[12.5px] font-semibold text-[#0088cc] hover:underline" onClick={() => { setChosen(null); setQ(""); }}>Change</button>
        </div>
      ) : (
        <div className="space-y-1">
          <label className="text-[12.5px] font-bold">Find the scholar (name or Scholar ID)</label>
          <input aria-label="Find the scholar" className={inputClass} value={q} onChange={e => setQ(e.target.value)} placeholder="Type at least 2 letters…" />
          {hits.length > 0 && <ul className="max-h-48 overflow-y-auto rounded-lg border border-border bg-white">{hits.map(h => (
            <li key={h.scholar_id_number}><button type="button" onClick={() => setChosen(h)} className="block w-full px-3 py-2 text-left text-[13px] hover:bg-muted"><span className="font-bold">{h.name}</span> · {h.scholar_id_number}<span className="block text-[12px] text-muted-foreground">{[h.school, h.year_level, h.status].filter(Boolean).join(" · ")}</span></button></li>
          ))}</ul>}
          {q.trim().length >= 2 && hits.length === 0 && <Hint>No scholar found yet.</Hint>}
        </div>
      )}
      <label className="block space-y-1"><span className="text-[12.5px] font-bold">Your message</span>
        <textarea aria-label="Message" className={`${inputClass} resize-y`} rows={4} maxLength={MAX_TEXT} value={text} onChange={e => setText(e.target.value)} /></label>
      <ErrorLine>{error}</ErrorLine>
      <div className="flex justify-end"><Btn disabled={busy} onClick={() => void send()}>{busy ? "Please wait…" : "Send"}</Btn></div>
    </div>
  );
}

function GroupForm({ onCreated }: { onCreated: (id: string) => void }) {
  const [title, setTitle] = useState("");
  const [f, setF] = useState<OutreachFilters>(NO_FILTERS);
  const [preview, setPreview] = useState<api.GroupPreview | null>(null);
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [checking, setChecking] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const change = (next: OutreachFilters) => { setF(next); setPreview(null); setConfirm(false); };
  async function check() {
    setChecking(true); setError("");
    const r = await api.groupPreview(filtersToJson(f));
    setChecking(false);
    if (r.ok === false) { setError(r.error); return; }
    setPreview(r.data);
  }
  function review() {
    const problem = groupProblem(title, text, preview?.count ?? null, preview?.groups_left_today ?? null);
    if (problem) { setError(problem); return; }
    setError(""); setConfirm(true);
  }
  async function send() {
    setBusy(true); setError("");
    const r = await api.groupCreate(title.trim(), filtersToJson(f), describeFilters(f), text.trim());
    setBusy(false);
    if (r.ok === false) { setError(r.error); setConfirm(false); return; }
    onCreated(r.data);
  }
  return (
    <div className="space-y-3">
      <Hint>One chat for all the scholars you choose: <b>everyone sees every message and every reply</b>, like a group chat. Scholars see each other only by first name and the first letter of the surname. Choose them with the same filters as Scholars Information.</Hint>
      <label className="block space-y-1"><span className="text-[12.5px] font-bold">Group name (the scholars see it)</span>
        <input aria-label="Group name" className={inputClass} maxLength={120} value={title} onChange={e => setTitle(e.target.value)} placeholder="e.g. Reminder for 1st Year scholars" /></label>
      <FilterFields f={f} set={change} />
      <div className="flex flex-wrap items-center gap-3">
        <Btn kind="ghost" disabled={checking} onClick={() => void check()}><Users size={14} /> {checking ? "Checking…" : "Check who will receive it"}</Btn>
        {preview && (
          <p role="status" className={`text-[13px] ${preview.count === 0 || preview.count > MAX_GROUP ? "font-semibold text-red-700" : "text-foreground"}`}>
            <b>{preview.count}</b> scholar{preview.count === 1 ? "" : "s"} will be in this group
            {preview.count > MAX_GROUP ? ` (the most allowed is ${MAX_GROUP}: narrow the filters)` : ""}
            {preview.sample.length > 0 && <span className="block text-[12px] text-muted-foreground">For example: {preview.sample.join(", ")}{preview.count > preview.sample.length ? "…" : ""}</span>}
          </p>
        )}
      </div>
      <label className="block space-y-1"><span className="text-[12.5px] font-bold">First message</span>
        <textarea aria-label="Message" className={`${inputClass} resize-y`} rows={4} maxLength={MAX_TEXT} value={text} onChange={e => setText(e.target.value)} /></label>
      <ErrorLine>{error}</ErrorLine>
      <div className="flex items-center justify-between gap-2"><Hint>You can start 3 groups a day{preview ? ` (${Math.max(0, preview.groups_left_today)} left today)` : ""}.</Hint><Btn onClick={review}>Review and send</Btn></div>
      {confirm && preview && createPortal(
        <ModalShell title="Send to the whole group?" onClose={() => setConfirm(false)}>
          <p className="text-[13.5px]">This starts the group <b>“{title.trim()}”</b> with <b>{preview.count}</b> scholar{preview.count === 1 ? "" : "s"}. Each of them gets a notification, and everyone in the group will see this message and every reply.</p>
          <p className="rounded-lg bg-muted/60 px-3 py-2 text-[12.5px]"><b>Chosen with:</b> {describeFilters(f)}</p>
          <p className="max-h-32 overflow-y-auto whitespace-pre-wrap rounded-lg border border-border px-3 py-2 text-[13px]">{text.trim()}</p>
          <ErrorLine>{error}</ErrorLine>
          <div className="flex justify-end gap-2"><Btn kind="ghost" onClick={() => setConfirm(false)}>Go back</Btn><Btn disabled={busy} onClick={() => void send()}>{busy ? "Please wait…" : `Send to ${preview.count}`}</Btn></div>
        </ModalShell>, document.body)}
    </div>
  );
}

export function NewChatModal({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const [mode, setMode] = useState<Mode>("individual");
  const tab = (m: Mode, name: string, Icon: typeof User) => (
    <button type="button" aria-pressed={mode === m} onClick={() => setMode(m)}
      className={`flex flex-1 items-center justify-center gap-1.5 rounded-md px-3 py-2 text-[13px] font-semibold ${mode === m ? "bg-primary text-primary-foreground" : "text-foreground hover:bg-muted"}`}><Icon size={14} /> {name}</button>
  );
  return createPortal(
    <ModalShell title="New chat with scholars" wide onClose={onClose}>
      <div className="flex rounded-lg border border-border bg-white p-0.5" role="group" aria-label="Chat as">{tab("individual", "Chat as individual", User)}{tab("group", "Chat as group", Users)}</div>
      {mode === "individual" ? <IndividualForm onCreated={onCreated} /> : <GroupForm onCreated={onCreated} />}
    </ModalShell>,
    document.body,
  );
}
