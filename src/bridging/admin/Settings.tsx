// Overview, schools, announcements, privacy settings and the action log.
import { useEffect, useState } from "react";
import { Link } from "react-router";
import { LEVELS, levelLabel } from "../logic";
import { Button, Card, ErrorText, OkText, Select, TextInput } from "../ui";
import * as api from "./adminApi";
import { audienceLabel, showWhen } from "./adminLogic";
import { Badge, Check, Confirm, Modal, PageTitle, Pager, Small, Table, TextArea, useLoad } from "./parts";

export function Overview() {
  const o = useLoad(api.overview, "overview");
  const d = o.data;
  const tiles: [string, number | undefined, string][] = [
    ["Teachers waiting for approval", d?.pendingTeachers, "/admin/teachers"], ["Requests waiting", d?.requests, "/admin/requests"],
    ["Students", d?.students, "/admin/students"], ["Teachers", d?.teachers, "/admin/teachers"], ["Schools", d?.schools, "/admin/schools"],
    ["Published questions", d?.publishedQuestions, "/admin/questions"], ["Draft questions", d?.draftQuestions, "/admin/questions"], ["Quest sets and tests", d?.sets, "/admin/schedules"],
  ];
  return (
    <div className="space-y-4">
      <PageTitle title="Overview" />
      <ErrorText>{o.error}</ErrorText>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {tiles.map(([label, value, to]) => (
          <Link key={label} to={to} className="rounded-2xl bg-white p-4 shadow-lg hover:ring-2 hover:ring-[#f4c430]">
            <span className="block text-3xl font-bold text-[#1e3a5f]">{value ?? "…"}</span>
            <span className="text-[13px] text-slate-600">{label}</span>
          </Link>
        ))}
      </div>
      {d && d.schools === 0 && <Card><p className="text-[14px] text-slate-700">Start by adding your schools under <b>Schools</b>, then the privacy details under <b>Privacy</b>.</p></Card>}
    </div>
  );
}

const noSchool = { name: "", jhs: false, shs: false, college: false, als: false, active: true };

export function Schools() {
  const list = useLoad(api.schools, "schools");
  const [search, setSearch] = useState("");
  const [edit, setEdit] = useState<Partial<api.AdminSchool> | null>(null);
  const [error, setError] = useState("");
  const rows = (list.data ?? []).filter(s => s.name.toLowerCase().includes(search.trim().toLowerCase()));
  async function save() {
    const out = await api.saveSchool(edit!);
    if (out.ok === false) { setError(out.error); return; }
    setEdit(null); void list.reload();
  }
  return (
    <div className="space-y-4">
      <PageTitle title="Schools" note="People choose their school from this list when they register.">
        <Button variant="gold" onClick={() => { setError(""); setEdit({ ...noSchool }); }}>Add a school</Button>
      </PageTitle>
      <Card><TextInput label="Search" value={search} onChange={setSearch} placeholder="School name" /></Card>
      <ErrorText>{list.error}</ErrorText>
      <Table heads={["School", "Offers", "Accounts", "Shown", ""]} count={rows.length} empty={list.loading ? "Loading…" : "No schools yet."}>
        {rows.map(s => (
          <tr key={s.id}>
            <td className="font-bold text-[#1e3a5f]">{s.name}</td>
            <td>{[s.jhs && "Grade 7–10", s.shs && "Grade 11–12", s.college && "College", s.als && "ALS"].filter(Boolean).join(", ")}</td>
            <td>{s.people}</td>
            <td><Badge tone={s.active ? "green" : "grey"}>{s.active ? "Shown" : "Hidden"}</Badge></td>
            <td><Small onClick={() => { setError(""); setEdit({ ...s }); }}>Edit</Small></td>
          </tr>
        ))}
      </Table>
      {edit && (
        <Modal title={edit.id ? "Edit school" : "Add a school"} onClose={() => setEdit(null)}>
          <TextInput label="School name" value={edit.name ?? ""} maxLength={160} onChange={v => setEdit({ ...edit, name: v })} />
          <div className="space-y-1.5">
            <p className="text-[13px] font-bold text-[#1e3a5f]">Levels it offers</p>
            <Check label="Grade 7 to 10" checked={!!edit.jhs} onChange={v => setEdit({ ...edit, jhs: v })} />
            <Check label="Grade 11 to 12" checked={!!edit.shs} onChange={v => setEdit({ ...edit, shs: v })} />
            <Check label="College" checked={!!edit.college} onChange={v => setEdit({ ...edit, college: v })} />
            <Check label="ALS (community learning center)" checked={!!edit.als} onChange={v => setEdit({ ...edit, als: v })} />
          </div>
          {edit.id && <Check label="Show it in the registration list" checked={edit.active !== false} onChange={v => setEdit({ ...edit, active: v })} />}
          <ErrorText>{error}</ErrorText>
          <Button className="w-full" onClick={() => void save()}>Save school</Button>
        </Modal>
      )}
    </div>
  );
}

