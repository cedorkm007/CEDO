/**
 * Every "tool tag" a CEDO staff account can be assigned. A tag gates
 * visibility of one nav item/tab — it.admin1 assigns tags to staff
 * accounts (Staff Accounts page), and a staff member only sees a tool
 * once their account has been tagged for it.
 *
 * To add a new gated tab in the future:
 *   1. Add its tag here.
 *   2. In App.tsx, check `currentUser.tags.includes("your_new_key")`
 *      wherever that tab's nav item and page are rendered.
 * That's it — it.admin1 can then grant it to whichever accounts need it
 * from the Staff Accounts page, no other code changes required.
 */
export interface StaffToolTag {
  key: string;
  label: string;
  description: string;
}

export const STAFF_TOOL_TAGS: StaffToolTag[] = [
  {
    key: "scholar_management",
    label: "Scholar Management Tools",
    description: "Scholar accounts, formation activities, and account history.",
  },
  {
    key: "quest_management",
    label: "Quest Management Tools",
    description: "Question bank and quest score monitoring.",
  },
  {
    key: "sdp_monitoring",
    label: "SDP Monitoring",
    description: "Review and approve scholars' SDP activity proposals — needed for scholarship renewal tracking.",
  },
  {
    key: "scholars_formation",
    label: "Scholars' Formation Tools",
    description: "Tag scholars with leadership positions across School-based, Community-based, and VIP organizations, and open Formation Activities (which also needs Scholar Management Tools).",
  },
  {
    key: "forms_management",
    label: "Forms Management",
    description: "Upload and manage the PDFs/flipbooks scholars see under Forms and Services → Forms, including unlock conditions.",
  },
  {
    key: "kauban_content",
    label: "Kauban Content Management",
    description: "Add sign words and quick phrases, and upload/compress the sign-language videos for the Kauban app.",
  },
  {
    key: "sdp_reconsideration_approver",
    label: "SDP Reconsideration Approver",
    description: "Approve or deny scholars' requests for SDP reconsideration (a scholar who lacks SDP credits asks, with the renewal application, to be treated as complied; the lacking credits are added to the next semester). it.admin1 can always decide; this tag appoints someone else.",
  },
  {
    key: "renewal_documents_approver",
    label: "Renewal Documents Approver",
    description: "Approve or return the study plan, the letter from the dean and the clearance that scholars send for their renewal, in Scholar Renewal > Documents. The renewal evaluator can see these documents but can no longer approve them, so give this tag to at least one account.",
  },
  {
    key: "scholar_grades_approver",
    label: "Grades Approver",
    description: "Approve or return the grades that scholars enter themselves during renewal (with their screenshots) while their school has not uploaded the grades yet. The renewal evaluator can only read them.",
  },
  {
    key: "renewal_scholar_tagger",
    label: "Renewal Scholar Tagging",
    description: "Tag scholars (one by Scholar ID, or many at once) for automatic renewal, in Scholar Renewal > Scholar tagging: a tagged scholar who applies is renewed automatically once their grades and SDP are approved. This account sees only that tab.",
  },
  {
    key: "scholarship_program_info",
    label: "Scholarship Program Information",
    description: "Birds-eye statistics on the scholarship program — counts by status, barangay, school, year level, and program, with per-scholar profile exports.",
  },
  {
    key: "research_project_monitoring",
    label: "Research Project Monitoring",
    description: "Monitor research projects, build surveys for SDP/Formation activities, and review survey results.",
  },
  {
    key: "financial_assistance",
    label: "Financial Assistance",
    description: "Monitor Financial Assistance applicants — separate from Mainstream Scholars, no portal account, tracked per academic period.",
  },
  {
    key: "scholar_counseling",
    label: "Scholar Consultation Tool",
    description: "Monitor scholars' scholarship status and log consultation visits (Daily Records).",
  },
  {
    key: "sead_division_head",
    label: "SEAD Division Head (Referral Approvals)",
    description: "Receives notifications to approve or reconsider Scholar Consultation referrals forwarded by consultation staff, and decides Scholar Renewal cases (Approve Probationary, Removed, Reconsidered) in the Scholar Renewal tool.",
  },
  {
    key: "scholars_grades_monitoring",
    label: "Scholars' Grades Monitoring",
    description: "Monitor scholars' grade-completion rates by school and program, and drill into individual grades and GWA.",
  },
  {
    key: "storage_tool",
    label: "Storage Tool",
    description: "A personal, private file storage (folders, upload, preview, download) with sharing for upload.",
  },
  {
    key: "bridging_admin",
    label: "Bridging Administrator",
    description: "Runs the Kagay-anon Bridging Application (/bridging/admin): question bank and schedules, schools, teacher approval, student and teacher accounts, announcements and its privacy settings. The person signs in there with this staff account.",
  },
  {
    key: "faq_admin",
    label: "FAQ Manager",
    description: "Writes and keeps the answers (FAQs) that scholars get in the portal chat: topics, FAQs in English, Filipino and Bisaya, keywords, search testing, import/export, and the chat's settings and word lists. Cannot see any scholar's conversation.",
  },
  {
    key: "scholar_helpdesk",
    label: "Scholar Helpdesk",
    description: "Answers the chats that the scholars' assistant forwards to staff: queue, replies, internal notes, hand-over to a colleague, quick replies. Sees a scholar's details only for a chat that was forwarded. Cannot edit FAQs.",
  },
  {
    key: "scholar_renewal_evaluator",
    label: "Scholar Renewal Evaluator",
    description: "Opens renewal windows, reviews renewal applications, accepts or declines late ones, confirms every renewal, and decides INC cases after the deadline.",
  },
];

/** The words of the bell notice a staff member gets when IT adds tool tags to their account (see Staff Accounts). Null when none of the keys is a known tool. */
export function tagsAddedNotice(addedKeys: string[]): { title: string; message: string } | null {
  const labels = addedKeys.map(k => STAFF_TOOL_TAGS.find(t => t.key === k)?.label).filter((l): l is string => !!l);
  if (labels.length === 0) return null;
  return {
    title: labels.length === 1 ? `You can now use ${labels[0]}` : "You have new tools",
    message: `IT added ${labels.join(", ")} to your account. ${labels.length === 1 ? "It is" : "They are"} now in your menu on the left; if you do not see ${labels.length === 1 ? "it" : "them"} yet, refresh the page.`,
  };
}
