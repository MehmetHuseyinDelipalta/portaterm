// @vitest-environment jsdom
// src/extension.opencodeGeneration.test.ts — OpenCode 2 through the shipped `activate`.
//
// The generation probe, the launch templates, the config-dir contribution and
// the 2.x reader each have their own tests; this owns the seams in `activate`:
//   - a terminal is given OpenCode's plugin config dir on 1.x and not on 2.x,
//     where OpenCode would read it as a REPLACEMENT for the user's own config;
//   - installing the OpenCode hook warms the shared generation probe;
//   - the Vault lists a session that only the 2.x store holds, and resuming it
//     runs the 2.x form (no -m/--agent) — the 1.x form on 1.x.
//
// The shared probe is replaced by one whose verdict the test sets, so the
// installed OpenCode on the machine running the suite decides nothing.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { OpenCodeGeneration } from "./opencode/generation";
import { createOpenCodeStore, type OpenCodeStoreFixture } from "./vault/readers/__fixtures__/opencodeV2Store";

vi.setConfig({ testTimeout: 30_000 });

const recorded = vi.hoisted(() => ({
  spawns: [] as Array<{ id: string; shell: string; args: string[]; env: Record<string, string> }>,
}));

vi.mock("./pty/PtyManager", async () => (await import("./test/sessionMocks")).ptyManagerMock());
// The shared stand-in spawns nothing; this one also keeps what each spawn was given.
vi.mock("./pty/PtySession", async () => {
  const { PtySession } = (await import("./test/sessionMocks")).ptySessionMock();
  class RecordingPtySession extends PtySession {
    constructor(id: string) {
      super(id);
      this.spawn = vi.fn((_pty: unknown, shell: string, args: string[], options: { env: Record<string, string> }) => {
        recorded.spawns.push({ id, shell, args, env: options.env });
      });
    }
  }
  return { PtySession: RecordingPtySession };
});

const generation = vi.hoisted(() => ({
  verdict: "unknown" as OpenCodeGeneration,
  probes: 0,
  latests: 0,
}));

vi.mock("./opencode/generation", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./opencode/generation")>();
  return {
    ...actual,
    openCodeGeneration: {
      probe: async () => {
        generation.probes++;
        return generation.verdict;
      },
      latest: () => {
        generation.latests++;
        return generation.verdict;
      },
    },
  };
});

interface HookOptions {
  agents: Array<{ agent: string; installer: { install(): Promise<unknown> } }>;
  setContributor(contributor: unknown): void;
}

const hooks = vi.hoisted(() => ({ options: undefined as HookOptions | undefined }));

// The controller's reconciliation is not under test; the OpenCode installer and
// the contributor seam it is handed are, so the test drives them itself.
vi.mock("./agentHooks/AgentHookController", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./agentHooks/AgentHookController")>();
  class ControlledAgentHookController {
    constructor(options: HookOptions) {
      hooks.options = options;
    }
    start(): Promise<void> {
      return Promise.resolve();
    }
    setDesiredEnabled() {
      return Promise.resolve({ success: true });
    }
    dispose(): void {}
  }
  return { ...actual, AgentHookController: ControlledAgentHookController };
});

beforeAll(async () => {
  await import("./extension");
}, 120_000);

const TMP = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "opencode-generation-")));
// OpenCode's store resolves under `$XDG_DATA_HOME/opencode`. Worker-local env:
// the suite's shared HOME is never written.
const XDG_DATA = path.join(TMP, "xdg-data");
const savedXdgData = process.env.XDG_DATA_HOME;
const savedConfigDir = process.env.OPENCODE_CONFIG_DIR;
process.env.XDG_DATA_HOME = XDG_DATA;
// A config dir the user selected themselves is left alone, which would hide the
// contribution under test.
delete process.env.OPENCODE_CONFIG_DIR;
afterAll(() => {
  for (const [key, value] of [
    ["XDG_DATA_HOME", savedXdgData],
    ["OPENCODE_CONFIG_DIR", savedConfigDir],
  ] as const) {
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }
  fs.rmSync(TMP, { recursive: true, force: true });
});

let store: OpenCodeStoreFixture | undefined;
let subscriptions: Array<{ dispose(): unknown }> = [];
let teardown: (() => Promise<void> | void) | undefined;
let activation = 0;

beforeEach(() => {
  vi.resetModules();
  recorded.spawns.length = 0;
  generation.probes = 0;
  generation.latests = 0;
  hooks.options = undefined;
});

afterEach(async () => {
  await teardown?.();
  teardown = undefined;
  for (const subscription of subscriptions.splice(0)) {
    subscription.dispose();
  }
  await store?.dispose();
  store = undefined;
  fs.rmSync(path.join(XDG_DATA, "opencode"), { force: true });
  vi.restoreAllMocks();
});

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

  // A fresh storage directory per activation, so no vault cache carries over.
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
  return { send, posts, storage };
}