const noPost = { title: "", body: "", urgent: false, audience: "everyone", schoolId: "", level: "" };

export function Announcements() {
  const list = useLoad(api.announcements, "announcements");
  const schools = useLoad(api.schools, "schools");
  const [post, setPost] = useState(noPost);
  const [message, setMessage] = useState({ error: "", ok: "" });
  const [remove, setRemove] = useState<api.Announcement | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<typeof noPost>) => { setPost(p => ({ ...p, ...patch })); setMessage({ error: "", ok: "" }); };
  async function send() {
    setBusy(true);
    const out = await api.postAnnouncement(post);
    setBusy(false);
    if (out.ok === false) { setMessage({ error: out.error, ok: "" }); return; }
    setPost(noPost); setMessage({ error: "", ok: "Posted. People see it on their Home screen." }); void list.reload();
  }
  const rows = (list.data ?? []).filter(a => !a.archived);
  return (
    <div className="space-y-4">
      <PageTitle title="Announcements" note="Shown on the Home screen of the people you choose." />
      <Card className="space-y-3">
        <TextInput label="Title" value={post.title} maxLength={160} onChange={v => set({ title: v })} />
        <TextArea label="Message" value={post.body} onChange={v => set({ body: v })} />
        <div className="grid gap-3 sm:grid-cols-2">
          <Select label="Who sees it" value={post.audience} onChange={v => set({ audience: v || "everyone" })} placeholder="Everyone"
            options={[{ value: "everyone", label: "Everyone" }, { value: "school", label: "One school" }, { value: "level", label: "One level" }, { value: "teachers", label: "Teachers" }]} />
          {post.audience === "school" && <Select label="School" value={post.schoolId} onChange={v => set({ schoolId: v })} placeholder="Choose the school" options={(schools.data ?? []).filter(s => s.active).map(s => ({ value: s.id, label: s.name }))} />}
          {post.audience === "level" && <Select label="Level" value={post.level} onChange={v => set({ level: v })} placeholder="Choose the level" options={LEVELS.map(l => ({ value: l.key, label: l.label }))} />}
        </div>
        <Check label="Mark as important (shown first)" checked={post.urgent} onChange={v => set({ urgent: v })} />
        <ErrorText>{message.error}</ErrorText>
        <OkText>{message.ok}</OkText>
        <Button disabled={busy || !post.title.trim()} onClick={() => void send()}>Post announcement</Button>
      </Card>
      <ErrorText>{list.error}</ErrorText>
      <Table heads={["Announcement", "For", "Posted", ""]} count={rows.length} empty={list.loading ? "Loading…" : "No announcements."}>
        {rows.map(a => (
          <tr key={a.id}>
            <td><span className="font-bold text-[#1e3a5f]">{a.title}</span> {a.urgent && <Badge tone="red">Important</Badge>}<br /><span className="whitespace-pre-wrap text-slate-600">{a.body}</span></td>
            <td>{a.audience === "level" ? levelLabel(a.level) : audienceLabel(a)}</td>
            <td>{showWhen(a.createdAt)}<br /><span className="text-slate-500">{a.by}</span></td>
            <td><Small tone="danger" onClick={() => setRemove(a)}>Remove</Small></td>
          </tr>
        ))}
      </Table>
      {remove && (
        <Confirm title="Remove this announcement?" yes="Remove" danger onClose={() => setRemove(null)}
          run={async () => { const out = await api.removeAnnouncement(remove.id); if (out.ok === false) return out.error; void list.reload(); return ""; }}>
          "{remove.title}" will no longer be shown.
        </Confirm>
      )}
    </div>
  );
}

