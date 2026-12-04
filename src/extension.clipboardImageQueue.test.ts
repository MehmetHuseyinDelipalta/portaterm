// @vitest-environment jsdom
// src/extension.clipboardImageQueue.test.ts — clipboard-image messages as `activate` wires them.
//
// `clipboardImageQueue.test.ts` owns the queue's rules; this owns that the
// shipped providers — sidebar, panel and editor — all hand their messages to
// the one host queue, so pastes from different webviews cannot interleave on
// the OS clipboard, that each trigger reaches the pane that pasted, and that
// each reply goes back to the webview that asked, with its requestId.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.setConfig({ testTimeout: 30_000 });

const pty = vi.hoisted(() => ({ writes: [] as Array<[string, string]> }));

// Panes need sessions, and sessions need a pty: the shared stand-ins spawn
// nothing. The session's writes are recorded to see where a trigger lands.
vi.mock("./pty/PtyManager", async () => (await import("./test/sessionMocks")).ptyManagerMock());
vi.mock("./pty/PtySession", async () => {
  const { PtySession } = (await import("./test/sessionMocks")).ptySessionMock();
  class RecordingPtySession extends PtySession {
    constructor(id: string) {
      super(id);
      this.write.mockImplementation((data: string) => void pty.writes.push([id, data]));
    }
  }
  return { PtySession: RecordingPtySession };
});

// The OS clipboard: each operation logs when it starts and waits for the test
// to let it finish, so overlap would show in the log.
const clip = vi.hoisted(() => {
  const log: string[] = [];
  const pending: Array<() => void> = [];
  const contexts: Array<{ agentKind?: string; platform?: string }> = [];
  const hold = () => new Promise<void>((resolve) => pending.push(resolve));
  return { log, pending, contexts, hold };
});
vi.mock("./providers/clipboardImageSync", () => ({
  handlePasteClipboardImage: async (
    payload: { tabId: string },
    write: (id: string, data: string) => void,
    context: { agentKind?: string; platform?: string },
  ) => {
    clip.contexts.push(context);
    clip.log.push(`write image for ${payload.tabId}`);
    await clip.hold();
    write(payload.tabId, "<trigger>");
  },
  handlePasteOsClipboardImage: async (
    tabId: string,
    write: (id: string, data: string) => void,
    context: { agentKind?: string; platform?: string },
  ) => {
    clip.contexts.push(context);
    clip.log.push(`read image for ${tabId}`);
    await clip.hold();
    write(tabId, "<trigger>");
    return { mimeType: "image/png", data: "UE5H" };
  },
  readImageFromOsClipboard: async () => {
    clip.log.push("read preview");
    await clip.hold();
    return { mimeType: "image/png", data: "UE5H" };
  },
}));

beforeAll(async () => {
  await import("./extension");
}, 120_000);

const TMP = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "clipboard-image-queue-")));
afterAll(() => fs.rmSync(TMP, { recursive: true, force: true }));

let subscriptions: Array<{ dispose(): unknown }> = [];
let teardown: (() => Promise<void> | void) | undefined;

afterEach(async () => {
  await teardown?.();
  teardown = undefined;
  for (const subscription of subscriptions.splice(0)) {
    subscription.dispose();
  }
  vi.restoreAllMocks();
});

beforeEach(() => {
  vi.resetModules();
});

interface Surface {
  send(msg: unknown): void;
  posted: Array<{ type?: string; [key: string]: unknown }>;
}

