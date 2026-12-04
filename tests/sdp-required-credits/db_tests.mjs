// tests/sdp-required-credits/db_tests.mjs — SDP Monitoring > Required credits tab (supabase_migration_sdp_required_credits.sql), 11 checks
// Run:  node tests/sdp-required-credits/db_tests.mjs
import { buildDb } from "../../localdemo/build.mjs";
import { seedDb, seedId } from "../../localdemo/seed.mjs";
import fs from "node:fs";

let passed = 0, failed = 0;
const check = (name, ok, extra = "") => { if (ok) { passed++; console.log(`  ok   ${name}`); } else { failed++; console.log(`  FAIL ${name} ${extra}`); } };
const { db } = await buildDb({ dataDir: "memory://", writeReport: false });
await seedDb(db);
const q = async (sql, params = []) => (await db.query(sql, params)).rows;
const read = f => fs.readFileSync(f, "utf8");
const FILE = "supabase_migration_sdp_required_credits.sql", UNDO = "undo_sdp_required_credits.sql";
async function as(uid, fn, role = "authenticated") {
  return db.transaction(async tx => {
    await tx.exec(`set local role ${role}`);
    await tx.query("select set_config('request.jwt.claim.sub', $1, true), set_config('request.jwt.claim.role', $2, true), set_config('request.jwt.claims', $3, true)", [uid ?? "", role, JSON.stringify(uid ? { sub: uid, role } : { role })]);
    return fn(tx);
  });
}
const attempt = async (uid, sql, params = []) => { try { return { ok: true, rows: await as(uid, async tx => (await tx.query(sql, params)).rows) }; } catch (e) { return { ok: false, msg: String(e.message) }; } };
await db.exec(read(FILE)); await db.exec(read(FILE));      // twice: safe
const SDP = seedId("staff:demo.sead"), PLAIN = seedId("staff:demo.plain");

const Y = "2031-2032", BASIS = "1st Semester", NEXT = "2nd Semester";      // made-up years
const A = "TEST-0041", B = "TEST-0042", C = "TEST-0043", D = "TEST-0044";
const CATS = ["community_service", "community_volunteerism", "formation_program"];
const acts = {};
for (const cat of CATS) acts[cat] = (await q("insert into sdp_activities(category, credits, all_year_levels) values ($1, 1, true) returning id", [cat]))[0].id;
let occ = 1;
const credit = (id, cat, sem, n = 1) => { const from = occ; occ += n; return q("insert into sdp_attendance (activity_id, scholar_id_number, attended_date, occurrence_number, school_year, semester) select $1, $2, current_date, g, $3, $4 from generate_series($5::int, $6::int) g", [acts[cat], id, Y, sem, from, from + n - 1]); };
const map = async (id, sem = NEXT) => (await q("select public._sdp_required_map($1, $2, $3) m", [id, Y, sem]))[0].m;
const apply = (uid, ids, cs, cv, fp, reset = false, reason = "Test reason", sem = NEXT, batch = null) => attempt(uid, "select public.sdp_required_apply($1, $2, $3::text[], $4, $5, $6, $7, $8, $9) r", [Y, sem, ids, cs, cv, fp, reset, reason, batch]);

// 1. nothing changes for a scholar nobody touched
let m = await map(A);
check("1 a scholar nobody changed still needs 3 / 3 / 3", m.community_service === 3 && m.community_volunteerism === 3 && m.formation_program === 3, JSON.stringify(m));

// 2. who may use it
const byPlain = await apply(PLAIN, [A], 5, null, null);
check("2 staff without the SDP Monitoring tag are refused; nothing was saved", !byPlain.ok && /not authorized/i.test(byPlain.msg) && Number((await q("select count(*)::int n from sdp_required_overrides"))[0].n) === 0, byPlain.msg);

