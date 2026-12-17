// With no reader injected, each OpenCode read takes ONE retained snapshot of the
// primary store: its schema probe, the choice of store and the rows it reads all
// come from the same copy of the database, never from a fresh copy per query.

import { afterEach, describe, expect, it, vi } from "vitest";
import { readPrimarySqlite, withPrimarySqliteSnapshot } from "../sqlite";
import { createOpenCodeStore, type OpenCodeStoreFixture } from "./__fixtures__/opencodeV2Store";
import {
  lookupOpenCodeEntry,
  readOpenCodeDetail,
  readOpenCodeMessageRecord,
  readOpenCodeSessions,
} from "./opencodeReader";

vi.mock("../sqlite", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../sqlite")>();
  return {
    ...actual,
    withPrimarySqliteSnapshot: vi.fn(actual.withPrimarySqliteSnapshot),
    readPrimarySqlite: vi.fn(actual.readPrimarySqlite),
  };
});

let s: OpenCodeStoreFixture | undefined;
afterEach(async () => {
  await s?.dispose();
  s = undefined;
  vi.clearAllMocks();
});

async function dualStore(): Promise<OpenCodeStoreFixture> {
  const store = await createOpenCodeStore({ v1: true, v2: true });
  store.v1Session({ id: "ses_m", title: "1.x copy", timeUpdated: 100 });
  store.v2Session({ id: "ses_m", title: "2.x copy", timeUpdated: 100 });
  store.v2Message({ id: "msg_u", sessionId: "ses_m", type: "user", seq: 1, data: { text: "hi" } });
  return store;
}

describe("OpenCode reads without an injected reader", () => {
  it.each([
    ["lists", (dataDir: string) => readOpenCodeSessions({ dataDir })],
    ["looks up", (dataDir: string) => lookupOpenCodeEntry("ses_m", { dataDir })],
    ["opens a detail", (dataDir: string) => readOpenCodeDetail("ses_m", { dataDir })],
    ["opens a record", (dataDir: string) => readOpenCodeMessageRecord("ses_m", "msg_u", { dataDir })],
  ])("%s from one primary snapshot", async (_name, read) => {
    s = await dualStore();

    await read(s.dataDir);

    expect(withPrimarySqliteSnapshot).toHaveBeenCalledTimes(1);
    expect(readPrimarySqlite).not.toHaveBeenCalled();
  });

  it("serves the 2.x copy it chose from that snapshot", async () => {
    s = await dualStore();
    await expect(readOpenCodeDetail("ses_m", { dataDir: s.dataDir })).resolves.toMatchObject({ firstPrompt: "hi" });
  });
});
