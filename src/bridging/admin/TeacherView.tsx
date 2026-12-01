// "What teachers see": the administrator's eight switches. They apply to every teacher.
import { useState } from "react";
import { Card, ErrorText, OkText } from "../ui";
import { SWITCHES, type SwitchKey } from "../teacher/teacherLogic";
import * as api from "./adminApi";
import { PageTitle, useLoad } from "./parts";

export function TeacherView() {
  const list = useLoad(api.teacherView, "teacher view");
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState({ error: "", ok: "" });
  async function set(key: SwitchKey, label: string, on: boolean) {
    setBusy(key); setMessage({ error: "", ok: "" });
    const out = await api.setTeacherView(key, on);
    setMessage(out.ok === false ? { error: out.error, ok: "" } : { error: "", ok: `"${label}" is now ${on ? "on" : "off"}.` });
    await list.reload(); setBusy("");
  }
  return (
    <div className="space-y-4">
      <PageTitle title="What teachers see" note="For every teacher. A teacher only ever sees the students they confirmed. Off takes effect at once, and the database does not send it." />
      <ErrorText>{message.error || list.error}</ErrorText>
      <OkText>{message.ok}</OkText>
      <Card className="divide-y divide-slate-100 p-0">
        {!list.data && !list.error && <p className="p-4 text-[14px] text-slate-600">Loading…</p>}
        {list.data && SWITCHES.map(s => (
          <label key={s.key} className="flex cursor-pointer items-start gap-3 p-4">
            <input type="checkbox" checked={!!list.data?.[s.key]} disabled={busy === s.key} onChange={e => void set(s.key, s.label, e.target.checked)} className="mt-1 h-5 w-5 accent-[#1e3a5f]" />
            <span><span className="block text-[15px] font-bold text-[#1e3a5f]">{s.label}</span><span className="text-[13px] text-slate-600">{s.help}</span></span>
          </label>
        ))}
      </Card>
    </div>
  );
}
