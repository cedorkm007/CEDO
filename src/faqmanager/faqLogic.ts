// The FAQ Manager's plain rules (no screens, no database): words used on the screens, keyword cleaning, the safe way an answer is shown,
// reading an Excel / CSV file of FAQs, and the template. Kept apart so it can be tested without a browser.
// The database repeats the important checks (supabase_migration_faq_manager.sql); these only save a round trip and explain things sooner.

export const FAQ_TAG = "faq_admin";
export const canUseFaqManager = (u: { tags: string[] }): boolean => u.tags.includes(FAQ_TAG);

export type FaqStatus = "draft" | "published" | "archived";
export const STATUS_LABEL: Record<FaqStatus, string> = { draft: "Draft", published: "Published", archived: "Archived" };
export const STATUS_HELP: Record<FaqStatus, string> = {
  draft: "Only staff can see it. Scholars do not.",
  published: "Scholars can find it in the chat.",
  archived: "Kept for the record. Scholars cannot find it.",
};

/** The portal pages an answer may offer as a button ("Open Renewal"). The keys are the ones the database accepts; the scholar chat (Phase 2) opens the matching page. */
export const PORTAL_PAGES: { key: string; label: string }[] = [
  { key: "home", label: "Home" },
  { key: "profile", label: "Profile" },
  { key: "grades", label: "Grades" },
  { key: "sdp", label: "SDP Credits" },
  { key: "forms", label: "Forms and Services" },
  { key: "quests", label: "Quests" },
  { key: "calendar", label: "Calendar" },
  { key: "renewal", label: "Renewal" },
  { key: "consultation", label: "Consultation" },
];
export const portalPageLabel = (key: string): string => PORTAL_PAGES.find(p => p.key === key)?.label ?? key;

/** The pictures a topic can have in the menu (names of the icons the scholar chat knows). */
export const TOPIC_ICONS = [
  "HelpCircle", "RotateCw", "Lightbulb", "BookMarked", "Calendar", "FileText", "KeyRound", "MessageSquareWarning", "Scale", "UserX",
  "PencilLine", "ShieldAlert", "HeartHandshake", "HandCoins", "GraduationCap", "Award", "Users", "Info", "ClipboardList", "Bell",
] as const;

export const LANGUAGES = [{ key: "any", label: "Any language" }, { key: "en", label: "English" }, { key: "fil", label: "Filipino" }, { key: "ceb", label: "Bisaya" }] as const;
export const languageLabel = (key: string): string => LANGUAGES.find(l => l.key === key)?.label ?? key;

export const WEEKDAYS = [{ n: 1, label: "Mon" }, { n: 2, label: "Tue" }, { n: 3, label: "Wed" }, { n: 4, label: "Thu" }, { n: 5, label: "Fri" }, { n: 6, label: "Sat" }, { n: 7, label: "Sun" }];

// ── Keywords ──
/** "Renew, i-renew\npag-renew" → ["renew", "i-renew", "pag-renew"]: lower case, trimmed, no repeats, at most 60 letters each (the database does the same). */
export function parseKeywords(text: string): string[] {
  const out: string[] = [];
  for (const piece of text.split(/[,;\n]/)) {
    const k = piece.replace(/\s+/g, " ").trim().toLowerCase();
    if (k && k.length <= 60 && !out.includes(k)) out.push(k);
  }
  return out;
}
export const keywordsText = (list: string[] | null | undefined): string => (list ?? []).join(", ");

// ── Showing an answer safely ──
// An answer may use **bold**, blank lines between paragraphs and lines that start with "- " for a list. Nothing else counts as formatting:
// no HTML, no links hidden behind words (a link is its own button). The result is plain data that the screen turns into elements, never into HTML text.
export type Inline = { bold: boolean; text: string };
export type Block = { kind: "p"; inline: Inline[] } | { kind: "ul"; items: Inline[][] };

