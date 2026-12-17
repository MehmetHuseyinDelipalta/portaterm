// src/vault/readers/codexReader.compressedPath.test.ts — what Portaterm does with
// a compressed rollout beyond reading it: the path a single-entry lookup hands to
// reveal, copy and the continue handoff, the live-follow cache a compressed file
// must not enter, and a compressed file that does not decode.

import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import * as zlib from "node:zlib";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SqliteResult } from "../sqlite";
import { lookupCodexEntry, readCodexDetail } from "./codexReader";
import { jsonlFollowCache } from "./jsonlFollow";

const ID = "019ceab2-21cf-74d1-865a-c17622800009";

let codexDir: string;
let dayDir: string;
let plain: string;

beforeEach(async () => {
  codexDir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "codex-compressed-path-")));
  dayDir = path.join(codexDir, "sessions", "2026", "03", "14");
  await fs.mkdir(dayDir, { recursive: true });
  plain = path.join(dayDir, `rollout-2026-03-14T11-54-28-${ID}.jsonl`);
  jsonlFollowCache.clear();
});

afterEach(async () => {
  jsonlFollowCache.clear();
  await fs.rm(codexDir, { recursive: true, force: true });
});

const rollout = [
  { timestamp: "2026-03-14T04:55:30.000Z", type: "session_meta", payload: { id: ID, cwd: "/w" } },
  { timestamp: "2026-03-14T04:55:31.000Z", type: "event_msg", payload: { type: "user_message", message: "build it" } },
  { timestamp: "2026-03-14T04:55:32.000Z", type: "event_msg", payload: { type: "agent_message", message: "built" } },
];
const jsonl = (records: object[]) => `${records.map((r) => JSON.stringify(r)).join("\n")}\n`;
const compress = (records: object[]) => zlib.zstdCompressSync(Buffer.from(jsonl(records)));

/** An index that knows the thread under `rolloutPath`, as codex records it. */
function indexAt(rolloutPath: string) {
  return async (_db: string, sql: string): Promise<SqliteResult> =>
    sql.includes(`WHERE id = '${ID}'`)
      ? {
          status: "ok",
          rows: [{ id: ID, rollout_path: rolloutPath, cwd: "/w", first_user_message: "from the index" }],
        }
      : { status: "ok", rows: [] };
}

async function sessionPathOf(rolloutPath: string): Promise<string | undefined> {
  const found = await lookupCodexEntry(ID, { codexDir, readSqliteFn: indexAt(rolloutPath) });
  if (found.status !== "found") {
    throw new Error(`lookup answered ${found.status}`);
  }
  return found.entry.sessionPath;
}

describe("a looked-up Codex entry's transcript path", () => {
  it("names the compressed file when codex has compressed the one the index names", async () => {
    await fs.writeFile(`${plain}.zst`, compress(rollout));
    expect(await sessionPathOf(plain)).toBe(`${plain}.zst`);
  });

  it("keeps the plain file while it is still there", async () => {
    await fs.writeFile(plain, jsonl(rollout));
    await fs.writeFile(`${plain}.zst`, compress(rollout));
    expect(await sessionPathOf(plain)).toBe(plain);
  });

  it("keeps the indexed path when neither file is there", async () => {
    expect(await sessionPathOf(plain)).toBe(plain);
  });

  it("keeps an indexed path outside the sessions folder as the index has it", async () => {
    const outside = path.join(codexDir, "elsewhere", `rollout-${ID}.jsonl`);
    await fs.mkdir(path.dirname(outside), { recursive: true });
    await fs.writeFile(`${outside}.zst`, compress(rollout));
    expect(await sessionPathOf(outside)).toBe(outside);
  });

  it("does not follow a compressed sibling that links out of the store", async () => {
    const target = path.join(codexDir, "outside.zst");
    await fs.writeFile(target, compress(rollout));
    await fs.symlink(target, `${plain}.zst`);
    expect(await sessionPathOf(plain)).toBe(plain);
  });
});

describe("previewing a compressed rollout", () => {
  it("leaves the live-follow cache alone, and reads the file whole every time", async () => {
    await fs.writeFile(`${plain}.zst`, compress(rollout));
    for (let i = 0; i < 2; i++) {
      const detail = await readCodexDetail(ID, { codexDir, readSqliteFn: indexAt(plain) });
      expect(detail?.latestMessage).toMatchObject({ role: "assistant", text: "built" });
    }
    expect(jsonlFollowCache.size).toBe(0);
  });

  it("falls back to what the index holds when the compressed file does not decode", async () => {
    await fs.writeFile(`${plain}.zst`, Buffer.from("not zstd at all"));
    const detail = await readCodexDetail(ID, { codexDir, readSqliteFn: indexAt(plain) });
    expect(detail?.firstPrompt).toBe("from the index");
    expect(detail?.partial).toBe(true);
  });

  it("still follows a plain rollout through the cache", async () => {
    await fs.writeFile(plain, jsonl(rollout));
    await readCodexDetail(ID, { codexDir, readSqliteFn: indexAt(plain) });
    expect(jsonlFollowCache.size).toBe(1);
  });
});
