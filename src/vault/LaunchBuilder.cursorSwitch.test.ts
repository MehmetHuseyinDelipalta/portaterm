import { beforeEach, describe, expect, it, vi } from "vitest";

const resolveAgentExecutable = vi.fn();
const cursorSwitchedToGrokHint = vi.fn();
vi.mock("../cursor/CursorExecutableResolver", () => ({ resolveAgentExecutable }));
vi.mock("../cursor/cursorGrokSwitch", () => ({ cursorSwitchedToGrokHint }));

const { resolveProbedExecutable } = await import("./LaunchBuilder");
const { getAgentDefinition } = await import("./registry");

describe("resolveProbedExecutable: Cursor switched to Grok Build", () => {
  const cursor = () => {
    const def = getAgentDefinition("cursor");
    if (!def) {
      throw new Error("cursor definition missing");
    }
    return def;
  };

  beforeEach(() => {
    resolveAgentExecutable.mockReset().mockResolvedValue(null);
    cursorSwitchedToGrokHint.mockReset();
  });

  it("explains the switch instead of a bare not-found", async () => {
    cursorSwitchedToGrokHint.mockResolvedValue("SWITCH HINT");
    await expect(resolveProbedExecutable(cursor(), cursor().resumeCommand)).rejects.toMatchObject({
      code: "executable-not-found",
      message: expect.stringContaining("SWITCH HINT"),
    });
  });

  it("never adds the Cursor switch to another agent's not-found", async () => {
    cursorSwitchedToGrokHint.mockResolvedValue("SWITCH HINT");
    const codex = getAgentDefinition("codex");
    if (!codex) {
      throw new Error("codex definition missing");
    }
    // Codex's own template names its executable outright; a probed one stands in,
    // so the not-found is reached for an agent that is not Cursor.
    await expect(resolveProbedExecutable(codex, cursor().resumeCommand)).rejects.toMatchObject({
      code: "executable-not-found",
      message: "No executable found for Codex",
    });
    expect(cursorSwitchedToGrokHint).not.toHaveBeenCalled();
  });

  it("keeps the plain not-found when no switch is recorded", async () => {
    cursorSwitchedToGrokHint.mockResolvedValue(undefined);
    await expect(resolveProbedExecutable(cursor(), cursor().resumeCommand)).rejects.toMatchObject({
      code: "executable-not-found",
      message: `No executable found for ${cursor().displayName}`,
    });
  });
});