export function parseInline(line: string): Inline[] {
  const parts: Inline[] = [];
  const pieces = line.split("**");
  pieces.forEach((text, i) => {
    // an odd count of ** leaves the last marker as plain text instead of making the rest of the answer bold
    const bold = i % 2 === 1 && i < pieces.length - 1;
    const shown = i % 2 === 1 && i === pieces.length - 1 ? "**" + text : text;
    if (shown) parts.push({ bold, text: shown });
  });
  return parts;
}

export function parseAnswer(text: string): Block[] {
  const blocks: Block[] = [];
  let list: Inline[][] | null = null;
  const closeList = () => { if (list) { blocks.push({ kind: "ul", items: list }); list = null; } };
  let paragraph: string[] = [];
  const closeParagraph = () => { if (paragraph.length) { blocks.push({ kind: "p", inline: parseInline(paragraph.join("\n")) }); paragraph = []; } };
  for (const raw of text.replace(/\r\n?/g, "\n").split("\n")) {
    const line = raw.trimEnd();
    if (line.trim() === "") { closeParagraph(); closeList(); continue; }
    const bullet = /^\s*[-•]\s+(.*)$/.exec(line);
    if (bullet) { closeParagraph(); (list ??= []).push(parseInline(bullet[1])); continue; }
    closeList();
    paragraph.push(line.trim());
  }
  closeParagraph(); closeList();
  return blocks;
}

// ── Link check ──
export const isHttpsLink = (v: string): boolean => /^https:\/\/[^\s]+$/i.test(v.trim());

// ── The form of one FAQ on the screen ──
export interface FaqDraft {
  id: string;
  topic_id: string;
  question: string; answer: string;
  question_fil: string; answer_fil: string;
  question_ceb: string; answer_ceb: string;
  keywords: string;              // the text box; split with parseKeywords when saving
  action_page: string; action_label: string;
  link_url: string; link_label: string;
  form_material_id: string;
  status: FaqStatus;
}
export const emptyDraft = (topicId = ""): FaqDraft => ({
  id: "", topic_id: topicId, question: "", answer: "", question_fil: "", answer_fil: "", question_ceb: "", answer_ceb: "",
  keywords: "", action_page: "", action_label: "", link_url: "", link_label: "", form_material_id: "", status: "draft",
});

/** The first thing wrong with a FAQ, in plain words; "" when it can be saved. */
export function draftProblem(d: FaqDraft): string {
  if (!d.question.trim()) return "Write the question.";
  if (d.question.length > 300) return "The question is too long (300 letters at most).";
  if (d.answer.length > 4000 || d.answer_fil.length > 4000 || d.answer_ceb.length > 4000) return "An answer is too long (4000 letters at most).";
  if (d.action_page && !d.action_label.trim()) return "Write the words on the portal-page button.";
  if (d.link_url.trim() && !isHttpsLink(d.link_url)) return "The link must start with https://";
  if (d.link_url.trim() && !d.link_label.trim()) return "Write the words on the link button.";
  if (d.status === "published") {
    if (!d.topic_id) return "Choose a topic before publishing.";
    if (!d.answer.trim()) return "Write the answer before publishing.";
  }
  return "";
}

/** What is sent to the database. */
export function draftPayload(d: FaqDraft): Record<string, unknown> {
  return {
    id: d.id || null, topic_id: d.topic_id || null,
    question: d.question.trim(), answer: d.answer,
    question_fil: d.question_fil.trim(), answer_fil: d.answer_fil, question_ceb: d.question_ceb.trim(), answer_ceb: d.answer_ceb,
    keywords: parseKeywords(d.keywords),
    action_page: d.action_page, action_label: d.action_page ? d.action_label.trim() : "",
    link_url: d.link_url.trim(), link_label: d.link_url.trim() ? d.link_label.trim() : "",
    form_material_id: d.form_material_id || null, status: d.status,
  };
}

