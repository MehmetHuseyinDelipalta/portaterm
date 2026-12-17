// A Claude session's recorded permission mode, from the transcript to the
// command that continues it. Newer CLIs start sessions in `auto` and call the
// asking mode `manual`; both must survive the trip.

import * as fsp from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { build } from "../LaunchBuilder";
import { lookupClaudeEntry } from "./claudeReader";

const root = await fsp.mkdtemp(path.join(os.tmpdir(), "claude-permission-mode-"));
afterAll(() => fsp.rm(root, { recursive: true, force: true }));

const user = (text: string) => ({
  type: "user",
  cwd: "/Users/me/proj",
  sessionId: "s",
  message: { role: "user", content: text },
});
const assistant = (text: string) => ({
  type: "assistant",
  message: { role: "assistant", model: "claude-opus-5-5", content: [{ type: "text", text }] },
});

async function session(sessionId: string, records: object[]): Promise<string> {
  const dir = path.join(root, "projects", "-Users-me-proj");
  await fsp.mkdir(dir, { recursive: true });
  await fsp.writeFile(path.join(dir, `${sessionId}.jsonl`), `${records.map((r) => JSON.stringify(r)).join("\n")}\n`);
  return sessionId;
}

async function entryOf(sessionId: string) {
  const found = await lookupClaudeEntry(sessionId, { configDir: root });
  if (found.status !== "found") {
    throw new Error(`no entry for ${sessionId}: ${found.status}`);
  }
  return found.entry;
}

describe("a Claude session's permission mode", () => {
  it.each(["auto", "dontAsk"])("continues a session recorded in %s in that mode", async (mode) => {
    const id = await session(`sess-${mode}`, [
      { type: "permission-mode", permissionMode: mode, sessionId: "s" },
      user("ship it"),
      assistant("done"),
    ]);
    const entry = await entryOf(id);

    expect(entry.flags.permissionMode).toBe(mode);
    expect(build(entry, "continue", {}, "go on").args).toEqual([
      "--permission-mode",
      mode,
      "--model",
      "claude-opus-5-5",
      "go on",
    ]);
  });

  it("reads `manual` as `default` when only the head of a long transcript records it", async () => {
    // Past the tail scan's 256 KB window, only the head scan sees the mode.
    const filler = Array.from({ length: 80 }, (_, i) => assistant(`${i} ${"x".repeat(4096)}`));
    const id = await session("sess-manual-head", [
      { type: "permission-mode", permissionMode: "manual", sessionId: "s" },
      user("ship it"),
      ...filler,
    ]);
    const entry = await entryOf(id);

    expect(entry.flags.permissionMode).toBe("default");
    expect(build(entry, "continue", {}, "go on").args).toEqual([
      "--permission-mode",
      "default",
      "--model",
      "claude-opus-5-5",
      "go on",
    ]);
  });

  it("reads `manual` as `default` from the tail too", async () => {
    const id = await session("sess-manual-tail", [
      user("ship it"),
      assistant("done"),
      { type: "permission-mode", permissionMode: "manual", sessionId: "s" },
    ]);
    expect((await entryOf(id)).flags.permissionMode).toBe("default");
  });
});