async function activateWithViews() {
  const { activate, deactivate } = await import("./extension");
  teardown = deactivate;
  const vscode = await import("./test/__mocks__/vscode");
  vscode.__resetAll();
  (vscode.extensions as { onDidChange?: unknown }).onDidChange = () => ({ dispose: () => {} });
  const win = vscode.window as Record<string, unknown>;
  win.state ??= { focused: true, active: true };
  win.onDidChangeWindowState ??= () => ({ dispose: () => {} });
  win.tabGroups ??= { all: [], onDidChangeTabs: () => ({ dispose: () => {} }) };
  // The store watchers are not under test; a quiet stand-in keeps the log readable.
  (vscode.workspace as Record<string, unknown>).createFileSystemWatcher = () => ({
    onDidCreate: () => ({ dispose: () => {} }),
    onDidChange: () => ({ dispose: () => {} }),
    onDidDelete: () => ({ dispose: () => {} }),
    dispose: () => {},
  });

  const commands = new Map<string, (...args: unknown[]) => unknown>();
  vi.spyOn(vscode.commands, "registerCommand").mockImplementation((command, callback) => {
    commands.set(command, callback);
    return { dispose: () => commands.delete(command) };
  });
  // Editor-area terminals: the shared mock panel, made the active editor and
  // recording what it is sent.
  const editors: Array<Surface & { panel: { active: boolean } }> = [];
  const createPanel = vscode.window.createWebviewPanel;
  vi.spyOn(vscode.window, "createWebviewPanel").mockImplementation(((...args: Parameters<typeof createPanel>) => {
    const panel = Object.assign(createPanel(...args), { active: true });
    const posted: Surface["posted"] = [];
    panel.webview.postMessage = async (msg: unknown) => {
      posted.push(msg as Surface["posted"][number]);
      return true;
    };
    editors.push({
      panel,
      posted,
      send: (msg) => {
        for (const h of panel.__messageHandlers) {
          h(msg);
        }
      },
    });
    return panel;
  }) as never);
  const providers = new Map<string, { resolveWebviewView(view: unknown, ctx: unknown, token: unknown): unknown }>();
  vi.spyOn(vscode.window, "registerWebviewViewProvider").mockImplementation((viewType, provider) => {
    providers.set(viewType, provider as never);
    return { dispose: () => {} };
  });

  subscriptions = [];
  await activate({
    // The repository root: spawning a pane copies its shell-integration scripts.
    extensionUri: { fsPath: path.resolve(__dirname, "..") },
    subscriptions,
    globalState: { get: () => undefined, update: async () => {}, keys: () => [] },
    workspaceState: { get: () => undefined, update: async () => {}, keys: () => [] },
    globalStorageUri: { fsPath: path.join(TMP, "storage") },
    storageUri: { fsPath: path.join(TMP, "workspace-storage") },
    extensionPath: path.resolve(__dirname, ".."),
    logUri: { fsPath: path.join(TMP, "log") },
    secrets: { get: async () => undefined, store: async () => {}, delete: async () => {} },
    environmentVariableCollection: { replace: () => {}, append: () => {}, prepend: () => {}, clear: () => {} },
  } as never);

  const resolve = (viewType: string): Surface => {
    const provider = providers.get(viewType);
    if (!provider) {
      throw new Error(`activate registered no ${viewType} provider`);
    }
    const handlers: Array<(msg: unknown) => void> = [];
    const posted: Surface["posted"] = [];
    provider.resolveWebviewView(
      {
        visible: true,
        viewType,
        webview: {
          html: "",
          options: {},
          cspSource: "https://mock.csp.source",
          asWebviewUri: (uri: { fsPath: string }) => uri.fsPath,
          onDidReceiveMessage: (h: (msg: unknown) => void) => {
            handlers.push(h);
            return { dispose: () => {} };
          },
          postMessage: async (msg: { type?: string }) => {
            posted.push(msg);
            return true;
          },
        },
        onDidChangeVisibility: () => ({ dispose: () => {} }),
        onDidDispose: () => ({ dispose: () => {} }),
      },
      {},
      {},
    );
    return {
      posted,
      send: (msg) => {
        for (const h of handlers) {
          h(msg);
        }
      },
    };
  };
  const run = async (command: string, ...args: unknown[]) => {
    const handler = commands.get(command);
    if (!handler) {
      throw new Error(`${command} is not registered`);
    }
    await handler(...args);
  };
  return { commands, run, editors, sidebar: resolve("portaterm.sidebar"), panel: resolve("portaterm.panel") };
}

/** Bring a surface up and return the session its first terminal runs. */
async function firstSession(surface: Surface): Promise<string> {
  surface.send({ type: "ready" });
  let id: string | undefined;
  await vi.waitFor(
    () => {
      const init = surface.posted.find((m) => m.type === "init") as { tabs?: Array<{ id: string }> } | undefined;
      id = init?.tabs?.[0]?.id;
      expect(id).toBeTypeOf("string");
    },
    { timeout: 10_000 },
  );
  return id!;
}

/** Let the operation now holding the clipboard finish. */
async function release(): Promise<void> {
  await vi.waitFor(() => expect(clip.pending.length).toBeGreaterThan(0));
  clip.pending.shift()!();
}

const triggers = () => pty.writes.filter(([, data]) => data === "<trigger>");

beforeEach(() => {
  clip.log.length = 0;
  clip.pending.length = 0;
  clip.contexts.length = 0;
  pty.writes.length = 0;
});

