// @vitest-environment jsdom
// src/webview/main.modalInput.test.ts — an open modal dialog keeps the
// keyboard and the clipboard away from the terminal behind it.
//
// `modalOwnership.test.ts` owns what counts as an open modal; this boots the
// real `main.ts` in the real webview HTML and shows every capture path — the
// line-editing shortcuts, Cmd+W, Ctrl+Tab, the paste event and the paste
// probe — standing down while one is open, and xterm's own input getting
// nothing either.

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
    tabs: [
      { id: "t1", name: "Terminal 1", customName: null, isActive: true, isSplitPane: false },
      { id: "t2", name: "Terminal 2", customName: null, isActive: false, isSplitPane: false },
    ],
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

const inputs = () => posted.filter((m) => m.type === "input");
const closes = () => posted.filter((m) => m.type === "closeTab" || m.type === "requestClosePane");

function press(target: Element, init: KeyboardEventInit): KeyboardEvent {
  const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(event);
  return event;
}

const xtermInput = () => paneHandle("t1").container.querySelector("textarea")!;

/** A modal dialog as the worktree prompt mounts one, with a button holding focus. */
function openModal(): { dialog: HTMLElement; button: HTMLButtonElement } {
  const dialog = document.createElement("div");
  dialog.setAttribute("role", "dialog");
  dialog.setAttribute("aria-modal", "true");
  const button = document.createElement("button");
  dialog.appendChild(button);
  document.body.appendChild(dialog);
  button.focus();
  return { dialog, button };
}

/** Whether a keydown/paste listener on xterm's own input would see the next event. */
function xtermSees(type: string, run: () => void): boolean {
  let seen = false;
  const listener = () => {
    seen = true;
  };
  xtermInput().addEventListener(type, listener);
  run();
  xtermInput().removeEventListener(type, listener);
  return seen;
}

function paste(target: Element, clipboard: { image?: boolean; text?: string }): Event {
  const file = new File([new Uint8Array([137, 80, 78, 71])], "shot.png", { type: "image/png" });
  const items = clipboard.image ? [{ kind: "file", type: "image/png", getAsFile: () => file }] : [];
  const event = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "clipboardData", {
    value: {
      items: Object.assign(items, { length: items.length }),
      getData: (type: string) => (type === "text/plain" ? (clipboard.text ?? "") : ""),
      types: clipboard.image ? ["Files"] : ["text/plain"],
    },
  });
  target.dispatchEvent(event);
  return event;
}

const activeTab = () => document.querySelector<HTMLElement>("#tab-bar .tab-item.active")?.dataset.tabId;
const imagePastes = () => posted.filter((m) => m.type === "pasteClipboardImage");
const settle = () => new Promise((r) => setTimeout(r, 250));

