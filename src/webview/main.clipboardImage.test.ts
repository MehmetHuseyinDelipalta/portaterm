// @vitest-environment jsdom
// src/webview/main.clipboardImage.test.ts — clipboard images through the shipped webview.
//
// `clipboardImageRequests.test.ts` owns the matching rules; this boots the real
// `main.ts` in the real webview HTML and shows that a host reply joins a pane's
// image-preview cache only when it answers that pane's newest request, in time
// and with no dialog open — and that a captured image is cached only once it
// was actually sent to the host.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as vscode from "vscode";
import { getTerminalHtml } from "../providers/webviewHtml";

// Every pane's preview cache, in creation order: t1 first, then the split p2 —
// which, as the newest pane, is the active one every paste goes to.
const stores = vi.hoisted(() => ({ all: [] as Array<{ added: Blob[] }> }));
vi.mock("./links/PastedImageStore", () => ({
  PastedImageStore: class {
    added: Blob[] = [];
    constructor() {
      stores.all.push(this);
    }
    add(blob: Blob) {
      this.added.push(blob);
      return { url: "blob:x", mimeType: blob.type, byteSize: blob.size, index: this.added.length };
    }
    resolveRecent() {
      return undefined;
    }
    dispose() {}
  },
}));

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
  stores.all.length = 0;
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
  Reflect.deleteProperty(navigator, "clipboard");
  for (const [target, type, listener, options] of installed.splice(0)) {
    target.removeEventListener(type, listener, options as EventListenerOptions);
  }
  vi.restoreAllMocks();
});

function press(target: Element, init: KeyboardEventInit): KeyboardEvent {
  const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(event);
  return event;
}

const xtermInput = () => paneHandle("t1").container.querySelector("textarea")!;

const ACTIVE = "p2";
const OTHER = "t1";
const activeStore = () => stores.all[1]!;
const otherStore = () => stores.all[0]!;
const requestsOf = (type: string) =>
  posted.filter((m) => m.type === type) as unknown as Array<{ tabId: string; requestId: string }>;
const settle = () => new Promise((r) => setTimeout(r, 50));

/** macOS Ctrl+V in the active pane, whose clipboard the webview cannot see: the webview asks the host. */
async function previewRequest(): Promise<{ tabId: string; requestId: string }> {
  const before = requestsOf("requestClipboardImagePreview").length;
  press(xtermInput(), { key: "v", ctrlKey: true });
  await vi.waitFor(() => expect(requestsOf("requestClipboardImagePreview")).toHaveLength(before + 1));
  return requestsOf("requestClipboardImagePreview").at(-1)!;
}

function reply(request: { tabId: string; requestId?: string }, data = "UE5H"): void {
  host({
    type: "clipboardImagePreview",
    tabId: request.tabId,
    requestId: request.requestId,
    mimeType: "image/png",
    data,
  });
}

function pasteImage(target: Element): Event {
  const file = new File([new Uint8Array([137, 80, 78, 71])], "shot.png", { type: "image/png" });
  const event = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "clipboardData", {
    value: {
      items: Object.assign([{ kind: "file", type: "image/png", getAsFile: () => file }], { length: 1 }),
      getData: () => "",
      types: ["Files"],
    },
  });
  target.dispatchEvent(event);
  return event;
}

function openModal(): void {
  const dialog = document.createElement("div");
  dialog.setAttribute("role", "dialog");
  dialog.setAttribute("aria-modal", "true");
  document.body.appendChild(dialog);
}

