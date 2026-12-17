// @vitest-environment jsdom
// src/extension.antigravity.test.ts — Antigravity's CLI and IDE stores through
// the shipped `activate`.
//
// The reader has its own tests; this owns the seams in the host: the Vault
// lists both stores, telling a conversation the CLI saved from an IDE one the
// CLI's summary index merely mirrors, the preview and the path actions reach
// the transcript, and only a CLI conversation resumes, through `agy --resume`.

import * as fs from "node:fs";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.setConfig({ testTimeout: 30_000 });

// How long a host answer may take. A mutation run lowers it, so a broken reader
// fails fast instead of waiting out the default.
const WAIT_MS = Number(process.env.PORTATERM_TEST_WAIT_MS) || 10_000;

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

// Agent hooks would install into the home under test; they are not what this
// file is about.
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

// Antigravity's stores live under the home directory. The suite's home is shared
// by every worker, and a worker thread cannot move `os.homedir()` by editing its
// own copy of HOME, so this file hands the host a private home of its own.
const paths = vi.hoisted(() => {
  const nodeFs = require("node:fs") as typeof import("node:fs");
  const nodeOs = require("node:os") as typeof import("node:os");
  const nodePath = require("node:path") as typeof import("node:path");
  const tmp = nodeFs.realpathSync(nodeFs.mkdtempSync(nodePath.join(nodeOs.tmpdir(), "antigravity-host-")));
  return { tmp, home: nodePath.join(tmp, "home") };
});
vi.mock("node:os", async () => {
  // Under jsdom, importOriginal hands back an empty namespace for a builtin, so
  // the real module comes from Node's own loader.
  const { createRequire } = await import("node:module");
  const real = createRequire(import.meta.url)("node:os") as typeof import("node:os");
  const mocked = { ...real, homedir: () => paths.home };
  return { ...mocked, default: mocked };
});
const TMP = paths.tmp;
const HOME = paths.home;
afterAll(() => {
  fs.rmSync(TMP, { recursive: true, force: true });
});

beforeAll(async () => {
  await import("./extension");
}, 120_000);

const CLI_DIR = path.join(HOME, ".gemini", "antigravity-cli");
const IDE_DIR = path.join(HOME, ".gemini", "antigravity");
const CLI_ID = "6d1c2f80-agy-cli";
const IDE_ID = "9a7e4b11-agy-ide";
const PROJECT = path.join(TMP, "My Project");
const TRANSCRIPT = path.join(CLI_DIR, "brain", CLI_ID, ".system_generated", "logs", "transcript_full.jsonl");

function summaries(dbPath: string, rows: Array<{ id: string; title: string; at: string }>): void {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec(`CREATE TABLE conversation_summaries (
    conversation_id TEXT PRIMARY KEY, title TEXT, preview TEXT, last_modified_time TEXT,
    workspace_uris TEXT, status TEXT, agent_name TEXT, parent_conversation_id TEXT, nesting_depth INTEGER)`);
  const insert = db.prepare("INSERT INTO conversation_summaries VALUES (?, ?, '', ?, ?, 'IDLE', '', '', 0)");
  for (const row of rows) {
    insert.run(row.id, row.title, row.at, JSON.stringify([`file://${encodeURI(PROJECT)}`]));
  }
  db.close();
}

function writeStores(): void {
  // The CLI's index mirrors the IDE's conversation; only conversations/<id>.db
  // says which ones the CLI saved, and so which ones `agy --resume` can open.
  summaries(path.join(CLI_DIR, "conversation_summaries.db"), [
    { id: CLI_ID, title: "Port the reader", at: "2026-12-10 09:00:00+00:00" },
    { id: IDE_ID, title: "Mirrored IDE chat", at: "2026-12-09 09:00:00+00:00" },
  ]);
  fs.mkdirSync(path.join(CLI_DIR, "conversations"), { recursive: true });
  fs.writeFileSync(path.join(CLI_DIR, "conversations", `${CLI_ID}.db`), "");
  fs.mkdirSync(path.dirname(TRANSCRIPT), { recursive: true });
  fs.writeFileSync(
    TRANSCRIPT,
    `${[
      {
        type: "USER_INPUT",
        created_at: "2026-12-10T08:59:00Z",
        content: "<USER_REQUEST>port the reader</USER_REQUEST>",
      },
      { type: "PLANNER_RESPONSE", created_at: "2026-12-10T09:00:00Z", content: "ported" },
    ]
      .map((r) => JSON.stringify(r))
      .join("\n")}\n`,
  );
  summaries(path.join(IDE_DIR, "conversation_summaries.db"), [
    { id: IDE_ID, title: "Mirrored IDE chat", at: "2026-12-09 09:00:00+00:00" },
  ]);
}

type Posted = { type: string; [key: string]: unknown };
let subscriptions: Array<{ dispose(): unknown }> = [];
let teardown: (() => Promise<void> | void) | undefined;
let activation = 0;

