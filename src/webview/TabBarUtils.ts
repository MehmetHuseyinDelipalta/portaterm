// src/webview/TabBarUtils.ts — Tab bar rendering utility
//
// Extracted for testability. Pure DOM rendering function with dependency injection.
// See: docs/design/flow-multi-tab.md#Data-Routing-Architecture

import { tabColorCss, toTabColor } from "../shared/tabAppearance";
import { stripDecorations } from "../shared/titleDecorations";
import { getAllSessionIds, type SplitNode } from "./SplitModel";
import { ContextMenuShell } from "./shared/contextMenuShell";
import { type PaneAgentAttention, strongestAttention, type TerminalInstance } from "./state/WebviewStateStore";
import { tabIconSvg } from "./tabIcons";
import { attachTooltip, attachTooltipDelegate, TOOLTIP_ATTR } from "./ui/Tooltip";
import { getAgentIcon } from "./vault/agentIcons";
import { ICON_BRANCH } from "./worktree/worktreeIcons";

/** Minimal terminal info needed for tab bar rendering. */
const scopeTooltipDisposers = new WeakMap<HTMLElement, () => void>();
const scopeResizeObservers = new WeakMap<HTMLElement, ResizeObserver>();

type ScopeDensity = "full" | "kind" | "icon";

export function chooseScopeDensity(
  availableWidth: number,
  widths: { full: number; kind: number; icon: number },
): ScopeDensity {
  if (availableWidth >= widths.full) {
    return "full";
  }
  if (availableWidth >= widths.kind) {
    return "kind";
  }
  return "icon";
}

function syncScopeDensity(tabBarEl: HTMLElement): void {
  const scope = tabBarEl.querySelector<HTMLElement>(":scope > .tab-scope");
  if (!scope) {
    return;
  }
  // JSDOM and detached callers have no layout. Full is the honest fallback;
  // the browser re-runs this through ResizeObserver once a real width exists.
  if (tabBarEl.clientWidth <= 0) {
    scope.dataset.density = "full";
    return;
  }
  const occupied = Array.from(tabBarEl.children)
    .filter((child) => child !== scope)
    .reduce((total, child) => total + (child as HTMLElement).offsetWidth, 0);
  const available = Math.max(0, tabBarEl.clientWidth - occupied);
  const closeReserve = 0;
  const measure = (density: ScopeDensity): number => {
    scope.dataset.density = density;
    return scope.scrollWidth + closeReserve;
  };
  const widths = {
    full: measure("full"),
    kind: measure("kind"),
    icon: measure("icon"),
  };
  scope.dataset.density = chooseScopeDensity(available, widths);
}

function observeScopeDensity(tabBarEl: HTMLElement): void {
  if (scopeResizeObservers.has(tabBarEl) || typeof ResizeObserver === "undefined") {
    return;
  }
  const observer = new ResizeObserver(() => {
    syncAgentLauncherMode(tabBarEl);
    syncScopeDensity(tabBarEl);
    syncTabOverflow(tabBarEl);
  });
  observer.observe(tabBarEl);
  scopeResizeObservers.set(tabBarEl, observer);
}

// ─── Agent launchers: start a fresh agent session beside "+" ───

/**
 * Below this bar width, two or more launchers fold into one `▾` menu. A lone
 * launcher never folds: the menu button would take the same room and cost a
 * second click.
 */
export const AGENT_MENU_BELOW_WIDTH = 360;

export type AgentLauncherMode = "icons" | "menu";

export function chooseAgentLauncherMode(barWidth: number, agentCount: number): AgentLauncherMode {
  // No layout (JSDOM, a hidden view) is not a narrow bar: icons are the honest
  // fallback, and the ResizeObserver re-decides once a real width exists.
  if (agentCount < 2 || barWidth <= 0) {
    return "icons";
  }
  return barWidth < AGENT_MENU_BELOW_WIDTH ? "menu" : "icons";
}

/** The one menu per bar the `▾` opens; kept so a re-render can close it. */
const agentLauncherMenus = new WeakMap<HTMLElement, ContextMenuShell>();
/** `▾` buttons pressed while their menu was showing — see `openAgentLauncherMenu`. */
const menuOpenAtPress = new WeakSet<HTMLElement>();

const CHEVRON_DOWN_ICON =
  '<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" ' +
  'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6.25 8 10.25 12 6.25"/></svg>';

function agentLaunchLabel(agentId: string): string {
  return `New ${getAgentIcon(agentId)?.displayName ?? agentId} session`;
}

function syncAgentLauncherMode(tabBarEl: HTMLElement): void {
  const group = tabBarEl.querySelector<HTMLElement>(":scope > .tab-agent-launchers");
  if (!group) {
    return;
  }
  const count = group.querySelectorAll(".tab-agent-start").length;
  const mode = chooseAgentLauncherMode(tabBarEl.clientWidth, count);
  if (group.dataset.mode !== mode) {
    group.dataset.mode = mode;
    // A menu opened in the other mode belongs to a button that just hid.
    agentLauncherMenus.get(tabBarEl)?.close();
  }
}

function openAgentLauncherMenu(
  tabBarEl: HTMLElement,
  menuBtn: HTMLButtonElement,
  agents: readonly string[],
  onStart: (agentId: string) => void,
): void {
  // A press on `▾` while its menu is open is a request to close it. The menu's
  // own outside-press listener has already closed it by the time this click
  // lands, so the press records what was showing and the click honours that.
  if (menuOpenAtPress.delete(menuBtn)) {
    return;
  }
  let menu = agentLauncherMenus.get(tabBarEl);
  if (!menu) {
    menu = new ContextMenuShell(document.body);
    agentLauncherMenus.set(tabBarEl, menu);
  }
  // Anchored under the button rather than at the pointer: Enter and Space
  // click it too, and a keyboard click carries no pointer position.
  const rect = menuBtn.getBoundingClientRect();
  const anchor = new MouseEvent("click", { clientX: rect.left, clientY: rect.bottom });
  menu.open(
    agents.map((agentId) => ({
      label: agentLaunchLabel(agentId),
      icon: getAgentIcon(agentId)?.svg ?? "",
      act: () => onStart(agentId),
    })),
    anchor,
    menuBtn,
  );
}

/**
 * Draw one launcher per agent this surface can start, or return none when there
 * is none — the caller then places no group, and its sweep of unplaced children
 * removes an old one. Absent rather than hidden when unused, like the overflow
 * mark, so a surface with no agent installed keeps exactly the bar it had.
 */
