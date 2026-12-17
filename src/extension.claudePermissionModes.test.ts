// @vitest-environment jsdom
// src/extension.claudePermissionModes.test.ts — Claude's newer permission modes
// through the shipped `activate`: a transcript on disk, the Vault's continue and
// resume messages, and the command the terminal is spawned with.
//
// Claude 2.1.283+ starts sessions in `auto` and records the asking mode as
// `manual`. Continuing an `auto` session must not drop it to the asking mode,
// and a `manual` session must resume under `default`, which every supported
// CLI accepts.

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

// Agent hooks would install into the Claude config dir under test; they are not
// what this file is about.
vi.mock("./agentHooks/AgentHookController", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./agentHooks/AgentHookController")>();
  class InertAgentHookController {
    start(): Promise<void> {
      return Promise.resolve();
    }
    setDesiredEnabled() {
      return Promise.resolve({ success: true });
    }
    setContributor(): void {}
    dispose(): void {}
  }
  return { ...actual, AgentHookController: InertAgentHookController };
});

beforeAll(async () => {
  await import("./extension");
}, 120_000);

const TMP = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "claude-permission-modes-")));
const CLAUDE_DIR = path.join(TMP, "claude");
const PROJECT = path.join(TMP, "proj");
const savedConfigDir = process.env.CLAUDE_CONFIG_DIR;
process.env.CLAUDE_CONFIG_DIR = CLAUDE_DIR;
afterAll(() => {
  if (savedConfigDir === undefined) {
    delete process.env.CLAUDE_CONFIG_DIR;
  } else {
    process.env.CLAUDE_CONFIG_DIR = savedConfigDir;
  }
  fs.rmSync(TMP, { recursive: true, force: true });
});

let subscriptions: Array<{ dispose(): unknown }> = [];
let teardown: (() => Promise<void> | void) | undefined;
let activation = 0;

beforeEach(() => {
  vi.resetModules();
  recorded.spawns.length = 0;
});

afterEach(async () => {
  await teardown?.();
  teardown = undefined;
  for (const subscription of subscriptions.splice(0)) {
    subscription.dispose();
  }
  fs.rmSync(path.join(CLAUDE_DIR, "projects"), { recursive: true, force: true });
  vi.restoreAllMocks();
});

/** A transcript whose recorded permission mode is `mode`; its one reply is `a-1`. */
function transcript(sessionId: string, mode: string): void {
  const dir = path.join(CLAUDE_DIR, "projects", PROJECT.replace(/[^A-Za-z0-9]/g, "-"));
  fs.mkdirSync(dir, { recursive: true });
  const records = [
    { type: "permission-mode", permissionMode: mode, sessionId },
    {
      type: "user",
      uuid: "u-1",
      cwd: PROJECT,
      sessionId,
      message: { role: "user", content: "ship the reader" },
    },
    {
      type: "assistant",
      uuid: "a-1",
      cwd: PROJECT,
      sessionId,
      message: { role: "assistant", model: "claude-opus-5-5", content: [{ type: "text", text: "Done." }] },
    },
  ];
  fs.writeFileSync(path.join(dir, `${sessionId}.jsonl`), `${records.map((r) => JSON.stringify(r)).join("\n")}\n`);
}

type Posted = { type?: string; [key: string]: unknown };

async function activateSidebar() {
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
  vi.spyOn(vscode.window, "registerWebviewViewProvider").mockImplementation((viewType, provider) => {
    providers.set(viewType, provider as never);
    return { dispose: () => {} };
  });

  const storage = path.join(TMP, `storage-${++activation}`);
  subscriptions = [];
  await activate({
    extensionUri: { fsPath: path.resolve(__dirname, "..") },
    subscriptions,
    globalState: { get: () => undefined, update: async () => {}, keys: () => [] },
    workspaceState: { get: () => undefined, update: async () => {}, keys: () => [] },
    globalStorageUri: { fsPath: storage },
    storageUri: { fsPath: path.join(TMP, `workspace-storage-${activation}`) },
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
  const posted: Posted[] = [];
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
        postMessage: async (msg: Posted) => {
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
  const send = (msg: unknown) => {
    for (const h of handlers) {
      h(msg);
    }
  };
  const posts = (type: string) => posted.filter((m) => m.type === type);
  send({ type: "ready" });
  await vi.waitFor(() => expect(posts("init")).toHaveLength(1), { timeout: 10_000 });
  return { send, posts };
}

async function claudeSpawn(view: Awaited<ReturnType<typeof activateSidebar>>) {
  await vi.waitFor(
    () => {
      expect(view.posts("error")).toEqual([]);
      expect(recorded.spawns.some((s) => s.shell === "claude")).toBe(true);
    },
    { timeout: 10_000 },
  );
  return recorded.spawns.find((s) => s.shell === "claude") as { shell: string; args: string[] };
}

describe("continuing a Claude session in a newer permission mode", () => {
  it.each(["auto", "dontAsk"])("keeps a session recorded in %s in that mode", async (mode) => {
    transcript(`sess-${mode}`, mode);
    const view = await activateSidebar();
    view.send({
      type: "vaultContinueSession",
      entryId: `claude:sess-${mode}`,
      instruction: "carry on",
      confirmIntent: false,
      anchorRef: "a-1",
    });

    const spawn = await claudeSpawn(view);
    expect(spawn.args.slice(0, 4)).toEqual(["--permission-mode", mode, "--model", "claude-opus-5-5"]);
    expect(spawn.args.at(-1)).toContain("carry on");
  });

  it("starts in the mode the reader picked in the dialog", async () => {
    transcript("sess-pick", "default");
    const view = await activateSidebar();
    view.send({
      type: "vaultContinueSession",
      entryId: "claude:sess-pick",
      instruction: "carry on",
      confirmIntent: false,
      agent: "claude",
      permissionChoiceId: "auto",
    });

    const spawn = await claudeSpawn(view);
    expect(spawn.args.slice(0, 2)).toEqual(["--permission-mode", "auto"]);
  });
});

describe("resuming a Claude session recorded as `manual`", () => {
  it("resumes it under `default`", async () => {
    transcript("sess-manual", "manual");
    const view = await activateSidebar();
    view.send({ type: "vaultResume", entryId: "claude:sess-manual" });

    const spawn = await claudeSpawn(view);
    expect(spawn.args).toEqual([
      "--resume",
      "sess-manual",
      "--model",
      "claude-opus-5-5",
      "--permission-mode",
      "default",
    ]);
  });
});
