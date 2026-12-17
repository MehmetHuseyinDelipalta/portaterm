// src/vault/readers/antigravityReader.edges.test.ts — the Antigravity reader
// against real SQLite stores and the transcript shapes its main tests leave out.
//
// The SQL is only exercised by a real database: an injected reader would
// accept a query sqlite rejects, or return rows a WHERE clause would filter.

import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReaderListCache } from "../cacheTypes";
import { readPrimarySqlite, type SqliteResult, type SqliteSnapshot, type withSqliteSnapshot } from "../sqlite";
import type { VaultTimelineItem } from "../types";
import {
  classifyAntigravityRecords,
  isSafeAntigravityConversationId,
  parseAntigravityTimestamp,
  parseAntigravityWorkspaceCwd,
  readAntigravityDetail,
  readAntigravityMessageRecord,
  readAntigravitySessions,
  resolveAntigravitySessionWatchPaths,
  resolveAntigravityTranscriptPath,
} from "./antigravityReader";
import { SOURCE_TRUNCATED_REASON } from "./detail";

const tempDirs: string[] = [];

afterEach(async () => {
  for (const dir of tempDirs.splice(0)) {
    await fs.chmod(dir, 0o700).catch(() => {});
    await fs.rm(dir, { recursive: true, force: true });
  }
});

interface Row {
  id: string | number | null;
  title?: string;
  preview?: string;
  at?: string | number | null;
  workspace?: string;
  status?: string;
  agent?: string;
  parent?: string;
  depth?: number | null;
}

async function stores() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "at-antigravity-edges-"));
  tempDirs.push(root);
  const cliDir = path.join(root, "antigravity-cli");
  const ideDir = path.join(root, "antigravity");
  await fs.mkdir(cliDir, { recursive: true });
  await fs.mkdir(ideDir, { recursive: true });
  return { root, cliDir, ideDir };
}

function summaries(dir: string, rows: Row[]): void {
  const db = new DatabaseSync(path.join(dir, "conversation_summaries.db"));
  db.exec(`CREATE TABLE IF NOT EXISTS conversation_summaries (
    conversation_id, title TEXT, preview TEXT, last_modified_time, workspace_uris TEXT,
    status TEXT, agent_name TEXT, parent_conversation_id TEXT, nesting_depth INTEGER)`);
  const insert = db.prepare("INSERT INTO conversation_summaries VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)");
  for (const r of rows) {
    insert.run(
      r.id,
      r.title ?? (typeof r.id === "string" ? r.id : "untitled"),
      r.preview ?? "",
      r.at === undefined ? "2026-12-01 10:00:00+00:00" : r.at,
      r.workspace ?? "[]",
      r.status ?? "CASCADE_RUN_STATUS_IDLE",
      r.agent ?? "",
      r.parent ?? "",
      r.depth === undefined ? 0 : r.depth,
    );
  }
  db.close();
}

async function own(cliDir: string, ...ids: string[]): Promise<void> {
  const dir = path.join(cliDir, "conversations");
  await fs.mkdir(dir, { recursive: true });
  for (const id of ids) {
    await fs.writeFile(path.join(dir, `${id}.db`), "");
  }
}

async function transcript(storeDir: string, id: string, records: unknown[], name = "transcript_full.jsonl") {
  const logs = path.join(storeDir, "brain", id, ".system_generated", "logs");
  await fs.mkdir(logs, { recursive: true });
  const file = path.join(logs, name);
  await fs.writeFile(file, `${records.map((r) => JSON.stringify(r)).join("\n")}\n`);
  return file;
}

const reply = (content: string, extra: Record<string, unknown> = {}) => ({
  type: "PLANNER_RESPONSE",
  created_at: "2026-12-03T09:00:00Z",
  content,
  ...extra,
});
const calls = (...toolCalls: unknown[]) => reply("", { tool_calls: toolCalls });

