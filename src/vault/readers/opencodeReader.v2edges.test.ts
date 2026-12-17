// The OpenCode reader at the edges of the 2.x support: stores with no session
// table, reads that fail part-way, bounds that a 2.x session crosses, and a
// session written the way OpenCode 2.2 writes it (content inline in the message).

import { afterEach, describe, expect, it } from "vitest";
import type { ReaderListCache } from "../cacheTypes";
import { readSqlite } from "../sqlite";
import type { VaultSessionEntry } from "../types";
import { createOpenCodeStore, type OpenCodeStoreFixture } from "./__fixtures__/opencodeV2Store";
import {
  lookupOpenCodeEntry,
  readOpenCodeDetail,
  readOpenCodeMessageRecord,
  readOpenCodeSessions,
} from "./opencodeReader";

// Mirror DETAIL_PART_HEAD + DETAIL_PART_TAIL and CHILD_LIMIT in opencodeReader.ts.
const PART_WINDOWS = 1000 + 4000;
const CHILD_LIMIT = 100;

let s: OpenCodeStoreFixture | undefined;
afterEach(async () => {
  await s?.dispose();
  s = undefined;
});

/** The real per-query reader, failing whichever queries `fails` picks. */
function failing(fails: (sql: string) => boolean): typeof readSqlite {
  return async (dbPath, sql) =>
    fails(sql) ? { status: "query-error", rows: [], error: "injected" } : readSqlite(dbPath, sql);
}
const isSchemaProbe = (sql: string) => sql.includes("sqlite_master");
const isServingChoice = (sql: string) => sql.includes("SELECT 'v2' AS store FROM session_v2 v WHERE v.id");

async function v1Session(): Promise<OpenCodeStoreFixture> {
  const store = await createOpenCodeStore({ v1: true });
  store.v1Session({ id: "ses_1", title: "one", timeUpdated: 10 });
  store.v1Message({ id: "msg_u", sessionId: "ses_1", timeCreated: 1, data: { role: "user" } });
  store.v1Part({
    id: "prt_u",
    messageId: "msg_u",
    sessionId: "ses_1",
    timeCreated: 1,
    data: { type: "text", text: "hi" },
  });
  return store;
}

describe("a store with no session table", () => {
  it("lists nothing, and is not unreadable", async () => {
    s = await createOpenCodeStore({});
    await expect(readOpenCodeSessions({ dataDir: s.dataDir })).resolves.toMatchObject({ entries: [], unreadable: 0 });
  });

  it("holds no session to look up", async () => {
    s = await createOpenCodeStore({});
    await expect(lookupOpenCodeEntry("ses_1", { dataDir: s.dataDir })).resolves.toEqual({ status: "absent" });
  });
});

describe("a store that cannot be read", () => {
  it("is unreadable, and keeps the rows it listed before", async () => {
    s = await v1Session();
    const kept = [{ id: "opencode:ses_old" } as VaultSessionEntry];
    const prev: ReaderListCache = { kind: "store", sources: {}, entries: kept, unreadable: 0 };

    const result = await readOpenCodeSessions(
      {
        dataDir: s.dataDir,
        withSqliteSnapshotFn: (async () => ({ status: "db-unreachable", error: "injected" })) as never,
      },
      prev,
    );

    expect(result.entries).toBe(kept);
    expect(result.unreadable).toBe(1);
  });

  it("is a confirmed absence when the database does not exist", async () => {
    s = await createOpenCodeStore({});
    const missing = `${s.dataDir}/not-there`;
    await expect(lookupOpenCodeEntry("ses_1", { dataDir: missing })).resolves.toEqual({ status: "absent" });
  });

  it("opens no detail and no record when the schema probe fails", async () => {
    s = await v1Session();
    const options = { dataDir: s.dataDir, readSqliteFn: failing(isSchemaProbe) };

    await expect(readOpenCodeDetail("ses_1", options)).resolves.toBeNull();
    await expect(readOpenCodeMessageRecord("ses_1", "msg_u", options)).resolves.toEqual({
      ok: false,
      reason: "not-found",
    });
    // The same store reads fine once the probe answers.
    await expect(readOpenCodeDetail("ses_1", { dataDir: s.dataDir })).resolves.not.toBeNull();
  });

  it("opens no detail when it cannot tell which store serves the session", async () => {
    s = await createOpenCodeStore({ v1: true, v2: true });
    s.v1Session({ id: "ses_m", title: "1.x copy", timeUpdated: 20 });
    s.v1Message({ id: "msg_1", sessionId: "ses_m", timeCreated: 1, data: { role: "user" } });
    s.v1Part({
      id: "prt_1",
      messageId: "msg_1",
      sessionId: "ses_m",
      timeCreated: 1,
      data: { type: "text", text: "new" },
    });
    // An older 2.x copy, which a wrong guess would serve.
    s.v2Session({ id: "ses_m", title: "2.x copy", timeUpdated: 10 });
    s.v2Message({ id: "msg_2", sessionId: "ses_m", type: "user", seq: 1, data: { text: "stale" } });

    await expect(
      readOpenCodeDetail("ses_m", { dataDir: s.dataDir, readSqliteFn: failing(isServingChoice) }),
    ).resolves.toBeNull();
    await expect(readOpenCodeDetail("ses_m", { dataDir: s.dataDir })).resolves.toMatchObject({ firstPrompt: "new" });
  });
});

