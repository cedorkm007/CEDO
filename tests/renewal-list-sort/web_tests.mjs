// tests/renewal-list-sort/web_tests.mjs — Scholar Renewal lists: sort by a column heading (the same arrows as the Scholar Management tool)
// Run:  node tests/renewal-list-sort/web_tests.mjs
// No database or browser needed.
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import fs from "node:fs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const src = rel => fs.readFileSync(path.join(root, rel), "utf8");
let passed = 0;
const test = (name, fn) => { try { fn(); passed++; console.log(`  ok   ${name}`); } catch (e) { process.exitCode = 1; console.log(`  FAIL ${name}\n       ${e.message.split("\n")[0]}`); } };
const table = src("src/sead/renewal/RenewalListTable.tsx"), tab = src("src/sead/renewal/RenewalListTab.tsx"), api = src("src/sead/renewalTabsApi.ts"), sql = src("supabase_migration_renewal_list_sort.sql"), undo = src("undo_renewal_list_sort.sql");

test("six headings sort the list with the same arrows as Scholar Management (SortableTh): Scholar ID, Name, Year, School, Program, Status", () => {
  for (const [label, key] of [["Scholar ID", "scholarIdNumber"], ["Name", "name"], ["Year", "yearLevel"], ["School", "school"], ["Program", "program"], ["Status", "status"]]) assert.ok(table.includes(`<SortableTh label="${label}" sortKey="${key}"`), label);
  assert.ok(table.includes("style={thTop}") && table.includes("[&>button]:text-[14px]"));
});
test("a sort restarts from page 1, goes to the database (its own function) and with no sort the list is read exactly as before", () => {
  assert.ok(tab.includes("const onSort = (key: string) => { toggleSort(key); setPage(1); };") && tab.includes("sortState.key && sortMissing !== \"all\""));
  assert.ok(api.includes('supabase.rpc("renewal_tab_list_sorted"') && api.includes('supabase.rpc("renewal_tab_list", args)'));
});
test("before the database update is run, a click shows a note and the list stays in name order (no 'tab needs the update' screen)", () => {
  assert.ok(api.includes("sortMissing: true") && tab.includes("if (l.sortMissing) { setSortMissing(") && tab.includes("supabase_migration_renewal_list_sort.sql"));
});
test("the SQL adds ONE function, checks the viewer, allows only the six sort names, changes nothing else; the undo drops only that function", () => {
  assert.equal((sql.match(/create or replace function/g) ?? []).length, 1);
  assert.ok(sql.includes("renewal_tab_list_sorted") && sql.includes("can_view_renewal_list()") && sql.includes("Unknown sort.") && !/\b(drop|delete|truncate|alter table|update)\b/i.test(sql.replace(/--.*$/gm, "")));
  for (const k of ["scholarIdNumber", "name", "yearLevel", "school", "program", "status"]) assert.ok(sql.includes(`'${k}'`), k);
  const undoSql = undo.replace(/--.*$/gm, "");
  assert.ok(undoSql.trim().startsWith("drop function if exists public.renewal_tab_list_sorted(") && undoSql.split(/drop/i).length === 2);
});

test("Actions is a sortable heading too: its own SQL adds one helper and replaces only the sort function; before it is run a note says so and the other headings still sort", () => {
  const sql2 = src("supabase_migration_renewal_list_sort_actions.sql"), undo2 = src("undo_renewal_list_sort_actions.sql");
  assert.ok(table.includes('<SortableTh label="Actions" sortKey="actions"'));
  assert.equal((sql2.match(/create or replace function/g) ?? []).length, 2);
  assert.ok(sql2.includes("_renewal_action_rank") && sql2.includes("'actions'") && !/(delete|truncate|alter table)/i.test(sql2.replace(/--.*$/gm, "")));
  assert.ok(undo2.includes("drop function if exists public._renewal_action_rank") && !undo2.includes("'actions'"));
  assert.ok(api.includes("unknown sort") && tab.includes("supabase_migration_renewal_list_sort_actions.sql") && tab.includes('sortMissing === "actions"'));
});

console.log(`\n${passed} passed`);