export function Privacy() {
  const loaded = useLoad(api.privacy, "privacy");
  const [settings, setSettings] = useState<api.Privacy["settings"] | null>(null);
  const [notice, setNotice] = useState<{ en: string; ceb: string } | null>(null);
  const [message, setMessage] = useState({ error: "", ok: "" });
  const [publish, setPublish] = useState(false);
  useEffect(() => {
    if (!loaded.data) return;
    setSettings(loaded.data.settings);
    setNotice({ en: loaded.data.notice.en, ceb: loaded.data.notice.ceb });
  }, [loaded.data]);

  async function save() {
    const out = await api.saveSettings(settings!);
    setMessage(out.ok === false ? { error: out.error, ok: "" } : { error: "", ok: "Saved. The privacy notice now shows these details." });
  }
  if (!settings || !notice || !loaded.data) return <div className="space-y-4"><PageTitle title="Privacy" /><ErrorText>{loaded.error}</ErrorText>{!loaded.error && <Card>Loading…</Card>}</div>;
  const changed = notice.en !== loaded.data.notice.en || notice.ceb !== loaded.data.notice.ceb;
  return (
    <div className="space-y-4">
      <PageTitle title="Privacy" />
      <ErrorText>{message.error}</ErrorText>
      <OkText>{message.ok}</OkText>
      <Card className="space-y-3">
        <h2 className="text-[16px] font-bold text-[#1e3a5f]">Details shown in the privacy notice</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <TextInput label="Data Protection Officer" value={settings.dpoName} maxLength={120} onChange={v => setSettings({ ...settings, dpoName: v })} />
          <TextInput label="Their email" type="email" value={settings.dpoEmail} onChange={v => setSettings({ ...settings, dpoEmail: v })} />
        </div>
        <TextArea label="How long data is kept (a sentence)" value={settings.retention} maxLength={500} rows={2} onChange={v => setSettings({ ...settings, retention: v })} />
        <Select label="Students under 18" value={settings.under18Mode} onChange={v => setSettings({ ...settings, under18Mode: v === "notice" ? "notice" : "guardian" })} placeholder="A parent or guardian must agree"
          options={[{ value: "guardian", label: "A parent or guardian must agree" }, { value: "notice", label: "Show the notice only" }]} />
        <Button onClick={() => void save()}>Save these details</Button>
      </Card>
      <Card className="space-y-3">
        <h2 className="text-[16px] font-bold text-[#1e3a5f]">The notice itself (version {loaded.data.notice.version}, {showWhen(loaded.data.notice.publishedAt)})</h2>
        <p className="text-[13px] text-slate-600">Keep <code>{"{retention}"}</code>, <code>{"{dpo_name}"}</code> and <code>{"{dpo_email}"}</code> where the details above should appear. Publishing a changed notice asks everyone to agree again.</p>
        <TextArea label="English" rows={10} maxLength={20000} value={notice.en} onChange={v => setNotice({ ...notice, en: v })} />
        <TextArea label="Bisaya" rows={10} maxLength={20000} value={notice.ceb} onChange={v => setNotice({ ...notice, ceb: v })} />
        <Button variant="gold" disabled={!changed} onClick={() => setPublish(true)}>Publish as a new version</Button>
      </Card>
      {publish && (
        <Confirm title="Publish the new notice?" yes="Publish" onClose={() => setPublish(false)}
          run={async () => { const out = await api.publishNotice(notice.en, notice.ceb); if (out.ok === false) return out.error; setMessage({ error: "", ok: `Version ${out.data} published.` }); void loaded.reload(); return ""; }}>
          Every student and teacher will be asked to read and agree again the next time they open the application.
        </Confirm>
      )}
    </div>
  );
}

const LOG_SIZE = 100;
export function ActionLog() {
  const [page, setPage] = useState(0);
  const list = useLoad(() => api.auditLog(LOG_SIZE, page * LOG_SIZE), String(page));
  const rows = list.data?.rows ?? [];
  return (
    <div className="space-y-4">
      <PageTitle title="Action log" note="What administrators did, newest first. It cannot be edited." />
      <ErrorText>{list.error}</ErrorText>
      <Table heads={["When", "Who", "What", "About"]} count={rows.length} empty={list.loading ? "Loading…" : "Nothing yet."}>
        {rows.map(e => (
          <tr key={e.id}>
            <td className="whitespace-nowrap">{showWhen(e.at)}</td>
            <td>{e.admin_name}</td>
            <td>{e.action}</td>
            <td className="break-all">{e.target}{e.details && Object.keys(e.details).length > 0 && <><br /><span className="text-slate-500">{Object.entries(e.details).map(([k, v]) => `${k}: ${String(v ?? "")}`).join(" · ")}</span></>}</td>
          </tr>
        ))}
      </Table>
      <Pager page={page} size={LOG_SIZE} total={list.data?.total ?? 0} onPage={setPage} />
    </div>
  );
}