// ── Topics: the menu as a tree ──
export interface Topic {
  id: string; parent_id: string | null; name: string; name_fil: string; name_ceb: string; icon: string;
  sort_order: number; hidden: boolean; needs_staff: boolean; faq_count: number; published_count: number; child_count: number;
}
/** The topics come ordered (main topic, then its sub-topics). Names for a list: "Renewal" or "Renewal › How to apply". */
export function topicChoices(topics: Topic[]): { id: string; label: string; main: boolean }[] {
  return topics.map(t => {
    const parent = t.parent_id ? topics.find(p => p.id === t.parent_id) : null;
    return { id: t.id, label: parent ? `${parent.name} › ${t.name}` : t.name, main: !t.parent_id };
  });
}
export const mainTopics = (topics: Topic[]): Topic[] => topics.filter(t => !t.parent_id);
export const subTopics = (topics: Topic[], parentId: string): Topic[] => topics.filter(t => t.parent_id === parentId);

/** Moves one item in a list of ids one place up or down; returns the new order (the same list when it cannot move). */
export function moveId(ids: string[], id: string, by: -1 | 1): string[] {
  const i = ids.indexOf(id), j = i + by;
  if (i < 0 || j < 0 || j >= ids.length) return ids;
  const next = ids.slice();
  [next[i], next[j]] = [next[j], next[i]];
  return next;
}

// ── Import and export (Excel or CSV) ──
export const FAQ_FILE_HEADERS = [
  "ID", "Topic", "Sub-topic", "Question", "Answer", "Question (Filipino)", "Answer (Filipino)", "Question (Bisaya)", "Answer (Bisaya)",
  "Keywords", "Status", "Portal page", "Button words", "Link", "Link words",
] as const;
const HEADER_KEYS: Record<string, keyof ImportRow> = {
  id: "id", topic: "topic", subtopic: "subtopic", question: "question", answer: "answer",
  questionfilipino: "question_fil", answerfilipino: "answer_fil", questionbisaya: "question_ceb", answerbisaya: "answer_ceb",
  keywords: "keywords", status: "status", portalpage: "action_page", buttonwords: "action_label", link: "link_url", linkwords: "link_label",
};
export interface ImportRow {
  id: string; topic: string; subtopic: string; question: string; answer: string;
  question_fil: string; answer_fil: string; question_ceb: string; answer_ceb: string;
  keywords: string; status: string; action_page: string; action_label: string; link_url: string; link_label: string;
}
export interface ReadRow { line: number; data: ImportRow; error: string }

const squash = (v: string) => v.toLowerCase().replace(/[^a-z]/g, "");
export const MAX_IMPORT_ROWS = 500;

/** Turns the grid of a file (first row = headings, in any order) into rows. Rows that are completely empty are skipped. */
export function readFaqFile(grid: string[][]): { rows: ReadRow[]; problem: string } {
  if (!grid.length) return { rows: [], problem: "The file is empty." };
  const head = grid[0].map(h => HEADER_KEYS[squash(h)] ?? null);
  if (!head.includes("question")) return { rows: [], problem: "The first row must have the headings of the template. The \"Question\" heading was not found." };
  const rows: ReadRow[] = [];
  for (let i = 1; i < grid.length; i++) {
    const cells = grid[i];
    if (!cells.some(c => (c ?? "").trim() !== "")) continue;
    const data: ImportRow = { id: "", topic: "", subtopic: "", question: "", answer: "", question_fil: "", answer_fil: "", question_ceb: "", answer_ceb: "", keywords: "", status: "", action_page: "", action_label: "", link_url: "", link_label: "" };
    head.forEach((key, c) => { if (key) data[key] = (cells[c] ?? "").trim(); });
    rows.push({ line: i + 1, data, error: "" });
  }
  if (!rows.length) return { rows: [], problem: "The file has the headings but no rows." };
  if (rows.length > MAX_IMPORT_ROWS) return { rows: [], problem: `The file has ${rows.length} rows. Please send at most ${MAX_IMPORT_ROWS} at a time.` };
  return { rows, problem: "" };
}

