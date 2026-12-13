// ─────────────────────────────────────────────────────────────
// src/app/components/ToolHeader.tsx
// The top of a staff tool page, the same in every tool (first used by the Scholar Helpdesk):
//   title row (icon, title, a small "i" with the explanation, the main button at the right) -> view switch -> warning bar -> tabs ("All" first).
// All of it stays frozen while the page scrolls (wider screens). Search and filters go below it, in the page, unless a page puts them beside its tabs (SDP Checklist).
// A section inside the page that owns its own choices puts them into the frozen part with <ToolHeaderTabs>, <ToolHeaderBesideViews>, <ToolHeaderByChosenView> and <ToolHeaderAction>.
// A table that wants its own header frozen under all this sticks to top: var(--tool-frozen-bottom) (1px of overlap hides the seam).
// ─────────────────────────────────────────────────────────────
import { createContext, Fragment, useContext, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Info } from "lucide-react";

const Slots = createContext<{ action: HTMLElement | null; tabs: HTMLElement | null; besideViews: HTMLElement | null; byChosenView: HTMLElement | null } | null>(null);

export interface ToolView<T extends string> { key: T; label: string; icon: ReactNode }

interface ToolPageProps<T extends string> {
  title: string;
  icon: ReactNode;
  /** Behind the "i" beside the title. */
  about: ReactNode;
  aboutLabel?: string;
  /** Used for the ids of this page's parts, e.g. "helpdesk". */
  id: string;
  action?: ReactNode;
  views?: ToolView<T>[];
  view?: T;
  onView?: (view: T) => void;
  viewsLabel?: string;
  /** Frozen too, under the view switch: a warning bar, the page's tabs. */
  top?: ReactNode;
  className?: string;
  children: ReactNode;
}

