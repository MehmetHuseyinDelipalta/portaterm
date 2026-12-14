// @vitest-environment jsdom
// src/webview/main.agentLaunchers.test.ts — The agent launchers beside "+" in
// the shipped webview: which agents they offer, and what a click posts.
//
// Boots the real `main.ts` inside the real HTML and talks to it only through
// host messages, so the wiring — asking for start targets at init, re-rendering
// the bar on each answer, and routing a click to the workspace-root quick
// launch or to the worktree launch — is what is under test.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as vscode from "vscode";
import { getTerminalHtml } from "../providers/webviewHtml";
import { singleRepoPresence, singleRepoTree } from "./worktree/worktreeFixtures";

// Every test re-imports the whole webview bundle entry; under a loaded full-suite
// run that cold import alone can pass the 5s default (seen at load ~11).
vi.setConfig({ testTimeout: 30_000 });

// ─── xterm stand-in ─────────────────────────────────────────────────
// Records each terminal's onData and private onUserInput listeners so a test
// can emit "typed" chunks (user-input flag, then data) and xterm's own replies.

const xterm = vi.hoisted(() => {
  const byElement = new Map<Element, { data?: (d: string) => void; userInput?: () => void }>();
  const all: Array<{ container?: Element; data?: (d: string) => void; userInput?: () => void; disposed?: boolean }> =
    [];

  class FakeTerminal {
    element: HTMLDivElement | undefined;
    textarea: HTMLTextAreaElement | undefined;
    options: Record<string, unknown> = {};
    rows = 24;
    cols = 80;
    modes = { bracketedPasteMode: false };
    buffer = {
      active: { cursorY: 0, cursorX: 0, length: 0, getLine: () => undefined, viewportY: 0, baseY: 0, type: "normal" },
      onBufferChange: () => ({ dispose: () => {} }),
    };
    parser = {
      registerOscHandler: () => ({ dispose: () => {} }),
      registerCsiHandler: () => ({ dispose: () => {} }),
      registerDcsHandler: () => ({ dispose: () => {} }),
      registerEscHandler: () => ({ dispose: () => {} }),
    };
    unicode = { activeVersion: "6" };
    private readonly handle: {
      container?: Element;
      data?: (d: string) => void;
      userInput?: () => void;
      disposed?: boolean;
    } = {};
    _core = {
      coreService: {
        onUserInput: (listener: () => void) => {
          this.handle.userInput = listener;
          return { dispose: () => {} };
        },
      },
    };
    constructor() {
      all.push(this.handle);
    }
    open(container: HTMLElement) {
      this.element = document.createElement("div");
      this.textarea = document.createElement("textarea");
      // What real xterm calls its input element: the one textarea whose keys
      // belong to the PTY.
      this.textarea.className = "xterm-helper-textarea";
      this.element.appendChild(this.textarea);
      container.appendChild(this.element);
      this.handle.container = container;
      byElement.set(container, this.handle);
    }
    loadAddon() {}
    focus() {}
    blur() {}
    resize() {}
    write(_d: unknown, cb?: () => void) {
      cb?.();
    }
    writeln() {}
    clear() {}
    reset() {}
    refresh() {}
    scrollToBottom() {}
    select() {}
    selectAll() {}
    clearSelection() {}
    hasSelection() {
      return false;
    }
    getSelection() {
      return "";
    }
    dispose() {
      this.handle.disposed = true;
    }
    attachCustomKeyEventHandler() {}
    attachCustomWheelEventHandler() {}
    registerLinkProvider() {
      return { dispose: () => {} };
    }
    registerMarker() {
      return undefined;
    }
    registerDecoration() {
      return undefined;
    }
    onData(listener: (d: string) => void) {
      this.handle.data = listener;
      return { dispose: () => {} };
    }
    onResize() {
      return { dispose: () => {} };
    }
    onTitleChange() {
      return { dispose: () => {} };
    }
    onWriteParsed() {
      return { dispose: () => {} };
    }
    onRender() {
      return { dispose: () => {} };
    }
    onScroll() {
      return { dispose: () => {} };
    }
    onSelectionChange() {
      return { dispose: () => {} };
    }
    onBell() {
      return { dispose: () => {} };
    }
    onKey() {
      return { dispose: () => {} };
    }
    onLineFeed() {
      return { dispose: () => {} };
    }
    onCursorMove() {
      return { dispose: () => {} };
    }
  }
  return { FakeTerminal, byElement, all };
});

