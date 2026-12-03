// Students, teachers and their requests: search, filters, paging, export, approval, deactivate, password reset, deletion.
import { useState } from "react";
import { useNavigate } from "react-router";
import { levelLabel, LEVELS } from "../logic";
import { Button, Card, ErrorText, OkText, Select, TextInput } from "../ui";
import { buildXlsx } from "../../lib/xlsxLite";
import * as api from "./adminApi";
import { REQUEST_LABELS, showWhen, STATUS_LABELS } from "./adminLogic";
import { Badge, Confirm, Modal, PageTitle, Pager, saveFile, Small, Table, useLoad, XLSX_TYPE } from "./parts";

const SIZE = 50;
const tone = (status: string) => (status === "active" ? "green" : status === "pending" ? "amber" : status === "declined" ? "red" : "grey") as "green" | "amber" | "red" | "grey";

type Action = { kind: "approve" | "decline" | "deactivate" | "reactivate" | "reset" | "delete"; userId: string; name: string };

/** The confirmation for an account action, and the temporary password after a reset. */
function AccountAction({ action, onClose, onDone, onPassword }: { action: Action; onClose: () => void; onDone: () => void; onPassword: (password: string, warning?: string) => void }) {
  const text = {
    approve: ["Approve this teacher?", "Approve", `${action.name} will be able to use the teacher side, and students can choose them.`],
    decline: ["Decline this teacher?", "Decline", `${action.name} will not be able to use the teacher side. You can approve them later.`],
    deactivate: ["Deactivate this account?", "Deactivate", `${action.name} will not be able to use the application. Nothing is erased.`],
    reactivate: ["Reactivate this account?", "Reactivate", `${action.name} will be able to use the application again.`],
    reset: ["Reset the password?", "Reset password", `${action.name}'s current password stops working. You will get a temporary password to give to them; they must change it when they sign in.`],
    delete: ["Delete this account for good?", "Delete account", `${action.name}'s account and everything saved with it will be erased. This cannot be undone. To only stop them from using it, choose Deactivate instead.`],
  }[action.kind];
  async function run(): Promise<string> {
    if (action.kind === "reset") {
      const out = await api.resetPassword(action.userId);
      if (out.ok === false) return out.error;
      onPassword(out.data.password, out.data.warning);
    } else {
      const out = action.kind === "approve" || action.kind === "decline" ? await api.decideTeacher(action.userId, action.kind === "approve")
        : action.kind === "delete" ? await api.deleteAccount(action.userId) : await api.setActive(action.userId, action.kind === "reactivate");
      if (out.ok === false) return out.error;
    }
    onDone();
    return "";
  }
  return <Confirm title={text[0]} yes={text[1]} danger={action.kind === "delete" || action.kind === "decline"} run={run} onClose={onClose}>{text[2]}</Confirm>;
}

function TemporaryPassword({ value, warning, onClose }: { value: string; warning?: string; onClose: () => void }) {
  return (
    <Modal title="Temporary password" onClose={onClose}>
      <p className="text-[14.5px] text-slate-700">Give this to the person. It is shown only once, and they must choose a new one when they sign in.</p>
      <p className="select-all rounded-xl border-2 border-[#f4c430] bg-amber-50 px-4 py-3 text-center font-mono text-[20px] font-bold text-[#1e3a5f]">{value}</p>
      <ErrorText>{warning}</ErrorText>
      <Button className="w-full" onClick={onClose}>Done</Button>
    </Modal>
  );
}