/** The stamps a store-kind list cache was taken against. */
function storeSources(cache: ReaderListCache): Record<string, unknown> {
  if (cache.kind !== "store") {
    throw new Error(`expected a store cache, got ${cache.kind}`);
  }
  return cache.sources;
}

function ofKind<K extends VaultTimelineItem["kind"]>(timeline: VaultTimelineItem[], kind: K) {
  return timeline.filter((item): item is Extract<VaultTimelineItem, { kind: K }> => item.kind === kind);
}

describe("parsing a summary row's fields", () => {
  it("reads epoch milliseconds, the epoch itself included, and nothing that is not a time", () => {
    expect(parseAntigravityTimestamp(1_765_000_000_000)).toBe(1_765_000_000_000);
    expect(parseAntigravityTimestamp(0)).toBe(0);
    expect(parseAntigravityTimestamp("1970-01-01 00:00:00+00:00")).toBe(0);
    expect(parseAntigravityTimestamp(-1)).toBeUndefined();
    expect(parseAntigravityTimestamp(null)).toBeUndefined();
    expect(parseAntigravityTimestamp({})).toBeUndefined();
  });

  it("takes the first usable workspace, skipping entries that are not paths", () => {
    const project = path.resolve(os.tmpdir(), "proj");
    expect(parseAntigravityWorkspaceCwd(JSON.stringify([1, "   ", pathToFileURL(project).href]))).toBe(project);
    expect(parseAntigravityWorkspaceCwd(JSON.stringify(["relative/dir", project]))).toBe(project);
  });

  it("reads no workspace from JSON that is not an array", () => {
    expect(parseAntigravityWorkspaceCwd(JSON.stringify({ uri: "/abs" }))).toBe("");
    // A JSON string is not a list of workspaces, even when it reads as a path.
    expect(parseAntigravityWorkspaceCwd(JSON.stringify("/abs/proj"))).toBe("");
  });

  it("accepts conversation ids from one character up to 128", () => {
    expect(isSafeAntigravityConversationId("a")).toBe(true);
    expect(isSafeAntigravityConversationId("a".repeat(128))).toBe(true);
    expect(isSafeAntigravityConversationId("a".repeat(129))).toBe(false);
  });
});

describe("finding a conversation's transcript", () => {
  it("never follows an id that is not a plain conversation id", async () => {
    const { cliDir } = await stores();
    await transcript(cliDir, "a/b", [reply("x")]);
    expect(await resolveAntigravityTranscriptPath(cliDir, "a/b")).toBeUndefined();
  });

  it("skips a transcript_full.jsonl that is not a file and takes transcript.jsonl", async () => {
    const { cliDir } = await stores();
    const compact = await transcript(cliDir, "c1", [reply("x")], "transcript.jsonl");
    await fs.mkdir(path.join(path.dirname(compact), "transcript_full.jsonl"));
    expect(await resolveAntigravityTranscriptPath(cliDir, "c1")).toBe(compact);
  });

  it("watches a session's transcript and its own store's index", async () => {
    const { cliDir, ideDir } = await stores();
    const cliTranscript = await transcript(cliDir, "c1", [reply("x")]);
    const options = { cliDir, ideDir };

    expect(await resolveAntigravitySessionWatchPaths("c1", options)).toEqual([
      cliTranscript,
      path.join(cliDir, "conversation_summaries.db"),
    ]);
    // An IDE conversation is in the IDE store; this one has no transcript there.
    await transcript(cliDir, "i1", [reply("x")]);
    expect(await resolveAntigravitySessionWatchPaths("ide:i1", options)).toEqual([
      path.join(ideDir, "conversation_summaries.db"),
    ]);
    expect(await resolveAntigravitySessionWatchPaths("../escape", options)).toEqual([]);
  });
});

