// src/vault/VaultService.antigravity.test.ts — the service's Antigravity
// adapter hands each reader exactly what it was asked for.
//
// The reader is replaced so the test sees the calls themselves: a dropped
// cache, limit or locator would still produce a plausible answer from the real
// reader, just a slower or wrong one.

import * as path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const reader = vi.hoisted(() => ({
  readAntigravitySessions: vi.fn(),
  readAntigravityDetail: vi.fn(),
  lookupAntigravityEntry: vi.fn(),
  readAntigravityMessageRecord: vi.fn(),
  resolveAntigravitySessionWatchPaths: vi.fn(),
}));

vi.mock("./readers/antigravityReader", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./readers/antigravityReader")>()),
  ...reader,
}));

import { VaultService } from "./VaultService";

const ENTRY = {
  id: "antigravity:c1",
  agent: "antigravity",
  sessionId: "c1",
  title: "t",
  cwd: "/w",
  modified: 1,
  flags: {},
  source: "cli",
  canResume: true,
};

beforeEach(() => {
  vi.clearAllMocks();
  reader.readAntigravitySessions.mockImplementation(async () => ({
    entries: [ENTRY],
    unreadable: 0,
    cache: { kind: "store", sources: { "/s": { mtimeMs: 1, size: 1 } }, entries: [ENTRY], unreadable: 0 },
  }));
  reader.readAntigravityDetail.mockResolvedValue(null);
  reader.lookupAntigravityEntry.mockResolvedValue({ status: "absent" });
  reader.readAntigravityMessageRecord.mockResolvedValue({ ok: false, reason: "not-found" });
  reader.resolveAntigravitySessionWatchPaths.mockResolvedValue([]);
});

describe("the Antigravity adapter", () => {
  it("hands the list reader its previous answer, so an unchanged store is not read again", async () => {
    const svc = new VaultService();
    await svc.refresh();
    await svc.refresh();
    const calls = reader.readAntigravitySessions.mock.calls;
    expect(calls.length).toBeGreaterThanOrEqual(2);
    expect(calls[0]?.[1]).toBeUndefined();
    expect(calls.at(-1)?.[1]).toMatchObject({ kind: "store", entries: [ENTRY] });
  });

  it("asks for a detail with the window the panel asked for", async () => {
    await new VaultService().getDetail("antigravity:c1", 37);
    expect(reader.readAntigravityDetail).toHaveBeenCalledWith("c1", {}, 37);
  });

  it("looks up the session the id names", async () => {
    await new VaultService().lookupEntry("antigravity:ide:i1");
    expect(reader.lookupAntigravityEntry).toHaveBeenCalledWith("ide:i1");
  });

  it("reads the transcript line the locator names", async () => {
    await new VaultService().readMessageRecord("antigravity:c1", "12");
    expect(reader.readAntigravityMessageRecord).toHaveBeenCalledWith("c1", "12");
  });

  it("follows a session's transcript by name and its index with the index's journal files", async () => {
    reader.resolveAntigravitySessionWatchPaths.mockResolvedValue([
      "/h/.gemini/antigravity-cli/brain/c1/.system_generated/logs/transcript_full.jsonl",
      "/h/.gemini/antigravity-cli/conversation_summaries.db",
    ]);
    const targets = await new VaultService().resolveSessionWatchTargets("antigravity:c1");
    expect(reader.resolveAntigravitySessionWatchPaths).toHaveBeenCalledWith("c1");
    expect(targets).toEqual([
      {
        baseDir: path.dirname("/h/.gemini/antigravity-cli/brain/c1/.system_generated/logs/x"),
        glob: "transcript_full.jsonl",
      },
      { baseDir: "/h/.gemini/antigravity-cli", glob: "conversation_summaries.db*" },
    ]);
  });
});
