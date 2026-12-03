// @vitest-environment jsdom
// src/extension.osc52Copy.test.ts — OSC 52 copy as the shipped `activate` wires it.
//
// `osc52Clipboard.test.ts` owns the host's checks; this owns that every surface
// `activate` creates — the sidebar, the bottom panel and an editor-area
// terminal — hands a webview's `osc52Copy` to the VS Code clipboard, and that
// `portaterm.clipboard.osc52Write: false` stops it on each of them.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.setConfig({ testTimeout: 30_000 });

// Panes need sessions, and sessions need a pty: the shared stand-ins spawn nothing.
vi.mock("./pty/PtyManager", async () => (await import("./test/sessionMocks")).ptyManagerMock());
vi.mock("./pty/PtySession", async () => (await import("./test/sessionMocks")).ptySessionMock());

beforeAll(async () => {
  await import("./extension");
}, 120_000);

const TMP = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "osc52-copy-")));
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

/** Stand in for the VS Code clipboard on the mock `env` the extension imports. */
async function stubClipboard() {
  const vscode = await import("./test/__mocks__/vscode");
  const writeText = vi.fn(async (_text: string) => {});
  (vscode.env as Record<string, unknown>).clipboard = { writeText };
  return { writeText, setConfig: vscode.__setConfigValues };
}

async function editorSurface(h: Awaited<ReturnType<typeof activateWithViews>>) {
  await h.run("portaterm.newTerminalInEditor");
  const editor = h.editors[0];
  if (!editor) {
    throw new Error("newTerminalInEditor opened no panel");
  }
  await firstSession(editor);
  return editor;
}

describe("OSC 52 copy as activate wires it", () => {
  it("writes a copy from the sidebar, the panel and an editor terminal to the clipboard", async () => {
    const h = await activateWithViews();
    const { writeText } = await stubClipboard();
    await firstSession(h.sidebar);
    await firstSession(h.panel);
    const editor = await editorSurface(h);

    h.sidebar.send({ type: "osc52Copy", text: "from sidebar" });
    h.panel.send({ type: "osc52Copy", text: "from panel" });
    editor.send({ type: "osc52Copy", text: "from editor" });

    await vi.waitFor(() => expect(writeText).toHaveBeenCalledTimes(3));
    expect(writeText.mock.calls.map(([t]) => t)).toEqual(["from sidebar", "from panel", "from editor"]);
  });

  it("writes nothing from any surface when portaterm.clipboard.osc52Write is false", async () => {
    const h = await activateWithViews();
    const { writeText, setConfig } = await stubClipboard();
    setConfig({ "portaterm.clipboard.osc52Write": false });
    await firstSession(h.sidebar);
    await firstSession(h.panel);
    const editor = await editorSurface(h);

    h.sidebar.send({ type: "osc52Copy", text: "a" });
    h.panel.send({ type: "osc52Copy", text: "b" });
    editor.send({ type: "osc52Copy", text: "c" });
    // Turned back on, the next copy from each surface lands: had the ones before
    // been written late, they would show up here as well.
    setConfig({ "portaterm.clipboard.osc52Write": true });
    h.sidebar.send({ type: "osc52Copy", text: "d" });
    h.panel.send({ type: "osc52Copy", text: "e" });
    editor.send({ type: "osc52Copy", text: "f" });
    await vi.waitFor(() => expect(writeText).toHaveBeenCalledTimes(3));
    expect(writeText.mock.calls.map(([t]) => t)).toEqual(["d", "e", "f"]);
  });

  it("ignores a malformed osc52Copy without writing", async () => {
    const h = await activateWithViews();
    const { writeText } = await stubClipboard();
    await firstSession(h.sidebar);
    h.sidebar.send({ type: "osc52Copy" });
    h.sidebar.send({ type: "osc52Copy", text: "" });
    h.sidebar.send({ type: "osc52Copy", text: "ok" });
    await vi.waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    expect(writeText).toHaveBeenCalledWith("ok");
  });
});