describe("listing real summary stores", () => {
  it("lists a top-level row whose nesting depth was never written", async () => {
    const { cliDir, ideDir } = await stores();
    summaries(ideDir, [{ id: "i1", depth: null }]);
    const { entries } = await readAntigravitySessions({ cliDir, ideDir });
    expect(entries.map((e) => e.sessionId)).toEqual(["ide:i1"]);
  });

  it("reads a numeric conversation id as text, and counts rows it cannot address", async () => {
    const { cliDir, ideDir } = await stores();
    summaries(ideDir, [{ id: 4711 }, { id: null }, { id: "bad.id" }, { id: "i1" }]);
    const { entries, unreadable } = await readAntigravitySessions({ cliDir, ideDir });
    expect(entries.map((e) => e.sessionId).sort()).toEqual(["ide:4711", "ide:i1"]);
    expect(unreadable).toBe(2);
  });

  it("titles a row by its prompt, without Antigravity's envelope", async () => {
    const { cliDir, ideDir } = await stores();
    summaries(ideDir, [
      { id: "i1", title: "<USER_REQUEST>fix the reader</USER_REQUEST><ADDITIONAL_METADATA>t</ADDITIONAL_METADATA>" },
    ]);
    const { entries } = await readAntigravitySessions({ cliDir, ideDir });
    expect(entries[0]?.title).toBe("fix the reader");
  });

  it("dates a never-stamped row with no conversation file at zero", async () => {
    const { cliDir, ideDir } = await stores();
    summaries(ideDir, [{ id: "i1", at: "0001-01-01 00:00:00+00:00" }]);
    const { entries } = await readAntigravitySessions({ cliDir, ideDir });
    expect(entries[0]?.modified).toBe(0);
  });

  it("lists no CLI conversation when the CLI saved none, and is not unreadable", async () => {
    const { cliDir, ideDir } = await stores();
    summaries(cliDir, [{ id: "mirrored" }]);
    await own(cliDir);
    const readSqliteFn = vi.fn(readPrimarySqlite);
    const first = await readAntigravitySessions({ cliDir, ideDir, readSqliteFn });
    expect(first.entries).toEqual([]);
    expect(first.unreadable).toBe(0);
    // Nothing failed, so the answer is cached against the stores' stamps.
    expect(Object.keys(storeSources(first.cache)).length).toBeGreaterThan(0);
  });

  it("does not cache an answer when neither summary store exists", async () => {
    const { cliDir, ideDir } = await stores();
    await own(cliDir, "c1");
    const first = await readAntigravitySessions({ cliDir, ideDir });
    expect(first.entries).toEqual([]);
    expect(storeSources(first.cache)).toEqual({});
  });

  it("counts a CLI store it cannot query as unreadable, and does not cache it", async () => {
    const { cliDir, ideDir } = await stores();
    const db = new DatabaseSync(path.join(cliDir, "conversation_summaries.db"));
    db.exec("CREATE TABLE other (x)");
    db.close();
    await own(cliDir, "c1");
    const first = await readAntigravitySessions({ cliDir, ideDir });
    expect(first.unreadable).toBe(1);
    expect(storeSources(first.cache)).toEqual({});
  });

  it("keeps the newest CLI conversations when it saved more than one list holds", async () => {
    const { cliDir, ideDir } = await stores();
    const ids = Array.from({ length: 501 }, (_, i) => `c${String(i).padStart(3, "0")}`);
    // c500 is the newest, c000 the oldest.
    summaries(
      cliDir,
      ids.map((id, i) => ({ id, at: new Date(Date.UTC(2026, 0, 1) + i * 60_000).toISOString().replace(".000Z", "Z") })),
    );
    await own(cliDir, ...ids);
    const { entries } = await readAntigravitySessions({ cliDir, ideDir });
    expect(entries).toHaveLength(500);
    expect(entries[0]?.sessionId).toBe("c500");
    expect(entries.some((e) => e.sessionId === "c000")).toBe(false);
  }, 30_000);
});

