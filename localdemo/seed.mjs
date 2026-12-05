// localdemo/seed.mjs — the hypothetical data for the local demo. Everything here is invented: names start with "TEST", school names
// start with "TEST –", and the throwaway logins below exist only inside the private local database.
import crypto from "node:crypto";
import zlib from "node:zlib";
import { hashPassword } from "./jwt.mjs";

export const DEMO_PASSWORD = "Demo#2026";
export const MAIN_PERIOD = { schoolYear: "2025-2026", semester: "2nd Semester" };   // the semester the Phase 1 screens look at
export const CURRENT_PERIOD = MAIN_PERIOD;   // the portals open on the semester that has the TEST grades

/** A small handwritten-looking signature (transparent PNG), so the Division Head's stored signature shows up on the Referral Form. */
function signaturePng() {
  const w = 180, h = 60, raw = Buffer.alloc((w * 4 + 1) * h);
  const plot = (x, y) => { for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) { const X = Math.round(x) + dx, Y = Math.round(y) + dy; if (X < 0 || Y < 0 || X >= w || Y >= h) continue; const o = Y * (w * 4 + 1) + 1 + X * 4; raw[o] = 10; raw[o + 1] = 30; raw[o + 2] = 90; raw[o + 3] = 255; } };
  for (let i = 0; i <= 600; i++) { const p = i / 600; plot(10 + p * 160, 32 + Math.sin(p * 18) * (10 - p * 6) - p * 8); }
  for (let i = 0; i <= 100; i++) plot(20 + i * 1.4, 50 - i * 0.05);
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = b => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

