// The OpenCode 2.x store helpers on their own: the list-row model and agent, the
// detail SQL run against a real store with bounds small enough to cross, and the
// mapping of 2.x rows into the 1.x shape the shared timeline mapper reads.

import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { createOpenCodeStore, type OpenCodeStoreFixture } from "./__fixtures__/opencodeV2Store";
import { v2DetailRows, v2DetailSql, v2ModelAndAgent, v2ModelName } from "./opencodeV2";

let s: OpenCodeStoreFixture | undefined;
afterEach(async () => {
  await s?.dispose();
  s = undefined;
});

describe("v2ModelName and v2ModelAndAgent", () => {
  it("names a model reference provider/model, or whichever half it has", () => {
    expect(v2ModelName({ id: "claude-opus-5-5", providerID: "anthropic" })).toBe("anthropic/claude-opus-5-5");
    expect(v2ModelName(JSON.stringify({ id: "m" }))).toBe("m");
    expect(v2ModelName({ providerID: "anthropic" })).toBe("anthropic");
    expect(v2ModelName({ id: "  ", providerID: "anthropic" })).toBe("anthropic");
    expect(v2ModelName("not json")).toBeUndefined();
  });

  it("prefers the session's own columns and falls back to its latest assistant message", () => {
    const assistant = JSON.stringify({ agent: "plan", model: { id: "m2", providerID: "p2" } });
    expect(
      v2ModelAndAgent({ agent: "build", model: '{"id":"m1","providerID":"p1"}', last_assistant: assistant }),
    ).toEqual({ model: "p1/m1", agent: "build" });
    expect(v2ModelAndAgent({ last_assistant: assistant })).toEqual({ model: "p2/m2", agent: "plan" });
    // A blank column says nothing, so the message still answers.
    expect(v2ModelAndAgent({ agent: "   ", last_assistant: assistant }).agent).toBe("plan");
  });
});

/** Run one of the detail statements against the fixture store. */
function rows(store: OpenCodeStoreFixture, sql: string): Record<string, unknown>[] {
  const db = new DatabaseSync(store.dbPath, { readOnly: true });
  try {
    return db.prepare(sql).all() as Record<string, unknown>[];
  } finally {
    db.close();
  }
}

const ONE = { messageHead: 1, messageTail: 1, partHead: 1, partTail: 1, child: 1 };

describe("v2DetailSql with bounds the store crosses", () => {
  it("takes the head part from the earliest message by seq, not by message id", async () => {
    s = await createOpenCodeStore({ v2: true });
    s.v2Session({ id: "ses_f", timeUpdated: 1 });
    // A fork names messages `<id>_<seq>` unpadded, so `_10` sorts before `_2`.
    for (const seq of [2, 10]) {
      s.v2Message({ id: `msg_fork_${seq}`, sessionId: "ses_f", type: "assistant", seq, data: { content: [] } });
      s.v2Part({ messageId: `msg_fork_${seq}`, sessionId: "ses_f", ordinal: 0, type: "text", data: { type: "text" } });
    }
    const sql = v2DetailSql("ses_f", ONE);

    expect(rows(s, sql.partHead).map((r) => r.message_id)).toEqual(["msg_fork_2"]);
    expect(rows(s, sql.partTail).map((r) => r.message_id)).toEqual(["msg_fork_10"]);
  });

  it("probes for a part past both part windows, and only then", async () => {
    s = await createOpenCodeStore({ v2: true });
    s.v2Session({ id: "ses_p", timeUpdated: 1 });
    s.v2Message({ id: "m1", sessionId: "ses_p", type: "assistant", seq: 1, data: { content: [] } });
    const part = (ordinal: number) =>
      s?.v2Part({ messageId: "m1", sessionId: "ses_p", ordinal, type: "text", data: { type: "text" } });
    part(0);
    part(1);
    expect(rows(s, v2DetailSql("ses_p", ONE).partProbe)).toHaveLength(0);
    part(2);
    expect(rows(s, v2DetailSql("ses_p", ONE).partProbe)).toHaveLength(1);
  });

  it("keeps the earliest children within the child bound", async () => {
    s = await createOpenCodeStore({ v2: true });
    s.v2Session({ id: "ses_p", timeUpdated: 1 });
    s.v2Session({ id: "ses_late", parentId: "ses_p", timeCreated: 20, timeUpdated: 20 });
    s.v2Session({ id: "ses_early", parentId: "ses_p", timeCreated: 10, timeUpdated: 30 });
    const sql = v2DetailSql("ses_p", ONE);

    expect(rows(s, sql.children).map((r) => r.id)).toEqual(["ses_early"]);
    expect(rows(s, sql.childProbe)).toHaveLength(1);
  });
});

