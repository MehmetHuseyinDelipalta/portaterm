// Runs the real probe against the OpenCode installed on this machine. Opt-in,
// because CI and most contributors have no OpenCode: OPENCODE_REAL_PROBE=1.
import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { createOpenCodeGenerationProbe } from "./generation";

const enabled = process.env.OPENCODE_REAL_PROBE === "1";

describe.skipIf(!enabled)("installed OpenCode", () => {
  it("classifies the installed OpenCode by the major version it reports", async () => {
    // Read independently of the classifier under test: the first x.y.z the CLI prints.
    const reported = /(\d+)\.\d+\.\d+/.exec(execFileSync("opencode", ["--version"], { encoding: "utf8" }));
    expect(reported).not.toBeNull();
    const expected = Number(reported?.[1]) >= 2 ? "v2" : "v1";
    await expect(createOpenCodeGenerationProbe().probe()).resolves.toBe(expected);
  });
});
