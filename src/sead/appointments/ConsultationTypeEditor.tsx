import { useCallback, useEffect, useState } from "react";
import { Pencil } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { formatSlot } from "@/lib/renewal";

/** One appointment (booked, not yet marked) or one referral still waiting to be booked (supabase_migration_consultation_change_type.sql). */
export interface TypeItem { slotId: string | null; referralId: string | null; typeKey: string | null; typeLabel: string; minutes: number | null; startsAt: string | null; staffName: string | null }
interface TypeInfo { items: TypeItem[]; types: { key: string; label: string; minutes: number }[] }

/**
 * "Change type" for consultation staff and the renewal evaluator. Give it one appointment, one referral, or a renewal application.
 * It shows nothing when there is nothing to change, when the person may not change it, or before the database update.
 */
export function ConsultationTypeEditor({ recordId = null, slotId = null, referralId = null, onChanged }: { recordId?: string | null; slotId?: string | null; referralId?: string | null; onChanged?: () => void }) {
  const [info, setInfo] = useState<TypeInfo | null>(null);
  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc("consultation_type_info", { p_record_id: recordId, p_slot_id: slotId, p_referral_id: referralId });
    setInfo(error || !data ? null : (data as TypeInfo));
  }, [recordId, slotId, referralId]);
  useEffect(() => { setInfo(null); void load(); }, [load]);

  if (!info || info.items.length === 0) return null;
  return (
    <div className="space-y-2">
      {info.items.map(item => (
        <ItemRow key={item.slotId ?? item.referralId} item={item} types={info.types} onSaved={() => { void load(); onChanged?.(); }} />
      ))}
    </div>
  );
}

function ItemRow({ item, types, onSaved }: { item: TypeItem; types: TypeInfo["types"]; onSaved: () => void }) {
  const [editing, setEditing] = useState(false);
  const [type, setType] = useState(item.typeKey ?? "");
  const [over, setOver] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);

  async function save(force: boolean) {
    setBusy(true); setError("");
    const { data, error: failed } = await supabase.rpc("consultation_change_type", { p_type: type, p_slot_id: item.slotId, p_referral_id: item.slotId ? null : item.referralId, p_force: force });
    setBusy(false);
    if (failed) { setError(failed.message); return; }
    const r = data as { ok: boolean; needsConfirm?: boolean; over?: number };
    if (!r.ok && r.needsConfirm) { setOver(r.over ?? 0); return; }
    setOver(0); setEditing(false); setSaved(true);
    onSaved();
  }

  return (
    <div className="rounded-lg border border-[#e6ecf5] bg-[#f7f9fc] px-3 py-2 text-[14px] text-slate-900">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span>
          Type: <strong>{item.typeLabel}</strong>{item.minutes ? ` · ${item.minutes} min` : ""}
          <span className="block text-[13px] text-slate-600">{item.startsAt ? `${formatSlot(item.startsAt)}${item.staffName ? ` with ${item.staffName}` : ""}` : "Referral — the scholar has not booked yet"}</span>
        </span>
        {!editing && (
          <button type="button" onClick={() => { setType(item.typeKey ?? ""); setEditing(true); setSaved(false); setError(""); }} className="inline-flex items-center gap-1 rounded-lg border border-[#062444]/30 bg-white px-3 py-1.5 text-[13.5px] font-semibold text-[#062444] hover:bg-[#eef3fb]">
            <Pencil size={13} aria-hidden="true" /> Change type
          </button>
        )}
      </div>
      {editing && (
        <div className="mt-2 space-y-2">
          <select aria-label="New consultation type" value={type} onChange={e => { setType(e.target.value); setOver(0); setError(""); }} className="w-full rounded-lg border border-[#062444]/25 bg-white px-3 py-2 text-[14px]">
            {!types.some(t => t.key === type) && <option value={type}>{item.typeLabel}</option>}
            {types.map(t => <option key={t.key} value={t.key}>{t.label} — {t.minutes} minutes</option>)}
          </select>
          {over > 0 && <p role="alert" className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-[13.5px] text-amber-950">This type is longer: that morning or afternoon would be over the staff member's available time by <strong>{over} minute{over === 1 ? "" : "s"}</strong>. Save it anyway?</p>}
          <p className="text-[13px] text-slate-600">The day, time of day and staff member stay the same. The scholar is notified.</p>
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" onClick={() => { setEditing(false); setOver(0); setError(""); }} disabled={busy} className="rounded-lg border border-[#062444]/25 bg-white px-3 py-1.5 text-[13.5px] font-semibold text-[#062444]">Cancel</button>
            <button type="button" onClick={() => void save(over > 0)} disabled={busy || !type || type === item.typeKey} className="rounded-lg bg-[#062444] px-3 py-1.5 text-[13.5px] font-bold text-white disabled:opacity-50">{busy ? "Saving…" : over > 0 ? "Save anyway" : "Save type"}</button>
          </div>
        </div>
      )}
      {saved && !editing && <p role="status" className="mt-1 text-[13px] font-semibold text-green-800">Type changed. The scholar was notified.</p>}
      {error && <p role="alert" className="mt-1 text-[13.5px] text-red-700">{error}</p>}
    </div>
  );
}