const message = (id: string, type: string, seq: number, data: Record<string, unknown>, time = 5) => ({
  id,
  seq,
  type,
  time_created: time,
  data: JSON.stringify(data),
});

describe("v2DetailRows", () => {
  it("orders turns by seq, whatever order the windows returned them in", () => {
    // Every turn in the same millisecond: only seq can order them.
    const { messages } = v2DetailRows(
      [
        message("m3", "user", 3, { text: "third" }),
        message("m1", "user", 1, { text: "first" }),
        message("m2", "assistant", 2, { content: [] }),
      ],
      [],
    );
    expect(messages.map((m) => m.id)).toEqual(["m1", "m2", "m3"]);
  });

  it("keeps user and assistant turns only, and skips rows it cannot read", () => {
    const { messages, parts } = v2DetailRows(
      [
        message("m1", "user", 1, { text: "hi" }),
        message("m2", "synthetic", 2, { text: "injected" }),
        message("m3", "idle", 3, {}),
        { id: "m4", seq: 4, type: "user", time_created: 5, data: "{not json" },
        { seq: 5, type: "user", time_created: 5, data: JSON.stringify({ text: "no id" }) },
      ],
      [],
    );
    expect(messages).toEqual([{ id: "m1", timeCreated: 5, data: { role: "user" } }]);
    expect(parts).toEqual([{ messageId: "m1", timeCreated: 5, data: { type: "text", text: "hi" } }]);
  });

  it("orders a message's stored parts by ordinal, and skips part rows it cannot read", () => {
    const part = (ordinal: number, data: unknown, messageId: unknown = "m1") => ({
      message_id: messageId,
      ordinal,
      time_created: 5,
      data: typeof data === "string" ? data : JSON.stringify(data),
    });
    const { parts } = v2DetailRows(
      [message("m1", "assistant", 1, { content: [] })],
      [
        part(2, { type: "text", text: "second" }),
        part(0, { type: "text", text: "first" }),
        part(1, "{not json"),
        part(3, { type: "text", text: "orphan" }, null),
      ],
    );
    expect(parts.map((p) => p.data.text)).toEqual(["first", "second"]);
  });

  it("carries the message's model, tokens and OpenCode's own cost", () => {
    const tokens = { input: 3, output: 4, reasoning: 1, cache: { read: 10, write: 0 } };
    const { messages } = v2DetailRows(
      [
        message("m1", "assistant", 1, {
          agent: "build",
          model: { id: "deepseek", providerID: "opencode" },
          tokens,
          cost: 0.0076,
          content: [],
        }),
      ],
      [],
    );
    expect(messages[0].data).toEqual({
      role: "assistant",
      providerID: "opencode",
      modelID: "deepseek",
      tokens,
      cost: 0.0076,
    });
  });

  it("maps a tool call with its status, input and metadata, and a nameless one as `tool`", () => {
    const { parts } = v2DetailRows(
      [
        message("m1", "assistant", 1, {
          content: [
            {
              type: "tool",
              name: "question",
              state: { status: "completed", input: { questions: [] }, metadata: { answers: [["Yes"]] } },
            },
            { type: "tool", state: { status: "running", input: {} } },
          ],
        }),
      ],
      [],
    );
    expect(parts.map((p) => p.data)).toEqual([
      {
        type: "tool",
        tool: "question",
        state: { status: "completed", input: { questions: [] }, metadata: { answers: [["Yes"]] } },
      },
      { type: "tool", tool: "tool", state: { status: "running", input: {}, metadata: undefined } },
    ]);
  });

  it("joins a 2.x edit's per-file patches into the one diff the mapper counts", () => {
    const edit = (metadata: unknown) =>
      v2DetailRows(
        [
          message("m1", "assistant", 1, {
            content: [
              { type: "tool", name: "edit", state: { status: "completed", input: { path: "a.ts" }, metadata } },
            ],
          }),
        ],
        [],
      ).parts[0].data.state as { metadata: unknown };

    const files = [
      { file: "a.ts", patch: "--- a.ts\n+++ a.ts\n+one\n-two" },
      { file: "b.ts" },
      { file: "c.ts", patch: "+three" },
    ];
    expect(edit({ files, truncated: false }).metadata).toEqual({
      files,
      truncated: false,
      diff: "--- a.ts\n+++ a.ts\n+one\n-two\n+three",
    });
    // A diff recorded the 1.x way is kept as it is.
    expect(edit({ diff: "+x", files }).metadata).toEqual({ diff: "+x", files });
    // Nothing to join: the metadata passes through untouched.
    expect(edit({ files: [{ file: "b.ts" }] }).metadata).toEqual({ files: [{ file: "b.ts" }] });
    expect(edit({ truncated: true }).metadata).toEqual({ truncated: true });
  });
});
