// Rules for the administrator screens: the question form, the bulk upload template and schedules. No browser or database code, so tests can run it alone.
// The database checks the same things again (bridging_sql/bridging_phase2_setup.sql).
import { LEVELS, levelLabel } from "../logic";

export interface Subject { key: string; name: string }

export const TIERS = [{ key: "easy", label: "Easy" }, { key: "intermediate", label: "Intermediate" }, { key: "difficult", label: "Difficult" }];
export const TEST_TYPES = [
  { key: "weekly_pre", label: "Weekly pre-test" }, { key: "weekly_post", label: "Weekly post-test" },
  { key: "monthly_pre", label: "Monthly pre-test" }, { key: "monthly_post", label: "Monthly post-test" },
];
export const CHOICE_KEYS = ["A", "B", "C", "D", "E", "F"];
export const tierLabel = (key: string | null | undefined): string => TIERS.find(t => t.key === key)?.label ?? "";
export const testTypeLabel = (key: string | null | undefined): string => TEST_TYPES.find(t => t.key === key)?.label ?? "";

export interface QuestionDraft {
  id?: string;
  subject: string; level: string; tier: string; topic: string;
  body: string; imagePath: string | null;
  choices: { key: string; text: string }[];
  correct: string; explanation: string;
}
export const emptyQuestion: QuestionDraft = {
  subject: "", level: "", tier: "", topic: "", body: "", imagePath: null,
  choices: [{ key: "A", text: "" }, { key: "B", text: "" }, { key: "C", text: "" }, { key: "D", text: "" }], correct: "", explanation: "",
};

/** What is sent to be saved: empty choices at the end are left out, and the letters run A, B, C… without gaps. */
export function questionPayload(q: QuestionDraft): QuestionDraft {
  const kept = q.choices.filter(c => c.text.trim() !== "");
  const correct = kept.findIndex(c => c.key === q.correct);
  return {
    ...q, topic: q.topic.trim(), body: q.body.trim(), explanation: q.explanation.trim(),
    choices: kept.map((c, i) => ({ key: CHOICE_KEYS[i], text: c.text.trim() })),
    correct: correct < 0 ? "" : CHOICE_KEYS[correct],
  };
}

/** The first thing wrong with a question, or "". */
export function questionProblem(q: QuestionDraft): string {
  if (!q.subject) return "Choose the subject.";
  if (!q.level) return "Choose the grade or year level.";
  if (!q.tier) return "Choose Easy, Intermediate or Difficult.";
  if (!q.body.trim()) return "Write the question.";
  const texts = q.choices.map(c => c.text.trim()).filter(Boolean);
  if (texts.length < 2) return "Give 2 to 6 choices.";
  if (new Set(texts.map(t => t.toLowerCase())).size < texts.length) return "Two choices are the same.";
  if (!q.choices.some(c => c.key === q.correct && c.text.trim())) return "Mark which choice is correct.";
  if (!q.explanation.trim()) return "Write the explanation.";
  return "";
}

// ── Bulk upload ──────────────────────────────────────────────
export const TEMPLATE_HEADERS = ["Subject", "Level", "Topic", "Set / Day", "Quest date", "Tier", "Question", "Choice A", "Choice B", "Choice C", "Choice D", "Choice E", "Choice F", "Correct answer", "Explanation"];
export const TEMPLATE_EXAMPLE = ["Mathematics", "Grade 7", "Integers", "Day 1", "2027-01-05", "Easy", "What is -3 + 5?", "-8", "-2", "2", "8", "", "", "C", "Start at -3 and move 5 steps to the right. You land on 2."];

const squash = (v: string) => v.toLowerCase().replace(/[^a-z0-9]/g, "");

/** "Grade 7", "7", "g7", "College 1st Year", "c1", "ALS - Junior High School", "ALS JHS" … -> the level's key, or "". */
export function readLevel(value: string): string {
  const v = squash(value);
  if (!v) return "";
  const exact = LEVELS.find(l => squash(l.key) === v || squash(l.label) === v);
  if (exact) return exact.key;
  const grade = /^(?:grade|g)?(7|8|9|10|11|12)$/.exec(v);
  if (grade) return `g${grade[1]}`;
  const college = /^(?:college(?:year)?([1-5])|([1-5])(?:st|nd|rd|th)(?:year)?(?:college)?|college([1-5])(?:st|nd|rd|th)year)$/.exec(v);
  if (college) return `c${college[1] ?? college[2] ?? college[3]}`;
  if (v === "alsjhs" || v === "alsjuniorhigh") return "als_jhs";
  if (v === "alsshs" || v === "alsseniorhigh") return "als_shs";
  return "";
}
export function readSubject(value: string, subjects: Subject[]): string {
  const v = squash(value);
  const alias: Record<string, string> = { math: "math", maths: "math", mathematics: "math", sci: "science", eng: "english", computer: "ict" };
  return subjects.find(s => squash(s.key) === v || squash(s.name) === v)?.key ?? subjects.find(s => s.key === alias[v])?.key ?? "";
}
export const readTier = (value: string): string => TIERS.find(t => t.key === squash(value) || squash(t.label) === squash(value))?.key ?? (squash(value) === "medium" ? "intermediate" : "");

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const realDay = (year: number, month: number, day: number): string => {
  const d = new Date(Date.UTC(year, month - 1, day));
  return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day ? d.toISOString().slice(0, 10) : "";
};
/**
 * A quest date as typed in the file -> "2027-01-05". Accepts that form, "Jan 5, 2027", "5 January 2027" and a date cell of an Excel file (which arrives
 * as a day number). Dates like 05/01/2027 are refused: they mean different days to different people. "" when empty, null when it cannot be read.
 */
