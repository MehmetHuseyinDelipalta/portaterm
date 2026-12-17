// @vitest-environment jsdom
// src/extension.cursorRestore.test.ts — a reload with a Cursor agent pane to
// restore, through the shipped `activate`.
//
// Cursor's updater can repoint `agent`/`cursor-agent` at Grok Build. A restored
// pane re-spawns its persisted command, so `activate` must check Cursor's
// identity before the sidebar consumes the snapshot: an unverified pane comes
// back as the user's shell, a verified one resumes through the executable that
// answered as Cursor.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.setConfig({ testTimeout: 30_000 });

const recorded = vi.hoisted(() => ({
  spawns: [] as Array<{ shell: string; args: string[] }>,
}));

vi.mock("./pty/PtyManager", async () => (await import("./test/sessionMocks")).ptyManagerMock());
vi.mock("./pty/PtySession", async () => {
  const { PtySession } = (await import("./test/sessionMocks")).ptySessionMock();
  class RecordingPtySession extends PtySession {
    constructor(id: string) {
      super(id);
      this.spawn = vi.fn((_pty: unknown, shell: string, args: string[]) => {
        recorded.spawns.push({ shell, args });
      });
    }
  }
  return { PtySession: RecordingPtySession };
});

const cursor = vi.hoisted(() => ({ answer: null as string | null, probes: 0, settled: 0 }));

// The real probe runs `agent --help` and `agent --version`; this one answers
// as the test says, so the machine running the suite decides nothing.
vi.mock("./cursor/restoredCursorAgent", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./cursor/restoredCursorAgent")>()),
  resolveCursorExecutable: async () => {
    cursor.probes++;
    // A real probe takes a while; activation must wait for its answer.
    await new Promise((resolve) => setTimeout(resolve, 50));
    cursor.settled++;
    return cursor.answer;
  },
}));

beforeAll(async () => {
  await import("./extension");
}, 120_000);

const TMP = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cursor-restore-")));
afterAll(() => {
  fs.rmSync(TMP, { recursive: true, force: true });
});

let subscriptions: Array<{ dispose(): unknown }> = [];
let teardown: (() => Promise<void> | void) | undefined;
let activation = 0;

beforeEach(() => {
  vi.resetModules();
  recorded.spawns.length = 0;
  cursor.probes = 0;
  cursor.settled = 0;
});

afterEach(async () => {
  await teardown?.();
  teardown = undefined;
  for (const subscription of subscriptions.splice(0)) {
    subscription.dispose();
  }
  vi.restoreAllMocks();
});

/** A workspace whose last window left one sidebar pane running `shell args`. */
function persistedPane(workspaceStorage: string, shell: string, args: string[]): void {
  const dir = path.join(workspaceStorage, "snapshots");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "C1.snapshot.ans"), "BUF");
  const entry = {
    sessionId: "C1",
    viewLocation: "sidebar",
    terminalNumber: 1,
    customName: null,
    shell,
    shellArgs: args,
    cwd: TMP,
    currentCwd: null,
    cols: 80,
    rows: 24,
    bufferFile: "snapshots/C1.snapshot.ans",
    bufferBytes: 3,
    isSplitPane: false,
    rootTabId: "C1",
    snapshotAt: Date.now(),
    shellExited: false,
    exitCode: null,
    isAgentLaunch: true,
    vaultEntryId: "cursor:cli:chat-1",
  };
  fs.writeFileSync(path.join(dir, "index.json"), JSON.stringify({ version: 1, entries: { C1: entry } }));
}

