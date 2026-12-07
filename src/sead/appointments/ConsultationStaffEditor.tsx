import { useCallback, useEffect, useState } from "react";
import { Loader2, UserRoundCog } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { formatSlot } from "@/lib/renewal";

/** What renewal_consult_staff_options() answers (supabase_migration_renewal_change_consultation_staff.sql). freeMinutes null = no open time in that morning or afternoon. */
export interface StaffOptions {
  startsAt: string; staffId: string; staffName: string; minutes: number; typeLabel: string;
  staff: { staffId: string; name: string; freeMinutes: number | null }[];
}

export const freeText = (free: number | null, minutes: number): string =>
  free === null ? "no open time then" : free < minutes ? `only ${Math.max(0, free)} min free` : `${free} min free`;

/**
 * "Change consultation staff" for the renewal evaluator: moves the booked consultation of one application to another staff member. The day, time, type and the application stay as they are.
 * In the application's page it stays out of the way when there is nothing to change or the person may not change it; opened from the list (`inDialog`) it says why instead.
 */
export function ConsultationStaffEditor({ recordId, inDialog = false, onChanged }: { recordId: string; inDialog?: boolean; onChanged?: () => void }) {
  const [options, setOptions] = useState<StaffOptions | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [problem, setProblem] = useState("");
  const [editing, setEditing] = useState(inDialog);
  const [staffId, setStaffId] = useState("");
  const [confirm, setConfirm] = useState<{ freeMinutes: number | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);

  const load = useCallback(async () => {
    const { data, error: failed } = await supabase.rpc("renewal_consult_staff_options", { p_record_id: recordId });
    setLoaded(true);
    if (failed) {
      setOptions(null);
      setProblem(failed.code === "PGRST202" || /could not find the function/i.test(failed.message) ? "This needs the latest database update (supabase_migration_renewal_change_consultation_staff.sql)." : failed.message);
      return;
    }
    setProblem(""); setOptions((data as StaffOptions | null) ?? null);
  }, [recordId]);
  useEffect(() => { setLoaded(false); setOptions(null); void load(); }, [load]);

  async function save(force: boolean) {
    setBusy(true); setError("");
    const { data, error: failed } = await supabase.rpc("renewal_consult_change_staff", { p_record_id: recordId, p_staff: staffId, p_force: force });
    setBusy(false);
    if (failed) { setError(failed.message); return; }
    const r = data as { ok: boolean; needsConfirm?: boolean; freeMinutes?: number | null };
    if (!r.ok && r.needsConfirm) { setConfirm({ freeMinutes: r.freeMinutes ?? null }); return; }
    setConfirm(null); setEditing(false); setSaved(true); setStaffId("");
    await load();
    onChanged?.();
  }

  if (!loaded) return inDialog ? <p className="flex items-center gap-2 text-[14px] text-slate-700"><Loader2 size={15} className="animate-spin" aria-hidden="true" /> Loading…</p> : null;
  if (!options) return inDialog ? <p role="status" className="text-[14px] text-slate-800">{problem || "There is no booked consultation to change."}</p> : null;
  const chosen = options.staff.find(s => s.staffId === staffId);
  return (
    <div className="rounded-lg border border-[#e6ecf5] bg-[#f7f9fc] px-3 py-2 text-[14px] text-slate-900" data-testid="consult-staff-editor">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span>
          Consultation staff: <strong>{options.staffName}</strong>
          <span className="block text-[13px] text-slate-600">{formatSlot(options.startsAt)} · {options.typeLabel} · {options.minutes} min</span>
        </span>
        {!editing && (
          <button type="button" onClick={() => { setEditing(true); setSaved(false); setError(""); setStaffId(""); setConfirm(null); }} className="inline-flex items-center gap-1 rounded-lg border border-[#062444]/30 bg-white px-3 py-1.5 text-[13.5px] font-semibold text-[#062444] hover:bg-[#eef3fb]">
            <UserRoundCog size={13} aria-hidden="true" /> Change staff
          </button>
        )}
      </div>
      {editing && (
        <div className="mt-2 space-y-2">
          {options.staff.length === 0 ? <p className="text-slate-700">There is no other consultation staff member.</p> : (
            <fieldset className="space-y-1">
              <legend className="mb-1 font-bold text-[#062444]">New consultation staff</legend>
              {options.staff.map(s => (
                <label key={s.staffId} className="flex items-center gap-2">
                  <input type="radio" name={`consult-staff-${recordId}`} checked={staffId === s.staffId} onChange={() => { setStaffId(s.staffId); setConfirm(null); setError(""); }} className="h-4 w-4" />
                  {s.name} <span className="text-slate-600">· {freeText(s.freeMinutes, options.minutes)}</span>
                </label>
              ))}
            </fieldset>
          )}
          {confirm && chosen && (
            <p role="alert" className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-[13.5px] text-amber-950">
              {confirm.freeMinutes === null ? <><strong>{chosen.name}</strong> has no open consultation time in that morning or afternoon (or it has already passed).</> : <><strong>{chosen.name}</strong> has only {Math.max(0, confirm.freeMinutes)} minutes free then, and this consultation needs {options.minutes}.</>} Change to them anyway?
            </p>
          )}
          <p className="text-[13px] text-slate-600">The day, time and consultation type stay the same, and the application is not returned or changed. The scholar is notified.</p>
          <div className="flex flex-wrap justify-end gap-2">
            {!inDialog && <button type="button" onClick={() => { setEditing(false); setConfirm(null); setError(""); }} disabled={busy} className="rounded-lg border border-[#062444]/25 bg-white px-3 py-1.5 text-[13.5px] font-semibold text-[#062444]">Cancel</button>}
            <button type="button" onClick={() => void save(confirm !== null)} disabled={busy || !staffId} className="rounded-lg bg-[#062444] px-3 py-1.5 text-[13.5px] font-bold text-white disabled:opacity-50">{busy ? "Saving…" : confirm ? "Change anyway" : "Change staff"}</button>
          </div>
        </div>
      )}
      {saved && !editing && <p role="status" className="mt-1 text-[13px] font-semibold text-green-800">Consultation staff changed. The scholar was notified.</p>}
      {error && <p role="alert" className="mt-1 text-[13.5px] text-red-700">{error}</p>}
    </div>
  );
}