export function readQuestDate(value: string): string | null {
  const v = value.trim();
  if (!v) return "";
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(v);
  if (iso) return realDay(+iso[1], +iso[2], +iso[3]) || null;
  const number = /^(\d{5})(\.0+)?$/.exec(v);                                   // Excel counts days from 30 December 1899
  if (number && +number[1] >= 40000 && +number[1] < 80000) return new Date(Date.UTC(1899, 11, 30) + +number[1] * 86400000).toISOString().slice(0, 10);
  const monthFirst = /^([a-z]+)\.?\s+(\d{1,2}),?\s+(\d{4})$/i.exec(v), dayFirst = /^(\d{1,2})[\s-]+([a-z]+)\.?[\s,-]+(\d{4})$/i.exec(v);
  const [word, day, year] = monthFirst ? [monthFirst[1], monthFirst[2], monthFirst[3]] : dayFirst ? [dayFirst[2], dayFirst[1], dayFirst[3]] : ["", "", ""];
  const month = MONTHS.indexOf(word.slice(0, 3).toLowerCase()) + 1;
  return month ? realDay(+year, month, +day) || null : null;
}

export interface UploadRow {
  /** The row number in the spreadsheet, as the person sees it. */
  line: number;
  question: string;
  /** What is wrong, or "" when it can be checked by the database. */
  error: string;
  data: { subject: string; level: string; topic: string; set: string; date: string; tier: string; body: string; choices: { key: string; text: string }[]; correct: string; explanation: string };
}

/** Turns the spreadsheet (rows of text, headings first) into rows to check. Blank rows are skipped. */
export function readUpload(grid: string[][], subjects: Subject[]): { rows: UploadRow[]; problem: string } {
  const headerAt = grid.findIndex(r => (r ?? []).some(c => squash(c ?? "") === "question"));
  if (headerAt < 0) return { rows: [], problem: "The headings were not found. Use the template: one row of headings with Subject, Level, … Question." };
  const heads = grid[headerAt].map(c => squash(c ?? ""));
  const col = (...names: string[]) => heads.findIndex(h => names.includes(h));
  const at = {
    subject: col("subject"), level: col("level", "gradelevel", "yearlevel"), topic: col("topic"), set: col("setday", "set", "day"), tier: col("tier", "difficulty"),
    date: col("questdate", "date"), body: col("question"), correct: col("correctanswer", "correct", "answer"), explanation: col("explanation"),
    choices: CHOICE_KEYS.map(k => col(`choice${k.toLowerCase()}`, k.toLowerCase())),
  };
  const missing = [["Subject", at.subject], ["Level", at.level], ["Tier", at.tier], ["Correct answer", at.correct], ["Explanation", at.explanation], ["Choice A", at.choices[0]], ["Choice B", at.choices[1]]]
    .filter(([, i]) => (i as number) < 0).map(([n]) => n);
  if (missing.length) return { rows: [], problem: `These headings are missing: ${missing.join(", ")}.` };

  const rows: UploadRow[] = [];
  for (let r = headerAt + 1; r < grid.length; r++) {
    const line = grid[r] ?? [];
    if (!line.some(c => (c ?? "").trim() !== "")) continue;
    const get = (i: number) => (i < 0 ? "" : (line[i] ?? "").trim());
    const texts = at.choices.map(get);
    const last = texts.reduce((n, t, i) => (t ? i : n), -1);
    const choices = texts.slice(0, last + 1).map((text, i) => ({ key: CHOICE_KEYS[i], text }));
    const answer = get(at.correct);
    const byLetter = choices.find(c => c.key === answer.toUpperCase());
    const correct = byLetter?.key ?? choices.find(c => c.text.toLowerCase() === answer.toLowerCase())?.key ?? "";
    const date = readQuestDate(get(at.date));
    const data = {
      date: date ?? "",
      subject: readSubject(get(at.subject), subjects), level: readLevel(get(at.level)), topic: get(at.topic), set: get(at.set), tier: readTier(get(at.tier)),
      body: get(at.body), choices, correct, explanation: get(at.explanation),
    };
    let error = "";
    if (!data.subject) error = get(at.subject) ? `Unknown subject "${get(at.subject)}".` : "The subject is empty.";
    else if (!data.level) error = get(at.level) ? `Unknown level "${get(at.level)}".` : "The level is empty.";
    else if (!data.tier) error = get(at.tier) ? `Unknown tier "${get(at.tier)}".` : "The tier is empty.";
    else if (!data.body) error = "The question is empty.";
    else if (choices.some(c => !c.text)) error = "Fill the choices in order, with no gaps.";
    else if (choices.length < 2) error = "Give 2 to 6 choices.";
    else if (!correct) error = answer ? `The correct answer "${answer}" is not one of the choices.` : "The correct answer is empty.";
    else if (!data.explanation) error = "The explanation is empty.";
    else if (date === null) error = `The quest date "${get(at.date)}" cannot be read. Write it like 2027-01-05.`;
    rows.push({ line: r + 1, question: data.body, error, data });
  }
  return { rows, problem: rows.length === 0 ? "The file has headings but no questions." : rows.length > 2000 ? "At most 2,000 questions can be uploaded at a time. Please split the file." : "" };
}

