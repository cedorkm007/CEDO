// The plain rules of "chats started by staff" (individual and group): the filters, their wording, the checks before sending. No database, no screen.
// The filters are the ones of Scholar Management Tools > Scholars > Scholars Information, with the same meaning (the database repeats them in supabase_migration_helpdesk_group_chats.sql).

export type EmptyKey = "yearLevel" | "school" | "barangay" | "course" | "civilStatus" | "contactNo";
export const EMPTY_FIELD_OPTIONS: { key: EmptyKey; label: string }[] = [
  { key: "yearLevel", label: "Year Level" }, { key: "school", label: "School" }, { key: "barangay", label: "Barangay" },
  { key: "course", label: "Program" }, { key: "civilStatus", label: "Civil Status" }, { key: "contactNo", label: "Contact Number" },
];

/** What the staff member typed or chose (everything as text, like the form). */
export interface OutreachFilters {
  name: string; barangay: string; course: string; school: string; yearLevel: string; status: string;
  fatherName: string; motherName: string; contactEmail: string; ageMin: string; ageMax: string; emptyFields: EmptyKey[];
}
export const NO_FILTERS: OutreachFilters = { name: "", barangay: "", course: "", school: "", yearLevel: "", status: "", fatherName: "", motherName: "", contactEmail: "", ageMin: "", ageMax: "", emptyFields: [] };

const toAge = (v: string): number | undefined => { const t = v.trim(); return /^\d{1,3}$/.test(t) ? Number(t) : undefined; };

/** The filters as the database receives them: only what was filled in. */
export function filtersToJson(f: OutreachFilters): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of ["name", "barangay", "course", "school", "yearLevel", "status", "fatherName", "motherName", "contactEmail"] as const) { const t = f[k].trim(); if (t) out[k] = t; }
  const a = toAge(f.ageMin), b = toAge(f.ageMax);
  if (a !== undefined) out.ageMin = a;
  if (b !== undefined) out.ageMax = b;
  if (f.emptyFields.length) out.emptyFields = [...f.emptyFields];
  return out;
}

/** One line in words, the same wording as the Scholars Information export ("Barangay = Carmen; Year Level = 1st Year"). It is kept with the group as a record of how it was chosen. */
export function describeFilters(f: OutreachFilters): string {
  const j = filtersToJson(f), parts: string[] = [];
  if (j.name) parts.push(`Name contains "${j.name}"`);
  if (j.barangay) parts.push(`Barangay = ${j.barangay}`);
  if (j.course) parts.push(`Program contains "${j.course}"`);
  if (j.school) parts.push(`School contains "${j.school}"`);
  if (j.yearLevel) parts.push(`Year Level = ${j.yearLevel}`);
  if (j.status) parts.push(`Scholarship Status = ${j.status}`);
  if (j.fatherName) parts.push(`Father's Name contains "${j.fatherName}"`);
  if (j.motherName) parts.push(`Mother's Name contains "${j.motherName}"`);
  if (j.contactEmail) parts.push(`Email contains "${j.contactEmail}"`);
  if (j.ageMin !== undefined && j.ageMax !== undefined) parts.push(`Age ${j.ageMin}–${j.ageMax}`);
  else if (j.ageMin !== undefined) parts.push(`Age ≥ ${j.ageMin}`);
  else if (j.ageMax !== undefined) parts.push(`Age ≤ ${j.ageMax}`);
  if (f.emptyFields.length) parts.push(`Missing any of: ${f.emptyFields.map(k => EMPTY_FIELD_OPTIONS.find(o => o.key === k)?.label ?? k).join(", ")}`);
  return parts.length ? parts.join("; ") : "No filter (all scholars who are not Removed)";
}

export const MAX_GROUP = 500;
export const MAX_TEXT = 2000;

/** What is wrong before a group can be sent (empty text = fine). `count` is what the last check found, or null when the filters changed since. */
export function groupProblem(title: string, text: string, count: number | null, groupsLeft: number | null): string {
  const t = title.trim();
  if (t.length < 3) return "Give the group a name of at least 3 letters (the scholars see it).";
  if (t.length > 120) return "The group name is too long (120 letters at most).";
  if (count === null) return "Press “Check who will receive it” first, so you see how many scholars are in the group.";
  if (count === 0) return "No scholar matches these filters.";
  if (count > MAX_GROUP) return `These filters match ${count} scholars. A group can have ${MAX_GROUP} at most: narrow the filters.`;
  if (groupsLeft !== null && groupsLeft <= 0) return "You have already started 3 group chats today. Try again tomorrow.";
  if (!text.trim()) return "Write the first message.";
  if (text.length > MAX_TEXT) return `The message is too long (${MAX_TEXT} letters at most).`;
  return "";
}

export function individualProblem(scholar: string, text: string): string {
  if (!scholar) return "Choose the scholar first.";
  if (!text.trim()) return "Write the message.";
  if (text.length > MAX_TEXT) return `The message is too long (${MAX_TEXT} letters at most).`;
  return "";
}

/** The little centre lines of a thread ("group_created", "removed:Ana C."). */
export function systemLine(body: string): string {
  if (body === "group_created") return "The group was started.";
  if (body === "closed") return "The chat was closed.";
  if (body === "reopened") return "The chat was opened again.";
  if (body.startsWith("removed:")) return `${body.slice(8) || "A scholar"} was removed from the group by staff.`;
  if (body.startsWith("left:")) return `${body.slice(5) || "A scholar"} left the group.`;
  return body;
}