// 3. one scholar, one category
const r1 = await apply(SDP, [A], 5, null, null, false, "Needs more volunteer work");
m = await map(A);
const comp = (await q("select missing from public._sdp_compliance($1, $2, $3)", [Y, NEXT, A]))[0];
const page = (await attempt(SDP, "select * from public.sdp_required_page($1, $2, 'TEST-0041')", [Y, NEXT])).rows?.[0];
check("3 Institutional Volunteerism set to 5 for 2nd Semester: the requirement is 5 / 3 / 3, the Checklist's missing text says 'of 5', the tab's list shows it", r1.ok && m.community_service === 5 && m.community_volunteerism === 3 && /Institutional Volunteerism: 0 of 5/.test(comp.missing) && page && page.required_cs === 5 && page.set_cs === 5 && page.set_cv === null, JSON.stringify([r1.msg, m, comp, page]));
check("3b the other semester is not affected", (await map(A, BASIS)).community_service === 3);

// 4. told + history
const notes = await q("select title, body from scholar_notifications where scholar_id_number = $1 and kind = 'sdp_required_changed'", [A]);
const hist = (await attempt(SDP, "select * from public.sdp_required_history($1)", [A])).rows;
check("4 the scholar is notified (with the reason) and the change is in the history (who, was 3 now 5)", notes.length === 1 && /3 to 5/.test(notes[0].body) && /Needs more volunteer work/.test(notes[0].body) && hist.length === 1 && hist[0].old_required === 3 && hist[0].new_required === 5 && hist[0].action === 'set', JSON.stringify([notes, hist]));

// 5. on top of credits added after a reconsideration, and lowering
const [rq] = await q("insert into sdp_reconsideration_requests (scholar_id_number, school_year, term, basis_school_year, basis_term, status, lacking) values ($1, $2, 'req-b', $2, $3, 'approved', $4::jsonb) returning id", [B, Y, BASIS, JSON.stringify({ community_service: 3, community_volunteerism: 0, formation_program: 0 })]);
await q("insert into sdp_reconsideration_debts (request_id, scholar_id_number, category, amount, apply_school_year, apply_semester) values ($1, $2, 'community_service', 3, $3, $4)", [rq.id, B, Y, NEXT]);
await apply(SDP, [B], 4, 2, null);
m = await map(B);
check("5 the credits added after a reconsideration stay on top (4 set + 3 added = 7); a lower number works too (Community Volunteerism 2)", m.community_service === 7 && m.community_volunteerism === 2 && m.formation_program === 3, JSON.stringify(m));

// 6. extra credits carried to the next semester follow the requirement of the semester they were earned in
await credit(C, "community_service", BASIS, 6); await credit(D, "community_service", BASIS, 6);
await apply(SDP, [C], 5, null, null, false, "Higher this semester", BASIS);
const carry = async id => Number((await q("select coalesce(sum(total),0)::int t from public._sdp_period_totals_ids($1, $2, array[$3]::text[]) where category = 'community_service'", [Y, NEXT, id]))[0].t);
check("6 carry-over: 6 credits with 5 required carry 1 on; 6 credits with the standard 3 carry 3 on", (await carry(C)) === 1 && (await carry(D)) === 3, `${await carry(C)} ${await carry(D)}`);

// 7. zero means complied
await apply(SDP, [D], 0, null, null, false, "Exempt", NEXT);
const comp7 = (await q("select community_service cs, complied, missing from public._sdp_compliance($1, $2, $3)", [Y, NEXT, D]))[0];
check("7 a requirement of 0 counts as met for that category (the other two are still missing)", comp7.complied === false && !/Institutional/.test(comp7.missing) && /Community Volunteerism: 0 of 3/.test(comp7.missing), JSON.stringify(comp7));