describe("an open modal dialog in the shipped webview", () => {
  it("keeps line-editing shortcuts from xterm's input away from the shell, and from xterm", async () => {
    await bootWithSplit();
    openModal();
    let event!: KeyboardEvent;
    expect(xtermSees("keydown", () => (event = press(xtermInput(), { key: "Enter", shiftKey: true })))).toBe(false);
    expect(event.defaultPrevented).toBe(true);
    expect(inputs()).toEqual([]);
  });

  it("consumes any key aimed at xterm, not only the shortcuts", async () => {
    await bootWithSplit();
    openModal();
    let event!: KeyboardEvent;
    expect(xtermSees("keydown", () => (event = press(xtermInput(), { key: "a" })))).toBe(false);
    expect(event.defaultPrevented).toBe(true);
  });

  it("leaves a shortcut pressed inside the dialog to the dialog", async () => {
    await bootWithSplit();
    const { button } = openModal();
    const event = press(button, { key: "Enter", shiftKey: true });
    expect(event.defaultPrevented).toBe(false);
    expect(inputs()).toEqual([]);
  });

  it("closes nothing on Cmd+W, from the dialog or xterm, and keeps it from VS Code", async () => {
    await bootWithSplit();
    const { button } = openModal();
    // VS Code's webview host script hears keys bubbling up to the window.
    let reachedWindow = 0;
    const hostListener = () => {
      reachedWindow++;
    };
    window.addEventListener("keydown", hostListener);
    const fromDialog = press(button, { key: "w", ctrlKey: true, shiftKey: true });
    const fromXterm = press(xtermInput(), { key: "w", ctrlKey: true, shiftKey: true });
    window.removeEventListener("keydown", hostListener);
    expect(closes()).toEqual([]);
    expect(fromDialog.defaultPrevented).toBe(true);
    expect(fromXterm.defaultPrevented).toBe(true);
    expect(reachedWindow).toBe(0);
  });

  it("does not switch tabs on Ctrl+Tab", async () => {
    await bootWithSplit();
    expect(activeTab()).toBe("t1");
    const { button } = openModal();
    press(button, { key: "Tab", ctrlKey: true });
    await settle();
    expect(activeTab()).toBe("t1");
  });

  it("consumes a text paste aimed at xterm, so xterm does not paste it into the shell", async () => {
    await bootWithSplit();
    openModal();
    let event!: Event;
    expect(xtermSees("paste", () => (event = paste(xtermInput(), { text: "rm -rf build" })))).toBe(false);
    expect(event.defaultPrevented).toBe(true);
  });

  it("forwards no image pasted at xterm or inside the dialog", async () => {
    await bootWithSplit();
    const { button } = openModal();
    paste(xtermInput(), { image: true });
    const inDialog = paste(button, { image: true });
    await settle();
    expect(imagePastes()).toEqual([]);
    expect(inDialog.defaultPrevented).toBe(false);
  });

  it("does not probe the clipboard for the pane on a paste shortcut", async () => {
    vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
    const read = vi.fn(async () => []);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { read } });
    await bootWithSplit();
    const { button } = openModal();
    press(button, { key: "v", ctrlKey: true });
    press(xtermInput(), { key: "v", ctrlKey: true });
    await settle();
    expect(read).not.toHaveBeenCalled();
    expect(posted.filter((m) => m.type === "requestClipboardImagePreview")).toEqual([]);
  });

  it("drops an image a paste probe finds after a dialog opened while it read the clipboard", async () => {
    let resolveRead!: (items: unknown[]) => void;
    const file = new Blob([new Uint8Array([137, 80, 78, 71])], { type: "image/png" });
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        read: () =>
          new Promise((r) => {
            resolveRead = r;
          }),
      },
    });
    await bootWithSplit();
    press(xtermInput(), { key: "v", ctrlKey: true });
    await vi.waitFor(() => expect(resolveRead).toBeTypeOf("function"));
    openModal();
    resolveRead([{ types: ["image/png"], getType: async () => file }]);
    await settle();
    expect(imagePastes()).toEqual([]);
    expect(posted.filter((m) => m.type === "requestClipboardImagePreview")).toEqual([]);
  });

  it("on macOS Ctrl+V, asks the host for no preview once a dialog opened while the clipboard was read", async () => {
    vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
    let resolveRead!: (items: unknown[]) => void;
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        read: () =>
          new Promise((r) => {
            resolveRead = r;
          }),
      },
    });
    await bootWithSplit();
    press(xtermInput(), { key: "v", ctrlKey: true });
    await vi.waitFor(() => expect(resolveRead).toBeTypeOf("function"));
    openModal();
    resolveRead([]); // no image the webview can see: it would ask the host
    await settle();
    expect(posted.filter((m) => m.type === "requestClipboardImagePreview")).toEqual([]);
  });

  it("gives the keyboard and the clipboard back once the dialog is gone or hidden", async () => {
    await bootWithSplit();
    const { dialog } = openModal();
    dialog.hidden = true;
    press(xtermInput(), { key: "Enter", shiftKey: true });
    expect(inputs()).toHaveLength(1);

    dialog.hidden = false;
    dialog.remove();
    posted = [];
    press(xtermInput(), { key: "Enter", shiftKey: true });
    expect(inputs()).toHaveLength(1);
    expect(xtermSees("paste", () => paste(xtermInput(), { text: "ls" }))).toBe(true);
    press(xtermInput(), { key: "Tab", ctrlKey: true });
    await vi.waitFor(() => expect(activeTab()).toBe("t2"));
  });
});