describe("reusing a cached list", () => {
  it("reuses it while the one store that exists is unchanged", async () => {
    const { cliDir, ideDir } = await stores();
    summaries(ideDir, [{ id: "i1" }]);
    const readSqliteFn = vi.fn(readPrimarySqlite);
    const first = await readAntigravitySessions({ cliDir, ideDir, readSqliteFn });
    readSqliteFn.mockClear();
    const again = await readAntigravitySessions({ cliDir, ideDir, readSqliteFn }, first.cache);
    expect(readSqliteFn).not.toHaveBeenCalled();
    expect(again.entries).toEqual(first.entries);
  });

  it("carries the cached unreadable count, and reads none as zero", async () => {
    const { cliDir, ideDir } = await stores();
    summaries(ideDir, [{ id: "i1" }, { id: "bad.id" }]);
    const first = await readAntigravitySessions({ cliDir, ideDir });
    expect(first.unreadable).toBe(1);
    const again = await readAntigravitySessions({ cliDir, ideDir }, first.cache);
    expect(again.unreadable).toBe(1);

    const { unreadable: _dropped, ...withoutCount } = first.cache as ReaderListCache & { unreadable?: number };
    const fromOlder = await readAntigravitySessions({ cliDir, ideDir }, withoutCount as ReaderListCache);
    expect(fromOlder.unreadable).toBe(0);
  });

  it("never reuses a list that was stamped against no store at all", async () => {
    const { cliDir, ideDir } = await stores();
    const stale = {
      kind: "store",
      sources: {},
      entries: [{ id: "antigravity:gone", agent: "antigravity", sessionId: "gone", title: "", cwd: "", modified: 1 }],
      unreadable: 0,
    } as unknown as ReaderListCache;
    const { entries } = await readAntigravitySessions({ cliDir, ideDir }, stale);
    expect(entries).toEqual([]);
  });
});

describe("decoding tool calls", () => {
  const steps = (...toolCalls: unknown[]) =>
    ofKind(classifyAntigravityRecords([calls(...toolCalls)]).timeline, "tool").map(({ tool, detail, diff }) => ({
      tool,
      ...(detail !== undefined ? { detail } : {}),
      ...(diff !== undefined ? { diff } : {}),
    }));

  it("names each known tool the way the other agents' previews do", () => {
    expect(
      steps(
        { name: "read_file", args: { Path: "/a.ts" } },
        { name: "write_file", args: { Path: "/b.ts" } },
        { name: "run_command", args: { CommandLine: "npm test", toolSummary: "tests" } },
        { name: "run_command", args: { toolSummary: "lint" } },
        { name: "search_web", args: { other: "x", query: "vitest bail" } },
        { name: "update_steps", args: {} },
        { name: "custom_tool", args: { n: 1, blank: "  ", target: "value" } },
      ),
    ).toEqual([
      { tool: "Read", detail: "/a.ts" },
      { tool: "Write", detail: "/b.ts" },
      { tool: "Bash", detail: "npm test" },
      { tool: "Bash", detail: "lint" },
      { tool: "WebSearch", detail: "vitest bail" },
      { tool: "Steps" },
      { tool: "custom_tool", detail: "value" },
    ]);
  });

  it("unwraps arguments the compact log stores as JSON string literals", () => {
    expect(steps({ name: "read_file", args: { Path: '"/src/a.ts"' } })).toEqual([
      { tool: "Read", detail: "/src/a.ts" },
    ]);
    // An empty literal is an empty value, not two quote marks.
    expect(steps({ name: "read_file", args: { Path: '""' } })).toEqual([{ tool: "Read" }]);
  });

  it("reads a call whose arguments are not an object as having none, and skips a call that is not one", () => {
    expect(steps(null, { name: "read_file", args: "oops" })).toEqual([{ tool: "Read" }]);
  });

  it("counts an edit's added and removed lines", () => {
    const edit = (Target: unknown, Replacement: unknown) => steps({ name: "edit_file", args: { Target, Replacement } });
    expect(edit("a\nb", "a\nb\nc")).toEqual([{ tool: "Edit", diff: { added: 1, removed: 0 } }]);
    expect(edit("", "x")).toEqual([{ tool: "Edit", diff: { added: 1, removed: 0 } }]);
    expect(edit("x", "")).toEqual([{ tool: "Edit", diff: { added: 0, removed: 1 } }]);
    expect(edit("a\nb\nc", "z")).toEqual([{ tool: "Edit", diff: { added: 0, removed: 2 } }]);
    expect(edit("a", "b")).toEqual([{ tool: "Edit" }]);
    expect(edit("a", undefined)).toEqual([{ tool: "Edit" }]);
  });
});