vi.mock("@xterm/xterm", () => ({ Terminal: xterm.FakeTerminal }));
vi.mock("@xterm/addon-fit", () => ({ FitAddon: class {} }));
vi.mock("@xterm/addon-web-links", () => ({ WebLinksAddon: class {} }));
vi.mock("@xterm/addon-search", () => ({
  SearchAddon: class {
    onDidChangeResults() {
      return { dispose: () => {} };
    }
    findNext() {
      return false;
    }
    findPrevious() {
      return false;
    }
    clearDecorations() {}
  },
}));
vi.mock("@xterm/addon-webgl", () => ({
  WebglAddon: class {
    onContextLoss() {}
    dispose() {}
  },
}));

// ─── Harness ────────────────────────────────────────────────────────

let posted: Array<{ type: string; [key: string]: unknown }> = [];
/** What `vscode.getState()` answers for the next boot. */
let savedState: Record<string, unknown> | undefined;

// `main.ts` installs its listeners on the long-lived window and document. Each
// test boots a fresh copy, so the previous copy's listeners are removed after
// every test — otherwise two webviews would answer one message.
const installed: Array<[EventTarget, string, EventListenerOrEventListenerObject, unknown]> = [];
for (const target of [window, document] as EventTarget[]) {
  const add = target.addEventListener.bind(target);
  target.addEventListener = (type: string, listener: EventListenerOrEventListenerObject, options?: unknown) => {
    installed.push([target, type, listener, options]);
    add(type, listener, options as AddEventListenerOptions);
  };
}

function host(msg: unknown): void {
  window.dispatchEvent(new MessageEvent("message", { data: msg }));
}

const WT = "/Users/dev/Projects/ai-oss/anywhere-terminal-wt/worktree-panel";

async function boot(vaultActionsAvailable = true) {
  const html = getTerminalHtml(
    { cspSource: "mock", asWebviewUri: (u: { fsPath: string }) => u.fsPath } as never,
    vscode.Uri.file("/ext"),
    "sidebar",
  );
  document.documentElement.innerHTML = new DOMParser()
    .parseFromString(html, "text/html")
    .documentElement.innerHTML.replace(/<script[\s\S]*?<\/script>/g, "");
  await import("./main");
  host({
    type: "init",
    tabs: [
      { id: "t1", name: "Terminal 1", customName: null, isActive: true, isSplitPane: false },
      { id: "t3", name: "Wt 1", customName: null, isActive: false, isSplitPane: false, worktreeId: WT },
    ],
    config: { fontSize: 14, cursorBlink: false, scrollback: 1000, fontFamily: "" },
    rootGeneration: 0,
    workspaceRoot: "/Users/dev/Projects/ai-oss/anywhere-terminal",
    resolvedWorkspaceRoot: "/Users/dev/Projects/ai-oss/anywhere-terminal",
    worktreeHasRepo: true,
    worktreeRowActivation: "focus",
    vaultActionsAvailable,
  });
}

