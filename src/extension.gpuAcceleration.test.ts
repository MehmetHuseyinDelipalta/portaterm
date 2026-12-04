// @vitest-environment jsdom
// src/extension.gpuAcceleration.test.ts — `portaterm.gpuAcceleration` as `activate` wires it.
//
// `SettingsReader.test.ts` owns how the value is read and normalised, and
// `TerminalFactory.webgl.test.ts` owns what the webview does with it; this owns
// that the shipped `activate` carries the setting to every terminal webview —
// sidebar, panel and editor — at init and again, live, when it changes.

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

const TMP = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "gpu-acceleration-")));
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

const configUpdates = (surface: Surface) =>
  surface.posted.filter((m) => m.type === "configUpdate").map((m) => m.config as { gpuAcceleration?: string });

const initConfig = (surface: Surface) =>
  (surface.posted.find((m) => m.type === "init") as { config?: { gpuAcceleration?: string } } | undefined)?.config;

describe("gpuAcceleration as activate wires it", () => {
  it("sends the stored value in every webview's init", async () => {
    const vscode = await import("./test/__mocks__/vscode");
    const h = await activateWithViews();
    vscode.__setConfigValues({ "portaterm.gpuAcceleration": "off" });
    await firstSession(h.sidebar);
    await firstSession(h.panel);
    await h.run("portaterm.newTerminalInEditor");
    const editor = h.editors[0];
    if (!editor) {
      throw new Error("newTerminalInEditor opened no panel");
    }
    await firstSession(editor);

    expect(initConfig(h.sidebar)?.gpuAcceleration).toBe("off");
    expect(initConfig(h.panel)?.gpuAcceleration).toBe("off");
    expect(initConfig(editor)?.gpuAcceleration).toBe("off");
  });

  it("pushes a change to the sidebar, the panel and every editor terminal without a reload", async () => {
    const vscode = await import("./test/__mocks__/vscode");
    const h = await activateWithViews();
    await firstSession(h.sidebar);
    await firstSession(h.panel);
    await h.run("portaterm.newTerminalInEditor");
    const editor = h.editors[0];
    if (!editor) {
      throw new Error("newTerminalInEditor opened no panel");
    }
    await firstSession(editor);
    expect(initConfig(h.sidebar)?.gpuAcceleration).toBe("auto");

    vscode.__setConfigValues({ "portaterm.gpuAcceleration": "off" });
    vscode.__fireConfigChange(["portaterm.gpuAcceleration"]);

    for (const surface of [h.sidebar, h.panel, editor]) {
      expect(configUpdates(surface)).toEqual([expect.objectContaining({ gpuAcceleration: "off" })]);
    }

    vscode.__setConfigValues({ "portaterm.gpuAcceleration": "auto" });
    vscode.__fireConfigChange(["portaterm.gpuAcceleration"]);
    expect(configUpdates(h.sidebar).map((c) => c.gpuAcceleration)).toEqual(["off", "auto"]);
  });
});