export function People({ role }: { role: "student" | "teacher" }) {
  const [filter, setFilter] = useState<api.PeopleFilter>({ role, search: "", school: "", level: "", status: "", teacher: "" });
  const [page, setPage] = useState(0);
  const [action, setAction] = useState<Action | null>(null);
  const [password, setPassword] = useState<{ value: string; warning?: string } | null>(null);
  const [exporting, setExporting] = useState(false);
  const [problem, setProblem] = useState("");
  const navigate = useNavigate();
  const set = (patch: Partial<api.PeopleFilter>) => { setFilter(f => ({ ...f, ...patch })); setPage(0); };

  const list = useLoad(() => api.people(filter, SIZE, page * SIZE), JSON.stringify([filter, page]));
  const schools = useLoad(api.schools, "schools");
  const teachers = useLoad(() => (role === "student" ? api.people({ role: "teacher", search: "", school: filter.school, level: "", status: "active", teacher: "" }, 1000, 0) : Promise.resolve({ ok: true as const, data: { total: 0, rows: [] as api.Person[] } })), `teachers ${role} ${filter.school}`);
  const rows = list.data?.rows ?? [];
  const full = (p: api.Person) => `${p.lastName}, ${p.firstName}${p.middleName && !/^n\/?a$/i.test(p.middleName) ? ` ${p.middleName}` : ""}`;

  async function exportAll() {
    setExporting(true); setProblem("");
    const all: api.Person[] = [];
    for (let offset = 0; ; offset += 1000) {
      const out = await api.people(filter, 1000, offset);
      if (out.ok === false) { setProblem(out.error); setExporting(false); return; }
      all.push(...out.data.rows);
      if (all.length >= out.data.total || out.data.rows.length === 0) break;
    }
    const student = role === "student";
    const head = student ? ["Name", "Username", "School", "Level", "Teacher", "Status", "Under 18", "Email", "Registered"]
      : ["Name", "Username", "School", "Levels", "Subjects", "Status", "Employee ID", "Work email", "Email", "Registered"];
    const body = all.map(p => student
      ? [full(p), p.username, p.school, levelLabel(p.level), p.teacher ?? "", STATUS_LABELS[p.status] ?? p.status, p.under18 ? "Yes" : "No", p.contactEmail ?? "", showWhen(p.createdAt)]
      : [full(p), p.username, p.school, p.levels.map(levelLabel).join(", "), p.subjects.join(", "), STATUS_LABELS[p.status] ?? p.status, p.employeeId ?? "", p.workEmail ?? "", p.contactEmail ?? "", showWhen(p.createdAt)]);
    const bytes = await buildXlsx({ name: student ? "Students" : "Teachers", rows: [head.map(v => ({ value: v, style: "header" as const })), ...body], widths: head.map((_, i) => (i === 0 || i === 2 ? 30 : 18)) });
    saveFile(`bridging-${student ? "students" : "teachers"}.xlsx`, bytes as BlobPart, XLSX_TYPE);
    void api.noteExport(student ? "students (people list)" : "teachers (people list)", all.length);   // for the action log
    setExporting(false);
  }

  return (
    <div className="space-y-4">
      <PageTitle title={role === "student" ? "Students" : "Teachers"}>
        <Button variant="gold" disabled={exporting || !list.data?.total} onClick={() => void exportAll()}>{exporting ? "Preparing…" : "Export to Excel"}</Button>
      </PageTitle>
      <Card className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        <TextInput label="Search" value={filter.search} onChange={v => set({ search: v })} placeholder="Name or username" />
        <Select label="School" value={filter.school} onChange={v => set({ school: v, teacher: "" })} placeholder="All schools" options={(schools.data ?? []).map(s => ({ value: s.id, label: s.name }))} />
        <Select label="Level" value={filter.level} onChange={v => set({ level: v })} placeholder="All levels" options={LEVELS.map(l => ({ value: l.key, label: l.label }))} />
        <Select label="Status" value={filter.status} onChange={v => set({ status: v })} placeholder="Any status"
          options={(role === "student" ? ["active", "deactivated"] : ["pending", "active", "declined", "deactivated"]).map(v => ({ value: v, label: STATUS_LABELS[v] }))} />
        {role === "student" && <Select label="Teacher" value={filter.teacher} onChange={v => set({ teacher: v })} placeholder="Any teacher" options={(teachers.data?.rows ?? []).map(t => ({ value: t.userId, label: full(t) }))} />}
      </Card>
      <ErrorText>{problem || list.error}</ErrorText>
      <Table heads={["Name", "School", role === "student" ? "Level and teacher" : "Handles", "Status", "Actions"]} count={rows.length} empty={list.loading ? "Loading…" : "No one matches."}>
        {rows.map(p => (
          <tr key={p.userId}>
            <td><span className="font-bold text-[#1e3a5f]">{full(p)}</span><br /><span className="text-slate-500">{p.username}{p.contactEmail ? ` · ${p.contactEmail}` : ""}</span></td>
            <td>{p.school}{!p.schoolListed && <><br /><Badge tone="amber">Not in the list</Badge></>}</td>
            <td>
              {role === "student"
                ? <>{levelLabel(p.level)}{p.under18 ? " · under 18" : ""}<br /><span className="text-slate-500">{p.teacher ?? "No teacher"}</span></>
                : <>{p.levels.map(levelLabel).join(", ")}<br /><span className="text-slate-500">{p.subjects.join(", ")}</span><br /><span className="text-slate-500">{p.employeeId ? `ID ${p.employeeId}` : ""} {p.workEmail ?? ""}</span></>}
            </td>
            <td><Badge tone={tone(p.status)}>{STATUS_LABELS[p.status] ?? p.status}</Badge></td>
            <td>
              <div className="flex flex-wrap gap-1.5">
                {role === "teacher" && (p.status === "pending" || p.status === "declined") && <Small tone="strong" onClick={() => setAction({ kind: "approve", userId: p.userId, name: full(p) })}>Approve</Small>}
                {role === "teacher" && p.status === "pending" && <Small onClick={() => setAction({ kind: "decline", userId: p.userId, name: full(p) })}>Decline</Small>}
                {role === "student" && <Small onClick={() => navigate(`/admin/student/${p.userId}`)}>View</Small>}
                {p.status === "active" && <Small onClick={() => setAction({ kind: "deactivate", userId: p.userId, name: full(p) })}>Deactivate</Small>}
                {p.status === "deactivated" && <Small onClick={() => setAction({ kind: "reactivate", userId: p.userId, name: full(p) })}>Reactivate</Small>}
                <Small onClick={() => setAction({ kind: "reset", userId: p.userId, name: full(p) })}>Reset password</Small>
                <Small tone="danger" onClick={() => setAction({ kind: "delete", userId: p.userId, name: full(p) })}>Delete</Small>
              </div>
            </td>
          </tr>
        ))}
      </Table>
      <Pager page={page} size={SIZE} total={list.data?.total ?? 0} onPage={setPage} />
      {action && <AccountAction action={action} onClose={() => setAction(null)} onDone={() => void list.reload()} onPassword={(value, warning) => setPassword({ value, warning })} />}
      {password && <TemporaryPassword value={password.value} warning={password.warning} onClose={() => setPassword(null)} />}
    </div>
  );
}

