// src/vault/readers/codexReader.driftEdges.test.ts — the edges of reading a
// codex-cli 0.153+ store: a blank thread name, a named subagent, which of a
// reverted thread's rollouts wins whatever order the folders are walked in, the
// locators a compressed preview carries, and a compressed file cut short.

import { createHash } from "node:crypto";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";
import * as zlib from "node:zlib";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SqliteResult } from "../sqlite";
import { readCodexDetail, readCodexMessageRecord, readCodexSessions } from "./codexReader";

let codexDir: string;

beforeEach(async () => {
  codexDir = await fs.mkdtemp(path.join(os.tmpdir(), "codex-drift-edges-"));
});

afterEach(async () => {
  await fs.rm(codexDir, { recursive: true, force: true });
});

const noSqlite = async (): Promise<SqliteResult> => ({ rows: [], status: "no-sqlite3" });
const jsonl = (records: object[]) => `${records.map((r) => JSON.stringify(r)).join("\n")}\n`;
const meta = (id: string) => ({
  timestamp: "2026-03-14T04:55:30.000Z",
  type: "session_meta",
  payload: { id, cwd: "/w" },
});
const user = (message: string) => ({ type: "event_msg", payload: { type: "user_message", message } });
const agent = (message: string) => ({ type: "event_msg", payload: { type: "agent_message", message } });

async function inDir(parts: string[], name: string, content: string | Buffer): Promise<string> {
  const dir = path.join(codexDir, "sessions", ...parts);
  await fs.mkdir(dir, { recursive: true });
  const file = path.join(dir, name);
  await fs.writeFile(file, content);
  return file;
}

/** A store with names and attached threads, read through the real engine. */
function store(rows: Record<string, unknown>[]): (db: string, sql: string) => Promise<SqliteResult> {
  const dbFile = path.join(codexDir, "state_5.sqlite");
  const db = new DatabaseSync(dbFile);
  db.exec(`CREATE TABLE threads(
    id TEXT PRIMARY KEY, rollout_path TEXT, cwd TEXT, title TEXT, model TEXT, git_branch TEXT,
    approval_mode TEXT, sandbox_policy TEXT, reasoning_effort TEXT, first_user_message TEXT,
    updated_at_ms INTEGER, created_at_ms INTEGER, archived INTEGER NOT NULL DEFAULT 0, source TEXT,
    history_mode TEXT NOT NULL DEFAULT 'legacy', name TEXT, attached_thread_parent_id TEXT)`);
  for (const row of rows) {
    const cols = Object.keys(row);
    db.prepare(`INSERT INTO threads (${cols.join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`).run(
      ...(Object.values(row) as (string | number | null)[]),
    );
  }
  db.close();
  return async (_db, sql) => {
    const read = new DatabaseSync(dbFile, { readOnly: true });
    try {
      return { status: "ok", rows: read.prepare(sql).all() as Record<string, unknown>[] };
    } catch (err) {
      return { status: "query-error", rows: [], error: String(err) };
    } finally {
      read.close();
    }
  };
}

describe("thread names", () => {
  it("passes over a blank name to the title", async () => {
    const readSqliteFn = store([
      { id: "p1", cwd: "/w", updated_at_ms: 1, history_mode: "paginated", name: "   ", title: "the title" },
    ]);
    const { entries } = await readCodexSessions({ codexDir, readSqliteFn });
    expect(entries.map((e) => e.title)).toEqual(["the title"]);
  });

  it("names a paginated subagent in its parent's preview by its name", async () => {
    const readSqliteFn = store([
      { id: "parent", cwd: "/w", updated_at_ms: 2, first_user_message: "lead" },
      {
        id: "child",
        cwd: "/w",
        updated_at_ms: 1,
        history_mode: "paginated",
        name: "Named helper",
        title: "derived search text",
        source: JSON.stringify({ subagent: { thread_spawn: { parent_thread_id: "parent", prompt: "go" } } }),
      },
    ]);
    const detail = await readCodexDetail("parent", { codexDir, readSqliteFn });
    const child = detail?.timeline.find((i) => i.kind === "subagentSession");
    expect(child).toMatchObject({ entryId: "codex:child", title: "Named helper" });
  });
});

describe("a reverted thread found by walking the folders", () => {
  const id = "019ceab2-21cf-74d1-865a-c1762280000d";

  it("lists the newest rollout by name even when its folder is walked first", async () => {
    // The newer rollout sits in the folder that sorts first, so walk order alone
    // would end on the older one.
    const newer = await inDir(
      ["2026", "03", "14"],
      `rollout-2026-03-14T12-00-00-${id}_019ceab2-9999-74d1-865a-c1762280000e.jsonl`,
      jsonl([meta(id), user("reverted")]),
    );
    await inDir(["2026", "03", "15"], `rollout-2026-03-14T11-54-28-${id}.jsonl`, jsonl([meta(id), user("original")]));
    const { entries } = await readCodexSessions({ codexDir, readSqliteFn: noSqlite });
    expect(entries.map((e) => [e.sessionId, e.sessionPath])).toEqual([[id, newer]]);
  });
});

describe("a compressed rollout's preview", () => {
  const id = "019ceab2-21cf-74d1-865a-c1762280000f";
  const name = `rollout-2026-03-14T11-54-28-${id}.jsonl.zst`;
  const records = [meta(id), user("build it"), { type: "event_msg", payload: { type: "token_count" } }, agent("built")];

  it("stamps each message with the line a Raw copy resolves", async () => {
    await inDir(["2026", "03", "14"], name, zlib.zstdCompressSync(Buffer.from(jsonl(records))));
    const detail = await readCodexDetail(id, { codexDir, readSqliteFn: noSqlite });
    const refs = detail?.timeline.flatMap((i) => (i.kind === "message" && i.msgRef ? [i.msgRef] : []));
    expect(refs).toEqual(["#2", "#4"]);
    const raw = await readCodexMessageRecord(id, "#4", { codexDir, readSqliteFn: noSqlite });
    expect(raw).toEqual({ ok: true, line: JSON.stringify(records[3]) });
  });

  it("shows nothing it read from a compressed file that is cut short", async () => {
    // Incompressible text spans several zstd blocks, so the cut file decodes a
    // good part before it fails, which is what must not be shown as the session.
    const more = Array.from({ length: 3000 }, (_, i) => agent(createHash("sha256").update(String(i)).digest("hex")));
    const whole = zlib.zstdCompressSync(Buffer.from(jsonl([...records, ...more])));
    await inDir(["2026", "03", "14"], name, whole.subarray(0, Math.floor(whole.length / 2)));
    const detail = await readCodexDetail(id, { codexDir, readSqliteFn: noSqlite });
    // No index and no readable rollout: nothing to show rather than half a transcript.
    expect(detail?.timeline.filter((i) => i.kind === "message") ?? []).toEqual([]);
  });
});