describe("host clipboard-image replies in the shipped webview (macOS Ctrl+V)", () => {
  beforeEach(() => {
    vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
    // The webview's own clipboard read finds no image, so the host is asked.
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { read: async () => [] } });
  });

  it("asks with a requestId and caches the reply to it in the pane that asked, once", async () => {
    await bootWithSplit();
    const request = await previewRequest();
    expect(request).toMatchObject({ tabId: ACTIVE, requestId: expect.any(String) });

    reply(request);
    reply(request);
    expect(activeStore().added).toHaveLength(1);
    expect(otherStore().added).toEqual([]);
  });

  it("ignores a reply with another id, with none, or addressed to another pane", async () => {
    await bootWithSplit();
    const request = await previewRequest();
    reply({ tabId: ACTIVE, requestId: "someone-else" });
    reply({ tabId: ACTIVE });
    reply({ tabId: OTHER, requestId: request.requestId });
    expect(stores.all.flatMap((s) => s.added)).toEqual([]);
    // The real answer is still accepted afterwards.
    reply(request);
    expect(activeStore().added).toHaveLength(1);
  });

  it("drops the answer to an older request once the pane asked again", async () => {
    await bootWithSplit();
    const older = await previewRequest();
    const newer = await previewRequest();
    expect(newer.requestId).not.toBe(older.requestId);
    reply(older);
    expect(activeStore().added).toEqual([]);
    reply(newer);
    expect(activeStore().added).toHaveLength(1);
  });

  it("drops a pending answer once the user pressed paste again in the pane", async () => {
    await bootWithSplit();
    const request = await previewRequest();
    press(xtermInput(), { key: "v", ctrlKey: true });
    reply(request);
    expect(activeStore().added).toEqual([]);
    // The new press asks again (wait for it, so no probe outlives the test); that answer counts.
    await vi.waitFor(() => expect(requestsOf("requestClipboardImagePreview")).toHaveLength(2));
    reply(requestsOf("requestClipboardImagePreview")[1]!);
    expect(activeStore().added).toHaveLength(1);
  });

  it("drops a pending answer once an image was pasted into the pane meanwhile", async () => {
    await bootWithSplit();
    const request = await previewRequest();
    pasteImage(xtermInput());
    await vi.waitFor(() => expect(activeStore().added).toHaveLength(1)); // the pasted image itself
    reply(request);
    await settle();
    expect(activeStore().added).toHaveLength(1);
  });

  it("drops an answer that arrives while a dialog is open", async () => {
    await bootWithSplit();
    const request = await previewRequest();
    openModal();
    reply(request);
    expect(activeStore().added).toEqual([]);
  });

  it("drops an answer later than 15 seconds", async () => {
    await bootWithSplit();
    const start = Date.now();
    const request = await previewRequest();
    vi.spyOn(Date, "now").mockReturnValue(start + 60_000);
    reply(request);
    expect(activeStore().added).toEqual([]);
  });

  it("caches nothing for an empty answer", async () => {
    await bootWithSplit();
    reply(await previewRequest(), "");
    expect(activeStore().added).toEqual([]);
  });
});

describe("macOS Ctrl+V whose image the webview can see itself", () => {
  it("caches the image for preview without asking the host or forwarding it", async () => {
    vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
    const image = new Blob([new Uint8Array([137, 80, 78, 71])], { type: "image/png" });
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { read: async () => [{ types: ["image/png"], getType: async () => image }] },
    });
    await bootWithSplit();
    press(xtermInput(), { key: "v", ctrlKey: true });
    await vi.waitFor(() => expect(activeStore().added).toHaveLength(1));
    expect(requestsOf("requestClipboardImagePreview")).toEqual([]);
    expect(requestsOf("pasteClipboardImage")).toEqual([]);
  });
});

describe("a Windows paste the host reads (pasteOsClipboardImage)", () => {
  beforeEach(() => {
    vi.spyOn(navigator, "platform", "get").mockReturnValue("Win32");
  });

  function emptyPaste(): void {
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", {
      value: { items: Object.assign([], { length: 0 }), getData: () => "", types: [] },
    });
    xtermInput().dispatchEvent(event);
  }

  it("asks with a requestId and caches the image the host answers with", async () => {
    await bootWithSplit();
    emptyPaste();
    const [request] = requestsOf("pasteOsClipboardImage");
    expect(request).toMatchObject({ tabId: ACTIVE, requestId: expect.any(String) });
    reply(request!);
    expect(activeStore().added).toHaveLength(1);
  });

  it("a miss closes the request: a late image for it is not cached", async () => {
    await bootWithSplit();
    emptyPaste();
    const [request] = requestsOf("pasteOsClipboardImage");
    host({ type: "osClipboardPasteMiss", tabId: ACTIVE, requestId: request!.requestId });
    reply(request!);
    expect(activeStore().added).toEqual([]);
  });

  it("a miss for another request leaves the open one alone", async () => {
    await bootWithSplit();
    emptyPaste();
    const [request] = requestsOf("pasteOsClipboardImage");
    host({ type: "osClipboardPasteMiss", tabId: ACTIVE, requestId: "older" });
    reply(request!);
    expect(activeStore().added).toHaveLength(1);
  });
});

describe("an image captured by the webview", () => {
  it("is sent to the host for its pane and cached there once sent", async () => {
    await bootWithSplit();
    pasteImage(xtermInput());
    expect(activeStore().added).toEqual([]); // not before it was sent
    await vi.waitFor(() => expect(requestsOf("pasteClipboardImage")).toHaveLength(1));
    expect(requestsOf("pasteClipboardImage")[0]).toMatchObject({ tabId: ACTIVE });
    await vi.waitFor(() => expect(activeStore().added).toHaveLength(1));
  });

  it("is neither sent nor cached when a dialog opened while it was being encoded", async () => {
    await bootWithSplit();
    pasteImage(xtermInput());
    openModal();
    await settle();
    expect(requestsOf("pasteClipboardImage")).toEqual([]);
    expect(activeStore().added).toEqual([]);
  });
});
