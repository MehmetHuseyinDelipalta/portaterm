// src/vault/LaunchBuilder.antigravity.test.ts — the `agy` command lines the
// Vault builds, and which Antigravity conversations it will resume at all.
//
// `agy --resume` opens only a conversation the CLI saved itself: an IDE
// conversation, or a row that only looks like a CLI one, must be refused by the
// launch seams themselves, not just hidden by the panel.

import { describe, expect, it } from "vitest";
import { build, buildStart, VaultLaunchError } from "./LaunchBuilder";
import { getAgentDefinition } from "./registry";
import type { VaultSessionEntry } from "./types";
import { VaultLauncher } from "./VaultLauncher";
import type { VaultService } from "./VaultService";

function entry(over: Partial<VaultSessionEntry> = {}): VaultSessionEntry {
  return {
    id: "antigravity:c1",
    agent: "antigravity",
    sessionId: "c1",
    title: "port the reader",
    cwd: "/work/proj",
    modified: 1,
    flags: {},
    source: "cli",
    canResume: true,
    ...over,
  };
}

const FLAGS = { model: "gemini-3-pro", permissionMode: "plan", reasoningEffort: "high", agent: "researcher" };

describe("the agy command lines", () => {
  it("resumes a conversation with its model, mode, effort and agent", () => {
    expect(build(entry({ flags: FLAGS }), "resume", {})).toMatchObject({
      file: "agy",
      args: [
        "--resume",
        "c1",
        "--model",
        "gemini-3-pro",
        "--mode",
        "plan",
        "--effort",
        "high",
        "--agent",
        "researcher",
      ],
      cwd: "/work/proj",
    });
    expect(build(entry(), "resume", {}).args).toEqual(["--resume", "c1"]);
  });

  it("continues with the model, effort and agent, keeping the REPL open on the prompt", () => {
    const spec = build(entry({ flags: { ...FLAGS, permissionMode: undefined } }), "continue", {}, "carry on");
    expect(spec.args).toEqual([
      "--model",
      "gemini-3-pro",
      "--effort",
      "high",
      "--agent",
      "researcher",
      "--prompt-interactive",
      "carry on",
    ]);
  });

  it("starts a Continue under the posture the reader chose", () => {
    const argsFor = (permissionChoiceId: string) =>
      build(entry(), "continue", {}, "go", { permissionChoiceId }).args.slice(0, -2);
    expect(argsFor("accept-edits")).toEqual(["--mode", "accept-edits"]);
    expect(argsFor("plan")).toEqual(["--mode", "plan"]);
    expect(argsFor("auto")).toEqual(["--mode", "auto"]);
    expect(argsFor("dangerously-skip-permissions")).toEqual(["--dangerously-skip-permissions"]);
  });

  it("starts a new session interactively on its prompt", () => {
    expect(buildStart("antigravity", "/work/proj", {}, { prompt: "hello" })).toMatchObject({
      file: "agy",
      args: ["--prompt-interactive", "hello"],
      cwd: "/work/proj",
    });
  });

  it("declares its postures, with only the bypass marked dangerous", () => {
    expect(getAgentDefinition("antigravity")?.permissionChoices).toEqual([
      { id: "accept-edits", label: "Accept edits", args: ["--mode", "accept-edits"] },
      { id: "plan", label: "Plan only", args: ["--mode", "plan"] },
      { id: "auto", label: "Auto (edits & safe commands)", args: ["--mode", "auto"] },
      {
        id: "dangerously-skip-permissions",
        label: "Bypass permission checks",
        dangerous: true,
        args: ["--dangerously-skip-permissions"],
      },
    ]);
  });

  it("describes where its sessions are stored", () => {
    expect(getAgentDefinition("antigravity")).toMatchObject({
      displayName: "Antigravity",
      detect: { executable: "agy" },
      sessionStore: {
        format: "sqlite",
        pathTemplate:
          "~/.gemini/antigravity-cli/conversation_summaries.db; ~/.gemini/antigravity/conversation_summaries.db",
      },
      sessionIdSource: "conversation_summaries.conversation_id",
      cwdPolicy: "preserve",
    });
  });
});

describe("what Antigravity Resume refuses", () => {
  const refused = [
    ["an IDE conversation", entry({ id: "antigravity:ide:i1", sessionId: "ide:i1", source: "ide", canResume: false })],
    ["an IDE id marked resumable", entry({ id: "antigravity:ide:i1", sessionId: "ide:i1", source: "cli" })],
    ["an IDE-sourced row marked resumable", entry({ source: "ide" })],
    ["a row the reader did not mark resumable", entry({ canResume: undefined })],
    ["a row whose id names another session", entry({ id: "antigravity:c2" })],
  ] as const;

  it.each(refused)("refuses to build a resume of %s", (_name, e) => {
    expect(() => build(e, "resume", {})).toThrow(VaultLaunchError);
    try {
      build(e, "resume", {});
    } catch (err) {
      expect((err as VaultLaunchError).code).toBe("resume-unsupported");
    }
  });

  it("still continues an IDE conversation in a new session", () => {
    const ide = entry({ id: "antigravity:ide:i1", sessionId: "ide:i1", source: "ide", canResume: false });
    expect(build(ide, "continue", {}, "carry on").args).toEqual(["--prompt-interactive", "carry on"]);
  });

  it.each(refused)("the launcher refuses %s before checking its identity", async (_name, e) => {
    const service = {
      getLaunchTarget: async (id: string) => (id === e.id ? { entry: e, verify: async () => false } : null),
      getEntry: async (id: string) => (id === e.id ? e : null),
    } as unknown as VaultService;
    await expect(new VaultLauncher(service).resolve(e.id, "resume")).rejects.toMatchObject({
      code: "resume-unsupported",
      message: `Resume is not supported for ${e.id}`,
    });
  });
});