function syncAgentLaunchers(tabBarEl: HTMLElement, launchers: AgentLaunchers | undefined): HTMLElement | undefined {
  let group = tabBarEl.querySelector<HTMLDivElement>(":scope > .tab-agent-launchers") ?? undefined;
  // Only agents with a known icon: the id reaches a class name and the markup
  // comes from the closed icon map, never from the id itself.
  const agents = (launchers?.agents ?? []).filter((agentId) => getAgentIcon(agentId) !== undefined);
  if (!launchers || agents.length === 0) {
    agentLauncherMenus.get(tabBarEl)?.close();
    return undefined;
  }
  if (!group) {
    group = document.createElement("div");
    group.className = "tab-agent-launchers";
    group.setAttribute("role", "group");
    group.setAttribute("aria-label", "Start an agent");
  }
  const signature = agents.join("\n");
  if (group.dataset.agents !== signature) {
    agentLauncherMenus.get(tabBarEl)?.close();
    const buttons = agents.map((agentId) => {
      const icon = getAgentIcon(agentId);
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `tab-agent-start tab-agent-start--${icon?.accent ?? ""}`;
      btn.dataset.agent = agentId;
      btn.innerHTML = icon?.svg ?? "";
      const label = agentLaunchLabel(agentId);
      btn.title = label;
      btn.setAttribute("aria-label", label);
      return btn;
    });
    const menuBtn = document.createElement("button");
    menuBtn.type = "button";
    menuBtn.className = "tab-agent-menu";
    menuBtn.innerHTML = CHEVRON_DOWN_ICON;
    menuBtn.title = "Start an agent";
    menuBtn.setAttribute("aria-label", "Start an agent");
    menuBtn.setAttribute("aria-haspopup", "menu");
    group.replaceChildren(...buttons, menuBtn);
    group.dataset.agents = signature;
  }
  // Rebound every render: the handler closes over this render's target, which
  // moves with the scope and the active tab while the buttons stay put.
  const { onStart } = launchers;
  for (const btn of Array.from(group.querySelectorAll<HTMLButtonElement>(".tab-agent-start"))) {
    const agentId = btn.dataset.agent ?? "";
    btn.onclick = () => onStart(agentId);
  }
  const menuBtn = group.querySelector<HTMLButtonElement>(".tab-agent-menu");
  if (menuBtn) {
    menuBtn.onmousedown = () => {
      // Set or cleared on every press, so a press that never became a click
      // cannot swallow the next one.
      if (agentLauncherMenus.get(tabBarEl)?.isOpen()) {
        menuOpenAtPress.add(menuBtn);
      } else {
        menuOpenAtPress.delete(menuBtn);
      }
    };
    menuBtn.onclick = () => openAgentLauncherMenu(tabBarEl, menuBtn, agents, onStart);
  }
  return group;
}

// ─── Overflow: keep the active tab on screen, count what is past the edge ───

/** The active tab id the bar last scrolled into view, per bar. */
const revealedActiveTab = new WeakMap<HTMLElement, string | null>();
const overflowScrollListeners = new WeakSet<HTMLElement>();

/**
 * How many tabs end past the visible right edge, `reserve` px of which is
 * covered by the sticky controls. A tab cut off part-way counts: its name is
 * what the user cannot read.
 */
export function countTabsPastRightEdge(tabRights: readonly number[], visibleWidth: number, reserve: number): number {
  const edge = visibleWidth - reserve;
  return tabRights.filter((right) => right > edge + 1).length;
}