async function reload(shell: string, args: string[]) {
  const { activate, deactivate } = await import("./extension");
  teardown = deactivate;
  const vscode = await import("./test/__mocks__/vscode");
  vscode.__resetAll();
  (vscode.extensions as { onDidChange?: unknown }).onDidChange = () => ({ dispose: () => {} });
  const win = vscode.window as Record<string, unknown>;
  win.state ??= { focused: true, active: true };
  win.onDidChangeWindowState ??= () => ({ dispose: () => {} });
  win.tabGroups ??= { all: [], onDidChangeTabs: () => ({ dispose: () => {} }) };
  (vscode.workspace as Record<string, unknown>).createFileSystemWatcher = () => ({
    onDidCreate: () => ({ dispose: () => {} }),
    onDidChange: () => ({ dispose: () => {} }),
    onDidDelete: () => ({ dispose: () => {} }),
    dispose: () => {},
  });
  const providers = new Map<string, { resolveWebviewView(view: unknown, ctx: unknown, token: unknown): unknown }>();
  const registeredAfterCheck: number[] = [];
  vi.spyOn(vscode.window, "registerWebviewViewProvider").mockImplementation((viewType, provider) => {
    registeredAfterCheck.push(cursor.settled);
    providers.set(viewType, provider as never);
    return { dispose: () => {} };
  });

  const workspaceStorage = path.join(TMP, `workspace-storage-${++activation}`);
  persistedPane(workspaceStorage, shell, args);
  subscriptions = [];
  await activate({
    extensionUri: { fsPath: path.resolve(__dirname, "..") },
    subscriptions,
    globalState: { get: () => undefined, update: async () => {}, keys: () => [] },
    workspaceState: { get: () => undefined, update: async () => {}, keys: () => [] },
    globalStorageUri: { fsPath: path.join(TMP, `storage-${activation}`) },
    storageUri: { fsPath: workspaceStorage },
    extensionPath: path.resolve(__dirname, ".."),
    logUri: { fsPath: path.join(TMP, "log") },
    secrets: { get: async () => undefined, store: async () => {}, delete: async () => {} },
    environmentVariableCollection: { replace: () => {}, append: () => {}, prepend: () => {}, clear: () => {} },
  } as never);

  const provider = providers.get("portaterm.sidebar");
  if (!provider) {
    throw new Error("activate registered no sidebar provider");
  }
  const handlers: Array<(msg: unknown) => void> = [];
  provider.resolveWebviewView(
    {
      visible: true,
      viewType: "portaterm.sidebar",
      webview: {
        html: "",
        options: {},
        cspSource: "https://mock.csp.source",
        asWebviewUri: (uri: { fsPath: string }) => uri.fsPath,
        onDidReceiveMessage: (h: (msg: unknown) => void) => {
          handlers.push(h);
          return { dispose: () => {} };
        },
        postMessage: async () => true,
      },
      onDidChangeVisibility: () => ({ dispose: () => {} }),
      onDidDispose: () => ({ dispose: () => {} }),
    },
    {},
    {},
  );
  for (const h of handlers) {
    h({ type: "ready" });
  }
  await vi.waitFor(() => expect(recorded.spawns).toHaveLength(1), { timeout: 10_000 });
  return { spawn: recorded.spawns[0], registeredAfterCheck };
}

const CURSOR_ARGS = ["--resume", "chat-1", "--mode", "plan"];

describe("reloading a window with a Cursor agent pane", () => {
  it("restores the user's shell when no real Cursor answers", async () => {
    cursor.answer = null;
    const { spawn, registeredAfterCheck } = await reload("agent", CURSOR_ARGS);

    expect(spawn.shell).not.toBe("agent");
    expect(spawn.args).not.toContain("--resume");
    // The check had answered before any view could consume the snapshot.
    expect(registeredAfterCheck.every((probes) => probes === 1)).toBe(true);
  });

  it("resumes through the executable that answered as Cursor", async () => {
    cursor.answer = "cursor-agent";
    const { spawn } = await reload("agent", CURSOR_ARGS);

    expect(spawn).toEqual({ shell: "cursor-agent", args: CURSOR_ARGS });
    expect(cursor.probes).toBe(1);
  });

  it("does not probe Cursor to restore another agent's pane", async () => {
    cursor.answer = null;
    const { spawn } = await reload("claude", ["--resume", "s1"]);

    expect(cursor.probes).toBe(0);
    expect(spawn.shell).toBe("claude");
  });
});