export function Requests() {
  const list = useLoad(api.requests, "requests");
  const schools = useLoad(api.schools, "schools");
  const [chosen, setChosen] = useState<Record<string, string>>({});
  const [action, setAction] = useState<Action | null>(null);
  const [password, setPassword] = useState<{ value: string; warning?: string } | null>(null);
  const [message, setMessage] = useState({ error: "", ok: "" });
  const active = (schools.data ?? []).filter(s => s.active);

  async function handle(r: api.AccountRequest, approve: boolean, schoolId?: string) {
    const out = await api.handleRequest(r.id, approve, schoolId);
    setMessage(out.ok === false ? { error: out.error, ok: "" } : { error: "", ok: `${r.name}: ${approve ? "school saved." : "request declined."}` });
    void list.reload();
  }
  const rows = list.data ?? [];
  return (
    <div className="space-y-4">
      <PageTitle title="Requests" note="Things students and teachers are waiting for. Add a missing school under Schools first." />
      <ErrorText>{message.error || list.error}</ErrorText>
      <OkText>{message.ok}</OkText>
      {rows.length === 0 && <Card><p className="text-[14px] text-slate-600">{list.loading ? "Loading…" : "Nothing is waiting."}</p></Card>}
      {rows.map(r => {
        // the school they typed or picked, if it is already in the list
        const guess = r.details.schoolId ?? active.find(s => s.name.toLowerCase() === (r.details.name ?? "").toLowerCase())?.id ?? "";
        const schoolId = chosen[r.id] ?? guess;
        const school = r.kind === "school_not_listed" || r.kind === "school_change";
        return (
          <Card key={r.id} className="space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <p className="text-[15px] font-bold text-[#1e3a5f]">{REQUEST_LABELS[r.kind] ?? r.kind}</p>
                <p className="text-[14px] text-slate-700">{r.name} ({r.username}) · {r.role === "teacher" ? "Teacher" : levelLabel(r.level)}{r.kind !== "school_not_listed" && <> · now at {r.school}</>}</p>
                {school && <p className="text-[14px] text-slate-700">Asked for: <b>{r.details.name}</b></p>}
                {r.kind === "delete_account" && r.details.reason && <p className="text-[14px] text-slate-700">Reason: {r.details.reason}</p>}
              </div>
              <span className="text-[12.5px] text-slate-500">{showWhen(r.createdAt)}</span>
            </div>
            {school && <Select label="School to save" value={schoolId} onChange={v => setChosen(c => ({ ...c, [r.id]: v }))} placeholder="Choose from the list" options={active.map(s => ({ value: s.id, label: s.name }))} />}
            <div className="flex flex-wrap gap-2">
              {school && <Button disabled={!schoolId} onClick={() => void handle(r, true, schoolId)}>Save this school</Button>}
              {r.kind === "delete_account" && <Button variant="danger" onClick={() => setAction({ kind: "delete", userId: r.userId, name: r.name })}>Delete the account</Button>}
              {r.kind === "password_reset" && <Button onClick={() => setAction({ kind: "reset", userId: r.userId, name: r.name })}>Reset the password</Button>}
              <Button variant="ghost" onClick={() => void handle(r, false)}>Decline</Button>
            </div>
            {r.kind === "password_reset" && <p className="text-[12.5px] text-slate-500">Anyone can ask for this with a username, so check it is really them before giving the new password.</p>}
          </Card>
        );
      })}
      {action && <AccountAction action={action} onClose={() => setAction(null)} onDone={() => void list.reload()} onPassword={(value, warning) => setPassword({ value, warning })} />}
      {password && <TemporaryPassword value={password.value} warning={password.warning} onClose={() => setPassword(null)} />}
    </div>
  );
}
