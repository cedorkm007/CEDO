// Quick replies: the saved answers a Helpdesk member sends with one click. Your own, and the ones shared with the whole Helpdesk.
import { useState } from "react";
import { createPortal } from "react-dom";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { ModalShell } from "@/sead/components/SeadUiShell";
import { Btn, ConfirmBox, ErrorLine, Field, Hint, Pill, inputClass } from "@/faqmanager/components/faqUi";
import * as api from "../helpdeskApi";

export function QuickRepliesBox({ list, onChanged, onClose }: { list: api.QuickReply[]; onChanged: () => void; onClose: () => void }) {
  const [editing, setEditing] = useState<{ id?: string; title: string; body: string; shared: boolean } | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState<api.QuickReply | null>(null);

  async function save() {
    if (!editing) return;
    setBusy(true); setError("");
    const r = await api.quickSave(editing);
    setBusy(false);
    if (r.ok === false) { setError(r.error); return; }
    setEditing(null); onChanged();
  }

  return createPortal(
    <ModalShell title="Quick replies" onClose={onClose} wide>
      {!editing && (
        <>
          <Hint>Write {"{name}"} where the scholar's first name should go. A shared quick reply can be used and changed by everyone in the Helpdesk.</Hint>
          <ul className="max-h-[50vh] divide-y divide-border overflow-y-auto rounded-lg border border-border">
            {list.length === 0 && <li className="px-3 py-4 text-center text-[13px] text-muted-foreground">No quick replies yet.</li>}
            {list.map(q => (
              <li key={q.id} className="flex items-start gap-2 px-3 py-2.5">
                <div className="min-w-0 flex-1">
                  <p className="flex items-center gap-2 text-[13px] font-bold text-foreground">{q.title} {q.shared ? <Pill tone="blue">Shared</Pill> : <Pill tone="grey">Only me</Pill>}</p>
                  <p className="mt-0.5 line-clamp-2 whitespace-pre-line text-[12.5px] text-muted-foreground">{q.body}</p>
                </div>
                {(q.mine || q.shared) && (
                  <>
                    <button type="button" aria-label={`Change ${q.title}`} onClick={() => setEditing({ id: q.id, title: q.title, body: q.body, shared: q.shared })} className="rounded p-1.5 text-muted-foreground hover:bg-muted"><Pencil size={14} /></button>
                    <button type="button" aria-label={`Delete ${q.title}`} onClick={() => setDeleting(q)} className="rounded p-1.5 text-red-600 hover:bg-red-50"><Trash2 size={14} /></button>
                  </>
                )}
              </li>
            ))}
          </ul>
          <div className="flex justify-between">
            <Btn onClick={() => setEditing({ title: "", body: "", shared: false })}><Plus size={14} /> New quick reply</Btn>
            <Btn kind="ghost" onClick={onClose}>Close</Btn>
          </div>
        </>
      )}
      {editing && (
        <>
          <Field label="Title (only you and your colleagues see it)"><input className={inputClass} maxLength={80} value={editing.title} onChange={e => setEditing({ ...editing, title: e.target.value })} /></Field>
          <Field label="The reply the scholar will get"><textarea className={`${inputClass} resize-y`} rows={5} maxLength={2000} value={editing.body} onChange={e => setEditing({ ...editing, body: e.target.value })} /></Field>
          <label className="flex items-center gap-2 text-[13px]"><input type="checkbox" checked={editing.shared} onChange={e => setEditing({ ...editing, shared: e.target.checked })} /> Share with the whole Helpdesk</label>
          <ErrorLine>{error}</ErrorLine>
          <div className="flex justify-end gap-2">
            <Btn kind="ghost" onClick={() => { setEditing(null); setError(""); }}>Back</Btn>
            <Btn disabled={busy} onClick={() => void save()}>{busy ? "Saving…" : "Save"}</Btn>
          </div>
        </>
      )}
      {deleting && (
        <ConfirmBox title="Delete this quick reply?" yes="Delete" danger onClose={() => setDeleting(null)}
          run={async () => { const r = await api.quickDelete(deleting.id); if (r.ok === false) return r.error; onChanged(); return ""; }}>
          "{deleting.title}" will be removed.
        </ConfirmBox>
      )}
    </ModalShell>,
    document.body,
  );
}