describe("decoding questions", () => {
  const timeline = (args: unknown) => classifyAntigravityRecords([calls({ name: "ask_question", args })]).timeline;

  it("shows each asked question with its options, skipping blank ones", () => {
    const [question] = ofKind(
      timeline({
        questions: [
          { question: "  " },
          { question: "Which store?", options: ["CLI", { label: "IDE", description: "the editor's" }] },
          { question: "Only one way?", options: ["yes"] },
          { question: "Free text?" },
        ],
      }),
      "question",
    );
    expect(question?.questions.map((q) => [q.prompt, q.options?.map((o) => o.label)])).toEqual([
      ["Which store?", ["CLI", "IDE"]],
      ["Only one way?", ["yes"]],
      ["Free text?", undefined],
    ]);
    expect(question?.questions[2]).not.toHaveProperty("options");
  });

  it("shows a call with no question in it as a plain tool step", () => {
    const items = timeline({ questions: [] });
    expect(ofKind(items, "question")).toEqual([]);
    expect(ofKind(items, "tool").map((t) => t.tool)).toEqual(["ask_question"]);
  });
});

describe("classifying transcript records", () => {
  it("skips a record that is not an object", () => {
    const parts = classifyAntigravityRecords([null as never, reply("ok")]);
    expect(parts.stats.messageCount).toBe(1);
  });

  it("shows neither a prompt that is only envelope nor a record that is not a reply", () => {
    const parts = classifyAntigravityRecords([
      { type: "USER_INPUT", content: "<USER_SETTINGS_CHANGE>model</USER_SETTINGS_CHANGE>" },
      { type: "SYSTEM_NOTICE", content: "not a reply" },
      reply("ok"),
    ]);
    expect(ofKind(parts.timeline, "message").map((m) => m.text)).toEqual(["ok"]);
    expect(parts.firstPrompt).toBeUndefined();
    expect(parts.stats.messageCount).toBe(1);
  });

  it("stamps each message with its record's time, and an unstamped one with zero", () => {
    const parts = classifyAntigravityRecords([
      { type: "USER_INPUT", created_at: "2026-12-03T08:00:00Z", content: "go" },
      { type: "PLANNER_RESPONSE", content: "done" },
    ]);
    expect(ofKind(parts.timeline, "message").map((m) => m.timestamp)).toEqual([Date.parse("2026-12-03T08:00:00Z"), 0]);
  });

  it("counts tokens from either side of a reply, and none from a reply without them", () => {
    const parts = classifyAntigravityRecords([
      reply("a", { input_tokens: 1 }),
      reply("b", { output_tokens: 5 }),
      reply("c"),
    ]);
    expect(ofKind(parts.timeline, "message").map((m) => m.tokens)).toEqual([
      { input: 1, output: 0 },
      { input: 0, output: 5 },
      undefined,
    ]);
    expect(parts.stats.tokenCount).toBe(6);
    expect(classifyAntigravityRecords([reply("a", { input_tokens: 1 })]).stats.tokenCount).toBe(1);
  });

  it("marks a timeline cut to the requested window", () => {
    const parts = classifyAntigravityRecords([reply("a"), reply("b"), reply("c")], { limit: 1 });
    expect(parts.truncated).toBe(true);
  });
});

