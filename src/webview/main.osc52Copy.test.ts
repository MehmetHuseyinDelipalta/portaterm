// @vitest-environment jsdom
// src/webview/main.osc52Copy.test.ts — OSC 52 copy through the shipped webview.
//
// `osc52.test.ts` owns which payloads are a copy; this boots the real `main.ts`
// inside the real webview HTML and checks that every terminal it mounts — the
// active tab's and a background one's — posts a program's copy to the host.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as vscode from "vscode";
import { getTerminalHtml } from "../providers/webviewHtml";

// Every test re-imports the whole webview bundle entry; under a loaded full-suite
// run that cold import alone can pass the 5s default.
vi.setConfig({ testTimeout: 30_000 });

// ─── xterm stand-in ─────────────────────────────────────────────────
// Records each terminal's OSC handlers so a test can feed it an OSC 52.

const xterm = vi.hoisted(() => {
  interface Handle {
    container?: Element;
    data?: (d: string) => void;
    userInput?: () => void;
    osc: Map<number, Array<(data: string) => boolean | Promise<boolean>>>;
  }
  const byElement = new Map<Element, Handle>();
  const all: Handle[] = [];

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
      registerOscHandler: (ident: number, handler: (data: string) => boolean | Promise<boolean>) => {
        const list = this.handle.osc.get(ident) ?? [];
        list.push(handler);
        this.handle.osc.set(ident, list);
        return { dispose: () => list.splice(list.indexOf(handler), 1) };
      },
      registerCsiHandler: () => ({ dispose: () => {} }),
      registerDcsHandler: () => ({ dispose: () => {} }),
      registerEscHandler: () => ({ dispose: () => {} }),
    };
    unicode = { activeVersion: "6" };
    private readonly handle: Handle = { osc: new Map() };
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
      return handle;
    }
  }
  throw new Error(`no terminal mounted for ${sessionId}`);
}

/** Feed `sessionId`'s terminal an OSC 52 the way xterm's parser would: every handler, newest first, until one consumes it. */
async function osc52(sessionId: string, data: string): Promise<boolean> {
  const handlers = [...(paneHandle(sessionId).osc.get(52) ?? [])].reverse();
  for (const handler of handlers) {
    if (await handler(data)) {
      return true;
    }
  }
  return false;
}

const b64 = (text: string): string => Buffer.from(text, "utf8").toString("base64");
const copies = () => posted.filter((m) => m.type === "osc52Copy");

async function boot(tabs: Array<{ id: string; isActive: boolean }>) {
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
    tabs: tabs.map((t, i) => ({ ...t, name: `Terminal ${i + 1}`, customName: null, isSplitPane: false })),
    config: { fontSize: 14, cursorBlink: false, scrollback: 1000, fontFamily: "" },
    rootGeneration: 0,
    workspaceRoot: null,
    resolvedWorkspaceRoot: null,
    worktreeHasRepo: false,
    worktreeRowActivation: "focus",
    vaultActionsAvailable: true,
  });
  await vi.waitFor(() => {
    for (const t of tabs) {
      paneHandle(t.id);
    }
  });
  posted = [];
}

beforeEach(() => {
  vi.resetModules();
  xterm.all.length = 0;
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

describe("OSC 52 copy in the shipped webview", () => {
  it("posts a zellij copy from the active terminal to the host", async () => {
    await boot([{ id: "t1", isActive: true }]);
    expect(await osc52("t1", `c;${b64("  selected in zellij\n")}`)).toBe(true);
    expect(copies()).toEqual([{ type: "osc52Copy", text: "  selected in zellij\n" }]);
  });

  it("posts a copy from a background tab's terminal too", async () => {
    await boot([
      { id: "t1", isActive: true },
      { id: "t2", isActive: false },
    ]);
    await osc52("t2", `c;${b64("from tab two")}`);
    expect(copies()).toEqual([{ type: "osc52Copy", text: "from tab two" }]);
  });

  it("consumes a clipboard query without asking the host for anything", async () => {
    await boot([{ id: "t1", isActive: true }]);
    expect(await osc52("t1", "c;?")).toBe(true);
    expect(posted).toEqual([]);
  });

  it("registers exactly one OSC 52 handler per terminal", async () => {
    await boot([{ id: "t1", isActive: true }]);
    expect(paneHandle("t1").osc.get(52)).toHaveLength(1);
  });
});