/** Install the OpenCode hook the way the controller would, and attach a credential issuer. */
async function enableOpenCodeReporting(): Promise<void> {
  const options = hooks.options;
  if (!options) {
    throw new Error("activate built no agent hook controller");
  }
  const opencode = options.agents.find((a) => a.agent === "opencode");
  if (!opencode) {
    throw new Error("activate registered no OpenCode hook installer");
  }
  await opencode.installer.install();
  options.setContributor({ create: () => ({ PORTATERM_TEST_HOOK: "token" }), release: () => {} });
}

async function firstShellEnv(view: Awaited<ReturnType<typeof activateSidebar>>): Promise<Record<string, string>> {
  view.send({ type: "ready" });
  await vi.waitFor(() => expect(recorded.spawns).toHaveLength(1), { timeout: 10_000 });
  return recorded.spawns[0].env;
}

describe("OpenCode's plugin config dir in a new terminal", () => {
  it("is not given on OpenCode 2.x, where it would replace the user's own config", async () => {
    generation.verdict = "v2";
    const view = await activateSidebar();
    await enableOpenCodeReporting();

    const env = await firstShellEnv(view);
    expect(env).not.toHaveProperty("OPENCODE_CONFIG_DIR");
    // Only the config dir is withheld: the terminal still reports.
    expect(env.PORTATERM_TEST_HOOK).toBe("token");
    expect(generation.latests).toBeGreaterThan(0);
  });

  it.each(["v1", "unknown"] as const)("is given on a %s OpenCode", async (verdict) => {
    generation.verdict = verdict;
    const view = await activateSidebar();
    await enableOpenCodeReporting();

    const env = await firstShellEnv(view);
    expect(env.OPENCODE_CONFIG_DIR).toBe(path.join(view.storage, "opencode-config"));
    expect(env.PORTATERM_TEST_HOOK).toBe("token");
  });

  it("is warmed by installing the hook, before any terminal asks", async () => {
    generation.verdict = "v2";
    await activateSidebar();
    expect(generation.probes).toBe(0);
    await enableOpenCodeReporting();
    expect(generation.probes).toBe(1);
  });
});

describe("an OpenCode 2.x session in the Vault", () => {
  async function v2Store(): Promise<void> {
    store = await createOpenCodeStore({ v2: true });
    store.v2Session({
      id: "ses_v2",
      title: "port the reader",
      directory: TMP,
      agent: "build",
      model: { id: "claude-opus-5-5", providerID: "anthropic" },
      timeUpdated: 2000,
    });
    store.v2Message({ id: "msg_u", sessionId: "ses_v2", type: "user", seq: 1, data: { text: "port the reader" } });
    fs.mkdirSync(XDG_DATA, { recursive: true });
    fs.symlinkSync(store.dataDir, path.join(XDG_DATA, "opencode"));
  }

  async function resumed(verdict: OpenCodeGeneration) {
    generation.verdict = verdict;
    await v2Store();
    const view = await activateSidebar();
    view.send({ type: "ready" });
    await vi.waitFor(() => expect(view.posts("init")).toHaveLength(1), { timeout: 10_000 });
    view.send({ type: "vaultResume", entryId: "opencode:ses_v2" });
    await vi.waitFor(() => expect(recorded.spawns.some((s) => s.shell === "opencode")).toBe(true), {
      timeout: 10_000,
    });
    return recorded.spawns.find((s) => s.shell === "opencode");
  }

  it("is listed although the store has no 1.x session table", async () => {
    generation.verdict = "v2";
    await v2Store();
    const view = await activateSidebar();
    view.send({ type: "requestVaultSessions" });
    await vi.waitFor(
      () => {
        const list = view.posts("vaultSessionsResponse").at(-1) as
          | { result: { entries: Array<{ id: string; title: string; flags: Record<string, unknown> }> } }
          | undefined;
        expect(list?.result.entries.find((e) => e.id === "opencode:ses_v2")).toMatchObject({
          title: "port the reader",
          flags: { model: "anthropic/claude-opus-5-5", agent: "build" },
        });
      },
      { timeout: 10_000 },
    );
  });

  it("resumes with --session alone on OpenCode 2.x", async () => {
    const spawn = await resumed("v2");
    expect(spawn?.args).toEqual(["--session", "ses_v2"]);
    expect(generation.probes).toBeGreaterThan(0);
  });

  it("resumes with the recorded model and agent on OpenCode 1.x", async () => {
    const spawn = await resumed("v1");
    expect(spawn?.args).toEqual(["--session", "ses_v2", "-m", "anthropic/claude-opus-5-5", "--agent", "build"]);
  });
});