function prefersReducedMotion(): boolean {
  return typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** Width the sticky right-edge controls (overflow count, scope chip) cover over the tabs. */
function stickyReserve(tabBarEl: HTMLElement): number {
  const chip = tabBarEl.querySelector<HTMLElement>(":scope > .tab-scope");
  const overflow = tabBarEl.querySelector<HTMLElement>(":scope > .tab-overflow");
  return (chip?.offsetWidth ?? 0) + (overflow && !overflow.hidden ? overflow.offsetWidth : 0);
}

/**
 * Scroll the bar just enough that `tab` is fully visible beside the sticky
 * controls. Done by hand rather than `scrollIntoView`, which would also scroll
 * the `overflow: hidden` ancestors and shove the whole layout sideways.
 */
function scrollTabIntoView(tabBarEl: HTMLElement, tab: HTMLElement): void {
  if (tabBarEl.clientWidth <= 0) {
    return;
  }
  const barLeft = tabBarEl.getBoundingClientRect().left;
  const rect = tab.getBoundingClientRect();
  const left = rect.left - barLeft;
  const right = rect.right - barLeft;
  const visibleWidth = tabBarEl.clientWidth - stickyReserve(tabBarEl);
  let delta = 0;
  if (left < 0) {
    delta = left;
  } else if (right > visibleWidth) {
    // A tab wider than the visible strip keeps its start (status + name) in view.
    delta = Math.min(right - visibleWidth, left);
  }
  if (delta === 0) {
    return;
  }
  const target = tabBarEl.scrollLeft + delta;
  if (typeof tabBarEl.scrollTo === "function") {
    tabBarEl.scrollTo({ left: target, behavior: prefersReducedMotion() ? "auto" : "smooth" });
  } else {
    tabBarEl.scrollLeft = target;
  }
}

/**
 * Bring the active tab into view. `renderTabBar` does this on its own whenever
 * the active tab changes; callers use it when a pane was brought forward on
 * purpose (a vault resume, a worktree row) and the tab may already have been the
 * active one, scrolled out of sight.
 */
export function revealActiveTab(tabBarEl: HTMLElement): void {
  const active = tabBarEl.querySelector<HTMLElement>(":scope > .tab-item.active");
  if (active) {
    scrollTabIntoView(tabBarEl, active);
  }
}

/**
 * Bring the tab `tabId` into view. For a tab that moved without the active tab
 * changing — pinning or unpinning re-sorts it to the other end of the strip.
 */
export function revealTab(tabBarEl: HTMLElement, tabId: string): void {
  const tab = Array.from(tabBarEl.querySelectorAll<HTMLElement>(":scope > .tab-item")).find(
    (el) => el.dataset.tabId === tabId,
  );
  if (tab) {
    scrollTabIntoView(tabBarEl, tab);
  }
}

/**
 * Draw the `+N` mark for tabs past the right edge, or remove it when there are
 * none. Absent rather than hidden when unused, so the bar's child list is only
 * tabs, `+` and the scope chip on a surface that fits.
 */
function syncTabOverflow(tabBarEl: HTMLElement): void {
  let mark = tabBarEl.querySelector<HTMLButtonElement>(":scope > .tab-overflow") ?? undefined;
  // JSDOM and detached callers have no layout, so nothing can be past an edge.
  if (tabBarEl.clientWidth <= 0) {
    mark?.remove();
    return;
  }
  const chip = tabBarEl.querySelector<HTMLElement>(":scope > .tab-scope");
  const chipWidth = chip?.offsetWidth ?? 0;
  const barLeft = tabBarEl.getBoundingClientRect().left;
  const tabs = Array.from(tabBarEl.querySelectorAll<HTMLElement>(":scope > .tab-item"));
  const rights = tabs.map((tab) => tab.getBoundingClientRect().right - barLeft);
  if (countTabsPastRightEdge(rights, tabBarEl.clientWidth, chipWidth) === 0) {
    mark?.remove();
    return;
  }
  if (!mark) {
    mark = document.createElement("button");
    mark.type = "button";
    mark.className = "tab-overflow";
    mark.addEventListener("click", () => {
      // Reveal the first tab past the edge; the next click reveals the one after.
      const reserve = stickyReserve(tabBarEl);
      const left = tabBarEl.getBoundingClientRect().left;
      const next = Array.from(tabBarEl.querySelectorAll<HTMLElement>(":scope > .tab-item")).find(
        (tab) => tab.getBoundingClientRect().right - left > tabBarEl.clientWidth - reserve + 1,
      );
      if (next) {
        scrollTabIntoView(tabBarEl, next);
      }
    });
    tabBarEl.insertBefore(mark, chip);
  }
  mark.style.right = `${chipWidth}px`;
  // Measured with the mark in place: it covers tabs too, and its own width
  // depends on the digits it shows.
  mark.textContent = `+${countTabsPastRightEdge(rights, tabBarEl.clientWidth, chipWidth)}`;
  const edge = tabBarEl.clientWidth - chipWidth - mark.offsetWidth;
  const hidden = tabs.filter((_tab, i) => (rights[i] ?? 0) > edge + 1);
  mark.textContent = `+${hidden.length}`;
  const waiting = hidden.some((tab) => tab.dataset.status === "waiting" || tab.dataset.status === "question");
  mark.classList.toggle("tab-overflow-waiting", waiting);
  const noun = hidden.length === 1 ? "tab" : "tabs";
  const label = `${hidden.length} more ${noun} to the right${waiting ? ", one needs you" : ""}`;
  mark.title = label;
  mark.setAttribute("aria-label", label);
}

function observeTabOverflow(tabBarEl: HTMLElement): void {
  if (overflowScrollListeners.has(tabBarEl)) {
    return;
  }
  tabBarEl.addEventListener("scroll", () => syncTabOverflow(tabBarEl), { passive: true });
  overflowScrollListeners.add(tabBarEl);
}

// ─── Tab hints: the full name of a tab whose name is cut ───

const hintedTabBars = new WeakSet<HTMLElement>();

/**
 * Whether part of the tab's name is off screen: shortened by the tab's maximum
 * width, or past either edge of the bar's visible strip.
 */
function isTabNameCut(tabBarEl: HTMLElement, tab: HTMLElement): boolean {
  const name = tab.querySelector<HTMLElement>(".tab-name");
  if (!name) {
    return false;
  }
  if (name.scrollWidth > name.clientWidth) {
    return true;
  }
  const barLeft = tabBarEl.getBoundingClientRect().left;
  const rect = name.getBoundingClientRect();
  const visibleWidth = tabBarEl.clientWidth - stickyReserve(tabBarEl);
  return rect.left - barLeft < -1 || rect.right - barLeft > visibleWidth + 1;
}

/**
 * One listener set per bar. The marks inside a tab (status, pin, broadcast, zoom)
 * carry their own hint, so pointing at one swaps the name for what it means
 * instead of stacking a second popup on the first.
 */
function observeTabHints(tabBarEl: HTMLElement): void {
  if (hintedTabBars.has(tabBarEl)) {
    return;
  }
  attachTooltipDelegate(tabBarEl, {
    getText: (target) =>
      target.classList.contains("tab-item") && !isTabNameCut(tabBarEl, target)
        ? ""
        : (target.getAttribute(TOOLTIP_ATTR) ?? ""),
  });
  hintedTabBars.add(tabBarEl);
}

/** Pin glyph for a pinned tab — stroked with `currentColor` to follow the tab's text color. */
const PIN_ICON =
  '<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" ' +
  'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
  '<path d="M10 1.75 14.25 6l-2.5 1-3.5 3.5-.5 3L3.5 9.25l3-.5 3.5-3.5z"/><path d="M5.75 10.25 1.75 14.25"/></svg>';

/** Broadcast glyph — a source radiating both ways — for a tab mirroring typed input to all its panes. */
const BROADCAST_ICON =
  '<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" ' +
  'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
  '<circle cx="8" cy="8" r="1.25"/><path d="M5.25 5.25a3.9 3.9 0 0 0 0 5.5M10.75 5.25a3.9 3.9 0 0 1 0 5.5"/>' +
  '<path d="M3 3a7.1 7.1 0 0 0 0 10M13 3a7.1 7.1 0 0 1 0 10"/></svg>';

/** Zoom glyph — corners pushed outward — for a tab showing one pane over its hidden siblings. */
const ZOOM_ICON =
  '<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" ' +
  'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
  '<path d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10"/></svg>';

export interface TabInfo {
  /** Auto-derived name (default "Terminal N"; mutated by OSC title events). */
  name: string;
  /** User-supplied name; when non-null wins over `name` in the rendered label. */
  customName?: string | null;
  /** Pinned tabs render first, with a pin mark in place of the close button. */
  pinned?: boolean;
  /** Root tab color and icon ids (shared/tabAppearance.ts); an unknown id draws nothing. */
  tabColor?: string;
  tabIcon?: string;
  /** Stable linked-worktree owner. Absent means main. */
  worktreeId?: string;
  /** Whether the terminal process has exited. */
  exited?: boolean;
  /** Recent PTY output activity for the status indicator. */
  activityStatus?: "idle" | "running" | "waiting";
  /** What an agent in this tab wants from the user, when anything. Outranks output activity. */
  agentAttention?: PaneAgentAttention;
}

/** Minimal store interface for buildTabBarData — avoids importing full WebviewStateStore. */
export interface TabBarDataSource {
  tabLayouts: Map<string, SplitNode>;
  tabActivePaneIds: Map<string, string>;
  terminals: Map<string, TerminalInstance>;
  /** Host-reported agent attention per pane. Absent means no pane has any. */
  agentAttention?: ReadonlyMap<string, PaneAgentAttention>;
}

/** Linked-owner filter projected from the total active owner. Main is absent. */
export interface TabBarScope {
  worktreeId: string;
  /** Presence decorates hidden waiting counts; it never decides membership. */
  waiting?: ReadonlySet<string>;
}

/** Main is the absence of a linked owner; linked membership matches one stable id. */
export function inScope(scope: TabBarScope | undefined, _paneId: string, stableOwner?: string): boolean {
  return scope ? stableOwner === scope.worktreeId : stableOwner === undefined;
}

/**
 * The instance holding `tabId`'s tab-level facts (custom name, pin, color,
 * icon): the tab's own terminal, or — once its root pane was closed and the
 * tab lives on under the root's id — its first live leaf, which the host
 * handed those facts to (SessionManager.getTabSession).
 */
export function tabFactsOf<T>(
  store: { terminals: ReadonlyMap<string, T>; tabLayouts: ReadonlyMap<string, SplitNode> },
  tabId: string,
): T | undefined {
  const own = store.terminals.get(tabId);
  if (own !== undefined) {
    return own;
  }
  const layout = store.tabLayouts.get(tabId);
  if (!layout) {
    return undefined;
  }
  for (const leaf of getAllSessionIds(layout)) {
    const instance = store.terminals.get(leaf);
    if (instance !== undefined) {
      return instance;
    }
  }
  return undefined;
}

function ownerOf(store: TabBarDataSource, paneId: string): string | undefined {
  return store.terminals.get(paneId)?.worktreeId;
}

/**
 * Build a filtered terminals map for tab bar rendering.
 * Only includes "root" tabs (those with a tabLayout entry).
 * For split tabs, uses the active pane's name.
 */
/**
 * A pane's auto-derived label, falling back to the `Terminal N` it started with
 * when the program cleared its title. Resolved here rather than at each render
 * site so root tabs and split tabs cannot disagree about it, and so nothing
 * downstream has to know that an empty `name` is a real state
 * (process-title-tracking § "OSC Title Change Handling").
 */
function labelFor(instance: TerminalInstance | undefined): string | undefined {
  if (!instance) {
    return undefined;
  }
  return instance.name === "" ? instance.defaultName : instance.name;
}

/**
 * What the bar draws, and what it is holding back.
 *
 * One return rather than a map plus a second query: the count is over exactly the
 * tabs this pass DROPPED, so there is only ever one definition of "hidden". A
 * separate counter would be a second implementation of the filter, and the two
 * would drift into a badge naming panes the bar does not agree are missing.
 */
export interface TabBarData {
  tabs: Map<string, TabInfo>;
  /** Hidden tabs holding a waiting pane. `0` renders no mark at all, never a zero. */
  hiddenWaiting: number;
}

/**
 * Whether any pane of a hidden tab needs a human, by EITHER source.
 *
 * An exited pane is excluded the way the split aggregation already excludes it —
 * a finished process is not waiting on anybody. The unit is the TAB: a split with
 * two waiting panes is one hidden thing and counts once (worktree-scope.md § 4.2).
 */
function tabIsWaiting(paneIds: readonly string[], store: TabBarDataSource, waiting: ReadonlySet<string>): boolean {
  return paneIds.some((paneId) => {
    const instance = store.terminals.get(paneId);
    if (instance?.exited) {
      return false;
    }
    return (
      instance?.activityStatus === "waiting" || waiting.has(paneId) || isBlocked(store.agentAttention?.get(paneId))
    );
  });
}

function isBlocked(attention: PaneAgentAttention | undefined): boolean {
  return attention?.state === "approval" || attention?.state === "question";
}

/**
 * The attention a tab shows: a pane blocked on the user outranks a finished turn
 * nobody has seen, which outranks an agent at work, and an exited pane wants nothing.
 */
function tabAttention(paneIds: readonly string[], store: TabBarDataSource): PaneAgentAttention | undefined {
  return strongestAttention(
    paneIds.map((paneId) => (store.terminals.get(paneId)?.exited ? undefined : store.agentAttention?.get(paneId))),
  );
}

export function buildTabBarData(store: TabBarDataSource, scope?: TabBarScope): TabBarData {
  const tabTerminals = new Map<string, TabInfo>();
  const waiting = scope?.waiting ?? new Set<string>();
  let hiddenWaiting = 0;
  for (const [tabId, layout] of store.tabLayouts) {
    if (layout.type === "branch") {
      // Split tab — show active pane's name and exited state. Custom name lives
      // on the root tab and wins over per-pane process names (see add-tab-rename
      // design.md D5 + split-focus-management spec). Activity aggregates across
      // panes: any non-exited leaf still producing output lights the tab.
      const activePaneId = store.tabActivePaneIds.get(tabId) ?? tabId;
      const activeInstance = store.terminals.get(activePaneId);
      const rootInstance = tabFactsOf(store, tabId);
      // Split children inherit their source owner's stable id. Membership is
      // still checked per live leaf so collapsed layouts keep their owner.
      const sessionIds = getAllSessionIds(layout);
      if (!sessionIds.some((sid) => inScope(scope, sid, ownerOf(store, sid)))) {
        // Counted HERE, at the drop, which is why a split can never be presented
        // and counted at once.
        if (tabIsWaiting(sessionIds, store, waiting)) {
          hiddenWaiting += 1;
        }
        continue;
      }
      const leaves = sessionIds.map((sid) => store.terminals.get(sid));
      const anyWaiting = leaves.some((inst) => inst?.activityStatus === "waiting" && !inst.exited);
      const anyRunning = leaves.some((inst) => inst?.activityStatus === "running" && !inst.exited);
      tabTerminals.set(tabId, {
        name: labelFor(activeInstance) ?? labelFor(rootInstance) ?? tabId,
        customName: rootInstance?.customName ?? null,
        pinned: rootInstance?.pinned === true,
        tabColor: rootInstance?.tabColor,
        tabIcon: rootInstance?.tabIcon,
        exited: (activeInstance ?? rootInstance)?.exited,
        activityStatus: anyWaiting ? "waiting" : anyRunning ? "running" : "idle",
        agentAttention: tabAttention(sessionIds, store),
        worktreeId: activeInstance?.worktreeId ?? rootInstance?.worktreeId,
      });
    } else {
      // Single pane tab. The scope decision is keyed by the LEAF's session id, not
      // the tab id: collapsing a split leaves the tab keyed by its original pane
      // while the surviving leaf carries another, and judging the dead id hid the
      // live pane from the filter entirely (round-2 W3). The instance falls back
      // to the leaf for the same reason: when the ROOT pane was the one closed,
      // nothing is left under the tab id, and a lookup keyed on it alone dropped
      // the tab from the bar while its surviving pane stayed on screen.
      const paneId = layout.sessionId;
      const instance = tabFactsOf(store, tabId);
      const presented = inScope(scope, paneId, ownerOf(store, paneId));
      if (instance && presented) {
        tabTerminals.set(tabId, {
          name: labelFor(instance) ?? tabId,
          customName: instance.customName,
          pinned: instance.pinned === true,
          tabColor: instance.tabColor,
          tabIcon: instance.tabIcon,
          exited: instance.exited,
          activityStatus: instance.activityStatus,
          agentAttention: tabAttention([paneId], store),
          worktreeId: instance.worktreeId,
        });
      } else if (!presented && tabIsWaiting([paneId], store, waiting)) {
        // Gated on HIDDENNESS, not on holding an instance: the split branch counts
        // a pane on presence evidence alone, and a leaf the surface has not built
        // an instance for yet is the same hidden waiting thing (round-1 W5).
        hiddenWaiting += 1;
      }
    }
  }
  return { tabs: pinnedFirst(tabTerminals), hiddenWaiting };
}

/** Pinned tabs first, each group keeping its own order (a stable partition). */
function pinnedFirst(tabs: Map<string, TabInfo>): Map<string, TabInfo> {
  const entries = [...tabs];
  if (!entries.some(([, tab]) => tab.pinned)) {
    return tabs;
  }
  return new Map([...entries.filter(([, tab]) => tab.pinned), ...entries.filter(([, tab]) => !tab.pinned)]);
}

interface TabHandlers {
  id: string;
  pinned: boolean;
  onTabClick: (tabId: string) => void;
  onTabClose: (tabId: string) => void;
  onTabRename?: (tabId: string, tabEl: HTMLElement) => void;
  onTabReorder?: (tabId: string, targetTabId: string, placement: "before" | "after") => void;
}

const tabHandlers = new WeakMap<HTMLElement, TabHandlers>();

/** Marks a drag as a Portaterm tab, so a file or text drag is never taken for one. */
export const TAB_DRAG_MIME = "application/x-portaterm-tab";

/**
 * The tab being dragged. `dataTransfer` is unreadable during `dragover`, and the
 * drop target has to know the source's pin group to accept or refuse the drop.
 */
let draggedTab: { el: HTMLElement; id: string; pinned: boolean } | null = null;

function clearDropMarks(tabBarEl: Element | null): void {
  for (const el of tabBarEl?.querySelectorAll(".tab-drop-before, .tab-drop-after") ?? []) {
    el.classList.remove("tab-drop-before", "tab-drop-after");
  }
}

/**
 * A drop target for `draggedTab`, or null. Pinned tabs always render first, so a
 * drop is only accepted inside the source's own pin group: anything else would
 * be undone by the next render's pinned-first partition.
 */
function dropTargetFor(tab: HTMLElement): TabHandlers | null {
  const target = tabHandlers.get(tab);
  if (!draggedTab || !target?.onTabReorder || target.id === draggedTab.id || target.pinned !== draggedTab.pinned) {
    return null;
  }
  return target;
}

function placementFor(tab: HTMLElement, clientX: number): "before" | "after" {
  const rect = tab.getBoundingClientRect();
  return clientX < rect.left + rect.width / 2 ? "before" : "after";
}

function attachTabDragHandlers(tab: HTMLElement): void {
  tab.addEventListener("dragstart", (event) => {
    const handlers = tabHandlers.get(tab);
    if (!handlers?.onTabReorder || !event.dataTransfer) {
      event.preventDefault();
      return;
    }
    draggedTab = { el: tab, id: handlers.id, pinned: handlers.pinned };
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData(TAB_DRAG_MIME, handlers.id);
    tab.classList.add("tab-dragging");
  });
  tab.addEventListener("dragend", () => {
    tab.classList.remove("tab-dragging");
    clearDropMarks(tab.parentElement);
    draggedTab = null;
  });
  tab.addEventListener("dragover", (event) => {
    if (!dropTargetFor(tab)) {
      return;
    }
    event.preventDefault();
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = "move";
    }
    const placement = placementFor(tab, event.clientX);
    clearDropMarks(tab.parentElement);
    tab.classList.add(placement === "before" ? "tab-drop-before" : "tab-drop-after");
  });
  tab.addEventListener("dragleave", (event) => {
    if (!(event.relatedTarget instanceof Node && tab.contains(event.relatedTarget))) {
      tab.classList.remove("tab-drop-before", "tab-drop-after");
    }
  });
  tab.addEventListener("drop", (event) => {
    const target = dropTargetFor(tab);
    const source = draggedTab;
    clearDropMarks(tab.parentElement);
    if (!target || !source) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    target.onTabReorder?.(source.id, target.id, placementFor(tab, event.clientX));
  });
}

