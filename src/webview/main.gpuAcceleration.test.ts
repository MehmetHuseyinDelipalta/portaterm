// @vitest-environment jsdom
// src/webview/main.gpuAcceleration.test.ts — the renderer choice through the shipped webview.
//
// `TerminalFactory.webgl.test.ts` owns the renderer switching itself; this boots
// the real `main.ts` inside the real webview HTML and drives it with the host's
// `init` and `configUpdate`, so the route from those messages to the factory —
// and the repaint after a lost WebGL context — cannot break silently.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as vscode from "vscode";
import { getTerminalHtml } from "../providers/webviewHtml";

// Every test re-imports the whole webview bundle entry; under a loaded full-suite
// run that cold import alone can pass the 5s default (seen at load ~11).
vi.setConfig({ testTimeout: 30_000 });

// ─── xterm stand-in ─────────────────────────────────────────────────
// Records each terminal's onData and private onUserInput listeners so a test
// can emit "typed" chunks (user-input flag, then data) and xterm's own replies.

const webgl = vi.hoisted(() => ({
  created: [] as Array<{ disposed: boolean }>,
  loaded: [] as unknown[],
  contextLoss: [] as Array<() => void>,
  refreshes: [] as Array<[number, number]>,
}));

const xterm = vi.hoisted(() => {
  const byElement = new Map<Element, { data?: (d: string) => void; userInput?: () => void }>();
  const all: Array<{ container?: Element; data?: (d: string) => void; userInput?: () => void }> = [];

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
    private readonly handle: { container?: Element; data?: (d: string) => void; userInput?: () => void } = {};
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
      this.textarea.className = "xterm-helper-textarea"; // what real xterm calls its input
      this.element.appendChild(this.textarea);
      container.appendChild(this.element);
      this.handle.container = container;
      byElement.set(container, this.handle);
    }
    loadAddon(addon: unknown) {
      webgl.loaded.push(addon);
    }
    focus() {}
    blur() {}
    resize() {}
    write(_d: unknown, cb?: () => void) {
      cb?.();
    }
    writeln() {}
    clear() {}
    reset() {}
    refresh(start: number, end: number) {
      webgl.refreshes.push([start, end]);
    }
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
    dispose() {}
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
    disposed = false;
    constructor() {
      webgl.created.push(this);
    }
    onContextLoss(listener: () => void) {
      webgl.contextLoss.push(listener);
    }
    dispose() {
      this.disposed = true;
    }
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

async function boot(config: Record<string, unknown>) {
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
    config: { fontSize: 14, cursorBlink: false, scrollback: 1000, fontFamily: "", ...config },
    rootGeneration: 0,
    workspaceRoot: null,
    resolvedWorkspaceRoot: null,
    worktreeHasRepo: false,
    worktreeRowActivation: "focus",
    vaultActionsAvailable: true,
  });
  await vi.waitFor(() => expect(xterm.all.some((t) => t.container)).toBe(true));
  posted = [];
}

beforeEach(() => {
  vi.resetModules();
  xterm.all.length = 0;
  webgl.created.length = 0;
  webgl.loaded.length = 0;
  webgl.contextLoss.length = 0;
  webgl.refreshes.length = 0;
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

const live = () => webgl.created.filter((a) => !a.disposed);

describe("gpuAcceleration in the shipped webview", () => {
  it("loads WebGL for a terminal when init says 'auto'", async () => {
    await boot({ gpuAcceleration: "auto" });
    expect(webgl.created).toHaveLength(1);
    expect(webgl.loaded).toContain(webgl.created[0]);
  });

  it("keeps a terminal on the DOM renderer when init says 'off'", async () => {
    await boot({ gpuAcceleration: "off" });
    expect(webgl.created).toEqual([]);
  });

  it("switches an open terminal off and back on from configUpdate, repainting on the way off", async () => {
    await boot({ gpuAcceleration: "auto" });

    host({ type: "configUpdate", config: { gpuAcceleration: "off" } });
    expect(live()).toEqual([]);
    expect(webgl.refreshes).toEqual([[0, 23]]);

    host({ type: "configUpdate", config: { gpuAcceleration: "auto" } });
    expect(live()).toHaveLength(1);
    expect(webgl.created).toHaveLength(2);
  });

  it("a tab opened after the switch follows it", async () => {
    await boot({ gpuAcceleration: "auto" });
    host({ type: "configUpdate", config: { gpuAcceleration: "off" } });
    host({ type: "tabCreated", tabId: "t2", name: "Terminal 2" });
    await vi.waitFor(() => expect(xterm.all.filter((t) => t.container)).toHaveLength(2));
    expect(webgl.created).toHaveLength(1);
  });

  it("repaints every row when the WebGL context is lost", async () => {
    await boot({ gpuAcceleration: "auto" });
    webgl.contextLoss[0]();
    expect(live()).toEqual([]);
    expect(webgl.refreshes).toEqual([[0, 23]]);
  });
});