describe("linking sub-agent calls to their conversations", () => {
  const child = (agent: string, n: number) => ({
    entryId: `antigravity:child-${n}`,
    conversationId: `child-${n}`,
    title: `child ${n}`,
    agent,
    timestamp: 5,
  });

  it("links a lone untyped call to the lone untyped child, however many other tools ran", () => {
    const parts = classifyAntigravityRecords(
      [calls({ name: "invoke_subagent", args: { Prompt: "dig" } }, { name: "read_file", args: { Path: "/a" } })],
      { childStubs: [child("subagent", 1)] },
    );
    const [session] = ofKind(parts.timeline, "subagentSession");
    // Linked at the call, carrying its prompt and time, not appended at the end.
    expect(session).toMatchObject({ entryId: "antigravity:child-1", prompt: "dig" });
    expect(session?.timestamp).toBe(Date.parse("2026-12-03T09:00:00Z"));
  });

  it("still shows every other child after linking one", () => {
    const parts = classifyAntigravityRecords([calls({ name: "invoke_subagent", args: { TypeName: "researcher" } })], {
      childStubs: [child("researcher", 1), child("writer", 2), child("writer", 3)],
    });
    expect(ofKind(parts.timeline, "subagentSession").map((s) => s.entryId)).toEqual([
      "antigravity:child-1",
      "antigravity:child-2",
      "antigravity:child-3",
    ]);
  });
});

