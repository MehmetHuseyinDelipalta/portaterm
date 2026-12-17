// src/vault/readers/lastActivity.compressed.test.ts — the agent row's last line
// for a transcript codex has compressed. There is no tail to seek to, so the
// reader goes through it from the head and keeps the last usable record, with
// the same verdicts the tail walk gives.

import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import * as zlib from "node:zlib";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MAX_WINDOW_BYTES, readLastActivityLine } from "./lastActivity";

let dir: string;

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "last-activity-zst-"));
});

afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true });
});

const agent = (message: string) => ({ type: "event_msg", payload: { type: "agent_message", message } });
const tokens = { type: "event_msg", payload: { type: "token_count", info: {} } };

async function compressed(lines: Array<object | string>): Promise<string> {
  const file = path.join(dir, "rollout.jsonl.zst");
  const text = lines.map((l) => (typeof l === "string" ? l : JSON.stringify(l))).join("\n");
  await fs.writeFile(file, zlib.zstdCompressSync(Buffer.from(`${text}\n`)));
  return file;
}

describe("readLastActivityLine on a .jsonl.zst transcript", () => {
  it("answers with the last message, past the records after it that are not messages", async () => {
    const file = await compressed([agent("first"), agent("the last answer"), tokens, "{torn"]);
    expect(await readLastActivityLine(file, "codex")).toBe("the last answer");
  });

  it("reads the format it is told, not the one the records look like", async () => {
    const claude = { type: "assistant", message: { content: [{ type: "text", text: "from claude" }] } };
    const file = await compressed([claude, agent("from codex")]);
    expect(await readLastActivityLine(file, "claude")).toBe("from claude");
    expect(await readLastActivityLine(file, "codex")).toBe("from codex");
  });

  it("bounds the line like the plain reader does", async () => {
    const file = await compressed([agent(`${"word ".repeat(60)}\nsecond line`)]);
    const line = await readLastActivityLine(file, "codex");
    expect(line?.length).toBeLessThanOrEqual(120);
    expect(line).not.toContain("\n");
  });

  it("gives up behind a record over the window cap, as the tail walk does", async () => {
    const huge = agent("x".repeat(MAX_WINDOW_BYTES));
    expect(await readLastActivityLine(await compressed([agent("before"), huge]), "codex")).toBeNull();
    expect(await readLastActivityLine(await compressed([huge, agent("after")]), "codex")).toBe("after");
  });

  it("answers null for a transcript with no message, or one that does not decode", async () => {
    expect(await readLastActivityLine(await compressed([tokens]), "codex")).toBeNull();
    const broken = path.join(dir, "broken.jsonl.zst");
    await fs.writeFile(broken, "not zstd");
    expect(await readLastActivityLine(broken, "codex")).toBeNull();
  });
});