beforeEach(() => {
  vi.resetModules();
  recorded.spawns.length = 0;
  fs.rmSync(path.join(HOME, ".gemini"), { recursive: true, force: true });
  writeStores();
});

afterEach(async () => {
  await teardown?.();
  teardown = undefined;
  for (const subscription of subscriptions.splice(0)) {
    subscription.dispose();
  }
  vi.restoreAllMocks();
});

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
  await vi.waitFor(() => expect(posts("init")).toHaveLength(1), { timeout: WAIT_MS });
  return { send, posts, clipboard };
}

async function agySpawn(view: Awaited<ReturnType<typeof activateSidebar>>) {
  await vi.waitFor(
    () => {
      expect(view.posts("error")).toEqual([]);
      expect(recorded.spawns.some((s) => s.shell === "agy")).toBe(true);
    },
    { timeout: WAIT_MS },
  );
  return recorded.spawns.find((s) => s.shell === "agy") as { shell: string; args: string[] };
}

type ListedEntry = { id: string; title: string; cwd: string; source?: string; canResume?: boolean };

describe("Antigravity in the Vault", () => {
  it("lists the CLI's own conversation as resumable, and the IDE's once, as IDE", async () => {
    const view = await activateSidebar();
    view.send({ type: "requestVaultSessions" });
    await vi.waitFor(
      () => {
        const list = view.posts("vaultSessionsResponse").at(-1) as { result: { entries: ListedEntry[] } } | undefined;
        const agy = list?.result.entries.filter((e) => e.id.startsWith("antigravity:"));
        expect(agy?.map((e) => [e.id, e.title, e.source, e.canResume, e.cwd])).toEqual([
          [`antigravity:${CLI_ID}`, "Port the reader", "cli", true, PROJECT],
          [`antigravity:ide:${IDE_ID}`, "Mirrored IDE chat", "ide", false, PROJECT],
        ]);
      },
      { timeout: WAIT_MS },
    );
  });

  it("previews the CLI conversation's messages from its transcript", async () => {
    const view = await activateSidebar();
    view.send({ type: "requestVaultSessionDetail", entryId: `antigravity:${CLI_ID}` });
    await vi.waitFor(
      () => {
        const reply = view.posts("vaultSessionDetailResponse").at(-1) as
          | { detail: { timeline: Array<{ kind: string; role?: string; text?: string; msgRef?: string }> } }
          | undefined;
        const messages = reply?.detail.timeline.filter((i) => i.kind === "message");
        expect(messages?.map((m) => [m.role, m.text, m.msgRef])).toEqual([
          ["user", "port the reader", "1"],
          ["assistant", "ported", "2"],
        ]);
      },
      { timeout: WAIT_MS },
    );
  });

  it("copies the transcript's path", async () => {
    const view = await activateSidebar();
    view.send({ type: "vaultCopyFilePath", entryId: `antigravity:${CLI_ID}` });
    await vi.waitFor(() => expect(view.clipboard.writeText).toHaveBeenCalledWith(TRANSCRIPT), { timeout: WAIT_MS });
  });
});

describe("launching it", () => {
  it("resumes a CLI conversation with agy --resume", async () => {
    const view = await activateSidebar();
    view.send({ type: "vaultResume", entryId: `antigravity:${CLI_ID}` });
    expect((await agySpawn(view)).args).toEqual(["--resume", CLI_ID]);
  });

  it("refuses to resume an IDE conversation, which agy cannot open", async () => {
    const view = await activateSidebar();
    view.send({ type: "vaultResume", entryId: `antigravity:ide:${IDE_ID}` });
    await vi.waitFor(() => expect(view.posts("error").length).toBeGreaterThan(0), { timeout: WAIT_MS });
    expect(recorded.spawns.some((s) => s.shell === "agy")).toBe(false);
  });

  it("refuses a CLI-shaped id for a conversation the CLI did not save", async () => {
    const view = await activateSidebar();
    view.send({ type: "vaultResume", entryId: `antigravity:${IDE_ID}` });
    await vi.waitFor(() => expect(view.posts("error").length).toBeGreaterThan(0), { timeout: WAIT_MS });
    expect(recorded.spawns.some((s) => s.shell === "agy")).toBe(false);
  });

  it("continues from a reply, pointing the new session at its transcript line", async () => {
    const view = await activateSidebar();
    view.send({
      type: "vaultContinueSession",
      entryId: `antigravity:${CLI_ID}`,
      instruction: "carry on",
      confirmIntent: false,
      anchorRef: "2",
    });

    const { args } = await agySpawn(view);
    expect(args.at(-2)).toBe("--prompt-interactive");
    const prompt = args.at(-1) ?? "";
    expect(prompt).toContain(TRANSCRIPT);
    expect(prompt).toContain("on line 2 of the transcript");
    expect(prompt).toContain("carry on");
  });
});