describe("bounds a 2.x session crosses", () => {
  it("keeps the earliest children of a session in a store with both generations, and marks the rest", async () => {
    s = await createOpenCodeStore({ v1: true, v2: true });
    s.v2Session({ id: "ses_p", title: "parent", timeUpdated: 1 });
    s.v2Message({ id: "msg_u", sessionId: "ses_p", type: "user", seq: 1, data: { text: "delegate" } });
    s.exec("BEGIN");
    for (let i = 0; i <= CHILD_LIMIT; i++) {
      s.v2Session({
        id: `ses_c${i}`,
        title: `child ${i}`,
        parentId: "ses_p",
        timeCreated: 10 + i,
        timeUpdated: 10 + i,
      });
    }
    s.exec("COMMIT");

    const detail = await readOpenCodeDetail("ses_p", { dataDir: s.dataDir });
    const children = (detail?.timeline ?? []).flatMap((item) =>
      item.kind === "subagentSession" ? [item.entryId] : [],
    );

    expect(children).toHaveLength(CHILD_LIMIT);
    expect(children).toContain("opencode:ses_c0");
    expect(children).not.toContain(`opencode:ses_c${CHILD_LIMIT}`);
    expect(detail?.partial).toBe(true);
    expect(detail?.stats.subagentCount).toBe(CHILD_LIMIT + 1);
  });

  function sessionWithParts(store: OpenCodeStoreFixture, count: number) {
    store.v2Session({ id: "ses_parts", title: "parts", timeUpdated: 1 });
    store.v2Message({ id: "msg_u", sessionId: "ses_parts", type: "user", seq: 1, data: { text: "go" } });
    store.v2Message({ id: "msg_a", sessionId: "ses_parts", type: "assistant", seq: 2, data: { content: [] } });
    store.exec("BEGIN");
    for (let ordinal = 0; ordinal < count; ordinal++) {
      store.v2Part({
        messageId: "msg_a",
        sessionId: "ses_parts",
        ordinal,
        type: "text",
        data: { type: "text", text: ordinal === count - 1 ? "the last part" : "" },
      });
    }
    store.exec("COMMIT");
  }

  it("reads a session that exactly fills both part windows whole", async () => {
    s = await createOpenCodeStore({ v2: true });
    sessionWithParts(s, PART_WINDOWS);

    const detail = await readOpenCodeDetail("ses_parts", { dataDir: s.dataDir });

    expect(detail?.partial).toBeFalsy();
    expect(detail?.latestMessage).toMatchObject({ role: "assistant", text: "the last part" });
  });

  it("marks a session with one part more than both windows partial", async () => {
    s = await createOpenCodeStore({ v2: true });
    sessionWithParts(s, PART_WINDOWS + 1);

    const detail = await readOpenCodeDetail("ses_parts", { dataDir: s.dataDir });

    expect(detail?.partial).toBe(true);
    expect(detail?.latestMessage).toMatchObject({ role: "assistant", text: "the last part" });
  });
});

describe("a session as OpenCode 2.2 writes it", () => {
  it("previews inline tools, edits, questions, token use and cost", async () => {
    s = await createOpenCodeStore({ v2: true });
    s.v2Session({ id: "ses_r", title: "zoom", directory: "/repo", agent: "build", timeUpdated: 100 });
    s.v2Message({ id: "msg_u", sessionId: "ses_r", type: "user", seq: 1, timeCreated: 10, data: { text: "fix zoom" } });
    s.v2Message({
      id: "msg_a",
      sessionId: "ses_r",
      type: "assistant",
      seq: 2,
      timeCreated: 20,
      data: {
        agent: "build",
        model: { id: "deepseek-v4.1-flash", providerID: "opencode", variant: "default" },
        cost: 0.0076,
        tokens: { input: 1526, output: 1605, reasoning: 2220, cache: { read: 432612, write: 0 } },
        content: [
          { type: "reasoning", text: "Look at the wheel handler." },
          {
            type: "tool",
            name: "shell",
            state: { status: "completed", input: { workdir: "/repo", command: "git log --oneline -5", timeout: 10 } },
          },
          {
            type: "tool",
            name: "edit",
            state: {
              status: "completed",
              input: { path: "src/WorldMap.ts", oldString: "a", newString: "b" },
              metadata: {
                files: [
                  { file: "src/WorldMap.ts", patch: "--- src/WorldMap.ts\n+++ src/WorldMap.ts\n+one\n+two\n-three" },
                ],
                truncated: false,
              },
            },
          },
          {
            type: "tool",
            name: "question",
            state: {
              status: "completed",
              input: { questions: [{ header: "Scope", question: "Both modules?", options: [{ label: "Yes" }] }] },
              metadata: { answers: [["Yes"]], truncated: false },
            },
          },
          { type: "text", text: "Fixed." },
        ],
      },
    });

    const detail = await readOpenCodeDetail("ses_r", { dataDir: s.dataDir });

    expect(detail?.timeline).toContainEqual(
      expect.objectContaining({ kind: "tool", tool: "Shell", detail: "git log --oneline -5" }),
    );
    expect(detail?.timeline).toContainEqual(
      expect.objectContaining({
        kind: "tool",
        tool: "Edit",
        detail: "src/WorldMap.ts",
        diff: { added: 2, removed: 1 },
      }),
    );
    expect(detail?.timeline).toContainEqual(
      expect.objectContaining({
        kind: "question",
        questions: [expect.objectContaining({ prompt: "Both modules?", answer: "Yes" })],
      }),
    );
    expect(detail?.stats.usage).toEqual({
      models: [
        {
          model: "opencode/deepseek-v4.1-flash",
          input: 1526,
          cacheRead: 432612,
          cacheWrite: 0,
          output: 3825,
          costUSD: 0.0076,
        },
      ],
      costUSD: 0.0076,
      includesSubagents: false,
    });
    expect(detail?.latestMessage).toMatchObject({ role: "assistant", text: "Fixed." });
  });
});