/** One-click launchers for a fresh agent session, drawn beside "+". */
export interface AgentLaunchers {
  /** Agent ids this surface can start where "+" would open, in display order. */
  agents: readonly string[];
  onStart: (agentId: string) => void;
}

/** Dependencies for renderTabBar — injected for testability. */
export interface RenderTabBarDeps {
  tabBarEl: HTMLElement;
  terminals: Map<string, TabInfo>;
  activeTabId: string | null;
  onTabClick: (tabId: string) => void;
  onTabClose: (tabId: string) => void;
  /** Create in the scoped worktree when one is selected; otherwise use defaults. */
  onAddClick: (worktreeId?: string) => void;
  /**
   * Agents a click beside "+" starts. Absent or empty draws no launcher — a
   * surface that cannot start one offers nothing rather than a dead button.
   */
  agentLaunchers?: AgentLaunchers;
  /**
   * Double-click on a tab triggers inline rename. Receives the tab id and the
   * tab element so the caller can spawn an overlay anchored to it.
   * Optional so tests not exercising rename can omit it.
   */
  onTabRename?: (tabId: string, tabEl: HTMLElement) => void;
  /**
   * A tab was dragged onto another tab of its pin group. Tabs are draggable only
   * while this is set; the caller owns the order and re-renders.
   */
  onTabReorder?: (tabId: string, targetTabId: string, placement: "before" | "after") => void;
  /**
   * Hook called at the tail of renderTabBar — used by callers to reposition
   * an active inline-rename overlay over the (possibly re-rendered) tab DOM.
   */
  onAfterRender?: () => void;
  /**
   * Tabs whose typed input currently reaches every pane. Marked on the tab
   * itself so a broadcast is visible even while another tab is on screen —
   * the moment a user forgets one is on is the moment it does damage.
   */
  broadcastTabIds?: ReadonlySet<string>;
  /**
   * Tabs showing one zoomed pane with the rest hidden. Marked so a tab that
   * looks like a single terminal still says it holds more.
   */
  zoomedTabIds?: ReadonlySet<string>;
  /**
   * Present exactly while this surface is scoped, which is why it is ONE field
   * rather than a boolean beside a label: the chip is the only thing on screen
   * saying the list is a subset, and a filter without it is the invisible filter
   * the whole change exists to avoid. It is also the SECOND, independent reason
   * for the bar to be visible — not a reinterpretation of the tab count — so a
   * scope filtering down to one tab cannot hide its own escape hatch (D3, D4).
   */
  scope?: {
    worktreeId: string;
    label: string;
    /**
     * Hidden tabs holding a waiting pane. `0` or absent renders NO mark — a badge
     * that is always there is a badge nobody reads (worktree-scope.md § 4.2).
     */
    hiddenWaiting?: number;
  };
}

