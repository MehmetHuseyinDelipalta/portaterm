// @vitest-environment jsdom
// src/webview/main.imeComposition.test.ts — a terminal's IME composition holds
// the shortcuts off only while it really runs.
//
// `TerminalCompositionTracker.test.ts` owns the tracker's rules; this boots the
// real `main.ts` in the real webview HTML and shows that both key paths — the
// document-level shortcut handler and xterm's own key handler — follow it: a
// composition that never sent compositionend no longer turns the shortcuts off
// until reload.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as vscode from "vscode";
import { getTerminalHtml } from "../providers/webviewHtml";

// Every test re-imports the whole webview bundle entry; under a loaded full-suite
// run that cold import alone can pass the 5s default (seen at load ~11).
vi.setConfig({ testTimeout: 30_000 });

// ─── xterm stand-in ─────────────────────────────────────────────────
// Records each terminal's onData and private onUserInput listeners so a test
// can emit "typed" chunks (user-input flag, then data) and xterm's own replies.

const xterm = vi.hoisted(() => {
  const keyHandlers: Array<(e: KeyboardEvent) => boolean> = [];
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
    attachCustomKeyEventHandler(handler: (e: KeyboardEvent) => boolean) {
      xterm.keyHandlers.push(handler);
    }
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
  return { keyHandlers, FakeTerminal, byElement, all };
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

/** The fake terminal mounted for `sessionId`, found through its container's context. */
function paneHandle(sessionId: string) {
  for (const handle of xterm.all) {
    const context = (handle.container as HTMLElement | undefined)?.dataset.vscodeContext;
    if (context && JSON.parse(context).paneSessionId === sessionId) {
      return handle as { container: HTMLElement; disposed?: boolean };
    }
  }
  throw new Error(`no terminal mounted for ${sessionId}`);
}

async function bootWithSplit() {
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
    tabs: [{ id: "t1", name: "Terminal 1", customName: null, isActive: true, isSplitPane: false }],
    config: { fontSize: 14, cursorBlink: false, scrollback: 1000, fontFamily: "" },
    rootGeneration: 0,
    workspaceRoot: null,
    resolvedWorkspaceRoot: null,
    worktreeHasRepo: false,
    worktreeRowActivation: "focus",
    vaultActionsAvailable: true,
  });
  await split("p2", 2);
  posted = [];
}

/** Split t1's active pane the way the host does: request, then the created session. */
async function split(newSessionId: string, expectedLeaves: number): Promise<void> {
  posted = [];
  host({ type: "splitPane", direction: "vertical" });
  const request = posted.find((m) => m.type === "requestSplitSession");
  if (!request) {
    throw new Error("splitPane posted no requestSplitSession");
  }
  host({
    type: "splitPaneCreated",
    requestId: request.requestId,
    sourceTabId: "t1",
    sourcePaneId: request.sourcePaneId,
    newSessionId,
    newSessionName: newSessionId,
    direction: "vertical",
  });
  await vi.waitFor(() => expect(document.querySelectorAll(".split-leaf")).toHaveLength(expectedLeaves));
}

beforeEach(() => {
  vi.resetModules();
  xterm.all.length = 0;
  xterm.keyHandlers.length = 0;
  posted = [];
  (globalThis as Record<string, unknown>).acquireVsCodeApi = () => ({
    postMessage: (m: { type: string }) => posted.push(m),
    getState: () => undefined,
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

const inputs = () => posted.filter((m) => m.type === "input");

/** A focused field in the webview document, as the vault search or a dialog renders one. */
function field(html: string): HTMLElement {
  const host = document.createElement("div");
  host.innerHTML = html;
  const el = host.firstElementChild as HTMLElement;
  document.body.appendChild(host);
  el.focus();
  return el;
}

function press(target: Element, init: KeyboardEventInit): KeyboardEvent {
  const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(event);
  return event;
}

const xtermInput = () => paneHandle("t1").container.querySelector("textarea")!;

function compose(target: EventTarget, type: "compositionstart" | "compositionupdate" | "compositionend"): void {
  target.dispatchEvent(new CompositionEvent(type, { bubbles: true }));
}

/** Shift+Enter from xterm's input: the document handler sends ESC CR unless a composition holds it off. */
function shiftEnter(init: KeyboardEventInit = {}): void {
  posted = [];
  press(xtermInput(), { key: "Enter", shiftKey: true, ...init });
}

/** What xterm's own key handler (InputHandler, via the factory) says about Ctrl+Tab: false = taken. */
function xtermHandlesCtrlTab(): boolean {
  const handler = xterm.keyHandlers.at(-1)!;
  return handler(new KeyboardEvent("keydown", { key: "Tab", ctrlKey: true }));
}

describe("IME composition in the shipped webview", () => {
  it("holds both key paths off from a terminal's compositionstart to its compositionend", async () => {
    await bootWithSplit();
    compose(xtermInput(), "compositionstart");
    shiftEnter();
    expect(inputs()).toEqual([]);
    expect(xtermHandlesCtrlTab()).toBe(true);

    compose(xtermInput(), "compositionend");
    shiftEnter();
    expect(inputs()).toEqual([{ type: "input", tabId: expect.any(String), data: "\x1b\r" }]);
    expect(xtermHandlesCtrlTab()).toBe(false);
  });

  it("lets the shortcuts back when the composing input loses focus without compositionend", async () => {
    await bootWithSplit();
    compose(xtermInput(), "compositionstart");
    xtermInput().dispatchEvent(new FocusEvent("blur"));
    shiftEnter();
    expect(inputs()).toHaveLength(1);
    expect(xtermHandlesCtrlTab()).toBe(false);
  });

  it("lets the shortcuts back when the view is hidden mid-composition", async () => {
    await bootWithSplit();
    compose(xtermInput(), "compositionstart");
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    document.dispatchEvent(new Event("visibilitychange"));
    hidden.mockRestore();
    shiftEnter();
    expect(inputs()).toHaveLength(1);
  });

  it("lets the shortcuts back 30 seconds after the last composition event", async () => {
    await bootWithSplit();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      compose(xtermInput(), "compositionstart");
      vi.advanceTimersByTime(29_999);
      shiftEnter();
      expect(inputs()).toEqual([]);
      vi.advanceTimersByTime(1);
      shiftEnter();
      expect(inputs()).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a composition left open in a text field does not hold the terminal's shortcuts off", async () => {
    await bootWithSplit();
    const rename = field("<input type='text'>");
    compose(rename, "compositionstart");
    shiftEnter();
    expect(inputs()).toHaveLength(1);
    expect(xtermHandlesCtrlTab()).toBe(false);
  });

  it("a key the browser marks as composing is left alone by the document handler", async () => {
    await bootWithSplit();
    shiftEnter({ isComposing: true });
    expect(inputs()).toEqual([]);
  });
});