// 8. a group: the filter finds the same scholars as a plain query, and a changed one can be found again
const all = (await attempt(SDP, "select public.sdp_required_ids($1, $2, '', null, null, null, false) ids", [Y, NEXT])).rows[0].ids;
const expected = (await q("select scholar_id_number from scholars where status <> 'Removed'")).length;
const yl = (await q("select year_level from scholars where scholar_id_number = $1", [A]))[0].year_level;
const byYear = (await attempt(SDP, "select public.sdp_required_ids($1, $2, '', $3, null, null, false) ids", [Y, NEXT, yl])).rows[0].ids;
const expYear = (await q("select count(*)::int n from scholars where status <> 'Removed' and lower(btrim(year_level)) = lower(btrim($1))", [yl]))[0].n;
const changed = (await attempt(SDP, "select public.sdp_required_ids($1, $2, '', null, null, null, true) ids", [Y, NEXT])).rows[0].ids;
check("8 everyone / one year level / only changed: the lists have the right sizes (changed = A, B, D)", all.length === expected && byYear.length === expYear && changed.length === 3 && changed.includes(A) && changed.includes(B) && changed.includes(D), `${all.length}/${expected} ${byYear.length}/${expYear} ${changed}`);
const grp = [A, B, C, D];
const rg = await apply(SDP, grp, null, null, 4, false, "Group change", NEXT, "11111111-1111-1111-1111-111111111111");
const fp = await Promise.all(grp.map(async id => (await map(id)).formation_program));
const batches = (await attempt(SDP, "select * from public.sdp_required_batches(10)")).rows;
check("9 one change for a whole group: all four now need 4 in Formation Program; the list of recent changes shows it as one line with 4 scholars", rg.ok && fp.every(x => x === 4) && batches.some(b => b.batch_id === "11111111-1111-1111-1111-111111111111" && Number(b.scholars) === 4 && /Formation Program: now 4/.test(b.summary)), JSON.stringify([rg.msg, fp, batches[0]]));

// 10. back to the standard, and the checks that refuse
const rr = await apply(SDP, grp, null, null, null, true, "Back to normal");
const mm = await Promise.all(grp.map(id => map(id)));
const left = Number((await q("select count(*)::int n from sdp_required_overrides where semester = $1", [NEXT]))[0].n);
const noReason = await apply(SDP, [A], 4, null, null, false, " ");
const tooMuch = await apply(SDP, [A], 21, null, null, false, "x y z");
const summer = await apply(SDP, [A], 4, null, null, false, "x y z", "Summer");
check("10 'back to the standard' removes the changes of the semester (B keeps its 3 added credits); an empty reason, 21 credits and Summer are refused", rr.ok && left === 0 && mm[0].community_service === 3 && mm[1].community_service === 6 && !noReason.ok && !tooMuch.ok && !summer.ok && /summer/i.test(summer.msg), JSON.stringify([rr.msg, left, mm, noReason.msg, tooMuch.msg, summer.msg]));

// 11. the scholar's own view
const cur = (await q("select school_year, semester from public._sdp_view_period($1)", [A]))[0];
await attempt(SDP, "select public.sdp_required_apply($1, $2, array[$3]::text[], 4, null, null, false, 'For the scholar to see', null)", [cur.school_year, cur.semester, A]);
const mine = await attempt(seedId(`scholar:${Number(A.split("-")[1])}`), "select * from public.fetch_scholar_sdp_adjustment()");
const mine2 = await attempt(seedId(`scholar:${Number(A.split("-")[1])}`), "select * from public.fetch_scholar_sdp_requirements()");
check("11 the scholar sees the change (the new number, the reason) and the requirement the SDP tab uses is 4", mine.ok && mine.rows.length === 1 && mine.rows[0].required === 4 && /For the scholar/.test(mine.rows[0].reason) && mine2.rows.some(r => r.category === 'community_service' && Number(r.required) === 4), JSON.stringify([mine, mine2]));

// 12. undo
await db.exec(read(UNDO));
const src = (await q("select prosrc from pg_proc where proname = '_sdp_required_map'"))[0].prosrc;
const gone = (await q("select to_regclass('public.sdp_required_overrides') t, to_regclass('public.sdp_required_extra_v') v"))[0];
const m12 = await map(A, cur.semester === NEXT ? NEXT : cur.semester);
check("12 the undo file puts the functions back and removes the tab's tables, view and functions; running the file again brings it back", /sdp_reconsideration_debts/.test(src) && !/sdp_required_extra_v/.test(src) && gone.t === null && gone.v === null && m12.community_service === 3, JSON.stringify([gone, m12]));
await db.exec(read(UNDO));      // twice: safe
await db.exec(read(FILE));
check("13 and the file can be run again after an undo", (await q("select prosrc from pg_proc where proname = '_sdp_required_map'"))[0].prosrc.includes("sdp_required_extra_v"));

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