type TabStatus = "idle" | "running" | "waiting" | "question" | "unseen" | "exited";

/**
 * The tab's status dot and the sentence behind it. An agent waiting on the user
 * wins over everything a live tab can show, then a turn that finished out of
 * sight, then raw output activity.
 */
function tabStatus(instance: TabInfo): { status: TabStatus; reason: string } {
  if (instance.exited) {
    return { status: "exited", reason: "Terminal exited" };
  }
  const attention = instance.agentAttention;
  if (attention?.state === "approval") {
    return { status: "waiting", reason: `${attention.agent} is waiting for your approval` };
  }
  if (attention?.state === "question") {
    return { status: "question", reason: `${attention.agent} is waiting for your answer` };
  }
  if (instance.activityStatus === "waiting") {
    return { status: "waiting", reason: "Cursor approval required" };
  }
  if (attention?.state === "unseen") {
    return { status: "unseen", reason: `${attention.agent} finished — not seen yet` };
  }
  if (attention?.state === "working") {
    return { status: "running", reason: `${attention.agent} is working` };
  }
  if (instance.activityStatus === "running") {
    return { status: "running", reason: "Terminal is producing output" };
  }
  return { status: "idle", reason: "Terminal idle" };
}

/**
 * Render the tab bar UI inside the given element.
 *
 * - Reconciles tab elements by ID so in-flight pointer events survive updates
 * - Updates tab name, status, active state, and close button in place
 * - Appends "+" add button, then a launcher per startable agent
 * - Always shows the tab bar, whatever the tab count or scope
 */