export const TEMPLATE_EXAMPLE: string[] = [
  "", "Renewal", "", "How do I renew my scholarship?", "Open **Renewal** in the portal and press Apply.\n- Check your grades first.\n- Send your documents.",
  "Paano ako magre-renew?", "", "Unsaon nako pag-renew?", "", "renew, renewal, i-renew, pag-renew", "draft", "renewal", "Open Renewal", "", "",
];

/** The rows of the file sent to Excel: one FAQ per row, from the export function of the database. */
export interface ExportedFaq {
  id: string; topic: string; subtopic: string; question: string; answer: string;
  question_fil: string; answer_fil: string; question_ceb: string; answer_ceb: string;
  keywords: string; status: string; action_page: string; action_label: string; link_url: string; link_label: string;
}
export const exportCells = (f: ExportedFaq): string[] => [
  f.id, f.topic, f.subtopic, f.question, f.answer, f.question_fil, f.answer_fil, f.question_ceb, f.answer_ceb, f.keywords, f.status, f.action_page, f.action_label, f.link_url, f.link_label,
];

// ── Settings ──
export interface Holiday { date: string; label: string }
export interface FaqSettings {
  office_days: number[]; open_time: string; close_time: string; holidays: Holiday[];
  reply_time_text: string; reopen_days: number; retention_months: number; review_months: number;
  per_minute: number; per_day: number; min_score: number;
  greeting: string; urgent_message: string; privacy_notice: string;
  updated_at: string; updated_by: string | null;
}

export function settingsProblem(s: FaqSettings): string {
  if (!s.office_days.length) return "Choose at least one office day.";
  if (!/^[0-2]\d:[0-5]\d$/.test(s.open_time) || !/^[0-2]\d:[0-5]\d$/.test(s.close_time) || s.open_time >= s.close_time) return "The closing time must be later than the opening time.";
  for (const h of s.holidays) if (!/^\d{4}-\d{2}-\d{2}$/.test(h.date)) return "Every holiday needs a date.";
  const dates = s.holidays.map(h => h.date);
  if (new Set(dates).size !== dates.length) return "A holiday date is in the list twice.";
  const within = (v: number, a: number, b: number) => Number.isFinite(v) && v >= a && v <= b;
  if (!within(s.reopen_days, 1, 60)) return "A resolved chat can be reopened for 1 to 60 days.";
  if (!within(s.retention_months, 1, 120)) return "Chats are kept for 1 to 120 months.";
  if (!within(s.review_months, 1, 36)) return "The review reminder is 1 to 36 months.";
  if (!within(s.per_minute, 1, 60)) return "Messages per minute: 1 to 60.";
  if (!within(s.per_day, 20, 2000)) return "Messages per day: 20 to 2000.";
  if (!within(s.min_score, 0.2, 0.95)) return "The minimum match must be between 0.2 and 0.95.";
  if (!s.privacy_notice.includes("{months}")) return "The privacy notice must keep the word {months}, which is replaced by the number of months chats are kept.";
  return "";
}

/** The privacy notice as a scholar will read it. */
export const privacyPreview = (s: FaqSettings): string => s.privacy_notice.replace(/\{months\}/g, String(s.retention_months));

export interface WordLists { stopwords: string[]; urgent: { phrase: string; language: string }[]; staff: { phrase: string; language: string }[] }

/** "word one, word two" lines → a clean list of ignored words (lower case, no repeats). */
export function parseWordList(text: string): string[] {
  const out: string[] = [];
  for (const piece of text.split(/[,\n]/)) {
    const w = piece.trim().toLowerCase();
    if (w && w.length <= 40 && !out.includes(w)) out.push(w);
  }
  return out;
}

/** The change log line for the screen. */
export const ACTIVITY_LABEL: Record<string, string> = { topic: "Topics", settings: "Settings", words: "Word lists", import: "Import", faq: "FAQs" };

export function shortDate(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}
export function shortDateTime(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleString(undefined, { year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}