beforeEach(() => {
  vi.resetModules();
  xterm.all.length = 0;
  posted = [];
  savedState = undefined;
  (globalThis as Record<string, unknown>).acquireVsCodeApi = () => ({
    postMessage: (m: { type: string }) => posted.push(m),
    getState: () => savedState,
    setState: () => {},
  });
  window.matchMedia ??= ((query: string) => ({
    matches: false,
    media: query,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
  })) as never;
  (globalThis as Record<string, unknown>).ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

afterEach(() => {
  for (const [target, type, listener, options] of installed.splice(0)) {
    target.removeEventListener(type, listener, options as EventListenerOptions);
  }
  vi.restoreAllMocks();
});

const launchers = () =>
  [...document.querySelectorAll<HTMLButtonElement>("#tab-bar .tab-agent-start")].map((b) => b.dataset.agent);
const launcher = (agent: string) =>
  document.querySelector<HTMLButtonElement>(`#tab-bar .tab-agent-start[data-agent="${agent}"]`);
const postsOf = (type: string) => posted.filter((m) => m.type === type);
const activeTab = () => document.querySelector<HTMLElement>("#tab-bar .tab-item.active")?.dataset.tabId;

/** The tree with the worktree's repository stamped at `generation`. */
function tree(generation: number) {
  const base = singleRepoTree();
  return {
    type: "worktreeTreeResponse",
    tree: { ...base, repos: base.repos.map((r) => ({ ...r, generation })) },
    presence: singleRepoPresence(1_000_000),
  };
}

const START_TARGETS = {
  type: "vaultLaunchTargets",
  capability: "start",
  offerId: "offer-3",
  targets: [{ agent: "claude", displayName: "Claude Code", canSeedPrompt: true, permissionChoices: [] }],
};

/** Bring the worktree's tab forward, the way a worktree row does. */
async function enterWorktree(): Promise<void> {
  host({ type: "worktreeActivatePane", paneId: "t3" });
  await vi.waitFor(() => expect(activeTab()).toBe("t3"));
}

describe("agent launchers in the workspace root", () => {
  it("asks which agents can start at init, even with the vault folded away", async () => {
    // A folded vault asks nothing itself, so the one ask here is the bar's.
    savedState = { vaultCollapsed: true };
    await boot();
    expect(postsOf("requestVaultStartTargets")).toEqual([{ type: "requestVaultStartTargets" }]);
  });

  it("draws the host's answer beside + and starts the clicked agent in the workspace root", async () => {
    await boot();
    expect(launchers()).toEqual([]);
    host({ type: "vaultStartTargets", agents: ["claude", "codex"] });
    await vi.waitFor(() => expect(launchers()).toEqual(["claude", "codex"]));
    posted = [];
    launcher("codex")?.click();
    expect(posted).toEqual([{ type: "vaultStartAgent", agent: "codex" }]);
  });

  it("takes the launchers away when the host withdraws them, and a stale button posts nothing", async () => {
    await boot();
    host({ type: "vaultStartTargets", agents: ["claude"] });
    await vi.waitFor(() => expect(launchers()).toEqual(["claude"]));
    const stale = launcher("claude");
    host({ type: "vaultStartTargets", agents: [] });
    await vi.waitFor(() => expect(launchers()).toEqual([]));
    posted = [];
    // Clicked mid-update, from the node the redraw dropped.
    stale?.click();
    expect(posted).toEqual([]);
  });

  it("offers none on a surface that cannot launch, even if an answer arrives", async () => {
    await boot(false);
    expect(postsOf("requestVaultStartTargets")).toEqual([]);
    host({ type: "vaultStartTargets", agents: ["claude"] });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(launchers()).toEqual([]);
  });
});

describe("agent launchers in a worktree", () => {
  it("offers the worktree's start answer, not the workspace root's, once the tree carries it", async () => {
    await boot();
    host({ type: "vaultStartTargets", agents: ["claude", "codex"] });
    await enterWorktree();
    // The launch targets land first: the tree arriving is what lights them.
    host(START_TARGETS);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(launchers()).toEqual([]);
    host(tree(6));
    await vi.waitFor(() => expect(launchers()).toEqual(["claude"]));
  });

  it("lights them when the start answer lands after the tree", async () => {
    await boot();
    await enterWorktree();
    host(tree(6));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(launchers()).toEqual([]);
    host(START_TARGETS);
    await vi.waitFor(() => expect(launchers()).toEqual(["claude"]));
  });

  it("launches into the worktree, quoting the offer and the registration", async () => {
    await boot();
    await enterWorktree();
    host(tree(6));
    host(START_TARGETS);
    await vi.waitFor(() => expect(launchers()).toEqual(["claude"]));
    posted = [];
    launcher("claude")?.click();
    expect(posted).toEqual([
      { type: "worktreeLaunchAgent", worktreeId: WT, agent: "claude", offerId: "offer-3", generation: 6 },
    ]);
  });

  it("goes back to the workspace root's launchers when main's tab is active again", async () => {
    await boot();
    host({ type: "vaultStartTargets", agents: ["codex"] });
    await enterWorktree();
    host(tree(6));
    host(START_TARGETS);
    await vi.waitFor(() => expect(launchers()).toEqual(["claude"]));
    host({ type: "worktreeActivatePane", paneId: "t1" });
    await vi.waitFor(() => expect(launchers()).toEqual(["codex"]));
  });
});