export function renderTabBar(deps: RenderTabBarDeps): void {
  const {
    tabBarEl,
    terminals,
    activeTabId,
    onTabClick,
    onTabClose,
    onAddClick,
    agentLaunchers,
    onTabRename,
    onTabReorder,
    onAfterRender,
    scope,
    broadcastTabIds,
    zoomedTabIds,
  } = deps;

  if (scope) {
    tabBarEl.dataset.worktreeScope = "active";
  } else {
    delete tabBarEl.dataset.worktreeScope;
  }

  const existingTabs = new Map<string, HTMLDivElement>();
  for (const child of Array.from(tabBarEl.children)) {
    if (child instanceof HTMLDivElement && child.classList.contains("tab-item") && child.dataset.tabId) {
      existingTabs.set(child.dataset.tabId, child);
    }
  }

  // The scope control shares the reconciled child list with tabs and "+", but
  // stays at the right edge so terminal identity still reads left-to-right.
  let chip = tabBarEl.querySelector<HTMLDivElement>(":scope > .tab-scope") ?? undefined;
  if (scope) {
    if (!chip) {
      chip = document.createElement("div");
      chip.className = "tab-scope";
      // A generic div carries no role, and an `aria-label` on one is not a
      // dependable accessible name — a screen reader would reach the branch and
      // the clear button without ever being told the list is filtered.
      chip.setAttribute("role", "group");
      const content = document.createElement("span");
      content.className = "tab-scope-chip";
      const icon = document.createElement("span");
      icon.className = "tab-scope-icon";
      icon.innerHTML = ICON_BRANCH;
      icon.setAttribute("aria-hidden", "true");
      const kind = document.createElement("span");
      kind.className = "tab-scope-kind";
      kind.textContent = "Worktree";
      const name = document.createElement("span");
      name.className = "tab-scope-name";
      content.append(icon, kind, name);
      chip.appendChild(content);
    }
    const name = chip.querySelector<HTMLElement>(".tab-scope-name");
    if (name && name.textContent !== scope.label) {
      name.textContent = scope.label;
    }
    // Said, not implied by a visual mark: the bar looks complete either way, so
    // the only thing distinguishing a subset from the whole list is this sentence.
    chip.dataset.scopeLabel = `Worktree: ${scope.label}`;
    chip.setAttribute("aria-label", `Showing only tabs in ${scope.label}`);
    if (!scopeTooltipDisposers.has(chip)) {
      scopeTooltipDisposers.set(chip, attachTooltip(chip, { getText: () => chip?.dataset.scopeLabel ?? "" }));
    }
    const hidden = scope.hiddenWaiting ?? 0;
    const content = chip.querySelector<HTMLElement>(".tab-scope-chip");
    let badge = content?.querySelector<HTMLSpanElement>(".tab-scope-badge") ?? undefined;
    if (hidden > 0 && content) {
      if (!badge) {
        badge = document.createElement("span");
        badge.className = "tab-scope-badge";
        content.appendChild(badge);
      }
      badge.textContent = String(hidden);
      chip.setAttribute(
        "aria-label",
        `Showing terminals in ${scope.label}; ${hidden} hidden ${hidden === 1 ? "tab needs" : "tabs need"} you`,
      );
    } else {
      badge?.remove();
    }
  } else if (chip) {
    scopeTooltipDisposers.get(chip)?.();
    scopeTooltipDisposers.delete(chip);
    chip.remove();
    chip = undefined;
  }

  const orderedTabs: HTMLDivElement[] = [];
  for (const [id, instance] of terminals) {
    let tab = existingTabs.get(id);
    if (!tab) {
      tab = document.createElement("div");
      const statusSpan = document.createElement("span");
      statusSpan.className = "tab-status";
      statusSpan.setAttribute("aria-hidden", "true");
      tab.appendChild(statusSpan);

      const nameSpan = document.createElement("span");
      nameSpan.className = "tab-name";
      tab.appendChild(nameSpan);

      const closeBtn = document.createElement("button");
      closeBtn.className = "tab-close";
      closeBtn.textContent = "\u00d7";
      closeBtn.type = "button";
      closeBtn.setAttribute("aria-label", "Close terminal tab");
      closeBtn.addEventListener("click", (event) => {
        event.stopPropagation();
        const handlers = tabHandlers.get(tab!);
        if (handlers) {
          handlers.onTabClose(handlers.id);
        }
      });
      closeBtn.addEventListener("dblclick", (event) => event.stopPropagation());
      tab.appendChild(closeBtn);

      // Shown in the close button's place while pinned. A mark, not a control:
      // pinning and unpinning go through the tab's context menu.
      const pinMark = document.createElement("span");
      pinMark.className = "tab-pin";
      pinMark.innerHTML = PIN_ICON;
      pinMark.dataset.tip = "Pinned — right-click to unpin";
      pinMark.hidden = true;
      tab.appendChild(pinMark);

      // Ahead of the name, where it reads first. A mark, not a control: it is
      // switched off from the pane's context menu or the command palette.
      const broadcastMark = document.createElement("span");
      broadcastMark.className = "tab-broadcast-mark";
      broadcastMark.innerHTML = BROADCAST_ICON;
      broadcastMark.dataset.tip = "Broadcasting input to all panes";
      broadcastMark.setAttribute("aria-hidden", "true");
      broadcastMark.hidden = true;
      tab.insertBefore(broadcastMark, nameSpan);

      const zoomMark = document.createElement("span");
      zoomMark.className = "tab-zoom-mark";
      zoomMark.innerHTML = ZOOM_ICON;
      zoomMark.dataset.tip = "Pane zoomed — other panes hidden";
      zoomMark.setAttribute("aria-hidden", "true");
      zoomMark.hidden = true;
      // Outside the broadcast mark, which keeps its place against the name.
      tab.insertBefore(zoomMark, broadcastMark);

      // The tab's chosen icon, first after the status dot: it names the tab, so
      // the mode marks keep their place against the name. Set from the context menu.
      const iconMark = document.createElement("span");
      iconMark.className = "tab-icon";
      iconMark.setAttribute("aria-hidden", "true");
      iconMark.hidden = true;
      tab.insertBefore(iconMark, zoomMark);

      tab.addEventListener("click", (event) => {
        // The second click of a native double-click is followed by `dblclick`.
        // Skip only that click; unlike the old timestamp heuristic, this cannot
        // consume a later click after a keyboard/programmatic tab switch.
        if (event.detail > 1) {
          return;
        }
        const handlers = tabHandlers.get(tab!);
        if (handlers) {
          handlers.onTabClick(handlers.id);
        }
      });
      tab.addEventListener("dblclick", (event) => {
        event.preventDefault();
        const handlers = tabHandlers.get(tab!);
        handlers?.onTabRename?.(handlers.id, tab!);
      });
      attachTabDragHandlers(tab);
    }
    existingTabs.delete(id);
    orderedTabs.push(tab);
    const pinned = instance.pinned === true;
    tabHandlers.set(tab, { id, pinned, onTabClick, onTabClose, onTabRename, onTabReorder });
    tab.draggable = onTabReorder !== undefined;

    // Rebuilt from scratch each render, so the drag marks are carried over: a
    // re-render mid-drag (PTY activity, a title change) must not drop them.
    const dragMarks = ["tab-dragging", "tab-drop-before", "tab-drop-after"].filter((c) => tab!.classList.contains(c));
    const broadcasting = broadcastTabIds?.has(id) === true;
    const zoomed = zoomedTabIds?.has(id) === true;
    tab.className = `tab-item${id === activeTabId ? " active" : ""}${instance.exited ? " tab-exited" : ""}${pinned ? " tab-pinned" : ""}${broadcasting ? " tab-broadcast" : ""}`;
    tab.classList.add(...dragMarks);
    tab.querySelector<HTMLElement>(".tab-close")!.hidden = pinned;
    tab.querySelector<HTMLElement>(".tab-pin")!.hidden = !pinned;
    tab.querySelector<HTMLElement>(".tab-broadcast-mark")!.hidden = !broadcasting;
    tab.querySelector<HTMLElement>(".tab-zoom-mark")!.hidden = !zoomed;
    tab.dataset.tabId = id;

    // Color: a stripe along the tab's top edge, and the icon's fill. Written as a
    // custom property so the stylesheet owns where the color goes.
    const color = toTabColor(instance.tabColor);
    tab.classList.toggle("tab-colored", color !== undefined);
    if (color) {
      tab.style.setProperty("--tab-color", tabColorCss(color));
      tab.dataset.tabColor = color;
    } else {
      tab.style.removeProperty("--tab-color");
      delete tab.dataset.tabColor;
    }
    const iconMark = tab.querySelector<HTMLElement>(".tab-icon")!;
    const iconSvg = tabIconSvg(instance.tabIcon);
    const iconId = iconSvg ? instance.tabIcon : undefined;
    iconMark.hidden = iconId === undefined;
    // Rewritten only on a change: PTY activity re-renders the bar constantly.
    if (iconMark.dataset.icon !== iconId) {
      iconMark.innerHTML = iconSvg ?? "";
      if (iconId) {
        iconMark.dataset.icon = iconId;
      } else {
        delete iconMark.dataset.icon;
      }
    }

    // Custom name takes priority over the auto-derived (OSC-mutated) `name`.
    // See add-tab-rename design.md D1.
    const displayName = instance.customName ?? instance.name;

    // VS Code native context menu support — `webviewSection == 'terminalTab'`
    // gates the `Rename Tab…` entry. The tabId is read by the command handler.
    // `tabPinned` picks Pin Tab or Unpin Tab in the context menu. `tabLabel` is
    // what the tab shows, frame glyphs stripped: only the webview knows the OSC
    // title (and, for a split, which pane's), so the rename InputBox is seeded
    // from here rather than from the host's creation-time "Terminal N".
    tab.dataset.vscodeContext = JSON.stringify({
      webviewSection: "terminalTab",
      tabId: id,
      tabPinned: pinned,
      tabLabel: stripDecorations(displayName),
    });
    const nameSpan = tab.querySelector<HTMLElement>(".tab-name")!;
    const renderedName = instance.exited ? `${displayName} (exited)` : displayName;
    if (nameSpan.textContent !== renderedName) {
      nameSpan.textContent = renderedName;
    }
    // Frame glyphs stripped: the popup is drawn once, so a spinner would sit frozen in it.
    tab.dataset.tip = stripDecorations(renderedName) || renderedName;

    const { status, reason } = tabStatus(instance);
    const statusSpan = tab.querySelector<HTMLElement>(".tab-status")!;
    statusSpan.className = `tab-status tab-status-${status}`;
    statusSpan.dataset.tip = reason;
    const statusLabel =
      status === "waiting" || status === "question" || status === "unseen"
        ? `${renderedName}: ${reason}`
        : renderedName;
    const notes = [
      ...(zoomed ? ["pane zoomed, other panes hidden"] : []),
      ...(broadcasting ? ["broadcasting input to all panes"] : []),
    ];
    tab.setAttribute("aria-label", notes.length > 0 ? `${statusLabel} (${notes.join("; ")})` : statusLabel);
    tab.dataset.status = status;
  }

  for (const staleTab of existingTabs.values()) {
    staleTab.remove();
  }

  let addBtn = Array.from(tabBarEl.children).find((child) => child.classList.contains("tab-add")) as
    | HTMLButtonElement
    | undefined;
  if (!addBtn) {
    addBtn = document.createElement("button");
    addBtn.className = "tab-add";
    addBtn.textContent = "+";
    addBtn.type = "button";
    addBtn.setAttribute("aria-label", "Create terminal tab");
  }
  addBtn.onclick = () => onAddClick(scope?.worktreeId);
  const launchersEl = syncAgentLaunchers(tabBarEl, agentLaunchers);

  // Preserve nodes that are already in the right position. Avoiding even a
  // same-parent remove/reinsert is what keeps pointerdown/up targeting stable.
  let cursor = tabBarEl.firstElementChild;
  for (const tab of orderedTabs) {
    if (tab !== cursor) {
      tabBarEl.insertBefore(tab, cursor);
    }
    cursor = tab.nextElementSibling;
  }
  if (addBtn !== cursor) {
    tabBarEl.insertBefore(addBtn, cursor);
  }
  cursor = addBtn.nextElementSibling;
  if (launchersEl) {
    if (launchersEl !== cursor) {
      tabBarEl.insertBefore(launchersEl, cursor);
    }
    cursor = launchersEl.nextElementSibling;
  }
  // Kept across renders (created and dropped by syncTabOverflow), so PTY-driven
  // re-renders do not flicker it.
  const overflow = tabBarEl.querySelector<HTMLElement>(":scope > .tab-overflow");
  if (overflow) {
    if (overflow !== cursor) {
      tabBarEl.insertBefore(overflow, cursor);
    }
    cursor = overflow.nextElementSibling;
  }
  if (chip) {
    if (chip !== cursor) {
      tabBarEl.insertBefore(chip, cursor);
    }
    cursor = chip.nextElementSibling;
  }
  while (cursor) {
    const next = cursor.nextElementSibling;
    cursor.remove();
    cursor = next;
  }

  // Always visible (Portaterm): a lone terminal still shows its "Terminal 1" tab, the
  // "+" button and the rename/close affordances, exactly as a scoped surface does.
  // Upstream hid the bar below two tabs on unscoped surfaces.
  tabBarEl.classList.add("visible");
  syncAgentLauncherMode(tabBarEl);
  syncScopeDensity(tabBarEl);
  observeScopeDensity(tabBarEl);
  syncTabOverflow(tabBarEl);
  observeTabOverflow(tabBarEl);
  observeTabHints(tabBarEl);
  // Only on a CHANGE of active tab: renders also come from PTY activity, and
  // re-revealing on each would yank back a bar the user scrolled by hand.
  if (revealedActiveTab.get(tabBarEl) !== activeTabId) {
    revealedActiveTab.set(tabBarEl, activeTabId);
    revealActiveTab(tabBarEl);
  }

  // After-render hook (e.g. reposition the inline-rename overlay so it stays
  // anchored to the target tab across re-renders). See add-tab-rename D4.
  if (onAfterRender) {
    onAfterRender();
  }
}