describe("clipboard-image messages as activate wires them", () => {
  it("runs pastes from the sidebar and an editor terminal one at a time, each trigger to its own pane", async () => {
    const h = await activateWithViews();
    const sidebarSession = await firstSession(h.sidebar);
    await h.run("portaterm.newTerminalInEditor");
    const editor = h.editors[0];
    if (!editor) {
      throw new Error("newTerminalInEditor opened no panel");
    }
    const editorSession = await firstSession(editor);

    h.sidebar.send({ type: "pasteClipboardImage", tabId: sidebarSession, mimeType: "image/png", data: "QUJD" });
    editor.send({ type: "pasteClipboardImage", tabId: editorSession, mimeType: "image/png", data: "REVG" });

    await vi.waitFor(() => expect(clip.log).toEqual([`write image for ${sidebarSession}`]));
    await release();
    await vi.waitFor(() => expect(triggers()).toEqual([[sidebarSession, "<trigger>"]]));
    // The editor's image is written only after the sidebar's CLI was signalled
    // and given its grace period.
    expect(clip.log).toEqual([`write image for ${sidebarSession}`]);
    await vi.waitFor(() => expect(clip.log).toHaveLength(2), { timeout: 5_000 });
    expect(clip.log[1]).toBe(`write image for ${editorSession}`);
    await release();
    await vi.waitFor(() =>
      expect(triggers()).toEqual([
        [sidebarSession, "<trigger>"],
        [editorSession, "<trigger>"],
      ]),
    );
  });

  it("answers the panel's preview request in the panel, with its requestId", async () => {
    const h = await activateWithViews();
    const panelSession = await firstSession(h.panel);
    await firstSession(h.sidebar);

    h.panel.send({ type: "requestClipboardImagePreview", tabId: panelSession, requestId: "r7" });
    await release();

    await vi.waitFor(() =>
      expect(h.panel.posted.filter((m) => m.type === "clipboardImagePreview")).toEqual([
        { type: "clipboardImagePreview", tabId: panelSession, requestId: "r7", mimeType: "image/png", data: "UE5H" },
      ]),
    );
    expect(h.sidebar.posted.filter((m) => m.type === "clipboardImagePreview")).toEqual([]);
  });

  it("queues an editor's OS-clipboard paste behind a sidebar preview read, and answers the editor", async () => {
    const h = await activateWithViews();
    const sidebarSession = await firstSession(h.sidebar);
    await h.run("portaterm.newTerminalInEditor");
    const editor = h.editors[0]!;
    const editorSession = await firstSession(editor);

    h.sidebar.send({ type: "requestClipboardImagePreview", tabId: sidebarSession, requestId: "s1" });
    editor.send({ type: "pasteOsClipboardImage", tabId: editorSession, requestId: "e1" });
    await vi.waitFor(() => expect(clip.log).toEqual(["read preview"]));
    await release();
    await vi.waitFor(() => expect(clip.log).toEqual(["read preview", `read image for ${editorSession}`]));
    await release();

    await vi.waitFor(() =>
      expect(editor.posted.filter((m) => m.type === "clipboardImagePreview")).toEqual([
        { type: "clipboardImagePreview", tabId: editorSession, requestId: "e1", mimeType: "image/png", data: "UE5H" },
      ]),
    );
    expect(triggers()).toEqual([[editorSession, "<trigger>"]]);
  });

  it("answers the panel's OS-clipboard paste in the panel and types the trigger into its pane", async () => {
    const h = await activateWithViews();
    const panelSession = await firstSession(h.panel);

    h.panel.send({ type: "pasteOsClipboardImage", tabId: panelSession, requestId: "p9" });
    await release();

    await vi.waitFor(() =>
      expect(h.panel.posted.filter((m) => m.type === "clipboardImagePreview")).toEqual([
        { type: "clipboardImagePreview", tabId: panelSession, requestId: "p9", mimeType: "image/png", data: "UE5H" },
      ]),
    );
    expect(triggers()).toEqual([[panelSession, "<trigger>"]]);
  });

  it("resolves the pasting pane's agent through the session manager, in the sidebar and the panel", async () => {
    const h = await activateWithViews();
    const sidebarSession = await firstSession(h.sidebar);
    const panelSession = await firstSession(h.panel);
    const { SessionManager } = await import("./session/SessionManager");
    const real = SessionManager.prototype.getSession;
    vi.spyOn(SessionManager.prototype, "getSession").mockImplementation(function (this: unknown, id: string) {
      const session = real.call(this, id);
      return session && { ...session, isAgentLaunch: true, shell: id === sidebarSession ? "codex" : "opencode" };
    } as never);

    h.sidebar.send({ type: "pasteClipboardImage", tabId: sidebarSession, mimeType: "image/png", data: "QUJD" });
    await release();
    h.panel.send({ type: "pasteOsClipboardImage", tabId: panelSession, requestId: "p1" });
    await release();

    await vi.waitFor(() =>
      expect(clip.contexts).toEqual([
        { agentKind: "codex", platform: process.platform },
        { agentKind: "opencode", platform: process.platform },
      ]),
    );
  });
});
