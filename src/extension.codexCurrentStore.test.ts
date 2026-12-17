// @vitest-environment jsdom
// src/extension.codexCurrentStore.test.ts — a current Codex store through the
// shipped `activate`: a real index with thread names and attached forks, a
// paginated rollout codex has compressed, and what the Vault's messages do with it.
//
// The readers have their own tests; this owns the seams in the host: the list
// and the preview reach the compressed file, the actions that hand a path on
// (copy, the continue handoff) hand on the file that exists, and the commands
// carry only the approval values the current CLI accepts.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";
import * as zlib from "node:zlib";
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

// Agent hooks would install into the Codex home under test; they are not what
// this file is about.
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

const TMP = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "codex-current-store-")));
const CODEX_HOME = path.join(TMP, "codex");
const saved = { home: process.env.CODEX_HOME, sqlite: process.env.CODEX_SQLITE_HOME };
process.env.CODEX_HOME = CODEX_HOME;
delete process.env.CODEX_SQLITE_HOME;
afterAll(() => {
  for (const [key, value] of [
    ["CODEX_HOME", saved.home],
    ["CODEX_SQLITE_HOME", saved.sqlite],
  ] as const) {
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }
  fs.rmSync(TMP, { recursive: true, force: true });
});

const THREAD = "019ceab2-21cf-74d1-865a-c1762280000b";
const FORK = "019ceab2-21cf-74d1-865a-c1762280000c";
const PLAIN = path.join(CODEX_HOME, "sessions", "2026", "03", "14", `rollout-2026-03-14T11-54-28-${THREAD}.jsonl`);

/** Codex 0.174's `threads` columns this reader asks for. */
const COLUMNS = [
  "id TEXT PRIMARY KEY",
  "rollout_path TEXT NOT NULL",
  "cwd TEXT",
  "title TEXT",
  "model TEXT",
  "git_branch TEXT",
  "approval_mode TEXT",
  "sandbox_policy TEXT",
  "reasoning_effort TEXT",
  "first_user_message TEXT",
  "updated_at_ms INTEGER",
  "archived INTEGER DEFAULT 0",
  "source TEXT",
  "created_at_ms INTEGER",
  "name TEXT",
  "history_mode TEXT",
  "attached_thread_parent_id TEXT",
];