describe("reading a conversation's detail from real stores", () => {
  it("shows its child conversations with their state, titles and times", async () => {
    const { cliDir, ideDir } = await stores();
    await transcript(cliDir, "p1", [reply("parent")]);
    const kid = (id: string, status: string, extra: Partial<Row> = {}): Row => ({
      id,
      parent: "p1",
      depth: 1,
      status,
      at: "2026-12-03 09:00:00+00:00",
      ...extra,
    });
    summaries(cliDir, [
      { id: "p1" },
      kid("k1", "CASCADE_RUN_STATUS_RUNNING", {
        title: "<USER_REQUEST>find it</USER_REQUEST>",
        preview: "<USER_REQUEST>look in src</USER_REQUEST><ADDITIONAL_METADATA>t</ADDITIONAL_METADATA>",
        agent: "researcher",
      }),
      kid("k2", "CASCADE_RUN_STATUS_IDLE", { at: null }),
      kid("k3", "DONE"),
      kid("k4", "COMPLETED"),
      kid("k5", "CASCADE_RUN_STATUS_ERROR"),
      kid("k6", "FAILED"),
      kid("k7", "KILLED"),
      kid("k8", "PAUSED"),
      kid("k9", ""),
      kid("bad.id", "DONE"),
    ]);
    const detail = await readAntigravityDetail("p1", { cliDir, ideDir });
    const sessions = ofKind(detail?.timeline ?? [], "subagentSession");
    expect(sessions.map((s) => [s.entryId, s.status])).toEqual([
      ["antigravity:k2", "completed"],
      ["antigravity:k1", "running"],
      ["antigravity:k3", "completed"],
      ["antigravity:k4", "completed"],
      ["antigravity:k5", "failed"],
      ["antigravity:k6", "failed"],
      ["antigravity:k7", "failed"],
      ["antigravity:k8", undefined],
      ["antigravity:k9", undefined],
    ]);
    const k1 = sessions.find((s) => s.entryId === "antigravity:k1");
    expect(k1).toMatchObject({ title: "find it", firstMessage: "look in src", agent: "researcher" });
    expect(k1?.timestamp).toBe(Date.parse("2026-12-03T09:00:00Z"));
    expect(sessions[0]?.timestamp).toBe(0);
    expect(detail?.partial).toBeUndefined();
  });

  it("shows at most a hundred children and says the rest were left out", async () => {
    const { cliDir, ideDir } = await stores();
    await transcript(cliDir, "p1", [reply("parent")]);
    summaries(cliDir, [
      { id: "p1" },
      ...Array.from({ length: 101 }, (_, i) => ({ id: `k${i}`, parent: "p1", depth: 1 })),
    ]);
    const detail = await readAntigravityDetail("p1", { cliDir, ideDir });
    expect(ofKind(detail?.timeline ?? [], "subagentSession")).toHaveLength(100);
    expect(detail?.partial).toBe(true);
    expect(detail?.limitedReason).toBe(SOURCE_TRUNCATED_REASON);
  });

  it("shows a CLI conversation the CLI index knows but no transcript holds as metadata only", async () => {
    const { cliDir, ideDir } = await stores();
    summaries(cliDir, [{ id: "c1" }]);
    summaries(ideDir, [{ id: "other" }]);
    expect((await readAntigravityDetail("c1", { cliDir, ideDir }))?.contentKind).toBe("metadata-only");
  });

  it("has no detail for a conversation no store or transcript knows", async () => {
    const { cliDir, ideDir } = await stores();
    expect(await readAntigravityDetail("c1", { cliDir, ideDir })).toBeNull();
    summaries(cliDir, [{ id: "other" }]);
    expect(await readAntigravityDetail("c1", { cliDir, ideDir })).toBeNull();
    expect(await readAntigravityDetail("../escape", { cliDir, ideDir })).toBeNull();
  });

  it("still reads the transcript when the index cannot be read", async () => {
    const { cliDir, ideDir } = await stores();
    await transcript(cliDir, "c1", [reply("from the transcript")]);
    await fs.writeFile(path.join(cliDir, "conversation_summaries.db"), "not a database");
    const detail = await readAntigravityDetail("c1", { cliDir, ideDir });
    expect(ofKind(detail?.timeline ?? [], "message").map((m) => m.text)).toEqual(["from the transcript"]);
  });

  it("drops the children when one of the index queries fails", async () => {
    const { cliDir, ideDir } = await stores();
    await transcript(cliDir, "c1", [reply("ok")]);
    const withSqliteSnapshotFn: typeof withSqliteSnapshot = async (_dbPath, fn) => {
      const snap: SqliteSnapshot = {
        query: async (sql: string): Promise<SqliteResult> =>
          sql.includes("parent_conversation_id =") && !sql.includes("OFFSET")
            ? { status: "query-error", rows: [], error: "no such column" }
            : { status: "ok", rows: [{ conversation_id: "c1" }] },
      };
      return { status: "ok", value: await fn(snap) };
    };
    const detail = await readAntigravityDetail("c1", { cliDir, ideDir, withSqliteSnapshotFn });
    expect(ofKind(detail?.timeline ?? [], "subagentSession")).toEqual([]);
    expect(ofKind(detail?.timeline ?? [], "message")).toHaveLength(1);
  });

  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "falls back to metadata when the transcript cannot be read",
    async () => {
      const { cliDir, ideDir } = await stores();
      const file = await transcript(cliDir, "c1", [reply("secret")]);
      summaries(cliDir, [{ id: "c1" }]);
      await fs.chmod(file, 0o000);
      try {
        expect((await readAntigravityDetail("c1", { cliDir, ideDir }))?.contentKind).toBe("metadata-only");
      } finally {
        await fs.chmod(file, 0o600);
      }
    },
  );
});

describe("reading one transcript line", () => {
  it("finds nothing for a bad id, a line beyond safe integers, or a missing transcript", async () => {
    const { cliDir, ideDir } = await stores();
    const options = { cliDir, ideDir };
    expect(await readAntigravityMessageRecord("../escape", "1", options)).toEqual({ ok: false, reason: "not-found" });
    expect(await readAntigravityMessageRecord("c1", "99999999999999999999", options)).toEqual({
      ok: false,
      reason: "not-found",
    });
    expect(await readAntigravityMessageRecord("c1", "1", options)).toEqual({ ok: false, reason: "not-found" });
  });
});
