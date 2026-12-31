// @vitest-environment jsdom
// src/webview/main.oscLinks.test.ts — OSC 8 hyperlinks through the shipped webview.
//
// `oscLinkHandler.test.ts` owns which links open; this boots the real `main.ts`
// inside the real webview HTML and checks that every terminal it mounts hands
// xterm a link handler that reaches the host as that terminal, and that a file
// link brings up the same hover preview a detected path does.

import type { ILinkHandler, ITerminalOptions } from "@xterm/xterm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as vscode from "vscode";
import { getTerminalHtml } from "../providers/webviewHtml";
import type { FilePreviewResultMessage } from "../types/messages";

// Every test re-imports the whole webview bundle entry; under a loaded full-suite
// run that cold import alone can pass the 5s default.
vi.setConfig({ testTimeout: 30_000 });

// ─── xterm stand-in ─────────────────────────────────────────────────
// Records each terminal's options, where xterm finds the OSC 8 link handler.

const xterm = vi.hoisted(() => {
  interface Handle {
    container?: Element;
    options: ITerminalOptions;
  }
  const all: Handle[] = [];

  class FakeTerminal {
    element: HTMLDivElement | undefined;
    textarea: HTMLTextAreaElement | undefined;
    options: ITerminalOptions;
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
    private readonly handle: Handle;
    _core = { coreService: { onUserInput: () => ({ dispose: () => {} }) } };
    constructor(options: ITerminalOptions = {}) {
      this.options = options;
      this.handle = { options };
      all.push(this.handle);
    }
    open(container: HTMLElement) {
      this.element = document.createElement("div");
      this.element.className = "xterm"; // the preview popup anchors to the hovered terminal
      this.textarea = document.createElement("textarea");
      this.textarea.className = "xterm-helper-textarea"; // what real xterm calls its input
      this.element.appendChild(this.textarea);
      container.appendChild(this.element);
      this.handle.container = container;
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
    onData() {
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
  return { FakeTerminal, all };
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

const RANGE = { start: { x: 1, y: 1 }, end: { x: 4, y: 1 } };

function linkHandler(sessionId: string): Required<ILinkHandler> {
  return paneHandle(sessionId).options.linkHandler as Required<ILinkHandler>;
}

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

describe("OSC 8 hyperlinks in the shipped webview", () => {
  it("opens web and file links through the host, as the terminal they were clicked in", async () => {
    await boot([
      { id: "t1", isActive: true },
      { id: "t2", isActive: false },
    ]);
    const click = new MouseEvent("click", { button: 0, cancelable: true });

    linkHandler("t1").activate(click, "https://example.com/docs", RANGE);
    linkHandler("t2").activate(click, "file:///repo/a.ts#L3", RANGE);

    expect(posted).toEqual([
      { type: "openLink", url: "https://example.com/docs" },
      { type: "openFile", path: "file:///repo/a.ts", sessionId: "t2", line: 3 },
    ]);
  });

  it("previews a hovered file link and shows the host's answer", async () => {
    await boot([{ id: "t1", isActive: true }]);
    const uri = "file:///repo/a.txt";
    const move = new MouseEvent("mousemove", { clientX: 5, clientY: 5 });
    paneHandle("t1").container?.querySelector(".xterm")?.dispatchEvent(move);
    linkHandler("t1").hover(move, uri, RANGE);
    const request = await vi.waitFor(() => {
      const found = posted.find((m) => m.type === "requestFilePreview");
      expect(found).toMatchObject({ path: uri, sessionId: "t1", requestId: expect.any(String) });
      return found as (typeof posted)[number];
    });

    const answer: FilePreviewResultMessage = {
      type: "filePreviewResult",
      path: uri,
      requestId: request.requestId as string,
      status: "ok",
      absPath: "/repo/a.txt",
      languageId: "plaintext",
      isMarkdown: false,
      truncated: false,
      totalBytes: 16,
      totalLines: 1,
      content: "hello from a.txt",
    };
    host(answer);
    await vi.waitFor(() => expect(document.body.textContent).toContain("hello from a.txt"));
  });
});
