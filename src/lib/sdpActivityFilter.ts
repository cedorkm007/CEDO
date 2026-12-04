// ─────────────────────────────────────────────────────────────
// src/lib/sdpActivityFilter.ts
// Scholars' Portal > SDP: the plain rules of the search box and the filters above the list of SDP activities. No React / Supabase, so tests can run it alone.
// ─────────────────────────────────────────────────────────────

export type SdpStatusFilter = "all" | "attended" | "not_attended" | "upcoming" | "ended";
export interface SdpActivityFilters { search: string; category: string; status: SdpStatusFilter }
export const EMPTY_SDP_FILTERS: SdpActivityFilters = { search: "", category: "all", status: "all" };
export const SDP_STATUS_OPTIONS: { key: SdpStatusFilter; label: string }[] = [
  { key: "all", label: "All activities" }, { key: "upcoming", label: "Upcoming" }, { key: "ended", label: "Ended" }, { key: "attended", label: "Attended" }, { key: "not_attended", label: "Not attended yet" },
];
/** The category value of an activity that has no category ("General"). */
export const SDP_NO_CATEGORY = "none";

export const sdpFiltersActive = (f: SdpActivityFilters): boolean => f.search.trim() !== "" || f.category !== "all" || f.status !== "all";

interface Filterable { id: string; name: string; organization?: string | null; venue?: string | null; category: string | null; subCategoryLabel?: string }

/** Does one activity pass the search and the two filters? `categoryLabel` is the words shown on its card (so searching "formation" finds it). */
export function activityMatches(act: Filterable, f: SdpActivityFilters, ctx: { attended: ReadonlySet<string>; ended: boolean; categoryLabel: string }): boolean {
  if (f.category !== "all" && (act.category ?? SDP_NO_CATEGORY) !== f.category) return false;
  if (f.status === "attended" && !ctx.attended.has(act.id)) return false;
  if (f.status === "not_attended" && ctx.attended.has(act.id)) return false;
  if (f.status === "upcoming" && ctx.ended) return false;
  if (f.status === "ended" && !ctx.ended) return false;
  const q = f.search.trim().toLowerCase();
  if (q === "") return true;
  return [act.name, act.organization, act.venue, ctx.categoryLabel, act.subCategoryLabel].some(t => (t ?? "").toLowerCase().includes(q));
}