export function ToolPage<T extends string>({ title, icon, about, aboutLabel = `About ${title}`, id, action, views, view, onView, viewsLabel = `${title} view`, top, className = "", children }: ToolPageProps<T>) {
  const [infoOpen, setInfoOpen] = useState(false);
  const infoBox = useRef<HTMLDivElement>(null);
  const [stickTop, setStickTop] = useState(64);
  const [gap, setGap] = useState(0);
  const page = useRef<HTMLDivElement>(null);
  const [actionSlot, setActionSlot] = useState<HTMLElement | null>(null);
  const [tabsSlot, setTabsSlot] = useState<HTMLElement | null>(null);
  const [besideViewsSlot, setBesideViewsSlot] = useState<HTMLElement | null>(null);
  const [byChosenViewSlot, setByChosenViewSlot] = useState<HTMLElement | null>(null);
  const frozen = useRef<HTMLDivElement>(null);
  const [frozenHeight, setFrozenHeight] = useState(0);

  // The frozen block sits right under the portal's fixed top bar, whose height changes with the screen size, so it is measured (one pixel of overlap hides any seam).
  // The page itself starts a little lower than that bar. The block is pulled up over this gap (and padded by as much, so it looks the same): it is then already in its
  // frozen place before any scrolling, and does not move at all.
  useLayoutEffect(() => {
    const measure = () => {
      const h = document.querySelector("header")?.getBoundingClientRect().bottom;
      if (!h || h <= 0) return;
      const top = Math.max(0, Math.floor(h) - 1);
      setStickTop(top);
      const box = page.current?.getBoundingClientRect();
      if (box && box.width > 0) {                                                       // width 0 = another tool is on screen
        setGap(Math.max(0, box.top + window.scrollY - top));
        setFrozenHeight(frozen.current?.getBoundingClientRect().height ?? 0);
      }
    };
    measure(); window.addEventListener("resize", measure);
    const watch = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    if (page.current) watch?.observe(page.current);
    if (frozen.current) watch?.observe(frozen.current, { box: "border-box" });
    return () => { window.removeEventListener("resize", measure); watch?.disconnect(); };
  }, []);

  // The little "i" next to the title: a click opens the explanation; a click anywhere else, or Escape, closes it.
  useEffect(() => {
    if (!infoOpen) return;
    const away = (e: MouseEvent) => { if (!infoBox.current?.contains(e.target as Node)) setInfoOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setInfoOpen(false); };
    document.addEventListener("mousedown", away); document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc); };
  }, [infoOpen]);

  return (
    <div ref={page} data-tool-page className={`flow-root ${className}`} style={{ "--tool-frozen-bottom": `${Math.floor(stickTop + frozenHeight) - 1}px` } as CSSProperties}>
      <div ref={frozen} className="z-30 -mx-4 flow-root bg-background px-4 before:pointer-events-none before:absolute before:inset-y-0 before:left-full before:w-[var(--tool-wide-extra,0px)] before:bg-background before:content-[''] md:sticky" style={{ top: stickTop, marginTop: -gap, paddingTop: 12 + gap }} data-testid={`${id}-frozen-top`}>
        {/* On a narrow screen the main button drops under the title instead of squeezing it. */}
        <div className="mb-3 flex min-h-10 flex-wrap items-center gap-2">
          <div className="relative flex min-w-0 items-center gap-2" ref={infoBox}>
            <h1 className="flex items-center gap-2 text-xl font-bold text-foreground">{icon} {title}</h1>
            <button type="button" aria-label={aboutLabel} aria-expanded={infoOpen} aria-controls={`${id}-info`} title={aboutLabel} onClick={() => setInfoOpen(o => !o)}
              className="rounded-full p-1 text-muted-foreground hover:bg-muted hover:text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"><Info size={16} /></button>
            {infoOpen && (
              <div id={`${id}-info`} role="note" className="absolute left-0 top-full z-40 mt-1 max-h-[60vh] w-80 max-w-[calc(100vw-2rem)] overflow-y-auto rounded-lg border border-border bg-white p-3 text-[13px] leading-relaxed text-foreground shadow-lg">
                {about}
              </div>
            )}
          </div>
          {action}
          <div ref={setActionSlot} className="contents" />
        </div>

        {views && views.length > 0 && (
          <div className="mb-4 flex flex-wrap items-center justify-between gap-x-5 gap-y-2">
            <div className="inline-flex max-w-full flex-wrap rounded-lg border border-border bg-white p-0.5" role="group" aria-label={viewsLabel}>
              {views.map(v => (
                <Fragment key={v.key}>
                  <button type="button" aria-pressed={view === v.key} onClick={() => onView?.(v.key)}
                    className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-[13px] font-semibold ${view === v.key ? "bg-primary text-primary-foreground" : "text-foreground hover:bg-muted"}`}>{v.icon} {v.label}</button>
                  {view === v.key && <span ref={setByChosenViewSlot} className="contents" />}
                </Fragment>
              ))}
            </div>
            <div ref={setBesideViewsSlot} className="contents" />
          </div>
        )}

        {top}
        <div ref={setTabsSlot} />
      </div>
      <Slots.Provider value={{ action: actionSlot, tabs: tabsSlot, besideViews: besideViewsSlot, byChosenView: byChosenViewSlot }}>{children}</Slots.Provider>
    </div>
  );
}

export interface ToolTab<T extends string> { key: T; label: ReactNode; /** A red number: items that need attention. Hidden when 0. */ badge?: number }

/** The underlined tabs. Put "All" first. `children` (a filter, a search box) sit on the same line, to the right. */
export function ToolTabs<T extends string>({ tabs, value, onChange, label, children }: { tabs: ToolTab<T>[]; value: T; onChange: (tab: T) => void; label: string; children?: ReactNode }) {
  const buttons = tabs.map(t => (
    <button key={t.key} type="button" role="tab" aria-selected={value === t.key} onClick={() => onChange(t.key)}
      className={`flex shrink-0 items-center gap-2 whitespace-nowrap border-b-2 px-3 py-2.5 text-[13.5px] font-bold transition-colors ${value === t.key ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"}`}>
      {t.label}
      {(t.badge ?? 0) > 0 && <span className="rounded-full bg-red-600 px-1.5 text-[11px] font-bold text-white">{t.badge}</span>}
    </button>
  ));
  const list = (extra: string) => <div className={`flex gap-1 overflow-x-auto ${extra}`} role="tablist" aria-label={label}>{buttons}</div>;
  if (!children) return list("w-full border-b border-border");
  return (
    <div className="flex w-full flex-wrap items-end gap-x-4 border-b border-border">
      {list("min-w-0 max-w-full")}
      {children}
    </div>
  );
}

/** Puts its content in the frozen part of the surrounding ToolPage (where it is written, when there is none). */
export function ToolHeaderTabs({ children }: { children: ReactNode }) {
  const slots = useContext(Slots);
  if (!slots) return <>{children}</>;
  return slots.tabs ? createPortal(children, slots.tabs) : null;
}

/** Puts its content on the line of the view switch, to the right. */
export function ToolHeaderBesideViews({ children }: { children: ReactNode }) {
  const slots = useContext(Slots);
  if (!slots) return <>{children}</>;
  return slots.besideViews ? createPortal(children, slots.besideViews) : null;
}

/** Puts something small (an announcement circle) right beside the button of the view being shown. */
export function ToolHeaderByChosenView({ children }: { children: ReactNode }) {
  const slots = useContext(Slots);
  if (!slots) return <>{children}</>;
  return slots.byChosenView ? createPortal(children, slots.byChosenView) : null;
}

/** Puts a button at the right of the title of the surrounding ToolPage. */
export function ToolHeaderAction({ children }: { children: ReactNode }) {
  const slots = useContext(Slots);
  if (!slots) return <>{children}</>;
  return slots.action ? createPortal(<div className="ml-auto shrink-0">{children}</div>, slots.action) : null;
}