export const seedId = key => id(key);
const id = key => { const h = crypto.createHash("sha1").update("localdemo:" + key).digest("hex"); return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`; };

// ── Schools (one per grading style) ──
const SCHOOLS = [
  { key: "lower", name: "TEST – Lower-Is-Better University", username: "demo.school.lower", submitted: true, cfg: { min: 1, max: 5, dir: "lower_is_better", letters: false, passing: 3.0, retention: 2.0 } },
  { key: "higher", name: "TEST – Higher-Is-Better College", username: "demo.school.higher", submitted: true, cfg: { min: 60, max: 100, dir: "higher_is_better", letters: false, passing: 75, retention: 85 } },
  { key: "letters", name: "TEST – Letter-Grade Institute", username: "demo.school.letters", submitted: false, cfg: { min: 0, max: 4, dir: "higher_is_better", letters: true, passing: 1.0, retention: null },
    letters: [["A", 4], ["B", 3], ["C", 2], ["D", 1], ["F", 0]] },
  { key: "nopass", name: "TEST – No-Passing-Mark School", username: "demo.school.nopass", submitted: true, cfg: { min: 1, max: 5, dir: "lower_is_better", letters: false, passing: null, retention: null } },
];

// ── Staff (one account per role) ──
const STAFF = [
  { username: "demo.admin", first: "TEST", last: "Super Admin", role: "super_admin", sead: true, tags: ["scholar_management", "scholars_grades_monitoring", "sdp_monitoring", "scholar_counseling", "sead_division_head", "scholar_renewal_evaluator", "forms_management"], label: "Super admin (all SEAD tools)" },
  { username: "demo.sead", first: "TEST", last: "SEAD Staff", role: "staff", sead: true, tags: ["scholar_management", "scholars_grades_monitoring", "sdp_monitoring", "research_project_monitoring"], label: "SEAD staff (Grades Monitoring, SDP, Scholars, Research Monitoring)" },
  { username: "demo.counselor", first: "TEST", last: "Counselor", role: "staff", sead: true, tags: ["scholar_counseling"], label: "Scholar counselor" },
  { username: "demo.evaluator", first: "TEST", last: "Renewal Evaluator", role: "staff", sead: true, tags: ["scholar_renewal_evaluator"], label: "Scholar Renewal Evaluator" },
  { username: "demo.docs", first: "TEST", last: "Documents Approver", role: "staff", sead: true, tags: ["renewal_documents_approver"], label: "Renewal Documents Approver (INC letter, clearance, study plan)" },
  { username: "demo.divhead", first: "TEST", last: "Division Head", role: "staff", sead: true, tags: ["sead_division_head"], label: "Division Head" },
  { username: "demo.seadhead", first: "TEST", last: "SEAD Head", role: "division_admin", sead: true, tags: [], label: "Head of SEAD (Scholar Renewal Dashboard and Excel only)" },
  { username: "it.admin1", first: "TEST", last: "IT Admin", role: "staff", sead: false, tags: [], label: "IT admin" },
  { username: "demo.storage", first: "TEST", last: "Storage Staff", role: "staff", sead: false, tags: ["storage_tool"], label: "Staff WITH the Storage Tool tag" },
  { username: "demo.storage2", first: "TEST", last: "Storage Staff Two", role: "staff", sead: false, tags: ["storage_tool"], label: "A second staff member WITH the Storage Tool tag" },
  { username: "demo.faq", first: "TEST", last: "FAQ Manager", role: "staff", sead: false, tags: ["faq_admin"], label: "FAQ Manager (scholar chat FAQs)" },
  { username: "demo.helpdesk", first: "TEST", last: "Helpdesk Staff", role: "staff", sead: false, tags: ["scholar_helpdesk"], label: "Scholar Helpdesk staff (answers scholar chats)" },
  { username: "demo.helpdesk2", first: "TEST", last: "Helpdesk Staff Two", role: "staff", sead: false, tags: ["scholar_helpdesk"], label: "A second Scholar Helpdesk staff member (for transfers)" },
  { username: "demo.plain", first: "TEST", last: "Plain Staff", role: "staff", sead: false, tags: [], label: "Staff WITHOUT the Storage Tool tag (no special tools)" },
  { username: "demo.monitor", first: "TEST", last: "Activity Monitor", role: "staff", sead: false, tags: [], label: "Staff with NO tools, assigned as monitor of the TEST – Volunteer Drive SDP activity only" },
];

// ── SDP activities: category + credits each attendance is worth ──
const ACTS = {
  cs3: { name: "TEST – Community Service Day", category: "community_service", sub: "school_based", credits: 3 },
  cv3: { name: "TEST – Volunteer Drive", category: "community_volunteerism", sub: "community_based", credits: 3 },
  fp3: { name: "TEST – Formation Seminar", category: "formation_program", sub: "cedo_projects", credits: 3 },
  fp2: { name: "TEST – Short Formation Talk", category: "formation_program", sub: "school_based", credits: 2 },
  fp3b: { name: "TEST – Second Formation Seminar", category: "formation_program", sub: null, credits: 3 },   // no sub-category on purpose: shows the "No sub-category" column
};
const FULL_SDP = ["cs3", "cv3", "fp3"];

// ── Scholars: each one shows a different Phase 1 situation (grades are for MAIN_PERIOD) ──
const g = (...marks) => marks;
const SCHOLARS = [
  { n: 1, school: "lower", last: "All Passed", grades: g("1.5", "2.0", "1.75", "2.25"), sdp: FULL_SDP },
  { n: 2, school: "lower", last: "Equal To Passing Mark", grades: g("3.0", "1.5", "2.0"), sdp: FULL_SDP },
  { n: 3, school: "lower", last: "One Failed", grades: g("5.0", "1.5", "2.0"), sdp: FULL_SDP },
  { n: 4, school: "lower", last: "Two Failed", grades: g("5.0", "3.25", "1.5"), sdp: FULL_SDP },
  { n: 5, school: "lower", last: "One Failed Previous Probation", grades: g("5.0", "1.5", "2.0"), sdp: FULL_SDP, status: "Probationary", probation: "regular" },
  { n: 6, school: "lower", last: "Has DRP", grades: g("DRP", "1.5", "2.0"), sdp: FULL_SDP },
  { n: 7, school: "lower", last: "Has INC", grades: g("INC", "1.5", "2.0"), sdp: FULL_SDP },
  { n: 8, school: "lower", last: "Waiting For A Grade", grades: g("1.5", null, "2.0"), sdp: FULL_SDP },
  { n: 9, school: "lower", last: "Needs Review", grades: g("W", "1.5", "2.0"), sdp: FULL_SDP },
  { n: 10, school: "lower", last: "SDP Short", grades: g("1.5", "2.0", "1.75"), sdp: ["cs3", "cv3", "fp2"] },
  { n: 11, school: "lower", last: "On Leave", grades: g(), sdp: [], status: "On leave" },
  { n: 12, school: "lower", last: "Removed", grades: g(), sdp: [], status: "Removed" },
  { n: 13, school: "lower", last: "Reconsidered One Failed", grades: g("5.0", "1.5"), sdp: FULL_SDP, status: "Reconsidered" },
  { n: 14, school: "higher", last: "Higher Passed", grades: g("88", "92", "79", "85"), sdp: FULL_SDP },
  { n: 15, school: "higher", last: "Higher Failed", grades: g("70", "90", "82"), sdp: FULL_SDP },
  { n: 16, school: "letters", last: "Letter Passed", grades: g("A", "B", "D", "C"), sdp: FULL_SDP },
  { n: 17, school: "letters", last: "Letter Failed", grades: g("F", "B", "A"), sdp: FULL_SDP },
  { n: 18, school: "nopass", last: "No Passing Mark", grades: g("1.5", "2.0", "5.0"), sdp: FULL_SDP },
  // more of the user's Phase 1 scenarios (numbers in the walkthrough table)
  { n: 19, school: "lower", last: "SDP Met By Carry-Over", grades: g("1.5", "2.0"), sdp: ["cs3", "cv3"], sdp1: ["fp3", "fp3b"] },
  { n: 20, school: "lower", last: "Failed In Excluded Subject", grades: g("1.5", ["5.0", true], "2.0"), sdp: FULL_SDP },
  { n: 21, school: "lower", last: "DRP And Failed", grades: g("DRP", "5.0", "1.5"), sdp: FULL_SDP },
  { n: 22, school: "lower", last: "Failed And INC", grades: g("5.0", "INC", "1.5"), sdp: FULL_SDP },
  { n: 23, school: "lower", last: "INC Now Failing", grades: g("5.0", "1.5", "2.0"), sdp: FULL_SDP, remarkFirst: "Was INC, now graded" },
  { n: 24, school: "lower", last: "Past Temporary Probation Lifted", grades: g("5.0", "2.0"), sdp: FULL_SDP, probation: "temporary-lifted" },
  { n: 25, school: "lower", last: "INC Then Probationary", grades: g("5.0", "2.0"), sdp: FULL_SDP, status: "Probationary", probation: "temporary-then-regular" },
  // Phase 2 scholars
  { n: 26, school: "lower", last: "INC Deadline Set", grades: g("INC", "1.5"), sdp: FULL_SDP, renewal: { window: "w1", inc: { consult: -2, days: 14 } } },
  { n: 27, school: "lower", last: "INC To Resolve Failing", grades: g("INC", "1.5"), sdp: FULL_SDP, renewal: { window: "w1", inc: { consult: -2, days: 14 } } },
  { n: 28, school: "lower", last: "INC Deadline Passed", grades: g("INC", "1.5"), sdp: FULL_SDP, renewal: { window: "w1", inc: { consult: -40, days: 30 } } },
  { n: 29, school: "lower", last: "Late Application", grades: g(), sdp: [], basis2024: true, renewal: { window: "w3" } },
  { n: 30, school: "lower", last: "Summer All Passed No SDP", grades: g("1.5", "2.0"), sdp: [] },
  { n: 31, school: "letters", last: "Summer Incomplete Grades", grades: g("A", "B"), sdp: FULL_SDP },
  { n: 33, school: "lower", last: "INC 30 Days Given", grades: g("INC", "1.5"), sdp: FULL_SDP, renewal: { window: "w1", inc: { consult: -5, days: 30 } } },
  // Phase 3 scholars: each has a consultation booked with demo.counselor at a different time, so every appointment action can be tried
  { n: 34, school: "lower", last: "Consult INC Today", grades: g("INC", "1.5"), sdp: FULL_SDP, renewal: { window: "w1" }, booking: { hours: -0.7 } },
  { n: 35, school: "lower", last: "Consult One Failed Today", grades: g("5.0", "1.5"), sdp: FULL_SDP, renewal: { window: "w1", plan: "accepted" }, booking: { hours: -1.2 } },
  { n: 36, school: "lower", last: "Consult Summer Today", grades: g("1.5", "2.0"), sdp: [], renewal: { window: "w2", prospectus: true }, booking: { hours: -1.7 } },
  { n: 37, school: "lower", last: "Consult Tomorrow", grades: g("5.0", "1.5"), sdp: FULL_SDP, renewal: { window: "w1", plan: "accepted" }, booking: { hours: 30 } },
  { n: 38, school: "lower", last: "Consult Under 12 Hours", grades: g("5.0", "1.5"), sdp: FULL_SDP, renewal: { window: "w1", plan: "accepted" }, booking: { hours: 8 } },
  // study plan uploaded, waiting for the evaluator's approval: the scholar cannot book until it is approved
  // INC letter uploaded, waiting for the evaluator's approval: the scholar cannot book until it is approved
  { n: 40, school: "lower", last: "INC Letter To Approve", grades: g("INC", "1.5"), sdp: FULL_SDP, renewal: { window: "w1", letter: "submitted" } },
  { n: 39, school: "lower", last: "Study Plan To Approve", grades: g("5.0", "1.5"), sdp: FULL_SDP, renewal: { window: "w1", plan: "submitted" } },
  // Phase 5 scholars: each stands at a different point of the Division Head's decisions
  { n: 41, school: "lower", last: "Two Failed At Division Head", grades: g("5.0", "5.0", "1.5"), sdp: FULL_SDP, renewal: { window: "w1", consultDone: true } },
  { n: 42, school: "lower", last: "One Failed Ready To Endorse", grades: g("5.0", "1.5"), sdp: FULL_SDP, renewal: { window: "w1", plan: "accepted", consultDone: true } },
  { n: 43, school: "lower", last: "One Failed Endorsed", grades: g("5.0", "1.5"), sdp: FULL_SDP, renewal: { window: "w1", plan: "accepted", consultDone: true, endorsed: true } },
  { n: 44, school: "lower", last: "Two Failed No Consultation", grades: g("5.0", "5.0", "1.5"), sdp: FULL_SDP, renewal: { window: "w1" } },
  { n: 46, school: "lower", last: "Renewed With Certificate", grades: g("1.5", "2.0", "1.75"), sdp: FULL_SDP, renewal: { window: "w1", confirmed: true } },
  { n: 45, school: "lower", last: "Reconsidered To Confirm", grades: g("5.0", "5.0", "1.5"), sdp: FULL_SDP, renewal: { window: "w1", plan: "accepted", consultDone: true, reconsidered: true } },
];
export const SCHOLAR_LAST = Object.fromEntries(SCHOLARS.map(s => [s.n, s.last]));
const SUBJECTS = ["Mathematics", "English", "Science", "History"];
const REMARKS = { 23: ["Was INC, now graded", null, null], 3: ["Failed the major subject", null, null], 6: ["Dropped in week 3", null, null], 7: ["Missing final project", null, null] };
/** A small PNG made from scratch (no image library): a coloured gradient with a dark band at the bottom, so the demo has something to show where a real picture would be. */
function demoPicture(seed) {
  const W = 480, H = 300;
  const raw = Buffer.alloc((W * 3 + 1) * H);
  for (let y = 0; y < H; y++) {
    raw[y * (W * 3 + 1)] = 0;
    for (let x = 0; x < W; x++) {
      const band = y > H - 70;
      const o = y * (W * 3 + 1) + 1 + x * 3;
      raw[o] = band ? 20 : (60 + seed * 30 + (x * 120) / W) % 256;
      raw[o + 1] = band ? 20 : 110 + ((y * 90) / H);
      raw[o + 2] = band ? 20 : 160 - ((x * 60) / W);
    }
  }
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = buf => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
const sidNum = n => `TEST-${String(n).padStart(4, "0")}`;

export const ACCOUNTS = {
  staff: STAFF.map(s => ({ role: s.label, login: s.username })),
  schools: SCHOOLS.map(s => ({ role: `School portal – ${s.name}`, login: s.username })),
  scholars: SCHOLARS.map(s => ({ role: `Scholar – ${s.last}`, login: sidNum(s.n) })),
  password: DEMO_PASSWORD,
};

export async function seedDb(db) {
  const hash = hashPassword(DEMO_PASSWORD);   // one shared throwaway password (hashing per account would only slow the build)
  const authUser = async (uid, email) => db.query(
    "insert into auth.users (id, email, encrypted_password) values ($1, $2, $3) on conflict (id) do nothing", [uid, email, hash]);

  // The demo copy of the survey tables lacks the "only one" rules the real database has.
  for (const rule of [
    "demo_rsa on public.research_survey_answers (response_id, question_id)",
    "demo_safn on public.scholar_attendance_finalized_notifications (session_id, scholar_id_number)",
  ]) {
    const [name, on] = rule.split(" on ");
    await db.query(`create unique index if not exists ${name} on ${on}`);
  }

  // Periods
  const period = {};
  for (const [sy, term] of [["2025-2026", "1st Semester"], ["2025-2026", "2nd Semester"], ["2025-2026", "Summer"], ["2026-2027", "1st Semester"]]) {
    const pid = id(`period:${sy}:${term}`);
    await db.query("insert into academic_periods (id, school_year, term, status) values ($1,$2,$3,'open') on conflict (id) do nothing", [pid, sy, term]);
    period[`${sy}|${term}`] = pid;
  }
  await db.query("insert into grading_period_settings (id, current_school_year, current_semester) values (true,$1,$2) on conflict (id) do update set current_school_year = excluded.current_school_year, current_semester = excluded.current_semester",
    [CURRENT_PERIOD.schoolYear, CURRENT_PERIOD.semester]);
  const mainPeriodId = period[`${MAIN_PERIOD.schoolYear}|${MAIN_PERIOD.semester}`];

  // Schools + their login + grading rules
  for (const s of SCHOOLS) {
    const sid = id(`school:${s.key}`), uid = id(`schoolacct:${s.key}`), email = `${s.username.replace(/\./g, "-")}@demo.local`;
    await db.query("insert into schools (id, name) values ($1,$2) on conflict (id) do nothing", [sid, s.name]);
    await authUser(uid, email);
    await db.query("insert into school_accounts (id, school_id, email, username) values ($1,$2,$3,$4) on conflict (id) do nothing", [uid, sid, email, s.username]);
    await db.query(`insert into school_grading_configs (school_id, scale_min, scale_max, direction, uses_letter_grades, retention_threshold, passing_mark)
      values ($1,$2,$3,$4,$5,$6,$7) on conflict (school_id) do nothing`, [sid, s.cfg.min, s.cfg.max, s.cfg.dir, s.cfg.letters, s.cfg.retention, s.cfg.passing]);
    for (const [letter, value] of s.letters ?? []) await db.query("insert into school_letter_grades (school_id, letter, numeric_value) values ($1,$2,$3)", [sid, letter, value]);
    if (s.submitted) await db.query("insert into school_period_submissions (school_id, period_id, status, submitted_at) values ($1,$2,'submitted', now())", [sid, mainPeriodId]);
  }

  // Staff
  const divCode = (await db.query("select code from divisions order by code limit 1")).rows[0]?.code ?? "SEAD";
  for (const u of STAFF) {
    const uid = id(`staff:${u.username}`), email = `${u.username.replace(/\./g, "-")}@demo.local`;
    await authUser(uid, email);
    await db.query(`insert into users (id, username, last_name, first_name, middle_name, suffix, nickname, designation, position, nature_of_work, mobile_phone, email, division, role, profile_picture, is_sead_staff)
      values ($1,$2,$3,$4,'','','','','','','',$5,$6,$7,'',$8) on conflict (id) do nothing`, [uid, u.username, u.last, u.first, email, divCode, u.role, u.sead]);
    for (const tag of u.tags) await db.query("insert into staff_account_tags (staff_id, tag_key) values ($1,$2)", [uid, tag]);
  }

  // The live project lets SDP Monitoring staff add and change activities through a rule that is not in the project files; this stands in for it in the demo.
  await db.query('drop policy if exists "demo: sdp monitoring staff manage activities" on public.sdp_activities');
  await db.query("create policy \"demo: sdp monitoring staff manage activities\" on public.sdp_activities for all using (public.has_staff_tag('sdp_monitoring')) with check (public.has_staff_tag('sdp_monitoring'))");
  // The live table also fills in the long text and list columns by itself when an activity is created from the screen; the demo's copy of the table does not, so it is told to.
  for (const c of (await db.query("select column_name, data_type from information_schema.columns where table_schema = 'public' and table_name = 'sdp_activities' and is_nullable = 'NO' and column_default is null and column_name not in ('id', 'name')")).rows) {
    const d = c.data_type === "ARRAY" ? "'{}'" : String(c.data_type).startsWith("json") ? "'[]'::jsonb" : c.data_type === "text" ? "''" : null;
    if (d) await db.query(`alter table public.sdp_activities alter column ${c.column_name} set default ${d}`);
  }

  // SDP activities
  const actId = {};
  for (const [key, a] of Object.entries(ACTS)) {
    actId[key] = id(`act:${key}`);
    await db.query(`insert into sdp_activities (id, name, category, sub_category, nature, source_of_fund, objectives, target_partners, specific_role, work_plan, program_flow, budget_items, recurring_dates, credits, all_year_levels, target_year_levels, target_barangays, target_clusters)
      values ($1,$2,$3,$5,'[]','[]','[]','[]','[]','[]','[]','[]','[]',$4,true,'{}','{}','{}') on conflict (id) do nothing`, [actId[key], a.name, a.category, a.credits, a.sub ?? null]);
  }

  // An activity monitor: no tools at all, but assigned to ONE SDP activity (the Volunteer Drive)
  await db.query("insert into activity_monitors (activity_type, activity_id, staff_id) values ('sdp', $1, $2) on conflict do nothing", [actId.cv3, id("staff:demo.monitor")]);

  // A recurring activity for trying the sub-names of the days (SDP Monitoring update, Phase 4): three days (today, tomorrow, the day after), sub-names on the first two,
  // a voucher session with codes made PER DAY. A scholar can scan DAYONE01 to DAYONE05 (day 1), DAYTWO01 to DAYTWO05 (day 2), DAYTHR01 to DAYTHR05 (day 3).
  {
    const at = (offset, hour) => { const b = new Date(); return new Date(Date.UTC(b.getUTCFullYear(), b.getUTCMonth(), b.getUTCDate() + offset, hour - 8, 0, 0)).toISOString(); };
    const manilaDay = iso => new Date(new Date(iso).getTime() + 8 * 3600e3).toISOString().slice(0, 10);
    const recurId = id("act:coastal");
    const extra = [{ date: at(1, 9), endTime: at(1, 11), venue: "Bonbon Shoreline", subName: "Day 2 – Bonbon Shoreline" }, { date: at(2, 9), endTime: at(2, 11), venue: "Cogon Market" }];
    await db.query(`insert into sdp_activities (id, name, category, sub_category, activity_type, date_time, end_time, recurring_dates, sub_name, credits, all_year_levels, organization, venue, nature, source_of_fund, objectives, target_partners, specific_role, work_plan, program_flow, budget_items, target_year_levels, target_barangays, target_clusters)
      values ($1, 'TEST – Coastal Clean-up Series', 'community_service', 'community_based', 'recurring', $2, $3, $4::jsonb, 'Day 1 – Macabalan Beach', 1, true, 'TEST Org', 'Macabalan Beach', '[]', '[]', '[]', '[]', '[]', '[]', '[]', '[]', '{}', '{}', '{}') on conflict (id) do nothing`,
      [recurId, at(0, 9), at(0, 11), JSON.stringify(extra)]);
    await db.query("insert into activity_monitors (activity_type, activity_id, staff_id) values ('sdp', $1, $2) on conflict do nothing", [recurId, id("staff:demo.monitor")]);   // demo.monitor also monitors this one
    const sessionId = id("session:coastal");
    await db.query("insert into attendance_sessions (id, sdp_activity_id, type, expected_attendees, duration_hours, created_by) values ($1, $2, 'voucher', 5, 1, $3) on conflict (id) do nothing", [sessionId, recurId, id("staff:demo.sead")]);
    for (const [batch, [prefix, offset]] of [["DAYONE", 0], ["DAYTWO", 1], ["DAYTHR", 2]].entries()) {
      for (let k = 1; k <= 5; k++) await db.query("insert into attendance_codes (session_id, code, kind, batch_number, day_date) values ($1, $2, 'voucher', $3, $4) on conflict (code) do nothing", [sessionId, `${prefix}${String(k).padStart(2, "0")}`, batch + 1, manilaDay(at(offset, 12))]);
    }
  }

  // Scholars
  for (const s of SCHOLARS) {
    const sch = SCHOOLS.find(x => x.key === s.school);
    const sid = id(`school:${s.school}`), uid = id(`scholar:${s.n}`), num = sidNum(s.n), email = `test-${String(s.n).padStart(4, "0")}@demo.local`;
    await authUser(uid, email);
    await db.query(`insert into scholars (id, scholar_id_number, first_name, last_name, middle_name, birthday, email, contact_no, school, course, status, barangay, year_level, house_unit_no, street, city_municipality, province_region, country, zip_code, school_id,
        emergency_contact_name, emergency_contact_relationship, emergency_contact_number)
      values ($1,$2,'TEST',$3,'T','2005-05-05',$4,'09170000000',$5,'BS Test Studies',$6,'Barangay Test','2nd Year','1','Test Street','Test City','Test Province','Philippines','0000',$7,'TEST Guardian','Parent','09170000001')
      on conflict (id) do nothing`, [uid, num, s.last, email, sch.name, s.status ?? "Regular", sid]);
    // grades for the main semester
    for (let i = 0; i < s.grades.length; i++) {
      const rem = REMARKS[s.n]?.[i] ?? "";
      const [mark, excluded] = Array.isArray(s.grades[i]) ? s.grades[i] : [s.grades[i], false];
      await db.query(`insert into scholar_subjects_grades (scholar_id_number, school_year, semester, subject, subject_code, grade, remarks, units, recorded_by_school_id, period_id, exclude_from_gwa)
        values ($1,$2,$3,$4,$5,$6,$7,3,$8,$9,$10)`, [num, MAIN_PERIOD.schoolYear, MAIN_PERIOD.semester, excluded ? "TEST – NSTP (excluded from GWA)" : `TEST – ${SUBJECTS[i]}`, `TST${100 + i}`, mark, rem ?? "", sid, mainPeriodId, excluded]);
    }
    // SDP attendance in the main semester
    for (const k of s.sdp) await db.query("insert into sdp_attendance (activity_id, scholar_id_number, attended_date, school_year, semester) values ($1,$2,'2026-04-15',$3,$4)", [actId[k], num, MAIN_PERIOD.schoolYear, MAIN_PERIOD.semester]);
    for (const k of s.sdp1 ?? []) await db.query("insert into sdp_attendance (activity_id, scholar_id_number, attended_date, school_year, semester) values ($1,$2,'2025-10-15',$3,'1st Semester')", [actId[k], num, MAIN_PERIOD.schoolYear]);
    const addHistory = (status, prev, temporary, term, when, note) => db.query(`insert into scholar_status_history (scholar_id_number, status, previous_status, is_temporary, school_year, term, source, note, changed_at)
      values ($1,$2,$3,$4,'2025-2026',$5,'manual',$6,$7)`, [num, status, prev, temporary, term, note, when]);
    if (s.probation === "temporary-lifted") { await addHistory("Probationary", "Regular", true, "1st Semester", "2025-12-01", "TEST – temporary probation while an INC was open"); await addHistory("Regular", "Probationary", false, "1st Semester", "2026-01-15", "TEST – INC resolved, probation lifted"); }
    if (s.probation === "temporary-then-regular") { await addHistory("Probationary", "Regular", true, "1st Semester", "2025-12-01", "TEST – temporary probation while an INC was open"); await addHistory("Probationary", "Probationary", false, "1st Semester", "2026-01-15", "TEST – INC turned into a failing grade: regular probation"); }
    // a regular (non-temporary) probation earlier, so "previous probation" is true for this scholar
    if (s.probation === "regular") {
      await db.query(`insert into scholar_status_history (scholar_id_number, status, previous_status, is_temporary, school_year, term, source, note, changed_at)
        values ($1,'Probationary','Regular',false,'2025-2026','1st Semester','manual','TEST – earlier probation', '2025-12-01')`, [num]);
    }
  }
  // The "TestQR" situation (SDP Monitoring update, Phase 5): scholars 0002 and 0003 were present but never credited, and scholar 0004's manual credit was
  // stamped with the CURRENT semester although it belongs to the 1st Semester of 2025-2026. The Credited Scholars tab shows how to fix both.
  {
    const testqr = id("act:testqr");
    await db.query(`insert into sdp_activities (id, name, category, sub_category, activity_type, date_time, end_time, credits, all_year_levels, organization, venue, nature, source_of_fund, objectives, target_partners, specific_role, work_plan, program_flow, budget_items, recurring_dates, target_year_levels, target_barangays, target_clusters)
      values ($1, 'TEST – TestQR (Not Credited in SDP)', 'community_volunteerism', 'cedo_projects', 'one_time', now(), now() + interval '2 hours', 1, true, 'TEST Org', 'TEST venue', '[]', '[]', '[]', '[]', '[]', '[]', '[]', '[]', '[]', '{}', '{}', '{}') on conflict (id) do nothing`, [testqr]);
    const sessionId = id("session:testqr");
    await db.query("insert into attendance_sessions (id, sdp_activity_id, type, expected_attendees, duration_hours, created_by) values ($1, $2, 'voucher', 5, 1, $3) on conflict (id) do nothing", [sessionId, testqr, id("staff:demo.sead")]);
    for (const n of [2, 3]) await db.query("insert into attendance_records (session_id, scholar_id_number, hours_earned, status, voucher_redemption_count) values ($1, $2, 1, 'present', 1) on conflict do nothing", [sessionId, sidNum(n)]);
    const cur = (await db.query("select current_school_year sy, current_semester sem from grading_period_settings where id = true")).rows[0];
    if (cur) await db.query("insert into sdp_attendance (activity_id, scholar_id_number, attended_date, school_year, semester, occurrence_number) values ($1, $2, current_date, $3, $4, 1) on conflict do nothing", [testqr, sidNum(4), cur.sy, cur.sem]);
  }

  // SDP Progress Monitoring (attendance confirmed with a picture): one activity that has it, with four scholars' pictures in the four states.
  {
    const pid = id("act:progress");
    await db.query(`insert into sdp_activities (id, name, category, sub_category, activity_type, date_time, end_time, credits, all_year_levels, organization, venue, nature, source_of_fund, objectives, target_partners, specific_role, work_plan, program_flow, budget_items, recurring_dates, target_year_levels, target_barangays, target_clusters)
      values ($1, 'TEST – Tree Planting (Picture Confirmation)', 'community_volunteerism', 'community_based', 'one_time', now() - interval '1 hour', now() + interval '4 hours', 1, true, 'TEST Org', 'Bonbon Riverside', '[]', '[]', '[]', '[]', '[]', '[]', '[]', '[]', '[]', '{}', '{}', '{}') on conflict (id) do nothing`, [pid]);
    await db.query("insert into sdp_progress_monitoring (activity_id, enabled_by) values ($1, $2) on conflict do nothing", [pid, id("staff:demo.sead")]);
    const cur2 = (await db.query("select current_school_year sy, current_semester sem from grading_period_settings where id = true")).rows[0];
    await db.query("insert into storage.buckets (id, name, public) values ('sdp-progress-photos','sdp-progress-photos', false) on conflict (id) do nothing");
    const mk = [[1, "pending", null], [2, "pending", null], [3, "approved", null], [4, "rejected", "Too dark: please take it again outside."]];
    for (const [n, status, reason] of mk) {
      const path = `${sidNum(n)}/${pid}/demo.png`;
      const png = demoPicture(n);
      await db.query("insert into storage.objects (bucket_id, name, metadata) values ('sdp-progress-photos', $1, $2::jsonb)", [path, JSON.stringify({ mimetype: "image/png", size: png.length, base64: png.toString("base64") })]);
      await db.query(`insert into sdp_progress_submissions (activity_id, scholar_id_number, status, image_path, captured_at, taken_lat, taken_lng, accuracy_m, place_text, reject_reason, reviewed_by, reviewed_at)
        values ($1, $2, $3, $4, now() - interval '20 minutes', 8.4542 + $5::numeric / 10000, 124.6319, 9, 'Carmen, Cagayan De Oro City, Misamis Oriental', $6, $7, $8)`,
        [pid, sidNum(n), status, path, n, reason, status === "pending" ? null : id("staff:demo.sead"), status === "pending" ? null : new Date().toISOString()]);
    }
    if (cur2) await db.query("insert into sdp_attendance (activity_id, scholar_id_number, attended_date, school_year, semester, occurrence_number, created_by) values ($1, $2, current_date, $3, $4, 1, $5) on conflict do nothing", [pid, sidNum(3), cur2.sy, cur2.sem, id("staff:demo.sead")]);
  }

  // ── Phase 2: renewal windows, an earlier semester for the late-application scholar, and a few applications made through the real functions ──
  const day = n => { const d = new Date(Date.now() + 8 * 3600 * 1000 + n * 86400000); return d.toISOString().slice(0, 10); };   // Manila date, n days from today
  const windows = { w1: ["2026-2027", "1st Semester", day(-12), day(18)], w2: ["2025-2026", "Summer", day(-12), day(18)], w3: ["2025-2026", "1st Semester", day(-120), day(-100)] };
  const windowId = {};
  for (const [k, [sy, term, opens, closes]] of Object.entries(windows)) {
    windowId[k] = id(`window:${k}`);
    await db.query("insert into renewal_windows (id, school_year, term, opens_on, closes_on, late_allowed, created_by) values ($1,$2,$3,$4,$5,true,$6)", [windowId[k], sy, term, opens, closes, id("staff:demo.evaluator")]);
  }
  // Scholar 29 applies late for 1st Semester 2025-2026, which is judged on 2nd Semester 2024-2025: give them those grades and SDP credits.
  const lowerId = id("school:lower"), p2425 = id("period:2024-2025:2nd Semester");
  await db.query("insert into academic_periods (id, school_year, term, status) values ($1,'2024-2025','2nd Semester','closed') on conflict (id) do nothing", [p2425]);
  await db.query("insert into school_period_submissions (school_id, period_id, status, submitted_at) values ($1,$2,'submitted', now())", [lowerId, p2425]);
  for (const [i, mark] of ["1.5", "2.0"].entries()) {
    await db.query(`insert into scholar_subjects_grades (scholar_id_number, school_year, semester, subject, subject_code, grade, remarks, units, recorded_by_school_id, period_id)
      values ($1,'2024-2025','2nd Semester',$2,$3,$4,'',3,$5,$6)`, [sidNum(29), `TEST – ${SUBJECTS[i]}`, `TST${100 + i}`, mark, lowerId, p2425]);
  }
  for (const k of FULL_SDP) await db.query("insert into sdp_attendance (activity_id, scholar_id_number, attended_date, school_year, semester) values ($1,$2,'2025-04-15','2024-2025','2nd Semester')", [actId[k], sidNum(29)]);

  // Run a function as a signed-in person (the database reads who is calling from this setting).
  const as = async (uid, fn) => db.transaction(async tx => { await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [uid]); return fn(tx); });
  const inc = {};
  for (const s of SCHOLARS.filter(x => x.renewal)) {
    const w = windows[s.renewal.window], sch = SCHOOLS.find(x => x.key === s.school);
    const rid = await as(id(`scholar:${s.n}`), async tx => (await tx.query("select public.renewal_apply($1, $2, 'BS Test Studies', '2nd Year', '') as r", [windowId[s.renewal.window], sch.name])).rows[0].r);
    if (s.renewal.inc) inc[s.n] = rid;
  }
  // The consultation staff set the days to comply (the Daily Record does this in the next phase).
  for (const s of SCHOLARS.filter(x => x.renewal?.inc)) {
    await as(id("staff:demo.counselor"), async tx => {
      const item = (await tx.query("select id from renewal_inc_items where record_id = $1", [inc[s.n]])).rows[0];
      await tx.query("select public.renewal_set_inc_deadline($1, $2::date, $3, '')", [item.id, day(s.renewal.inc.consult), s.renewal.inc.days]);
    });
  }
  // ── Phase 3: consultation availability (real function) and the bookings above (inserted directly: some are in the past or under 12 hours away) ──
  const slotOnDay = (days, hour) => new Date(`${day(days)}T${String(hour).padStart(2, "0")}:00:00+08:00`).toISOString();
  for (const d of [1, 2, 3, 4, 6]) await as(id("staff:demo.counselor"), async tx => tx.query("select public.counseling_availability_save(null, $1, $2, false)", [slotOnDay(d, 9), slotOnDay(d, 11)]));
  for (const d of [1, 3]) await as(id("staff:demo.admin"), async tx => tx.query("select public.counseling_availability_save(null, $1, $2, false)", [slotOnDay(d, 13), slotOnDay(d, 14)]));
  for (const s of SCHOLARS.filter(x => x.booking)) {
    const rec = (await db.query("select id from renewal_records where scholar_id_number = $1 order by created_at desc limit 1", [sidNum(s.n)])).rows[0].id;
    const start = new Date(Date.now() + s.booking.hours * 3600000), end = new Date(start.getTime() + 600000);
    const counselor = id("staff:demo.counselor");
    const av = (await db.query("insert into counseling_availability (staff_id, starts_at, ends_at) values ($1,$2,$3) returning id", [counselor, start.toISOString(), end.toISOString()])).rows[0].id;
    await db.query(`insert into counseling_slots (availability_id, staff_id, starts_at, ends_at, state, record_id, scholar_id_number, booked_at, reminded_day_at)
      values ($1,$2,$3,$4,'booked',$5,$6, now() - interval '2 days', $7)`, [av, counselor, start.toISOString(), end.toISOString(), rec, sidNum(s.n), s.booking.hours > 0 && s.booking.hours < 24 ? null : new Date().toISOString()]);   // a booking within the next day has not had its 1-day reminder yet: the demo scheduler sends it
    await db.query("insert into counseling_booking_history (record_id, scholar_id_number, slot_starts_at, staff_id, action, actor_label) values ($1,$2,$3,$4,'booked','Scholar')", [rec, sidNum(s.n), start.toISOString(), counselor]);
    if (s.renewal.prospectus) await seedDoc(rec, s.n, "prospectus", "submitted");
  }
  // uploaded documents (a small real PDF is stored so the link opens)
  async function seedDoc(rec, n, kind, status) {
    const path = `${sidNum(n)}/${rec}/${kind}/seed-${kind}.pdf`;
    await db.query("insert into storage.buckets (id, name, public) values ('renewal-documents','renewal-documents', false) on conflict (id) do nothing");
    await db.query("insert into storage.objects (bucket_id, name, metadata) values ('renewal-documents', $1, $2::jsonb)", [path, JSON.stringify({ mimetype: "application/pdf", size: 24, base64: Buffer.from("%PDF-1.4 demo " + kind).toString("base64") })]);
    // since the update "documents after the approval" a scholar with a failed subject sends no document before the decision, so the database refuses these; the demo's seed data is put in on purpose (the same switch the application form uses)
    await db.query("select set_config('cedo.apply_docs_ok', 'on', false)");
    try {
      await db.query("insert into renewal_documents (record_id, scholar_id_number, kind, storage_path, file_name, mime_type, size_bytes, status) values ($1,$2,$3,$4,$5,'application/pdf',24,$6)",
        [rec, sidNum(n), kind, path, `${kind.replace("_", "-")}.pdf`, status]);
    } finally { await db.query("select set_config('cedo.apply_docs_ok', '', false)"); }
  }
  for (const s of SCHOLARS.filter(x => x.renewal?.letter)) {
    const rec = (await db.query("select id from renewal_records where scholar_id_number = $1 order by created_at desc limit 1", [sidNum(s.n)])).rows[0].id;
    await seedDoc(rec, s.n, "inc_letter", s.renewal.letter);
  }
  for (const s of SCHOLARS.filter(x => x.renewal?.plan)) {
    const rec = (await db.query("select id from renewal_records where scholar_id_number = $1 order by created_at desc limit 1", [sidNum(s.n)])).rows[0].id;
    await seedDoc(rec, s.n, "study_plan", s.renewal.plan);
    // since the update "documents for failed subjects" a scholar with a failed subject sends the letter from the dean and the clearance too (same status as the study plan)
    if (!s.renewal.letter) {
      await seedDoc(rec, s.n, "inc_letter", s.renewal.plan).catch(() => {});      // since the update "one failed subject sends no letter" the database refuses the letter for a scholar with ONE failed subject (the others still send it)
      await seedDoc(rec, s.n, "clearance", s.renewal.plan);
    }
  }
  // ── Phase 5: the Division Head's stored signature, and cases at each point of the decisions (through the real functions) ──
  const sigBuf = signaturePng();
  await db.query("insert into storage.buckets (id, name, public) values ('staff-signatures','staff-signatures', false) on conflict (id) do nothing");
  for (const who of ["demo.divhead", "demo.admin"]) {
    const path = `${id("staff:" + who)}/signature.png`;
    await db.query("insert into storage.objects (bucket_id, name, metadata) values ('staff-signatures', $1, $2::jsonb)", [path, JSON.stringify({ mimetype: "image/png", size: sigBuf.length, base64: sigBuf.toString("base64") })]);
    await db.query("insert into staff_signatures (staff_id, storage_path) values ($1,$2)", [id("staff:" + who), path]);
  }
  const recOf = async n => (await db.query("select id from renewal_records where scholar_id_number = $1 order by created_at desc limit 1", [sidNum(n)])).rows[0].id;
  for (const s of SCHOLARS.filter(x => x.renewal?.consultDone)) {
    const rec = await recOf(s.n);
    await db.query("update renewal_records set consultation_done_at = now() - interval '2 days' where id = $1", [rec]);
    await db.query("select public._renewal_recheck($1)", [rec]);
  }
  for (const s of SCHOLARS.filter(x => x.renewal?.endorsed)) { const rec = await recOf(s.n); await as(id("staff:demo.counselor"), async tx => tx.query("select public.renewal_endorse_status($1, 'Probationary', 'Failed one subject; study plan approved and consultation done.')", [rec])); }      // the consultation staff endorse (no Division Head)
  // Phase 8: certificates are switched ON in the demo (in the real project the office switches them on), and one renewal is already confirmed.
  await db.query("update csr_settings set enabled = true where id");
  // Storage Tool: the demo's biggest file is 20 MB (the real setting is 500 MB), so "a file over the limit" can be tried without a huge file.
  await db.query("update storage_tool_settings set max_file_mb = 20 where id");
  for (const s of SCHOLARS.filter(x => x.renewal?.confirmed)) { const rec = await recOf(s.n); await as(id("staff:demo.evaluator"), async tx => tx.query("select public.renewal_confirm($1, 'All passed.')", [rec])); }
  for (const s of SCHOLARS.filter(x => x.renewal?.reconsidered)) {
    const rec = await recOf(s.n);
    await as(id("staff:demo.counselor"), async tx => tx.query("select public.renewal_endorse_status($1, 'Reconsidered', 'Given one more chance.')", [rec]));      // waits for the evaluator's approval
  }

  // The blank study plan form, as the office would add it in Forms Management (the Renewal tile links to it).
  const formId = id("form:study-plan");
  await db.query("insert into form_materials (id, title, kind, url, description, file_name) values ($1, 'Study Plan Form', 'pdf', '', 'Fill this in and upload it with your renewal.', 'study-plan-form.pdf')", [formId]);
  await db.query("insert into form_material_conditions (material_id, condition_type, all_year_levels) values ($1, 'year_level', true)", [formId]);
  await db.query("insert into storage.buckets (id, name, public) values ('form-materials','form-materials', false) on conflict (id) do nothing");
  await db.query("insert into storage.objects (bucket_id, name, metadata) values ('form-materials', $1, $2::jsonb)", [`${formId}/file.pdf`, JSON.stringify({ mimetype: "application/pdf", size: 30, base64: Buffer.from("%PDF-1.4 demo study plan form (general)").toString("base64") })]);
  // Each school has its own study plan template, uploaded in Forms Management > "Renewal study plans": one for every school that has its own,
  // and a default for the rest (here the lower-is-better school has its own; the other three use the default).
  const template = async (schoolKey, ext, label) => {
    const path = `${schoolKey ? id("school:" + schoolKey) : "default"}/${id("template:" + (schoolKey ?? "default"))}.${ext}`;
    const mime = ext === "pdf" ? "application/pdf" : "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    await db.query("insert into storage.objects (bucket_id, name, metadata) values ('renewal-study-plan-forms', $1, $2::jsonb)", [path, JSON.stringify({ mimetype: mime, size: 40, base64: Buffer.from("%PDF-1.4 demo study plan template (" + label + ")").toString("base64") })]);
    await as(id("staff:demo.admin"), async tx => { await tx.query("select public.renewal_study_plan_form_save($1, $2, $3)", [schoolKey ? id("school:" + schoolKey) : null, path, `${label}.${ext}`]); });
  };
  await template(null, "pdf", "study-plan-template-default");
  await template("lower", "pdf", "study-plan-template-lower-is-better");

  // Loading the scholars made the status-history trigger record a "System" row dated today for each one; the real database has none until a status changes.
  await db.query("delete from scholar_status_history where source = 'system'");
  // The seeding itself (applications, decisions) created staff notifications and queued pushes; the real bell starts empty, so does this one.
  await db.query("delete from notifications where type = 'renewal'");
  await db.query("delete from push_outbox");
}