// ── Schedules ────────────────────────────────────────────────
/** "2027-01-05T08:00" (the device's own time) <-> the exact moment saved. */
export function toLocalInput(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso), pad = (n: number) => String(n).padStart(2, "0");
  return Number.isNaN(d.getTime()) ? "" : `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
export const fromLocalInput = (value: string): string => (value ? new Date(value).toISOString() : "");
export const showWhen = (iso: string | null | undefined): string =>
  iso ? new Date(iso).toLocaleString("en-PH", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }) : "";

/** "2027-01-05" -> "Jan 5, 2027" (a calendar day, the same wherever it is read). */
export const showDay = (date: string | null | undefined): string =>
  date ? new Date(`${date}T00:00:00Z`).toLocaleDateString("en-PH", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }) : "";

export function scheduleState(s: { kind?: string; status: string; opensAt: string | null; closesAt: string | null }, now = new Date()): string {
  if (s.status !== "published") return "Draft";
  if (s.kind === "quest" && !s.opensAt) return "No date";
  if (s.closesAt && new Date(s.closesAt) <= now) return "Closed";
  if (s.opensAt && new Date(s.opensAt) > now) return "Not open yet";
  return "Open now";
}

export const audienceLabel = (a: { audience: string; school?: string | null; level?: string | null }): string =>
  a.audience === "everyone" ? "Everyone" : a.audience === "teachers" ? "Teachers" : a.audience === "school" ? a.school ?? "A school" : levelLabel(a.level);

export const REQUEST_LABELS: Record<string, string> = {
  school_not_listed: "School not in the list", school_change: "Wants to change school", delete_account: "Wants the account deleted", password_reset: "Forgot the password",
};
export const STATUS_LABELS: Record<string, string> = { active: "Active", pending: "Waiting for approval", declined: "Declined", deactivated: "Deactivated" };

// ── Monitoring ───────────────────────────────────────────────
export interface MonitorFilter { school: string; level: string; teacher: string; subject: string; topic: string; from: string; to: string }
/** A day as "2027-01-05" in Philippine time, `back` days before today. */
export function manilaDay(back = 0, now = new Date()): string {
  const d = new Date(now.getTime() + 8 * 3600_000 - back * 86400_000);
  return d.toISOString().slice(0, 10);
}
export const defaultMonitor = (now = new Date()): MonitorFilter => ({ school: "", level: "", teacher: "", subject: "", topic: "", from: manilaDay(29, now), to: manilaDay(0, now) });
/** What is sent: empty choices are left out. */
export function monitorPayload(f: MonitorFilter): Record<string, string> {
  return Object.fromEntries(Object.entries(f).filter(([, v]) => v !== ""));
}
export function monitorProblem(f: MonitorFilter): string {
  if (!f.from || !f.to) return "Choose the first and the last date.";
  if (f.to < f.from) return "The last date must not be before the first date.";
  if ((Date.parse(f.to) - Date.parse(f.from)) / 86400_000 > 366) return "Choose at most one year at a time.";
  return "";
}
/** Heights (0 to 100) for a row of bars; the tallest is 100. */
export function barHeights(values: number[]): number[] {
  const top = Math.max(0, ...values);
  return values.map(v => (top > 0 ? Math.max(v > 0 ? 4 : 0, Math.round((v / top) * 100)) : 0));
}
export const HELP_NOTE = "Needs help: an average best quest score under 60% over the last 30 days (at least 3 quests), or no activity for 7 days. These two windows do not follow the dates above.";