/** Dependencies for tab keyboard shortcut handler. */
export interface TabKeyboardDeps {
  /**
   * The tabs the bar shows, in its order — `buildTabBarData(...).tabs`. Not the
   * terminal map: that holds every split PANE as well, so cycling landed on a
   * pane id `switchTab` cannot open and stuck there, and it ignored both the
   * bar's order and the worktree scope that hides tabs from it.
   */
  tabIds: () => readonly string[];
  activeTabId: string | null;
  switchTab: (tabId: string) => void;
}

/**
 * Handle Ctrl+Tab / Ctrl+Shift+Tab keyboard events for tab cycling.
 * Returns true if the event was handled (caller should preventDefault).
 *
 * See: docs/design/flow-multi-tab.md#Keyboard-Shortcut
 */
export function handleTabKeyboardShortcut(
  e: { ctrlKey: boolean; shiftKey: boolean; key: string },
  deps: TabKeyboardDeps,
): boolean {
  if (!e.ctrlKey || e.key !== "Tab") {
    return false;
  }

  // Read only now that the key is Ctrl+Tab: building it runs per keydown otherwise.
  const tabIds = deps.tabIds();
  if (tabIds.length <= 1) {
    return true; // Handled but no-op (single tab)
  }

  const currentIndex = deps.activeTabId ? tabIds.indexOf(deps.activeTabId) : -1;
  if (currentIndex === -1) {
    return true;
  }

  let nextIndex: number;
  if (e.shiftKey) {
    // Ctrl+Shift+Tab: cycle backward with wrap-around
    nextIndex = (currentIndex - 1 + tabIds.length) % tabIds.length;
  } else {
    // Ctrl+Tab: cycle forward with wrap-around
    nextIndex = (currentIndex + 1) % tabIds.length;
  }

  deps.switchTab(tabIds[nextIndex]);
  return true;
}

/**
 * Cmd+W on macOS, Ctrl+Shift+W elsewhere: close the active tab (or the focused
 * split pane). Caught inside the webview because a manifest keybinding never
 * wins here — focus in a webview view does not reach `focusedView`, so VS Code
 * resolved the key to its own Close Editor and closed an unrelated file.
 * Plain Ctrl+W is left alone off macOS: in a shell it deletes the previous word.
 */
export function isCloseTabShortcut(
  e: { metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean; key: string },
  isMac: boolean,
): boolean {
  if (e.key.toLowerCase() !== "w" || e.altKey) {
    return false;
  }
  return isMac ? e.metaKey && !e.ctrlKey && !e.shiftKey : e.ctrlKey && e.shiftKey && !e.metaKey;
}