function writeStore(): void {
  fs.mkdirSync(path.dirname(PLAIN), { recursive: true });
  const db = new DatabaseSync(path.join(CODEX_HOME, "state_5.sqlite"));
  db.exec(`CREATE TABLE threads (${COLUMNS.join(", ")})`);
  db.exec("CREATE TABLE thread_spawn_edges (parent_thread_id TEXT, child_thread_id TEXT, status TEXT)");
  const insert = db.prepare(
    `INSERT INTO threads (id, rollout_path, cwd, title, model, approval_mode, sandbox_policy, first_user_message,
       updated_at_ms, name, history_mode, attached_thread_parent_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  // A paginated thread that ran under the retired `untrusted` approval.
  insert.run(
    THREAD,
    PLAIN,
    TMP,
    "port the reader derived search text",
    "gpt-5.6-sol",
    "untrusted",
    JSON.stringify({ type: "read-only" }),
    "port the reader",
    2000,
    "Week-old port",
    "paginated",
    null,
  );
  // A side chat attached to it, which codex's own list hides.
  insert.run(
    FORK,
    `${PLAIN}-fork`,
    TMP,
    "side chat",
    "gpt-5.6-sol",
    "on-request",
    null,
    "aside",
    3000,
    null,
    "paginated",
    THREAD,
  );
  db.close();

  const records = [
    { timestamp: "2026-03-14T04:55:30.000Z", type: "session_meta", payload: { id: THREAD, cwd: TMP } },
    {
      timestamp: "2026-03-14T04:55:31.000Z",
      type: "event_msg",
      payload: {
        type: "item_completed",
        item: { type: "UserMessage", content: [{ type: "text", text: "port the reader" }] },
      },
    },
    {
      timestamp: "2026-03-14T04:55:32.000Z",
      type: "response_item",
      payload: { type: "message", role: "assistant", content: [{ type: "output_text", text: "a copy never shown" }] },
    },
    {
      timestamp: "2026-03-14T04:55:33.000Z",
      type: "event_msg",
      payload: {
        type: "item_completed",
        item: { type: "AgentMessage", phase: "final_answer", content: [{ type: "Text", text: "ported" }] },
      },
    },
  ];
  // Compressed and the plain file gone, as codex leaves a rollout idle for a week.
  const text = `${records.map((r) => JSON.stringify(r)).join("\n")}\n`;
  fs.writeFileSync(`${PLAIN}.zst`, zlib.zstdCompressSync(Buffer.from(text)));
}

let subscriptions: Array<{ dispose(): unknown }> = [];
let teardown: (() => Promise<void> | void) | undefined;
let activation = 0;

beforeEach(() => {
  vi.resetModules();
  recorded.spawns.length = 0;
  writeStore();
});

afterEach(async () => {
  await teardown?.();
  teardown = undefined;
  for (const subscription of subscriptions.splice(0)) {
    subscription.dispose();
  }
  fs.rmSync(CODEX_HOME, { recursive: true, force: true });
  vi.restoreAllMocks();
});

type Posted = { type?: string; [key: string]: unknown };

async function activateSidebar() {
  const { activate, deactivate } = await import("./extension");
  teardown = deactivate;
  const vscode = await import("./test/__mocks__/vscode");
  vscode.__resetAll();
  const clipboard = { writeText: vi.fn(async (_text: string) => {}) };
  (vscode.env as Record<string, unknown>).clipboard = clipboard;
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
  return { send, posts, clipboard };
}

async function codexSpawn(view: Awaited<ReturnType<typeof activateSidebar>>) {
  await vi.waitFor(
    () => {
      expect(view.posts("error")).toEqual([]);
      expect(recorded.spawns.some((s) => s.shell === "codex")).toBe(true);
    },
    { timeout: 10_000 },
  );
  return recorded.spawns.find((s) => s.shell === "codex") as { shell: string; args: string[] };
}

describe("a current Codex store in the Vault", () => {
  it("lists a paginated thread by its name, and hides the side chat attached to it", async () => {
    const view = await activateSidebar();
    view.send({ type: "requestVaultSessions" });
    await vi.waitFor(
      () => {
        const list = view.posts("vaultSessionsResponse").at(-1) as
          | { result: { entries: Array<{ id: string; title: string; flags: Record<string, unknown> }> } }
          | undefined;
        const codex = list?.result.entries.filter((e) => e.id.startsWith("codex:"));
        expect(codex?.map((e) => e.id)).toEqual([`codex:${THREAD}`]);
        expect(codex?.[0].title).toBe("Week-old port");
        expect(codex?.[0].flags).toMatchObject({ sandbox: "read-only" });
        expect(codex?.[0].flags.approval).toBeUndefined();
      },
      { timeout: 10_000 },
    );
  });

  it("previews the compressed rollout's messages, and not the response_item copies", async () => {
    const view = await activateSidebar();
    view.send({ type: "requestVaultSessionDetail", entryId: `codex:${THREAD}` });
    await vi.waitFor(
      () => {
        const reply = view.posts("vaultSessionDetailResponse").at(-1) as
          | { detail: { timeline: Array<{ kind: string; role?: string; text?: string }> } }
          | undefined;
        const messages = reply?.detail.timeline.filter((i) => i.kind === "message");
        expect(messages?.map((m) => [m.role, m.text])).toEqual([
          ["user", "port the reader"],
          ["assistant", "ported"],
        ]);
      },
      { timeout: 10_000 },
    );
  });

  it("copies the path of the compressed file, not the plain name codex no longer has", async () => {
    const view = await activateSidebar();
    view.send({ type: "vaultCopyFilePath", entryId: `codex:${THREAD}` });
    await vi.waitFor(() => expect(view.clipboard.writeText).toHaveBeenCalledWith(`${PLAIN}.zst`), {
      timeout: 10_000,
    });
  });
});

describe("launching it", () => {
  it("continues from its last answer, pointing the new session at the compressed transcript", async () => {
    const view = await activateSidebar();
    view.send({
      type: "vaultContinueSession",
      entryId: `codex:${THREAD}`,
      instruction: "carry on",
      confirmIntent: false,
      anchorRef: "#4",
    });

    const prompt = (await codexSpawn(view)).args.at(-1) ?? "";
    expect(prompt).toContain(`${PLAIN}.zst`);
    expect(prompt).toContain("compressed with zstd");
    expect(prompt).toContain("carry on");
  });

  it("resumes without the retired approval value, which the CLI would reject", async () => {
    const view = await activateSidebar();
    view.send({ type: "vaultResume", entryId: `codex:${THREAD}` });
    expect((await codexSpawn(view)).args).toEqual(["resume", THREAD, "-m", "gpt-5.6-sol", "-s", "read-only"]);
  });

  it("starts a Read only continue with an approval value the CLI accepts", async () => {
    const view = await activateSidebar();
    view.send({
      type: "vaultContinueSession",
      entryId: `codex:${THREAD}`,
      instruction: "carry on",
      confirmIntent: false,
      agent: "codex",
      permissionChoiceId: "read-only",
    });
    expect((await codexSpawn(view)).args.slice(0, 4)).toEqual(["-a", "on-request", "-s", "read-only"]);
  });
});
