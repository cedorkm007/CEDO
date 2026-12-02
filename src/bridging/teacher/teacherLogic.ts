// What teachers may see (the administrator's eight switches), and the teacher's spreadsheet. No browser or database code, so tests can run it alone.
// The database leaves out whatever is switched off (bridging_sql/bridging_phase4_setup.sql); the screens only show what arrives.
import { levelLabel } from "../logic";

export const SWITCHES = [
  { key: "quest_scores", label: "Each student's quest scores", help: "The best score of every daily quest, and each student's average." },
  { key: "test_scores", label: "Each student's test scores (pre/post)", help: "The score of every weekly and monthly test a student submitted." },
  { key: "activity", label: "Completion and activity", help: "Last active, quests and tests done, and active days." },
  { key: "time_spent", label: "Time spent", help: "About how many minutes a student spent answering in the last 30 days." },
  { key: "missed", label: "Most-missed questions of their class", help: "From quests and tests that are over, so answers cannot be passed on." },
  { key: "ranking", label: "Class ranking / leaderboard", help: "Their students ordered by average best quest score (last 30 days)." },
  { key: "compare", label: "Comparison with school and city averages", help: "Shown only where at least 5 students are behind the number." },
  { key: "export", label: "Export for teachers", help: "A spreadsheet of their students, with only what is switched on." },
] as const;
export type SwitchKey = (typeof SWITCHES)[number]["key"];
export type Switches = Partial<Record<SwitchKey, boolean>>;

export interface Summary {
  studentId: string; name: string; level: string;
  quests?: { count: number; average: number | null };
  tests?: { count: number; average: number | null };
  activity?: { lastActive: string | null; quests: number; tests: number; days: number };
  minutes?: number;
}

export const day = (iso: string | null | undefined): string =>
  iso ? new Date(iso).toLocaleDateString("en-PH", { month: "short", day: "numeric", year: "numeric", timeZone: "Asia/Manila" }) : "Not yet";

const score = (s: { count: number; average: number | null }, word: string) => (s.count ? `${s.count} ${word}${s.count === 1 ? "" : "s"} · ${s.average}%` : `No ${word}s yet`);

const many = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** The short facts under a student's name: only for what arrived. */
export function facts(s: Summary): string[] {
  const out: string[] = [];
  if (s.quests) out.push(score(s.quests, "quest"));
  if (s.tests) out.push(score(s.tests, "test"));
  if (s.activity) out.push(`Last active: ${day(s.activity.lastActive)}`, `${many(s.activity.quests, "quest")} and ${many(s.activity.tests, "test")} done`, `${many(s.activity.days, "active day")} in 30`);
  if (s.minutes !== undefined) out.push(s.minutes ? `About ${s.minutes} min in 30 days` : "Under a minute in 30 days");
  return out;
}

/** Spreadsheet headings and rows, with a column only for what is in the data. */
export function exportTable(list: Summary[]): (string | number)[][] {
  const has = (key: keyof Summary) => list.some(s => s[key] !== undefined);
  const head = ["Name", "Level",
    ...(has("quests") ? ["Quests", "Average best quest score (%)"] : []),
    ...(has("tests") ? ["Tests", "Average test score (%)"] : []),
    ...(has("activity") ? ["Last active", "Quests done", "Tests done", "Active days (30)"] : []),
    ...(has("minutes") ? ["Minutes (30 days)"] : [])];
  return [head, ...list.map(s => [s.name, levelLabel(s.level),
    ...(has("quests") ? [s.quests?.count ?? 0, s.quests?.average ?? ""] : []),
    ...(has("tests") ? [s.tests?.count ?? 0, s.tests?.average ?? ""] : []),
    ...(has("activity") ? [day(s.activity?.lastActive), s.activity?.quests ?? 0, s.activity?.tests ?? 0, s.activity?.days ?? 0] : []),
    ...(has("minutes") ? [s.minutes ?? 0] : [])])];
}
